"use strict";

const byId = id => document.getElementById(id);
const dialog = byId("dialog");
const sections = ["pulse", "idea", "canvas-v3", "canvas", "activity"];
let workspace;
let intentionRevision;
let displayedDraft;
let draftPhoto = null;
let draftPhotoOperation = 0;
let draftDirty = false;
let draftConflict = false;
let submitting = false;
let returnFocus;
let confirmDialog;
let canvasDialogAction;
let canvasDialogBusy = false;
let suggestion;
let pulseFilter = "all";

const pulseKinds = {
  soon: { label: "Confirmed", detail: "Confirmed activity", style: "status" },
  idea: { label: "Proposal", detail: "Idea looking for people", style: "status pending" },
  recent: { label: "Memory", detail: "Past activity recap", style: "status recap" },
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

async function request(path, payload) {
  const options = payload === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
  if (perspectiveToken) options.headers = { ...options.headers, "X-NeighborLoop-Perspective": perspectiveToken };
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("The local workspace is unavailable. Your edits are still on this page.");
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function notice(text = "", error = false) {
  byId("notice").textContent = text;
  byId("notice").classList.toggle("error", error);
}

function openPage(page) {
  if (perspectiveRole !== "amina" && ["idea", "canvas", "canvas-v3"].includes(page)) page = "activity";
  const fromCanvas = !byId("canvas-v3").hidden;
  for (const id of sections) byId(id).hidden = id !== page;
  for (const button of document.querySelectorAll(".nav [data-page]")) {
    if (button.dataset.page === (page === "canvas" ? "canvas-v3" : page)) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  notice();
  byId(page).querySelector("h1").focus();
  if (page === "activity") {
    refreshParticipation();
    refreshCanvasInbox();
  }
  if (page === "canvas-v3") refreshV3();
  if (page === "canvas" && fromCanvas && !draftDirty) {
    request("/api/workspace").then(latest => {
      if (latest.role === "amina" && perspectiveRole === "amina" && !draftDirty && !byId("canvas").hidden) {
        workspace = latest;
        renderWorkspace({ resetDraft: true });
      }
    }).catch(error => notice(error.message, true));
  }
}

function openDialog(title, contents, origin, confirm) {
  returnFocus = origin;
  confirmDialog = confirm?.action;
  canvasDialogAction = null;
  byId("dialog-title").textContent = title;
  byId("dialog-body").replaceChildren(...contents);
  byId("dialog-confirm").hidden = !confirm;
  if (confirm) byId("dialog-confirm").textContent = confirm.label;
  byId("dialog-close").textContent = confirm ? "Keep editing" : "Close";
  dialog.returnValue = "";
  if (!dialog.open) dialog.showModal();
  byId(confirm ? "dialog-close" : "dialog-title").focus();
}

function renderActivities(container, records) {
  container.replaceChildren(...records.map(activity => {
    const kind = pulseKinds[activity.kind ?? "soon"];
    const card = node("article", "", "card flow");
    const icon = node("span", activity.icon, "event-art");
    icon.setAttribute("aria-hidden", "true");
    const details = node("button", "View details");
    details.type = "button";
    details.setAttribute("aria-label", "View details for " + activity.title);
    details.addEventListener("click", () => openDialog(activity.title, [
      node("p", kind.detail, kind.style),
      node("p", activity.schedule, "muted"),
      node("p", activity.description),
      node("p", "Fictional listing for the local demo.", "small muted"),
    ], details));
    card.append(icon, node("h3", activity.title), node("span", kind.label, kind.style),
      node("p", activity.schedule, "small muted"), node("p", activity.description));
    if (container.id === "feed") appendPulseActions(card, activity, details);
    else card.append(details);
    return card;
  }));
}

function searchText(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function renderPulse() {
  if (!workspace) return;
  const query = byId("pulse-search").value.trim();
  const terms = searchText(query).split(/\s+/).filter(Boolean);
  const records = [...workspace.activities, ...(workspace.campus_posts ?? [])].filter(record => {
    if (pulseFilter !== "all" && (record.kind ?? "soon") !== pulseFilter) return false;
    const searchable = searchText([record.title, record.schedule, record.description].join(" "));
    return terms.every(term => searchable.includes(term));
  });
  renderActivities(byId("feed"), records);
  byId("feed-empty").textContent = records.length ? ""
    : query ? "No posts match your search in this filter." : "No posts in this category yet.";
}

function selectedSources() {
  return Array.from(document.querySelectorAll("#sources input:checked"), input => ({
    id: input.value,
    version: Number(input.dataset.version),
  }));
}

function draftValues() {
  return {
    purpose: byId("purpose").value,
    first_trial: byId("first-trial").value,
    unknowns: byId("unknowns").value,
    sources: selectedSources(),
    ...(workspace.draft_photo_enabled ? { photo: draftPhoto } : {}),
  };
}

function renderDraftState() {
  byId("review-invitations").hidden = !displayedDraft;
  byId("draft-conflict").hidden = !draftConflict;
  byId("draft-state").textContent = draftDirty || draftConflict ? "Unsaved changes"
    : displayedDraft ? "Saved draft · unconfirmed" : "Draft idea";
}

function renderDraftPhoto() {
  const preview = byId("draft-photo-preview");
  if (draftPhoto) preview.src = draftPhoto;
  else preview.removeAttribute("src");
  preview.hidden = byId("draft-photo-remove").hidden = !draftPhoto;
}

function changeDraftPhoto(photo, message) {
  draftPhoto = photo;
  draftDirty = true;
  renderDraftPhoto();
  renderDraftState();
  byId("draft-photo-message").textContent = message;
}

function renderSources(records, selected, unavailable) {
  byId("empty-sources").hidden = records.length > 0;
  const sourceNote = byId("source-note");
  sourceNote.hidden = !unavailable;
  sourceNote.textContent = "Some saved evidence is unavailable or has changed. Review sources before saving again.";
  byId("sources").replaceChildren(...records.map(source => {
    const row = node("div", "", "source-row");
    const copy = node("div");
    const label = node("label");
    const checkbox = node("input");
    checkbox.type = "checkbox";
    checkbox.value = source.id;
    checkbox.dataset.version = source.version;
    checkbox.checked = selected.some(ref => ref.id === source.id && ref.version === source.version);
    label.append(checkbox, document.createTextNode(" " + source.title));
    const description = node("p", source.body, "small muted source-copy");
    const badge = node("span", "Known", "status");
    copy.append(label, " ", badge, description);
    const view = node("button", "View source");
    view.type = "button";
    view.setAttribute("aria-label", "View source for " + source.title);
    view.addEventListener("click", () => inspectSource(source, view));
    row.append(copy, view);
    return row;
  }));
  if (selectedSources().length !== selected.length) draftDirty = true;
  renderDraftState();
}

async function inspectSource(snapshot, button, onUnavailable) {
  try {
    const source = await request("/api/source/" + encodeURIComponent(snapshot.id));
    if (source.version !== snapshot.version) {
      throw Object.assign(new Error("This source has changed. Review the current evidence before selecting it."),
        { sourceChanged: true });
    }
    if (!button.isConnected || byId("canvas").hidden || dialog.open) return;
    openDialog(source.title, [
      node("p", "Known · published contribution", "status"),
      node("p", "Published by " + source.publisher, "small muted"),
      node("p", source.body),
      node("p", "Participation, availability, and approvals are still unconfirmed.", "small muted"),
    ], button);
  } catch (error) {
    await refreshSources();
    if (error.status === 404 || error.sourceChanged) onUnavailable?.();
    notice(error.message, true);
  }
}

async function refreshSources() {
  const observedWorkspace = workspace;
  try {
    const latest = await request("/api/workspace");
    if (workspace !== observedWorkspace) return;
    const selected = selectedSources();
    const focused = byId("sources").contains(document.activeElement);
    const removed = selected.some(ref => !latest.sources.some(
      source => source.id === ref.id && source.version === ref.version
    ));
    if (latest.draft?.revision !== displayedDraft?.revision) draftConflict = true;
    renderSources(latest.sources, selected, latest.draft?.unavailable_count || removed);
    if (focused && !byId("canvas").hidden) byId("open-heading").focus();
  } catch {
    // Keep the current form if the local server cannot be reached.
  }
}

function renderWorkspace({ resetDraft = false, resetIntention = false } = {}) {
  const { intention, matches, sources, draft } = workspace;
  if (resetIntention) {
    byId("intention-text").value = intention.text;
    intentionRevision = intention.revision;
  }
  renderPulse();
  renderActivities(byId("matches"), matches);
  const saved = intention.revision !== null;
  byId("options").hidden = !saved;
  byId("canvas-start").hidden = saved;
  byId("draft").hidden = !saved;
  byId("ai-assistance").hidden = !saved;
  byId("suggest").hidden = !workspace.ai_enabled;
  byId("ai-availability").textContent = workspace.ai_enabled
    ? "Optional. Requesting a suggestion sends your saved demo idea and reviewed published evidence to " +
      (workspace.ai_provider || "the configured AI provider") + "."
    : "AI assistance is off. You can shape and save your draft manually.";
  byId("canvas-intention").textContent = saved ? intention.text : "";
  byId("options-note").textContent = matches.some(activity => activity.id === "python-circle")
    ? "The Python Study Circle meets on Thursday. If Thursday doesn’t fit, you can explore a weekend idea."
    : matches.length ? "You can inspect these activities or explore a new idea."
      : "No existing activities matched this idea. You can still explore a new opportunity.";
  byId("python-unknowns").hidden = !/\bpython\b/i.test(intention.text);
  byId("draft-photo-area").hidden = !workspace.draft_photo_enabled;
  if (resetDraft) {
    displayedDraft = draft;
    draftDirty = false;
    draftConflict = false;
    byId("purpose").value = draft?.purpose ?? "";
    byId("first-trial").value = draft?.first_trial ?? "";
    byId("unknowns").value = draft?.unknowns ?? "";
    draftPhotoOperation += 1;
    draftPhoto = draft?.photo ?? null;
    byId("draft-photo").value = "";
    byId("draft-photo-message").textContent = "";
    renderDraftPhoto();
  } else if (draft?.revision !== displayedDraft?.revision) {
    draftConflict = true;
  }
  const selected = resetDraft ? draft?.sources ?? [] : selectedSources();
  renderSources(sources, selected, draft?.unavailable_count);
}

async function submit(button, action) {
  if (!workspace || submitting) return;
  submitting = true;
  button.disabled = true;
  notice();
  try {
    await action();
  } catch (error) {
    notice(error.message, true);
  } finally {
    button.disabled = false;
    submitting = false;
  }
}

async function requestDraft(path, values = {}) {
  try {
    return await request(path, { ...values, revision: displayedDraft?.revision ?? null });
  } catch (error) {
    if (error.status !== 409) throw error;
    draftConflict = true;
    renderDraftState();
    if (!byId("canvas").hidden) byId("reload-draft").focus();
    return null;
  }
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-page]");
  if (button) openPage(button.dataset.page);
});
byId("browse").addEventListener("click", () => byId("feed-heading").focus());
byId("pulse-search").addEventListener("input", renderPulse);
const pulseFilters = [...byId("pulse-filters").querySelectorAll("button")];
for (const button of pulseFilters) {
  button.addEventListener("click", () => {
    pulseFilter = button.dataset.filter;
    for (const filter of pulseFilters) filter.setAttribute("aria-pressed", String(filter === button));
    renderPulse();
  });
}

byId("intention").addEventListener("submit", event => {
  event.preventDefault();
  submit(event.submitter, async () => {
    workspace = await request("/api/intention", {
      text: byId("intention-text").value,
      revision: intentionRevision,
    });
    intentionRevision = workspace.intention.revision;
    renderWorkspace();
    notice("Idea saved.");
    if (!byId("idea").hidden) byId("options-heading").focus();
  });
});

byId("draft").addEventListener("input", event => {
  if (event.target === byId("draft-photo")) return;
  draftDirty = true;
  renderDraftState();
});

byId("draft-photo").addEventListener("change", async event => {
  const input = event.currentTarget;
  const operation = ++draftPhotoOperation;
  const [file] = input.files;
  if (!file) return;
  const feedback = byId("draft-photo-message");
  if (!pulsePhotoTypes.includes(file.type) || file.size > 10 * 1024 * 1024) {
    feedback.textContent = "Choose a JPG, PNG, or WebP photo up to 10 MB.";
    input.value = "";
    return;
  }
  feedback.textContent = "Preparing photo…";
  try {
    const { src } = await preparePulsePhoto(file, 720);
    if (operation !== draftPhotoOperation) return;
    if (src.length > 240_000) {
      feedback.textContent = "This photo is still too large. Try a smaller one.";
      return;
    }
    changeDraftPhoto(src, "Photo selected.");
  } catch {
    if (operation === draftPhotoOperation) feedback.textContent = "This photo could not be opened.";
  } finally {
    if (operation === draftPhotoOperation) input.value = "";
  }
});

byId("draft-photo-remove").addEventListener("click", () => {
  draftPhotoOperation += 1;
  const input = byId("draft-photo");
  input.value = "";
  input.focus();
  changeDraftPhoto(null, "Photo removed from this draft.");
});

byId("draft").addEventListener("submit", event => {
  event.preventDefault();
  if (byId("draft-photo").files.length) {
    notice("Wait for the photo preview before saving.", true);
    return;
  }
  submit(event.submitter, async () => {
    const values = draftValues();
    try {
      const saved = await requestDraft("/api/draft", values);
      if (!saved) return;
      workspace = saved;
    } catch (error) {
      if (error.status === 422) await refreshSources();
      throw error;
    }
    displayedDraft = workspace.draft;
    draftConflict = false;
    draftDirty = JSON.stringify(draftValues()) !== JSON.stringify(values);
    renderWorkspace();
    notice(draftDirty ? "Draft saved. You have newer unsaved changes."
      : "Draft saved. Your opportunity is still unconfirmed.");
    if (!byId("canvas").hidden) byId("plan-heading").focus();
  });
});

byId("discard").addEventListener("click", event => openDialog("Discard this opportunity draft?", [
  node("p", "Your saved idea will still be available in Express an Idea."),
], event.currentTarget, { label: "Discard draft", action: discardDraft }));

function discardDraft() {
  submit(byId("discard"), async () => {
    const latest = await requestDraft("/api/draft/discard");
    if (!latest) return;
    workspace = latest;
    renderWorkspace({ resetDraft: true });
    openPage("idea");
    notice("Draft discarded. Your idea is still saved.");
  });
}

byId("reload-draft").addEventListener("click", event => openDialog("Reload the latest draft?", [
  node("p", "This will replace the Canvas with the latest saved version. Any unsaved Canvas edits will be lost."),
], event.currentTarget, { label: "Reload draft", action: reloadDraft }));

function reloadDraft() {
  submit(byId("reload-draft"), async () => {
    const before = JSON.stringify(draftValues());
    const latest = await request("/api/workspace");
    if (JSON.stringify(draftValues()) !== before) {
      notice("The Canvas changed while reloading. Your edits are still here.", true);
      return;
    }
    workspace = latest;
    renderWorkspace({ resetDraft: true });
    notice(workspace.draft ? "Latest draft loaded." : "There is no saved draft to reload.");
    if (!byId("canvas").hidden) byId("plan-heading").focus();
  });
}

dialog.addEventListener("close", () => {
  if (dialog.open) return;
  // The browser may already have restored focus while the close event was queued.
  if (returnFocus?.isConnected && (document.activeElement === document.body || dialog.contains(document.activeElement))) {
    returnFocus.focus();
  }
  const action = confirmDialog;
  confirmDialog = null;
  if (canvasDialogAction) byId("dialog-body").replaceChildren();
  canvasDialogAction = null;
  if (dialog.returnValue === "confirm") action?.();
});

byId("dialog-actions").addEventListener("submit", async event => {
  if (!canvasDialogAction || event.submitter !== byId("dialog-confirm")) return;
  event.preventDefault();
  if (canvasDialogBusy) return;
  const action = canvasDialogAction;
  const buttons = [byId("dialog-confirm"), byId("dialog-close")];
  canvasDialogBusy = true;
  buttons.forEach(button => { button.disabled = true; });
  byId("canvas-dialog-error").textContent = "";
  try {
    await action();
  } catch (error) {
    if (dialog.open && action === canvasDialogAction) {
      const errorText = byId("canvas-dialog-error");
      errorText.textContent = error.message;
      errorText.focus();
    }
  } finally {
    buttons.forEach(button => { button.disabled = false; });
    canvasDialogBusy = false;
  }
});

dialog.addEventListener("cancel", event => {
  if (canvasDialogBusy) event.preventDefault();
});

function canvasSnapshot() {
  return JSON.stringify([workspace.intention.revision, displayedDraft?.revision ?? null, draftValues()]);
}

function aiMessage(text) {
  byId("ai-message").textContent = text;
}

function closeSuggestion(message) {
  suggestion = null;
  byId("ai-preview").hidden = true;
  aiMessage(message);
  if (!byId("canvas").hidden) byId("suggest").focus();
}

function showSuggestion(result) {
  byId("ai-title").textContent = result.title;
  byId("ai-purpose").value = result.purpose;
  byId("ai-trial").value = result.first_trial;
  byId("ai-requirements").textContent = result.unresolved.join(" ");
  byId("ai-questions").value = "";
  byId("ai-questions").hidden = true;
  byId("ai-questions-label").hidden = true;
  byId("ai-purpose").readOnly = true;
  byId("ai-trial").readOnly = true;
  byId("edit-suggestion").hidden = false;
  byId("ai-assumptions").replaceChildren(...result.assumptions.map(text => node("p", text)));
  byId("ai-evidence").replaceChildren(...result.evidence.map(source => {
    const button = node("button", "View source for " + source.title);
    button.type = "button";
    button.addEventListener("click", () => inspectSource(source, button, () => {
      closeSuggestion("A supporting source changed. Ask for a fresh suggestion or keep editing manually.");
    }));
    return button;
  }));
  byId("ai-preview").hidden = false;
  aiMessage("Suggestion ready to review. Your Canvas is unchanged.");
  if (!byId("canvas").hidden && !dialog.open) byId("ai-title").focus();
}

byId("suggest").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (submitting || button.disabled) return;
  const snapshot = canvasSnapshot();
  button.disabled = true;
  suggestion = null;
  byId("ai-preview").hidden = true;
  aiMessage("Looking for a possible workshop…");
  try {
    const result = await request("/api/synthesis", {
      intention_revision: workspace.intention.revision,
      draft_revision: displayedDraft?.revision ?? null,
    });
    if (submitting || draftConflict || canvasSnapshot() !== snapshot) {
      aiMessage("Your Canvas changed while AI was working. Ask for a fresh suggestion when you’re ready.");
      return;
    }
    suggestion = { result, snapshot };
    showSuggestion(result);
  } catch (error) {
    aiMessage(error.message);
  } finally {
    button.disabled = false;
    if (!suggestion && !byId("canvas").hidden && document.activeElement === document.body) button.focus();
  }
});

