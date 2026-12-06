"use strict";

let perspectiveToken = sessionStorage.getItem("neighborloop-perspective");
let perspectiveRole = "amina";
let authorLoaded = false;
let participationVersion = 0;
let canvasInboxVersion = 0;
let workshopInvitationCount = null;
let canvasInvitationCount = null;

const decisionLabels = {
  invited: "Invited",
  interested: "Interested · no commitment",
  changes_requested: "Changes requested",
  declined: "Declined",
  withdrawn: "Withdrawn",
  confirmed: "Commitment confirmed",
};
const decisionButtons = {
  interested: "Express interest",
  changes_requested: "Suggest changes",
  declined: "Decline invitation",
  withdraw: "Withdraw",
  opt_in: "Opt in to another invitation",
  revoke_opt_in: "Revoke opt-in",
};

function showPerspective(role) {
  perspectiveRole = role;
  workshopInvitationCount = canvasInvitationCount = null;
  renderInvitationEmpty();
  if (role !== "amina") clearCanvasView();
  byId("canvas-v3-inbox").replaceChildren();
  byId("canvas-v3-inbox").hidden = true;
  byId("demo-perspective").value = role;
  for (const element of document.querySelectorAll("[data-amina-only]")) {
    element.hidden = role !== "amina";
  }
}

function rememberPerspective(token) {
  perspectiveToken = token;
  if (token) sessionStorage.setItem("neighborloop-perspective", token);
  else sessionStorage.removeItem("neighborloop-perspective");
}

async function initialWorkspace() {
  try {
    return await request("/api/workspace");
  } catch (error) {
    if (error.status !== 403 || !perspectiveToken) throw error;
    rememberPerspective(null);
    return request("/api/workspace");
  }
}

function setupParticipation() {
  const selector = byId("demo-perspective");
  selector.addEventListener("change", () => submit(selector, async () => {
    try {
      await selectDemoPerspective(selector.value);
      await refreshCanvasInbox();
    } finally {
      selector.value = perspectiveRole;
      if (!byId("activity").hidden) byId("activity").querySelector("h1").focus();
    }
  }));
}

async function selectDemoPerspective(role) {
  const { token, participation } = await request("/api/participation/perspective", { role });
  rememberPerspective(token);
  showPerspective(participation.role);
  renderParticipation(participation);
  if (participation.role === "amina" && !authorLoaded) {
    workspace = await request("/api/workspace");
    renderWorkspace({ resetDraft: true, resetIntention: true });
    authorLoaded = true;
  }
}

async function refreshCanvasInbox() {
  const version = ++canvasInboxVersion;
  const token = perspectiveToken;
  if (!["patrick", "daniel"].includes(perspectiveRole)) return;
  canvasInvitationCount = null;
  renderInvitationEmpty();
  try {
    const data = await request(canvasInvitations);
    if (version === canvasInboxVersion && token === perspectiveToken && !byId("activity").hidden) {
      renderCanvasInbox(data.invitations);
    }
  } catch (error) {
    if (version === canvasInboxVersion && token === perspectiveToken && !byId("activity").hidden) notice(error.message, true);
  }
}

function renderCanvasInbox(invitations) {
  canvasInboxVersion++;
  canvasInvitationCount = invitations.length;
  renderInvitationEmpty();
  const list = byId("canvas-v3-inbox");
  list.replaceChildren();
  list.hidden = invitations.length === 0;
  if (list.hidden) return;
  list.append(node("h2", "Canvas invitations"));
  for (const invitation of [...invitations].reverse()) {
    const card = node("article", "", "card flow");
    card.id = "canvas-inv-" + invitation.id;
    card.tabIndex = -1;
    const label = invitation.current ? canvasLabels[invitation.state] : "Earlier invitation · " + canvasLabels[invitation.state];
    card.append(node("h3", invitation.terms.label), node("span", label, "status pending"), canvasTerms(invitation.terms));
    if (invitation.note) card.append(node("p", "Requested change · " + invitation.note));
    if (invitation.current && invitation.state === "pending") {
      const actions = node("div", "", "actions");
      for (const [decision, text] of [
        ["accepted", "Accept these terms"], ["declined", "Decline"], ["changes_requested", "Request changes"],
      ]) {
        const button = canvasButton(text, () => respondToCanvasInvitation(invitation, decision, text, button));
        actions.append(button);
      }
      card.append(actions);
    } else if (invitation.state === "accepted") {
      const withdraw = canvasButton("Withdraw commitment", () =>
        respondToCanvasInvitation(invitation, "withdrawn", "Withdraw commitment", withdraw));
      card.append(withdraw);
    }
    if (invitation.history.length > 1) card.append(canvasHistory([invitation]));
    list.append(card);
  }
}

function respondToCanvasInvitation(invitation, decision, title, origin) {
  const contents = [node("p", "This records a decision in the fictional workspace.", "small muted"), canvasTerms(invitation.terms)];
  if (decision === "changes_requested") {
    contents.push(canvasField("What would you like to change?", "note", "", { multiline: true, max: 400 }));
  }
  if (["declined", "withdrawn"].includes(decision)) {
    contents.push(canvasCheck("Allow another invitation from this creator.", "allow_recontact", false));
  }
  openCanvasForm(title, contents, origin, "Confirm decision", async values => {
    const data = await request(canvasInvitations + "/respond", {
      id: invitation.id, revision: invitation.revision, decision, note: values.note || "",
      allow_recontact: values.allow_recontact === "on",
    });
    renderCanvasInbox(data.invitations);
    closeCanvasForm("Decision saved.", "canvas-inv-" + invitation.id);
  });
}

