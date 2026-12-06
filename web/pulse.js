"use strict";

const pulsePhotoLimit = 3;
const pulsePhotoTypes = ["image/jpeg", "image/png", "image/webp"];
const pulseExamples = {
  "python-circle": {
    vibes: 14,
    comments: [
      { author: "Mei", text: "Can I come if I have never written Python before?" },
      { author: "Jia", text: "Yes, I started here last term. The first example is very approachable." },
      { author: "Patrick", text: "Bring a laptop if you have one. Coming on your own is fine." },
    ],
  },
  "demo-lawn-walk": {
    vibes: 9,
    photos: [
      { src: "/memories/photo-walk-group.jpg", alt: "Illustration of cameras and photos on a mint background", caption: "Comparing shots on the walk" },
      { src: "/memories/photo-walk-detail.jpg", alt: "Illustration of a camera beside steps and leaf shadows", caption: "Framing the light on the library steps" },
    ],
    comments: [
      { author: "Rina", text: "The library steps were a great spot for trying different angles." },
      { author: "Mateo", text: "I liked the tip about getting closer instead of zooming in." },
    ],
  },
  "demo-herb-recap": {
    photos: [
      { src: "/memories/herb-bed-planting.jpg", alt: "Illustration of a basil seedling in a terracotta pot", caption: "Planting the first basil seedlings" },
      { src: "/memories/herb-bed-finished.jpg", alt: "Illustration of a watering can beside basil and mint", caption: "Tending the finished basil and mint bed" },
    ],
  },
};

function pulseState(id) {
  try {
    return JSON.parse(localStorage.getItem("neighborloop:pulse:" + id)) ?? {};
  } catch {
    return {};
  }
}

function savePulseState(id, state) {
  localStorage.setItem("neighborloop:pulse:" + id, JSON.stringify(state));
}