byId("edit-suggestion").addEventListener("click", () => {
  byId("ai-purpose").readOnly = false;
  byId("ai-trial").readOnly = false;
  byId("ai-questions").hidden = false;
  byId("ai-questions-label").hidden = false;
  byId("edit-suggestion").hidden = true;
  byId("ai-purpose").focus();
});

byId("reject-suggestion").addEventListener("click", () => {
  closeSuggestion("Suggestion rejected. Your Canvas is unchanged.");
});

byId("apply-suggestion").addEventListener("click", event => {
  if (!suggestion || submitting) return;
  if (draftConflict || suggestion.snapshot !== canvasSnapshot()) {
    closeSuggestion("Your Canvas changed. Ask for a fresh suggestion or keep editing manually.");
    return;
  }
  for (const id of ["ai-purpose", "ai-trial"]) {
    if (!byId(id).value.trim()) {
      aiMessage("Enter a purpose and first trial before applying.");
      byId(id).focus();
      return;
    }
  }
  openDialog("Apply this suggestion?", [
    node("p", "This replaces the purpose, first trial, and selected sources on this page. Your planning notes and photo stay. You can edit again before saving."),
  ], event.currentTarget, { label: "Replace Canvas fields", action: applySuggestion });
});

function applySuggestion() {
  const selected = suggestion;
  if (!selected) return;
  const { result, snapshot } = selected;
  const edits = [
    byId("ai-purpose").value, byId("ai-trial").value, byId("ai-questions").value,
  ];
  submit(byId("apply-suggestion"), async () => {
    try {
      const verified = await request("/api/synthesis/apply", {
        ticket: result.ticket, source_ids: result.source_ids, expires: result.expires,
      });
      if (suggestion !== selected || draftConflict || canvasSnapshot() !== snapshot ||
          ["ai-purpose", "ai-trial", "ai-questions"].some((id, index) => byId(id).value !== edits[index])) {
        aiMessage("Edits changed while checking the suggestion. Your Canvas is unchanged.");
        return;
      }
      byId("purpose").value = edits[0];
      byId("first-trial").value = edits[1];
      const notes = byId("unknowns");
      const additions = [...new Set([...result.unresolved, ...edits[2].split("\n")])]
        .filter(line => line && !notes.value.split("\n").includes(line));
      const combined = [notes.value, ...additions].filter(Boolean).join("\n");
      const notesFit = combined.length <= notes.maxLength;
      if (notesFit) notes.value = combined;
      draftDirty = true;
      renderSources(verified.eligible_sources, verified.sources, false);
      closeSuggestion(notesFit ? "Suggestion applied. Review and save your draft when you’re ready."
        : "Suggestion applied. Your existing open questions were kept because the field is full.");
      if (!byId("canvas").hidden) byId("plan-heading").focus();
    } catch (error) {
      if (error.status === 409) closeSuggestion(error.message);
      else aiMessage(error.message);
    }
  });
}