async function refreshParticipation() {
  const version = ++participationVersion;
  const token = perspectiveToken;
  workshopInvitationCount = null;
  renderInvitationEmpty();
  try {
    const data = await request("/api/participation");
    if (version === participationVersion && token === perspectiveToken) renderParticipation(data);
  } catch (error) {
    if (version === participationVersion && token === perspectiveToken && !byId("activity").hidden) {
      notice(error.message, true);
    }
  }
}

function renderParticipation(data) {
  participationVersion++;
  workshopInvitationCount = data.entries.length;
  renderInvitationEmpty();
  byId("participation-state").textContent = data.has_draft
    ? "Review the saved proposal before requesting help. You can remain a learner."
    : "Save an opportunity draft and select eligible sources to request help.";
  const list = byId("participation-list");
  list.replaceChildren(...data.entries.map(entry => participationCard(data, entry)));
  if (data.role === "observer") list.append(node("p", "You can browse Campus Pulse without taking part.", "muted"));
}

function renderInvitationEmpty() {
  const recipient = ["patrick", "daniel"].includes(perspectiveRole);
  byId("participation-empty").hidden = !(recipient && workshopInvitationCount === 0 && canvasInvitationCount === 0);
}

function participationCard(data, entry) {
  const invitation = entry.invitation;
  const card = node("article", "", "card flow");
  const heading = node("h2", entry.name);
  heading.tabIndex = -1;
  heading.id = "participation-" + entry.recipient;
  const status = invitation ? decisionLabels[invitation.status] : "No invitation yet";
  const label = invitation && !invitation.current ? "Earlier invitation · " + status : status;
  card.append(heading, node("p", label, "status pending"), node("p", entry.request));
  if (invitation) {
    if (!invitation.current) {
      card.append(node("p", "The saved proposal or its evidence changed. An earlier decision does not apply to the current draft.", "muted"));
    } else if (invitation.status === "confirmed") {
      card.append(node("p", entry.commitment));
    }
    if (invitation.note) card.append(node("p", "Requested change · " + invitation.note));
    if (invitation.reinvite_opt_in) card.append(node("p", "The recipient opted in to another invitation.", "small muted"));

    const terms = participationButton("View invitation terms");
    terms.addEventListener("click", () => openDialog("Invitation terms", planTerms(invitation), terms));
    card.append(terms);
  }
  if (data.role === "amina") {
    if (invitation && ["declined", "withdrawn"].includes(invitation.status) && !invitation.reinvite_opt_in) {
      card.append(node("p", "Only the recipient can opt in to another invitation.", "small muted"));
    }
    if (data.has_draft && !entry.has_source) {
      card.append(node("p", "An eligible supporting contribution must be selected in the saved draft.", "small muted"));
    } else if (entry.can_invite) {
      const invite = participationButton("Invite " + entry.name);
      invite.addEventListener("click", () => openDialog("Invite " + entry.name + "?", [
        node("p", entry.request), ...planTerms(data.terms),
      ], invite, { label: "Request participation", action: () => changeParticipation(invite, entry, "invite", {
        recipient: entry.recipient, draft_revision: data.draft_revision, previous_revision: invitation?.revision ?? null,
      }, "Invitation recorded in this demo.") }));
      card.append(invite);
    }
  } else {
    const actions = node("div", "", "actions");
    for (const action of entry.actions) actions.append(decisionButton(entry, action));
    if (entry.actions.length) card.append(actions);
  }
  return card;
}

function participationButton(text) {
  const button = node("button", text);
  button.type = "button";
  return button;
}

function planTerms(plan) {
  return [node("p", "Purpose · " + plan.purpose), node("p", "First trial · " + plan.first_trial)];
}

function decisionButton(entry, action) {
  const label = action === "confirmed"
    ? (entry.recipient === "patrick" ? "Confirm teaching involvement" : "Confirm willingness to request a room")
    : decisionButtons[action];
  const button = participationButton(label);
  button.addEventListener("click", () => {
    const contents = action === "confirmed"
      ? [node("p", entry.commitment), ...planTerms(entry.invitation)]
      : [node("p", "This records your decision for this local demo invitation.")];
    let note;
    if (action === "changes_requested") {
      const prompt = node("label", "What would you like to change?");
      prompt.htmlFor = "change-note";
      note = node("textarea");
      note.id = "change-note";
      note.setAttribute("form", "dialog-actions");
      note.maxLength = 400;
      note.required = true;
      contents.push(prompt, note);
    }
    openDialog(label + "?", contents, button, { label, action: () => changeParticipation(button, entry, "respond", {
      invitation_id: entry.invitation.id, revision: entry.invitation.revision,
      decision: action, note: note?.value ?? "",
    }, "Your decision was saved.") });
  });
  return button;
}

function changeParticipation(button, entry, action, payload, feedback) {
  submit(button, async () => {
    try {
      const data = await request("/api/participation/" + action, payload);
      renderParticipation(data);
      notice(feedback);
    } catch (error) {
      if (error.status === 409 || error.status === 422) await refreshParticipation();
      throw error;
    } finally {
      if (!byId("activity").hidden) byId("participation-" + entry.recipient)?.focus();
    }
  });
}