function pulseButton(label, action) {
  const button = node("button", label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function pulseToggle(id, key, off, on, onChange) {
  const button = pulseButton("", () => {
    const state = pulseState(id);
    const active = !state[key];
    try {
      savePulseState(id, { ...state, [key]: active });
    } catch {
      notice("This browser could not save your Campus Pulse action.", true);
      return;
    }
    update(active);
    onChange?.(active);
  });
  function update(active) {
    button.textContent = active ? on : off;
    button.setAttribute("aria-pressed", String(active));
  }
  update(Boolean(pulseState(id)[key]));
  return button;
}

function pulseComments(activity) {
  const examples = pulseExamples[activity.id]?.comments ?? [];
  const comments = () => [...examples, ...(pulseState(activity.id).comments ?? [])];
  const label = () => "Comment " + comments().length;
  const button = pulseButton(label(), () => {
    const list = node("ul", "", "pulse-comments");
    const form = node("form", "", "flow pulse-editor");
    const text = node("textarea");
    text.id = "pulse-comment-text";
    text.rows = 3;
    text.maxLength = 400;
    text.required = true;
    const field = node("label", "Your comment");
    field.htmlFor = text.id;
    const feedback = node("p", "", "small muted");
    feedback.setAttribute("role", "status");
    form.append(field, text, node("button", "Post comment", "primary"), feedback);

    function renderComments() {
      const entries = comments();
      list.replaceChildren(...entries.map(entry => {
        const item = node("li");
        item.append(node("strong", entry.author), node("p", entry.text));
        return item;
      }));
      if (!entries.length) list.append(node("li", "No comments yet.", "muted"));
      button.textContent = label();
    }

    form.addEventListener("submit", event => {
      event.preventDefault();
      const comment = text.value.trim();
      if (!comment) {
        feedback.textContent = "Write a comment before posting.";
        text.focus();
        return;
      }
      const state = pulseState(activity.id);
      try {
        savePulseState(activity.id, { ...state, comments: [
          ...(state.comments ?? []), { author: "You", text: comment },
        ] });
        form.reset();
        renderComments();
        feedback.textContent = "Comment saved.";
      } catch {
        feedback.textContent = "This browser could not save your comment.";
      }
      text.focus();
    });
    renderComments();
    openDialog("Comments · " + activity.title, [
      node("p", "Demo comments are saved in this browser.", "small muted"), list, form,
    ], button);
  });
  return button;
}

async function preparePulsePhoto(file, maxEdge = 1000) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const canvas = node("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { id: crypto.randomUUID(), src: canvas.toDataURL("image/jpeg", 0.75) };
  } finally {
    image.close();
  }
}

function pulseMemoryPhotos(activity, card) {
  const gallery = node("div", "", "pulse-photos pulse-memory-gallery");
  const samples = pulseExamples[activity.id]?.photos ?? [];
  if (samples.length) card.append(node("p", "Sample photos from the fictional recap", "small muted"));
  card.append(gallery);
  function renderPhotos(container, onRemove) {
    const localPhotos = pulseState(activity.id).photos ?? [];
    const visibleSamples = onRemove ? [] : samples;
    const photos = [...visibleSamples, ...localPhotos];
    container.replaceChildren(...photos.map((photo, index) => {
      const figure = node("figure");
      const image = node("img");
      const localNumber = index + 1 - visibleSamples.length;
      image.src = photo.src;
      image.alt = photo.alt ?? activity.title + " photo " + localNumber;
      image.loading = "lazy";
      figure.append(image);
      if (photo.caption) figure.append(node("figcaption", photo.caption, "small muted"));
      if (onRemove) figure.append(pulseButton("Remove photo " + localNumber, () => onRemove(photo.id)));
      return figure;
    }));
    container.hidden = photos.length === 0;
  }
  renderPhotos(gallery);
  const button = pulseButton("Add photos", () => {
    const form = node("form", "", "flow pulse-editor");
    const previews = node("div", "", "pulse-photos");
    const input = node("input");
    input.id = "pulse-memory-files";
    input.type = "file";
    input.accept = pulsePhotoTypes.join(",");
    input.multiple = true;
    input.required = true;
    const label = node("label", "Choose photos");
    label.htmlFor = input.id;
    const add = node("button", "Add to memory", "primary");
    const feedback = node("p", "", "small muted");
    feedback.setAttribute("role", "status");
    form.append(label, input, add, feedback);

    function refreshPhotos() {
      renderPhotos(previews, id => {
        const state = pulseState(activity.id);
        try {
          savePulseState(activity.id, { ...state, photos: (state.photos ?? []).filter(photo => photo.id !== id) });
          refreshPhotos();
          add.focus();
          feedback.textContent = "Photo removed.";
        } catch {
          feedback.textContent = "This browser could not remove the photo.";
        }
      });
      renderPhotos(gallery);
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const files = [...input.files];
      if (files.some(file => !pulsePhotoTypes.includes(file.type) || file.size > 10 * 1024 * 1024)) {
        feedback.textContent = "Choose JPG, PNG, or WebP photos up to 10 MB each.";
        return;
      }
      if (files.length + (pulseState(activity.id).photos?.length ?? 0) > pulsePhotoLimit) {
        feedback.textContent = "Each memory can hold up to three photos.";
        return;
      }
      add.disabled = true;
      try {
        const prepared = await Promise.all(files.map(file => preparePulsePhoto(file)));
        if (!form.isConnected || !dialog.open) return;
        const state = pulseState(activity.id);
        const photos = [...(state.photos ?? []), ...prepared];
        if (photos.length > pulsePhotoLimit) {
          feedback.textContent = "Each memory can hold up to three photos.";
          return;
        }
        savePulseState(activity.id, { ...state, photos });
        form.reset();
        refreshPhotos();
        feedback.textContent = "Photos added to your memory.";
        input.focus();
      } catch {
        feedback.textContent = "The photos could not be opened or saved in this browser.";
      } finally {
        add.disabled = false;
      }
    });
    refreshPhotos();
    openDialog("Photos · " + activity.title, [
      node("p", "Add up to three of your own photos. They stay in this browser.", "small muted"), previews, form,
    ], button);
  });
  return button;
}

function appendPulseActions(card, activity, details) {
  const actions = node("div", "", "actions pulse-card-actions");
  const vibes = pulseExamples[activity.id]?.vibes ?? 0;
  actions.append(pulseToggle(activity.id, "vibe", "♡ Vibe " + vibes, "♥ Vibe " + (vibes + 1)),
    pulseComments(activity));
  const joinStatus = node("p", "", "small muted pulse-join-status");
  if (!activity.kind) {
    const joinedMessage = "Joined for this demo. View details for the time and location.";
    joinStatus.setAttribute("role", "status");
    if (pulseState(activity.id).joined) joinStatus.textContent = joinedMessage;
    actions.append(pulseToggle(activity.id, "joined", "Join", "Joined", joined => {
      joinStatus.textContent = joined ? joinedMessage : "You’ve left this activity in the demo.";
    }));
  }
  if (activity.kind === "recent") actions.append(pulseMemoryPhotos(activity, card));
  details.classList.add("pulse-details");
  actions.append(details, pulseToggle(activity.id, "saved", "Save", "Saved"));
  card.append(actions);
  if (!activity.kind) card.append(joinStatus);
}