const canvasInvitations = "/api/canvas/invitations";
const canvasLabels = {
  not_secured: "Not secured", pending: "Awaiting reply", accepted: "Accepted",
  changes_requested: "Changes requested", declined: "Declined", withdrawn: "Withdrawn", cancelled: "Cancelled",
  accepted_open: "Accepted · still open", conditional: "Conditional commitment",
  confirmed: "Confirmed", approval_needed: "Approval needed",
};
const canvasReasons = {
  coverage_open: "The request does not yet cover the full requirement.",
  timing_open: "Timing or effort is still to be agreed.",
  conditions_open: "There are unresolved conditions.",
  source_unavailable: "The reviewed source is no longer available for this request.",
};
let canvasState;
let canvasLoad = 0;

function canvasButton(label, action, style) {
  const button = node("button", label, style);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function canvasFacts(entries) {
  const list = node("dl", "", "canvas-facts");
  for (const [label, value] of entries) {
    const row = node("div");
    row.append(node("dt", label), node("dd", value));
    list.append(row);
  }
  return list;
}

function canvasField(label, name, value = "", { multiline = false, choices, required = true, max = 2000 } = {}) {
  const wrapper = node("div");
  const control = node(choices ? "select" : multiline ? "textarea" : "input");
  control.id = "canvas-field-" + name;
  control.name = name;
  control.required = required;
  control.setAttribute("form", "dialog-actions");
  if (choices) {
    for (const [key, text] of choices) control.add(new Option(text, key));
  } else {
    control.maxLength = max;
    if (multiline) control.rows = 3;
  }
  control.value = value;
  const caption = node("label", label);
  caption.htmlFor = control.id;
  wrapper.append(caption, control);
  return wrapper;
}

function canvasCheck(label, name, checked) {
  const wrapper = node("label", "", "canvas-inline");
  const input = node("input");
  input.type = "checkbox";
  input.name = name;
  input.checked = checked;
  input.setAttribute("form", "dialog-actions");
  wrapper.append(input, document.createTextNode(label));
  return wrapper;
}

function openCanvasForm(title, content, origin, label, action = null) {
  const editor = node("div", "", "canvas-editor");
  const error = node("p");
  error.id = "canvas-dialog-error";
  error.tabIndex = -1;
  error.setAttribute("role", "alert");
  editor.append(...content, error);
  openDialog(title, [editor], origin, { label });
  byId("dialog-close").textContent = "Cancel";
  if (action) canvasDialogAction = () => action(Object.fromEntries(new FormData(byId("dialog-actions"))));
  editor.querySelector("input:not([type=checkbox]), textarea, select")?.focus();
  return editor;
}

function closeCanvasForm(message, target) {
  dialog.close();
  if (target) byId(target)?.focus();
  notice(message);
}

function clearCanvasView() {
  canvasLoad++;
  canvasState = undefined;
  byId("canvas-v3-title").textContent = "Shape your opportunity";
  byId("canvas-v3-purpose").textContent = "";
  byId("canvas-v3-notes-text").textContent = "";
  byId("canvas-v3-photo").removeAttribute("src");
  byId("canvas-v3-requirements").replaceChildren();
  byId("canvas-v3-edit").hidden = byId("canvas-v3-work").hidden = true;
}

async function refreshV3(focus) {
  const version = ++canvasLoad;
  const token = perspectiveToken;
  try {
    const result = await request(canvasInvitations);
    if (version !== canvasLoad || token !== perspectiveToken || byId("canvas-v3").hidden) return;
    renderV3(result);
    if (focus) (byId(focus) ?? byId("canvas-v3-needs")).focus();
  } catch (error) {
    if (version !== canvasLoad || token !== perspectiveToken || byId("canvas-v3").hidden) return;
    byId("canvas-v3-retry").hidden = false;
    notice(error.message, true);
  }
}

function renderV3(data) {
  canvasState = data;
  const { opportunity, requirements, removed_requirements: removed, counts } = data;
  const edit = byId("canvas-v3-edit");
  edit.textContent = opportunity ? "Edit opportunity" : "Create opportunity";
  edit.hidden = false;
  byId("canvas-v3-retry").hidden = true;
  byId("canvas-v3-title").textContent = opportunity?.title || "Shape your opportunity";
  byId("canvas-v3-purpose").textContent = opportunity?.purpose ||
    "Start with a title and purpose. Add requirements as you work out what you need.";
  byId("canvas-v3-work").hidden = !opportunity && removed.length === 0;
  byId("canvas-v3-add").hidden = byId("canvas-v3-notes").hidden = !opportunity;
  byId("canvas-v3-notes-text").textContent = opportunity?.private_notes || "No planning notes yet.";
  const photo = byId("canvas-v3-photo");
  photo.hidden = !opportunity?.photo;
  if (opportunity?.photo) photo.src = opportunity.photo;
  else photo.removeAttribute("src");
  const outstanding = requirements.filter(item => item.status !== "confirmed");
  const confirmed = requirements.filter(item => item.status === "confirmed");
  byId("canvas-v3-total").textContent = counts.confirmed + " of " + data.active_count + " requirements confirmed";
  byId("canvas-v3-short-count").textContent = counts.confirmed + " confirmed · " + outstanding.length + " outstanding";
  const countRows = [
    ["Confirmed", counts.confirmed], ["Awaiting reply", counts.awaiting_reply],
    ["Accepted, still open", counts.accepted_open], ["Other outstanding", counts.other_outstanding],
  ].map(([label, count]) => {
    const row = node("div");
    row.append(node("dt", label), node("dd", String(count)));
    return row;
  });
  byId("canvas-v3-counts").replaceChildren(...countRows);
  const next = outstanding[0];
  const guidance = {
    approval_needed: "Identify the relevant authority and obtain their decision separately.",
    pending: "Review the pending invitation while you wait for a response.",
    changes_requested: "Review the contributor’s feedback and agree on revised terms.",
    accepted_open: "Review the accepted terms and resolve the remaining details.",
    conditional: "Resolve the remaining conditions and review revised terms with the contributor.",
  };
  byId("canvas-v3-next").textContent = next ? guidance[next.status] ||
    "Find a published contribution that could help with " + next.label + "." :
    confirmed.length ? "Review the agreed terms before proceeding." : "Add a requirement to identify what you need.";
  const jump = byId("canvas-v3-jump");
  jump.hidden = !next;
  jump.onclick = () => byId("canvas-req-" + next?.id)?.focus();
  const list = byId("canvas-v3-requirements");
  list.replaceChildren(canvasGroup("Outstanding", outstanding), canvasGroup("Confirmed", confirmed));
  if (removed.length) {
    const archive = node("details", "", "card canvas-archive");
    archive.append(node("summary", "Removed requirements (" + removed.length + ")"),
      node("p", "Removed requirements leave the active counts. Previous decisions remain available.", "small muted"));
    for (const item of removed) {
      archive.append(node("h3", item.label), node("p", item.description));
      if (item.invitations.length) archive.append(canvasHistory(item.invitations));
    }
    list.append(archive);
  }
}

function canvasGroup(label, requirements) {
  const group = node("section", "", "canvas-group");
  group.append(node("h3", label + " (" + requirements.length + ")"));
  if (!requirements.length) group.append(node("p", "No " + label.toLowerCase() + " requirements.", "small muted"));
  for (const item of requirements) group.append(canvasRequirement(item));
  return group;
}

function canvasRequirement(item) {
  const card = node("article", "", "card canvas-requirement");
  card.id = "canvas-req-" + item.id;
  card.tabIndex = -1;
  const heading = node("h3", item.label);
  heading.id = card.id + "-label";
  card.setAttribute("aria-labelledby", heading.id);
  const top = node("div", "", "card-top");
  top.append(heading, node("span", canvasLabels[item.status], item.status === "confirmed" ? "status" : "status pending"));
  card.append(top, node("p", item.type === "approval" ? "External approval" : "Contribution", "small muted"),
    node("p", item.description));
  for (const reason of item.reasons) card.append(node("p", canvasReasons[reason], "small muted"));
  const current = item.invitations.find(invitation => invitation.current);
  const actions = node("div", "", "actions");
  const details = node("div", "", "canvas-offers");
  details.id = card.id + "-offers";
  details.hidden = true;
  const discover = canvasButton(item.type === "approval" ? "Review approval pathway" : "Find contributions",
    () => showCanvasOffers(item), "primary");
  discover.id = card.id + "-discover";
  discover.setAttribute("aria-controls", details.id);
  discover.setAttribute("aria-expanded", "false");
  const edit = canvasButton("Edit requirement", () => editCanvasRequirement(edit, item));
  actions.append(edit);
  if (current) {
    const invite = canvasButton("View invitation", () => showCanvasInvitation(item, current, invite));
    actions.append(invite);
  }
  if (!current || ["declined", "withdrawn", "cancelled"].includes(current.state)) actions.append(discover);
  card.append(actions, details);
  const earlier = item.invitations.filter(invitation => !invitation.current);
  if (earlier.length) card.append(canvasHistory(earlier));
  return card;
}

function canvasTerms(terms) {
  return canvasFacts([
    ["Opportunity", terms.title], ["Purpose", terms.purpose], ["Requirement", terms.label],
    ["What would satisfy it", terms.description], ["Requested work", terms.work], ["Timing or effort", terms.timing || "Not specified"],
    ["Timing status", terms.timing_status === "settled" ? "Specified or explicitly unnecessary" : "Still to be agreed"],
    ["Unresolved conditions", terms.conditions || "None stated"],
    ["Full coverage", terms.covers_requirement ? "Yes, if terms are settled" : "Not established"],
  ]);
}

function canvasHistory(invitations) {
  const details = node("details");
  details.append(node("summary", "Invitation history (" + invitations.length + ")"));
  for (const invitation of invitations) details.append(
    node("p", canvasRecipient(invitation.recipient) + " · " + canvasLabels[invitation.state], "small"),
    canvasTerms(invitation.terms),
    node("p", invitation.history.map(event => canvasLabels[event.state] + (event.note ? " — " + event.note : "")).join(" → "), "small muted"),
  );
  return details;
}

function canvasRecipient(recipient) {
  return [...byId("demo-perspective").options].find(option => option.value === recipient)?.text.split(" · ")[0] || recipient;
}

function bindCanvasSave(editor, run, getLatest) {
  let latest;
  const recovery = node("div", "", "flow");
  editor.append(recovery);
  canvasDialogAction = async () => {
    try {
      await run(Object.fromEntries(new FormData(byId("dialog-actions"))), latest);
    } catch (error) {
      if (error.status === 409 && getLatest) {
        const reload = canvasButton("Compare saved version", async () => {
          reload.disabled = true;
          try {
            const fresh = await getLatest();
            if (!editor.isConnected) return;
            if (!fresh) throw new Error("This record is no longer available. Your edits are still here.");
            latest = fresh.record;
            const comparison = node("div");
            comparison.tabIndex = -1;
            comparison.append(node("p", "Latest saved values. Your input is unchanged. Review it before saving again."),
              canvasFacts(fresh.facts));
            recovery.replaceChildren(comparison);
            comparison.focus();
          } catch (failure) {
            if (editor.isConnected) byId("canvas-dialog-error").textContent = failure.message;
          } finally {
            reload.disabled = false;
          }
        });
        recovery.replaceChildren(reload);
      }
      throw error;
    }
  };
}

async function saveCanvas(path, values, message, focus, pathwaySource) {
  const result = await request(path, values);
  // Requirement creation returns the ordered snapshot with its new row appended.
  const created = pathwaySource && result.requirements.at(-1);
  closeCanvasForm(message);
  await refreshV3(created ? "canvas-req-" + created.id : focus);
  const inquiry = created && canvasState?.requirements.find(row => row.id === created.id);
  if (inquiry) await showCanvasOffers(inquiry, pathwaySource);
}

function editCanvasOpportunity(origin) {
  const opportunity = canvasState?.opportunity;
  const title = opportunity ? "Edit opportunity" : "Create opportunity";
  const editor = openCanvasForm(title, [
    canvasField("Title", "title", opportunity?.title ?? ""),
    canvasField("Purpose", "purpose", opportunity?.purpose ?? workspace?.intention?.text ?? "", { multiline: true }),
    node("p", "A date or venue can remain open. Changes to shared terms require fresh consent.", "small muted"),
  ], origin, "Save opportunity");
  bindCanvasSave(editor, (values, latest) => saveCanvas("/api/opportunity", {
    ...values, revision: latest?.revision ?? opportunity?.revision ?? null,
  }, "Opportunity saved.", "canvas-v3-title"), async () => {
    const { opportunity: record } = await request("/api/opportunity");
    return record && { record, facts: [["Title", record.title], ["Purpose", record.purpose]] };
  });
}

function editCanvasNotes(origin) {
  const opportunity = canvasState.opportunity;
  const editor = openCanvasForm("Private planning notes", [
    node("p", "Only the creator can see these notes.", "small muted"),
    canvasField("Planning notes", "private_notes", opportunity.private_notes, { multiline: true, required: false }),
  ], origin, "Save notes");
  bindCanvasSave(editor, (values, latest) => saveCanvas("/api/opportunity/notes", {
    ...values, revision: latest?.revision ?? opportunity.revision,
  }, "Private notes saved.", "canvas-v3-notes"), async () => {
    const { opportunity: record } = await request("/api/opportunity");
    return record && { record, facts: [["Private notes", record.private_notes || "No notes"]] };
  });
}

function editCanvasRequirement(origin, item, prefill) {
  const opportunity = canvasState.opportunity;
  const type = canvasField("Type", "type", item?.type || "contribution", {
    choices: [["contribution", "Person, skill or resource"], ["approval", "External approval"]],
  });
  const pathway = canvasField("Related approval pathway", "approval_path", item?.approval_path || "", {
    choices: [["", "No known pathway"], ["room", "Permission to use a room"]], required: false,
  });
  const syncType = () => { pathway.hidden = type.querySelector("select").value !== "approval"; };
  syncType();
  type.addEventListener("change", syncType);
  const contents = [
    canvasField("Requirement name", "label", item?.label ?? prefill?.label ?? ""),
    canvasField("What would satisfy this requirement?", "description", item?.description ?? prefill?.description ?? "", { multiline: true }),
    type, pathway,
  ];
  if (item) contents.push(canvasButton("Remove requirement", () => {
    const state = item.invitations.find(invitation => invitation.current)?.state;
    const warning = state === "pending" ? "The pending demo invitation will be cancelled." :
      state === "accepted" ? "The accepted agreement will remain in history. Coordinate any change separately." :
      "The requirement will leave the active counts.";
    openCanvasForm("Remove requirement?", [
      node("p", warning), node("p", item.label),
    ], origin, "Remove requirement", () => saveCanvas("/api/requirements/remove", {
      id: item.id, revision: item.revision,
    }, "Requirement removed. History preserved.", "canvas-v3-add"));
  }, "warn"));
  const caption = item ? "Edit requirement" : "Add requirement";
  const editor = openCanvasForm(caption, contents, origin, item ? "Save changes" : caption);
  bindCanvasSave(editor, (values, latest) => {
    const fields = { ...values, approval_path: values.type === "approval" ? values.approval_path || null : null };
    const payload = item ? { ...fields, id: item.id, revision: latest?.revision ?? item.revision } :
      { ...fields, opportunity_revision: latest?.revision ?? opportunity.revision };
    return saveCanvas(item ? "/api/requirements/edit" : "/api/requirements", payload,
      item ? "Requirement updated." : "Requirement added.", item ? "canvas-req-" + item.id : "canvas-v3-add",
      fields.type === "contribution" ? prefill?.pathwaySource : undefined);
  }, async () => {
    const result = await request("/api/opportunity");
    const record = item ? result.requirements.find(row => row.id === item.id) : result.opportunity;
    return record && { record, facts: item ?
      [["Requirement", record.label], ["What would satisfy it", record.description],
       ["Type", record.type], ["Approval pathway", record.approval_path || "None"]] :
      [["Title", record.title], ["Purpose", record.purpose]] };
  });
}

const canvasContributions = id => request("/api/canvas/contributions?requirement_id=" + encodeURIComponent(id));

async function showCanvasOffers(item, pathwaySource) {
  if (byId("canvas-v3").hidden || perspectiveRole !== "amina") return;
  const cardId = "canvas-req-" + item.id;
  const trigger = byId(cardId + "-discover");
  if (!trigger) {
    byId(cardId)?.focus();
    return;
  }
  const panel = byId(cardId + "-offers");
  if (!panel.hidden && !pathwaySource) {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    return;
  }
  await submit(trigger, async () => {
    const { contributions } = await canvasContributions(item.id);
    if (!trigger.isConnected || byId("canvas-v3").hidden || perspectiveRole !== "amina") return;
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const heading = node("h4", item.type === "approval" ? "Approval pathway" : "Relevant contributions");
    heading.tabIndex = -1;
    panel.replaceChildren(heading);
    if (item.type === "approval") {
      panel.append(node("p", "Only the relevant authority can approve this. This requirement remains outstanding."));
    } else {
      panel.append(node("p", "Published offers describe possible help. Availability is still unconfirmed.", "small muted"));
    }
    if (!contributions.length) panel.append(node("p", item.type === "approval" ?
      "No related approval pathway is available." : "No eligible contributions found. You can refine this requirement.", "small muted"));
    if (pathwaySource) {
      const preferred = contributions.findIndex(offer => offer.id === pathwaySource);
      if (preferred > 0) contributions.unshift(...contributions.splice(preferred, 1));
      if (preferred < 0 && contributions.length) {
        panel.append(node("p", "The offer from the approval pathway is currently unavailable for this requirement.", "small muted"));
      }
    }
    for (const offer of contributions) {
      const card = node("div", "", "card flow");
      const source = canvasButton("View source", () => submit(source, async () => {
        const latest = (await canvasContributions(item.id)).contributions.find(record => record.id === offer.id);
        if (!source.isConnected || byId("canvas-v3").hidden || dialog.open) return;
        if (!latest || latest.version !== offer.version) {
          panel.hidden = true;
          trigger.setAttribute("aria-expanded", "false");
          trigger.focus();
          throw new Error("The published contribution changed or is unavailable. Find contributions again.");
        }
        openDialog("Published contribution", [
          node("p", "Known · published evidence. Participation and availability are unconfirmed.", "status"),
          canvasFacts([["Published by", latest.publisher], ["Offer", latest.title],
            ["Description", latest.body], ["Version", String(latest.version)]]),
        ], source);
      }));
      card.append(node("h4", offer.title), node("p", offer.publisher, "small muted"), node("p", offer.body), source);
      if (offer.can_invite) {
        const review = canvasButton("Review invitation", () => editCanvasInvitation(item, offer, review), "primary");
        card.append(review);
      } else {
        const inquiry = canvasState.requirements.find(row => row.label === "Room inquiry" && row.type === "contribution");
        const add = canvasButton(inquiry ? "Go to room inquiry" : "Add room inquiry requirement", () => {
          if (inquiry) showCanvasOffers(inquiry, offer.id);
          else editCanvasRequirement(add, null, {
            label: "Room inquiry", description: "Ask about a suitable room and report the response.",
            pathwaySource: offer.id,
          });
        });
        card.append(node("p", "A room inquiry is separate from permission to use a room.", "small muted"), add);
      }
      panel.append(card);
    }
    heading.focus();
    if (pathwaySource) notice("Contribution search complete for " + item.label + ".");
  });
}

function editCanvasInvitation(item, offer, origin, terms = {}) {
  const offerSummary = canvasFacts([["Recipient", offer.publisher], ["Requirement", item.label], ["Published offer", offer.title]]);
  const recovery = node("div", "", "flow");
  openCanvasForm("Invitation terms", [
    offerSummary,
    canvasField("Requested work", "work", terms.work ?? item.description, { multiline: true }),
    canvasField("Timing or effort", "timing", terms.timing ?? "", { required: false }),
    canvasField("Timing status", "timing_status", terms.timing_status ?? "open", {
      choices: [["open", "Still to be agreed"], ["settled", "Specified or explicitly unnecessary"]],
    }),
    canvasField("Unresolved conditions", "conditions", terms.conditions ?? "", { multiline: true, required: false }),
    canvasCheck("This request covers the full requirement if all conditions are settled.", "covers_requirement", terms.covers_requirement),
    recovery,
  ], origin, "Continue to review", async values => {
    const fields = { ...values, covers_requirement: values.covers_requirement === "on" };
    let receipt;
    try {
      receipt = await request(canvasInvitations + "/review", {
        requirement_id: item.id, source_id: offer.id, source_version: offer.version, ...fields,
      });
    } catch (error) {
      if (error.status === 409) {
        const refresh = canvasButton("Check published offer", async () => {
          refresh.disabled = true;
          try {
            const latest = (await canvasContributions(item.id)).contributions.find(record => record.id === offer.id && record.can_invite);
            if (!refresh.isConnected) return;
            if (!latest) throw new Error("This offer is no longer eligible. Your invitation terms are still here.");
            offer = latest;
            recovery.replaceChildren(node("p", "Current published offer. Review it before continuing."),
              canvasFacts([["Offer", offer.title], ["Description", offer.body], ["Version", String(offer.version)]]));
            byId("canvas-dialog-error").textContent = "";
            byId("dialog-title").focus();
          } catch (failure) {
            if (refresh.isConnected) byId("canvas-dialog-error").textContent = failure.message;
          } finally {
            refresh.disabled = false;
          }
        });
        recovery.replaceChildren(refresh);
      }
      throw error;
    }
    const back = canvasButton("Back to invitation terms", () => editCanvasInvitation(item, offer, origin, fields));
    openCanvasForm("Review invitation", [
      node("p", "Only these terms will be shared. No real message will be sent.", "small muted"),
      canvasFacts([["Recipient", offer.publisher], ["Published offer", offer.title]]),
      canvasTerms(receipt.review.terms), back,
    ], origin, "Send demo invitation", async () => {
      renderV3(await request(canvasInvitations + "/send", receipt));
      closeCanvasForm("Demo invitation recorded.", "canvas-req-" + item.id);
    });
    byId("dialog-title").focus();
  });
}

function showCanvasInvitation(item, invitation, origin) {
  const actions = node("div", "", "actions");
  if (["pending", "accepted"].includes(invitation.state)) {
    const preview = canvasButton("Preview as " + canvasRecipient(invitation.recipient), () => {
      dialog.close();
      submit(origin, async () => {
        await selectDemoPerspective(invitation.recipient);
        openPage("activity");
      });
    });
    actions.append(preview);
  }
  if (invitation.state === "pending") {
    actions.append(canvasButton("Cancel invitation", () => openCanvasForm("Cancel invitation?", [
      node("p", "The requirement stays outstanding. The earlier request remains in history."),
    ], origin, "Cancel invitation", async () => {
      renderV3(await request(canvasInvitations + "/respond", {
        id: invitation.id, revision: invitation.revision, decision: "cancelled", note: "", allow_recontact: false,
      }));
      closeCanvasForm("Demo invitation cancelled.", "canvas-req-" + item.id);
    }), "warn"));
  }
  if (["accepted", "changes_requested"].includes(invitation.state)) {
    const revise = canvasButton("Revise invitation", async () => {
      revise.disabled = true;
      try {
        const { contributions } = await canvasContributions(item.id);
        if (!revise.isConnected || !dialog.open) return;
        const offer = contributions.find(source => source.id === invitation.recipient && source.can_invite);
        if (!offer) throw new Error("The published contribution is no longer eligible for another invitation.");
        editCanvasInvitation(item, offer, origin, invitation.terms);
      } catch (error) {
        if (revise.isConnected) actions.append(Object.assign(node("p", error.message), { role: "alert" }));
      } finally {
        revise.disabled = false;
      }
    }, "primary");
    actions.append(revise);
  }
  openDialog("Invitation details", [
    node("p", canvasRecipient(invitation.recipient) + " · " + canvasLabels[invitation.state], "status"),
    canvasTerms(invitation.terms),
    ...(invitation.note ? [node("p", "Requested change · " + invitation.note)] : []),
    canvasHistory([invitation]), actions,
  ], origin);
}

byId("canvas-v3-edit").addEventListener("click", event => editCanvasOpportunity(event.currentTarget));
byId("canvas-v3-add").addEventListener("click", event => editCanvasRequirement(event.currentTarget));
byId("canvas-v3-notes").addEventListener("click", event => editCanvasNotes(event.currentTarget));
byId("canvas-v3-retry").addEventListener("click", () => refreshV3("canvas-v3-title"));

setupParticipation();
initialWorkspace().then(result => {
  workspace = result;
  showPerspective(result.role);
  authorLoaded = result.role === "amina";
  renderWorkspace({ resetDraft: true, resetIntention: true });
}).catch(error => notice(error.message, true));
