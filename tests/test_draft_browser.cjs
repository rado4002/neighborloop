const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, rmdir } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { expect } = require("playwright/test");

async function withWorkspace(run, viewport, { mocked = false, demoData = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "neighborloop-draft-test-"));
  const database = join(directory, "test.sqlite3");
  const fixture = [
    "import json, os, sys",
    "from unittest.mock import patch",
    "from app import create_server",
    "from synthesis import configured_provider",
    "candidate = dict(status='draft', plan='intro', source_ids=['patrick','daniel'], assumptions=['pilot'], unresolved=['equipment'])",
    "body = dict(choices=[dict(finish_reason='stop', message=dict(content=json.dumps(candidate)))])",
    "settings = dict(NEIGHBORLOOP_AI_ENABLED='1', NEIGHBORLOOP_AI_PROVIDER='deepseek', DEEPSEEK_API_KEY='fixture-only')",
    "with patch.dict(os.environ, settings, clear=True), patch('synthesis.HTTPSConnection') as https:",
    "    response = https.return_value.getresponse.return_value",
    "    response.status = 200",
    "    response.read.return_value = json.dumps(body).encode()",
    "    with create_server(sys.argv[1], 0, provider=configured_provider()) as server:",
    "        print(f'http://127.0.0.1:{server.server_port}', flush=True)",
    "        server.serve_forever()",
  ].join("\n");
  function launch(port) {
    const args = mocked ? ["-B", "-c", fixture, database] : ["-B", "app.py", "--port", port, "--db", database];
    if (demoData) args.push("--demo-data");
    const server = spawn("python", args, {
      cwd: join(__dirname, ".."),
      env: { ...process.env, NEIGHBORLOOP_AI_ENABLED: "0" },
    });
    return { server, exited: once(server, "exit") };
  }
  async function stop(process) {
    if (process.server.exitCode === null && process.server.signalCode === null) process.server.kill();
    await process.exited;
  }
  let running = launch("0");
  let browser;
  try {
    const url = await serverAddress(running.server.stdout);
    browser = await chromium.launch({ executablePath: process.env.NEIGHBORLOOP_BROWSER });
    const context = await browser.newContext({ viewport });
    const errors = [];
    const external = [];
    context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
    await context.route("**/*", route => {
      if (route.request().url().startsWith(url + "/")) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await run(context, url, async () => {
      assert.equal(mocked, false);
      await stop(running);
      running = launch(new URL(url).port);
      assert.equal(await serverAddress(running.server.stdout), url);
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  } finally {
    if (browser) await browser.close();
    await stop(running);
    await rm(database, { force: true });
    await rmdir(directory);
  }
}

test("Campus Pulse combines categories and search on mobile", () =>
  withWorkspace(async (context, url) => {
    const page = await context.newPage();
    await page.goto(url);
    const feed = page.locator("#feed");
    const cards = feed.getByRole("article");
    const filter = name => page.getByRole("button", { name, exact: true });
    const search = page.getByRole("searchbox", { name: "Search Campus Pulse" });
    await expect(cards).toHaveCount(16);
    await expect(filter("Everything")).toHaveAttribute("aria-pressed", "true");
    await filter("Happening soon").press("Enter");
    await expect(cards).toHaveCount(12);
    await search.fill("CAFE SOFIA");
    await expect(cards).toHaveCount(1);
    await expect(feed.getByRole("heading", { name: "Language Exchange Café" })).toBeVisible();
    await filter("Ideas looking for people").press("Enter");
    await expect(filter("Happening soon")).toHaveAttribute("aria-pressed", "false");
    await expect(filter("Ideas looking for people")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("No posts match your search in this filter.")).toBeVisible();
    await search.clear();
    await expect(cards).toHaveCount(2);
    const idea = feed.getByRole("button", { name: "View details for Start a Repair Café" });
    await idea.press("Enter");
    await expect(page.getByRole("dialog").getByText("Idea looking for people", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(idea).toBeFocused();
    await filter("Memories").press("Enter");
    await expect(cards).toHaveCount(2);
    await expect(feed.getByText("Memory", { exact: true })).toHaveCount(2);
    const samplePhotos = feed.getByRole("img");
    await expect(samplePhotos).toHaveCount(4);
    for (const photo of await samplePhotos.all()) {
      await photo.scrollIntoViewIfNeeded();
      await expect.poll(() => photo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    }
    await filter("Everything").press("Enter");
    await expect(cards).toHaveCount(16);
    const activity = cards.filter({ has: page.getByRole("heading", { name: "Python Study Circle", exact: true }) });
    await activity.getByRole("button", { name: "Join", exact: true }).click();
    await expect(activity.getByRole("status")).toHaveText("Joined for this demo. View details for the time and location.");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }, { width: 390, height: 840 }, { demoData: true }));

test("Campus Pulse actions and memory photos persist in the browser", () =>
  withWorkspace(async (context, url) => {
    const page = await context.newPage();
    await page.goto(url);
    const feed = page.locator("#feed");
    const card = name => feed.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
    const activity = card("Python Study Circle");
    const memory = card("Library Lawn Photo Walk");
    const dialog = page.getByRole("dialog");
    const joinStatus = activity.getByRole("status");
    const joinedMessage = "Joined for this demo. View details for the time and location.";
    await expect(joinStatus).toHaveText("");
    await activity.getByRole("button", { name: /Vibe 14/ }).press("Enter");
    await activity.getByRole("button", { name: "Join", exact: true }).press("Enter");
    await expect(activity.getByRole("button", { name: "Joined", exact: true })).toBeFocused();
    await expect(joinStatus).toHaveText(joinedMessage);
    await activity.getByRole("button", { name: "View details for Python Study Circle" }).press("Enter");
    await expect(dialog.getByText("Thursday, 18:00 · Campus learning room")).toBeVisible();
    await page.keyboard.press("Escape");
    await activity.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await activity.getByRole("button", { name: "Comment 3", exact: true }).press("Enter");
    await dialog.getByLabel("Your comment").fill("I would like to try the first exercise.");
    await dialog.getByRole("button", { name: "Post comment" }).click();
    await expect(dialog.getByText("I would like to try the first exercise.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(activity.getByRole("button", { name: "Comment 4" })).toBeFocused();
    await page.getByRole("button", { name: "Memories", exact: true }).press("Enter");
    await expect(memory.getByRole("button", { name: "Join", exact: true })).toHaveCount(0);
    await memory.getByRole("button", { name: "Add photos" }).press("Enter");
    const files = dialog.getByLabel("Choose photos");
    await files.setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Not a photo") });
    await dialog.getByRole("button", { name: "Add to memory" }).click();
    await expect(dialog.getByText("Choose JPG, PNG, or WebP photos up to 10 MB each.")).toBeVisible();
    const png = await page.evaluate(() => {
      const sample = document.createElement("canvas");
      sample.width = 1200;
      sample.height = 600;
      const drawing = sample.getContext("2d");
      drawing.fillStyle = "red";
      drawing.fillRect(0, 0, 600, 600);
      drawing.fillStyle = "blue";
      drawing.fillRect(600, 0, 600, 600);
      return sample.toDataURL("image/png").split(",")[1];
    });
    await files.setInputFiles({ name: "workshop.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await dialog.getByRole("button", { name: "Add to memory" }).click();
    await expect(dialog.getByText("Photos added to your memory.")).toBeVisible();
    await page.keyboard.press("Escape");
    const addedPhoto = memory.getByRole("img", { name: "Library Lawn Photo Walk photo 1" });
    await addedPhoto.scrollIntoViewIfNeeded();
    await expect.poll(() => addedPhoto.evaluate(image => [image.naturalWidth, image.naturalHeight])).toEqual([1000, 500]);
    const colors = await addedPhoto.evaluate(image => {
      const sample = document.createElement("canvas");
      sample.width = image.naturalWidth;
      sample.height = image.naturalHeight;
      const drawing = sample.getContext("2d");
      drawing.drawImage(image, 0, 0);
      const [red, , blue] = drawing.getImageData(250, 250, 1, 1).data;
      const [otherRed, , otherBlue] = drawing.getImageData(750, 250, 1, 1).data;
      return { red: red > 200 && blue < 40, blue: otherBlue > 200 && otherRed < 40 };
    });
    assert.deepEqual(colors, { red: true, blue: true });

    await page.reload();
    await expect(activity.getByRole("button", { name: /Vibe 15/ })).toHaveAttribute("aria-pressed", "true");
    await expect(activity.getByRole("button", { name: "Joined", exact: true })).toBeVisible();
    await expect(joinStatus).toHaveText(joinedMessage);
    await expect(activity.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
    await expect(activity.getByRole("button", { name: "Comment 4" })).toBeVisible();
    await addedPhoto.scrollIntoViewIfNeeded();
    await expect.poll(() => addedPhoto.evaluate(image => image.naturalWidth)).toBe(1000);
    await memory.getByRole("button", { name: "Add photos" }).press("Enter");
    await dialog.getByRole("button", { name: "Remove photo 1" }).click();
    await expect(dialog.getByText("Photo removed.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addedPhoto).toHaveCount(0);
    await expect(memory.getByRole("img")).toHaveCount(2);
    await activity.getByRole("button", { name: "Joined", exact: true }).press("Enter");
    await expect(activity.getByRole("button", { name: "Join", exact: true })).toBeVisible();
    await expect(joinStatus).toHaveText("You’ve left this activity in the demo.");
    await page.reload();
    await expect(activity.getByRole("button", { name: "Join", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(joinStatus).toHaveText("");
  }, { width: 1366, height: 900 }, { demoData: true }));

test("Canvas keeps its draft revision and local edits until an explicit reload", () =>
  withWorkspace(async (context, url) => {
    const older = await context.newPage();
    await older.goto(url);
    await expect(older.getByRole("heading", { name: "Python Study Circle" })).toBeVisible();
    await saveIdea(older);
    await canvas(older);
    await expect(older.getByText(/AI assistance is off/)).toBeVisible();
    await expect(older.getByRole("button", { name: "Suggest a workshop" })).toBeHidden();
    await older.getByLabel("Purpose", { exact: true }).fill("Learn Python together");
    await trial(older).fill("Original trial");
    await expect(badge(older)).toHaveText("Unsaved changes");
    await saveDraft(older);
    await expect(badge(older)).toHaveText("Saved draft · unconfirmed");

    const newer = await context.newPage();
    await newer.goto(url);
    await canvas(newer);
    await expect(trial(newer)).toHaveValue("Original trial");
    await trial(newer).fill("Second tab saved this trial");
    await newer.getByRole("checkbox", { name: "Club room requests" }).check();
    await saveDraft(newer);
    await expect(badge(newer)).toHaveText("Saved draft · unconfirmed");

    await trial(older).fill("Keep my unsaved local edits");
    await older.getByRole("checkbox", { name: "Beginner Python help" }).check();
    await saveIdea(older);
    await canvas(older);
    await expect(trial(older)).toHaveValue("Keep my unsaved local edits");
    await expect(badge(older)).toHaveText("Unsaved changes");
    const response = older.waitForResponse(item =>
      item.url().endsWith("/api/draft") && item.request().method() === "POST");
    await saveDraft(older);
    assert.equal((await response).status(), 409);

    const reload = older.getByRole("button", { name: "Reload latest draft" });
    await expect(reload).toBeFocused();
    await expect(older.getByText(/This draft changed in another tab/)).toBeVisible();
    await reload.press("Enter");
    await older.keyboard.press("Escape");
    await expect(reload).toBeFocused();
    await expect(trial(older)).toHaveValue("Keep my unsaved local edits");
    await expect(older.getByRole("checkbox", { name: "Beginner Python help" })).toBeChecked();
    await expect(badge(older)).toHaveText("Unsaved changes");
    await newer.reload();
    await canvas(newer);
    await expect(trial(newer)).toHaveValue("Second tab saved this trial");

    await reload.click();
    await older.getByRole("dialog").getByRole("button", { name: "Reload draft", exact: true }).click();
    await expect(older.getByRole("heading", { name: "Your proposal" })).toBeFocused();
    await expect(trial(older)).toHaveValue("Second tab saved this trial");
    await expect(older.getByRole("checkbox", { name: "Club room requests" })).toBeChecked();
    await expect(badge(older)).toHaveText("Saved draft · unconfirmed");
    await expect(reload).toBeHidden();

    await older.getByRole("checkbox", { name: "Club room requests" }).uncheck();
    await expect(badge(older)).toHaveText("Unsaved changes");
    await saveDraft(older);
    await expect(badge(older)).toHaveText("Saved draft · unconfirmed");
  }, { width: 390, height: 844 }));

for (const width of [1366, 390]) {
  test(`Mocked AI review preserves manual work at ${width}px`, () =>
    withWorkspace(async (context, url) => {
      const page = await context.newPage();
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "Python Study Circle" })).toBeVisible();
      await saveIdea(page);
      await canvas(page);
      const purpose = page.getByLabel("Purpose", { exact: true });
      await purpose.fill("My manual purpose");
      await trial(page).fill("My manual trial");
      const planning = page.getByLabel("Other open questions");
      const timeAndPlace = "Saturday at 2 pm suggested. Campus learning room approval pending.";
      await planning.fill(timeAndPlace);
      const photoInput = page.getByLabel("Add a photo (optional)");
      const photo = page.getByRole("img", { name: "Photo attached to this draft" });
      await photoInput.setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Not a photo") });
      await expect(page.getByText("Choose a JPG, PNG, or WebP photo up to 10 MB.")).toBeVisible();
      const png = await page.evaluate(() => document.createElement("canvas").toDataURL("image/png").split(",")[1]);
      await photoInput.setInputFiles({ name: "workshop.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
      await expect(badge(page)).toHaveText("Unsaved changes");
      await saveDraft(page);
      await expect(badge(page)).toHaveText("Saved draft · unconfirmed");

      const suggest = page.getByRole("button", { name: "Suggest a workshop" });
      await expect(page.getByText(/reviewed published evidence to DeepSeek/)).toBeVisible();
      const preview = page.locator("#ai-preview");
      const title = preview.getByRole("heading", { name: "Beginner Python workshop" });
      await suggest.press("Enter");
      await expect(title).toBeFocused();
      await expect(preview.getByText("Assumed · AI suggestion")).toBeVisible();
      await expect(preview.getByText("Known · published evidence")).toBeVisible();
      await expect(preview.getByText("Unconfirmed", { exact: true })).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const source = preview.getByRole("button", { name: "View source for Beginner Python help" });
      await source.press("Enter");
      await expect(page.getByRole("dialog").getByText("Published by Patrick")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(source).toBeFocused();
      await preview.getByRole("button", { name: "Reject suggestion" }).press("Enter");
      await expect(suggest).toBeFocused();
      await expect(preview).toBeHidden();
      await expect(purpose).toHaveValue("My manual purpose");
      await expect(badge(page)).toHaveText("Saved draft · unconfirmed");

      let release;
      const delayed = new Promise(resolve => { release = resolve; });
      await page.route("**/api/synthesis", async route => {
        await delayed;
        await route.continue();
      }, { times: 1 });
      await suggest.click();
      await expect(page.getByText("Looking for a possible workshop…")).toBeVisible();
      await purpose.fill("A new manual edit while waiting");
      release();
      await expect(page.getByText(/Your Canvas changed while AI was working/)).toBeVisible();
      await expect(preview).toBeHidden();
      await expect(purpose).toHaveValue("A new manual edit while waiting");

      await suggest.click();
      await expect(title).toBeVisible();
      await preview.getByRole("button", { name: "Edit suggestion" }).press("Enter");
      const proposedPurpose = preview.getByLabel("Suggested purpose");
      await expect(proposedPurpose).toBeFocused();
      await proposedPurpose.fill("My correction to the candidate");
      await preview.getByLabel("Additional open questions").fill("Can learners bring a laptop?");
      const apply = preview.getByRole("button", { name: "Apply suggestion" });
      await apply.press("Enter");
      await expect(page.getByRole("button", { name: "Keep editing" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(apply).toBeFocused();
      await expect(purpose).toHaveValue("A new manual edit while waiting");
      await apply.press("Enter");
      await page.getByRole("button", { name: "Replace Canvas fields" }).press("Enter");
      await expect(page.locator("#ai-message")).toHaveText(/Suggestion applied/);
      await expect(page.getByRole("heading", { name: "Your proposal" })).toBeFocused();
      await expect(purpose).toHaveValue("My correction to the candidate");
      await expect(planning).toHaveValue(/bring a laptop/);
      await expect(planning).toHaveValue(/Saturday at 2 pm suggested/);
      await expect(photo).toBeVisible();
      await expect(badge(page)).toHaveText("Unsaved changes");

      const observer = await context.newPage();
      await observer.goto(url);
      await canvas(observer);
      await expect(observer.getByLabel("Purpose", { exact: true })).toHaveValue("My manual purpose");
      await saveDraft(page);
      await expect(badge(page)).toHaveText("Saved draft · unconfirmed");
      await observer.reload();
      await canvas(observer);
      await expect(observer.getByLabel("Purpose", { exact: true })).toHaveValue("My correction to the candidate");
      await expect(observer.getByLabel("Other open questions")).toHaveValue(/Campus learning room approval pending/);
      const restoredPhoto = observer.getByRole("img", { name: "Photo attached to this draft" });
      await expect(restoredPhoto).toBeVisible();
      await observer.getByRole("button", { name: "Remove photo" }).press("Enter");
      await expect(observer.getByLabel("Add a photo (optional)")).toBeFocused();
      await expect(restoredPhoto).toBeHidden();
      await saveDraft(observer);
      await expect(badge(observer)).toHaveText("Saved draft · unconfirmed");
      await observer.reload();
      await canvas(observer);
      await expect(restoredPhoto).toBeHidden();
    }, { width, height: 900 }, { mocked: true }));
}

for (const width of [1366, 390]) {
  test(`Integrated workshop from mocked DeepSeek to individual decisions at ${width}px`, () =>
    withWorkspace(async (context, url) => {
      const page = await context.newPage();
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "Python Study Circle" })).toBeVisible();
      await saveIdea(page);
      await canvas(page);
      const preview = page.locator("#ai-preview");
      await page.getByRole("button", { name: "Suggest a workshop" }).press("Enter");
      await expect(preview.getByRole("heading", { name: "Beginner Python workshop" })).toBeFocused();
      await preview.getByRole("button", { name: "Edit suggestion" }).press("Enter");
      await preview.getByLabel("Suggested first trial").fill("Try one 45-minute exercise");
      await preview.getByRole("button", { name: "Apply suggestion" }).press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: "Replace Canvas fields" }).press("Enter");
      await expect(badge(page)).toHaveText("Unsaved changes");
      await saveDraft(page);
      await expect(badge(page)).toHaveText("Saved draft · unconfirmed");
      await page.reload();
      await canvas(page);
      await expect(trial(page)).toHaveValue("Try one 45-minute exercise");
      await page.getByRole("button", { name: "Review invitations" }).press("Enter");
      const patrick = page.locator("article").filter({ has: page.getByRole("heading", { name: "Patrick" }) });
      const daniel = page.locator("article").filter({ has: page.getByRole("heading", { name: "Daniel" }) });
      const dialogue = page.getByRole("dialog");
      const invitePatrick = patrick.getByRole("button", { name: "Invite Patrick" });
      await expect(patrick.getByText("No invitation yet")).toBeVisible();
      await invitePatrick.press("Enter");
      const request = dialogue.getByRole("button", { name: "Request participation" });
      await page.keyboard.press("Shift+Tab");
      await expect(request).toBeFocused();
      await expect(request).toHaveCSS("outline-style", "solid");
      await expect(dialogue.getByText("First trial · Try one 45-minute exercise")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(invitePatrick).toBeFocused();
      await expect(patrick.getByText("No invitation yet")).toBeVisible();
      await invitePatrick.press("Enter");
      await dialogue.getByRole("button", { name: "Request participation" }).press("Enter");
      await expect(patrick.getByRole("heading")).toBeFocused();
      await expect(daniel.getByText("No invitation yet")).toBeVisible();
      await daniel.getByRole("button", { name: "Invite Daniel" }).press("Enter");
      await dialogue.getByRole("button", { name: "Request participation" }).press("Enter");
      await expect(daniel.getByText("Invited", { exact: true })).toBeVisible();

      const perspective = page.getByLabel("Demo perspective");
      await perspective.selectOption("patrick");
      await expect(patrick.getByRole("button", { name: "Express interest" })).toBeVisible();
      await expect(daniel).toBeHidden();
      await recordDecision(patrick, dialogue, "Express interest");
      await expect(patrick.getByText("Interested · no commitment")).toBeVisible();
      await recordDecision(patrick, dialogue, "Decline invitation");
      await expect(patrick.getByText("Declined", { exact: true })).toBeVisible();
      await perspective.selectOption("amina");
      await expect(patrick.getByText("Only the recipient can opt in to another invitation.")).toBeVisible();
      await expect(invitePatrick).toBeHidden();

      await perspective.selectOption("daniel");
      await daniel.getByRole("button", { name: "Suggest changes" }).press("Enter");
      await dialogue.getByLabel("What would you like to change?").fill("Try a smaller room.");
      await dialogue.getByRole("button", { name: "Suggest changes", exact: true }).press("Enter");
      await expect(daniel.getByText("Requested change · Try a smaller room.")).toBeVisible();
      await recordDecision(daniel, dialogue, "Express interest");
      await expect(daniel.getByText("Interested · no commitment")).toBeVisible();
      await recordDecision(daniel, dialogue, "Confirm willingness to request a room");
      await expect(daniel.getByText("Commitment confirmed")).toBeVisible();
      await expect(daniel.getByText(/Venue approval is still unconfirmed/)).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await page.reload();
      await page.getByRole("navigation").getByRole("button", { name: "Participation & Activity" }).click();
      await expect(daniel.getByText("Commitment confirmed")).toBeVisible();
      await expect(patrick).toBeHidden();
      await perspective.selectOption("amina");
      await expect(patrick.getByText("Declined", { exact: true })).toBeVisible();
      await expect(invitePatrick).toBeHidden();
      await expect(daniel.getByText(/Venue approval is still unconfirmed/)).toBeVisible();
      await canvas(page);
      await expect(badge(page)).toHaveText("Saved draft · unconfirmed");
      await expect(page.locator("#python-unknowns")).toContainText("Timing, room approval, and a willing organizer are still open.");
      await page.getByRole("navigation").getByRole("button", { name: "Participation & Activity" }).click();
      await perspective.selectOption("observer");
      await expect(page.getByText("You can browse Campus Pulse without taking part.")).toBeVisible();
      await page.getByRole("navigation").getByRole("button", { name: "Campus Pulse" }).click();
      await expect(page.getByRole("heading", { name: "Python Study Circle" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Beginner Python workshop" })).toBeHidden();
    }, { width, height: 900 }, { mocked: true }));
}

async function recordDecision(card, dialogue, name) {
  await card.getByRole("button", { name, exact: true }).press("Enter");
  await dialogue.getByRole("button", { name, exact: true }).press("Enter");
}

async function serverAddress(stdout) {
  let output = "";
  for await (const chunk of stdout) {
    output += chunk;
    const address = output.match(/http:\/\/127\.0\.0\.1:\d+\r?\n/);
    if (address) return address[0].trim();
  }
  throw new Error("NeighborLoop did not start.");
}

for (const width of [1366, 390]) {
  test(`Canvas V3 creator and contributor journeys at ${width}px`, () =>
    withWorkspace(async (context, url, restart) => {
      const page = await context.newPage();
      await page.goto(url);
      const openV3 = () => page.getByRole("navigation").getByRole("button", { name: "Opportunity Canvas" }).click();
      await openV3();
      const modal = page.getByRole("dialog");
      const create = page.getByRole("button", { name: "Create opportunity" });
      await create.press("Enter");
      await expect(modal.getByLabel("Title")).toBeFocused();
      await modal.getByLabel("Title").fill("Weekend workshop");
      await modal.getByLabel("Purpose").fill("Help students practice together");
      await modal.getByRole("button", { name: "Save opportunity" }).press("Enter");
      await expect(page.getByRole("heading", { name: "Weekend workshop" })).toBeFocused();

      const add = async (label, description, approval = false) => {
        await page.getByRole("button", { name: "Add requirement", exact: true }).press("Enter");
        await modal.getByLabel("Requirement name").fill(label);
        await modal.getByLabel("What would satisfy this requirement?").fill(description);
        if (approval) {
          await modal.getByLabel("Type", { exact: true }).selectOption("approval");
          await modal.getByLabel("Related approval pathway").selectOption("room");
        }
        await modal.getByRole("button", { name: "Add requirement", exact: true }).press("Enter");
        await expect(page.getByRole("article", { name: label })).toBeVisible();
      };
      await add("Python instructor", "Teach beginners for one hour");
      await add("Room permission", "Receive permission from the venue authority", true);
      const needsBox = await page.getByRole("heading", { name: "What do you need?" }).boundingBox();
      const overviewBox = await page.getByRole("complementary", { name: "Opportunity overview" }).boundingBox();
      if (width === 390) {
        assert.ok(overviewBox.y > needsBox.y);
        await expect(page.getByText("0 confirmed · 2 outstanding")).toBeVisible();
      } else {
        assert.ok(overviewBox.x > needsBox.x);
        assert.ok(Math.abs(overviewBox.y - needsBox.y) < 20);
      }
      const instructor = () => page.getByRole("article", { name: "Python instructor" });
      const room = () => page.getByRole("article", { name: "Room permission" });
      await instructor().getByRole("button", { name: "Find contributions" }).press("Enter");
      await expect(instructor().getByRole("heading", { name: "Relevant contributions" })).toBeFocused();
      await instructor().getByRole("button", { name: "View source" }).press("Enter");
      await expect(modal.getByText("Known · published evidence.", { exact: false })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(instructor().getByRole("button", { name: "View source" })).toBeFocused();

      await instructor().getByRole("button", { name: "Review invitation" }).press("Enter");
      await modal.getByLabel("Unresolved conditions").fill("Confirm computer access");
      await modal.getByLabel("This request covers").check();
      await modal.getByRole("button", { name: "Continue to review" }).press("Enter");
      await expect(modal.getByRole("heading", { name: "Review invitation" })).toBeFocused();
      await modal.getByRole("button", { name: "Back to invitation terms" }).press("Enter");
      await expect(modal.getByLabel("Unresolved conditions")).toHaveValue("Confirm computer access");
      await modal.getByRole("button", { name: "Continue to review" }).press("Enter");
      await modal.getByRole("button", { name: "Send demo invitation" }).press("Enter");
      await expect(instructor().getByText("Awaiting reply", { exact: true })).toBeVisible();
      await expect(instructor()).toBeFocused();

      const saveNotes = async text => {
        await page.getByRole("button", { name: "Edit private notes" }).press("Enter");
        await modal.getByLabel("Planning notes").fill(text);
        await modal.getByRole("button", { name: "Save notes" }).press("Enter");
        await expect(page.getByRole("status").filter({ hasText: "Private notes saved." })).toBeVisible();
      };
      await saveNotes("Creator-only planning marker");
      const preview = async () => {
        await instructor().getByRole("button", { name: "View invitation" }).press("Enter");
        await modal.getByRole("button", { name: "Preview as Patrick" }).press("Enter");
        await expect(page.getByRole("heading", { name: "Canvas invitations" })).toBeVisible();
        await expect(page.getByText("Creator-only planning marker", { exact: true })).toHaveCount(0);
      };
      const decide = async label => {
        const current = page.getByRole("region", { name: "Canvas invitations" })
          .getByRole("article").filter({ has: page.getByRole("button", { name: label, exact: true }) });
        await current.getByRole("button", { name: label, exact: true }).press("Enter");
        await modal.getByRole("button", { name: "Confirm decision" }).press("Enter");
        await expect(page.getByRole("status").filter({ hasText: "Decision saved." })).toBeVisible();
      };
      const backToCreator = async () => {
        await page.getByLabel("Demo perspective").selectOption("amina");
        await expect(page.getByRole("navigation").getByRole("button", { name: "Opportunity Canvas" })).toBeVisible();
        await openV3();
        await expect(instructor()).toBeVisible();
      };
      await preview();
      await decide("Accept these terms");
      await backToCreator();
      await expect(instructor().getByText("Conditional commitment", { exact: true })).toBeVisible();
      await expect(room().getByText("Approval needed", { exact: true })).toBeVisible();

      await instructor().getByRole("button", { name: "View invitation" }).press("Enter");
      await modal.getByRole("button", { name: "Revise invitation" }).press("Enter");
      await modal.getByLabel("Timing or effort").fill("Saturday from 10:00 to 11:00");
      await modal.getByLabel("Timing status").selectOption("settled");
      await modal.getByLabel("Unresolved conditions").fill("");
      await modal.getByRole("button", { name: "Continue to review" }).press("Enter");
      await modal.getByRole("button", { name: "Send demo invitation" }).press("Enter");
      await expect(instructor().getByText("Awaiting reply", { exact: true })).toBeVisible();
      await preview();
      await decide("Accept these terms");
      await backToCreator();
      await expect(instructor().getByText("Confirmed", { exact: true })).toBeVisible();
      await expect(page.getByText("1 of 2 requirements confirmed", { exact: true })).toBeVisible();
      await expect(room().getByText("Approval needed", { exact: true })).toBeVisible();
      await room().getByRole("button", { name: "Review approval pathway" }).press("Enter");
      await expect(room().getByText("A room inquiry is separate", { exact: false })).toBeVisible();
      await room().getByRole("button", { name: "Add room inquiry requirement" }).press("Enter");
      await modal.getByRole("button", { name: "Add requirement" }).press("Enter");
      const inquiry = page.getByRole("article", { name: "Room inquiry", exact: true });
      await expect(inquiry.getByRole("heading", { name: "Relevant contributions" })).toBeFocused();
      await expect(inquiry.getByText("Daniel", { exact: true })).toBeVisible();
      await expect(inquiry.getByRole("button", { name: "Find contributions" })).toHaveAttribute("aria-expanded", "true");
      await expect(room().getByText("Approval needed", { exact: true })).toBeVisible();
      await inquiry.getByRole("button", { name: "View source", exact: true }).press("Enter");
      await expect(modal.getByText("Known · published evidence.", { exact: false })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(inquiry.getByRole("button", { name: "View source", exact: true })).toBeFocused();

      // Another tab writes notes while this dialog is open. The UI preserves our input
      // and lets us compare the saved value before explicitly retrying.
      await page.getByRole("button", { name: "Edit private notes" }).press("Enter");
      await modal.getByLabel("Planning notes").fill("Keep my unsaved wording");
      const current = await (await context.request.get(url + "/api/opportunity")).json();
      assert.equal((await context.request.post(url + "/api/opportunity/notes", {
        headers: { Origin: url }, data: { private_notes: "Other tab’s notes", revision: current.opportunity.revision },
      })).status(), 200);
      await modal.getByRole("button", { name: "Save notes" }).press("Enter");
      await expect(modal.getByRole("alert")).toBeFocused();
      await expect(modal.getByLabel("Planning notes")).toHaveValue("Keep my unsaved wording");
      await modal.getByRole("button", { name: "Compare saved version" }).press("Enter");
      await expect(modal.getByText("Other tab’s notes")).toBeVisible();
      await modal.getByRole("button", { name: "Save notes" }).press("Enter");
      await expect(page.getByText("Keep my unsaved wording")).toBeVisible();
      await expect(instructor().getByText("Confirmed", { exact: true })).toBeVisible();

      await restart();
      await page.reload();
      await openV3();
      await expect(page.getByText("Keep my unsaved wording")).toBeVisible();
      await expect(instructor().getByText("Confirmed", { exact: true })).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await instructor().getByRole("button", { name: "Edit requirement" }).press("Enter");
      await modal.getByRole("button", { name: "Remove requirement" }).press("Enter");
      await expect(modal.getByText("The accepted agreement will remain in history.", { exact: false })).toBeVisible();
      await modal.getByRole("button", { name: "Remove requirement" }).press("Enter");
      await expect(instructor()).toHaveCount(0);
      await page.getByText("Removed requirements (1)", { exact: true }).press("Enter");
      await page.getByText("Invitation history (2)", { exact: true }).press("Enter");
      await expect(page.getByText("Patrick · Accepted", { exact: true })).toHaveCount(2);
      await expect(page.getByText("0 of 2 requirements confirmed", { exact: true })).toBeVisible();
    }, { width, height: 900 }));
}

test("Canvas V3 cancels reviews and records changes, decline, cancellation and withdrawal", () =>
  withWorkspace(async (context, url) => {
    const page = await context.newPage();
    await page.goto(url);
    const post = async (path, data) => {
      const result = await context.request.post(url + path, { headers: { Origin: url }, data });
      assert.equal(result.status(), 200);
      return result.json();
    };
    const initial = await post("/api/opportunity", { title: "Campus workshop", purpose: "Practice", revision: null });
    for (const [label, description, type, approval_path] of [
      ["Instructor", "Teach Python", "contribution", null],
      ["Room inquiry", "Ask about a room", "contribution", null],
      ["Room approval", "Obtain venue permission", "approval", "room"],
    ]) await post("/api/requirements", { label, description, type, approval_path, opportunity_revision: initial.opportunity.revision });
    const open = () => page.getByRole("navigation").getByRole("button", { name: "Opportunity Canvas" }).click();
    const card = name => page.getByRole("article", { name, exact: true });
    const modal = page.getByRole("dialog");
    const control = name => modal.getByRole("button", { name, exact: true });
    await open();
    await page.getByRole("button", { name: "Edit opportunity" }).click();
    await modal.getByLabel("Purpose").fill("Practice and learn together");
    await control("Save opportunity").click();
    await expect(page.getByText("Practice and learn together", { exact: true })).toBeVisible();
    await card("Instructor").getByRole("button", { name: "Edit requirement" }).click();
    await modal.getByLabel("What would satisfy this requirement?").fill("Teach Python with an exercise");
    await control("Save changes").click();
    await expect(card("Instructor").getByText("Teach Python with an exercise")).toBeVisible();

    const compose = async label => {
      await card(label).getByRole("button", { name: "Find contributions" }).click();
      await card(label).getByRole("button", { name: "Review invitation" }).click();
    };
    const completeTerms = async () => {
      await modal.getByLabel("Timing or effort").fill("One hour on Saturday");
      await modal.getByLabel("Timing status").selectOption("settled");
      await modal.getByLabel("This request covers").check();
      await control("Continue to review").click();
      await control("Send demo invitation").click();
      await expect(modal).toBeHidden();
    };
    const invitation = name => card(name).getByRole("button", { name: "View invitation", exact: true }).click();
    const preview = async (name, contributor) => {
      await invitation(name);
      await control("Preview as " + contributor).click();
      await expect(page.getByRole("heading", { name: "Canvas invitations" })).toBeVisible();
    };
    const respond = async (label, note) => {
      await page.getByRole("region", { name: "Canvas invitations" })
        .getByRole("button", { name: label, exact: true }).click();
      if (note) await modal.getByLabel("What would you like to change?").fill(note);
      await control("Confirm decision").click();
      await expect(page.getByRole("status").filter({ hasText: "Decision saved." })).toBeVisible();
      await page.getByLabel("Demo perspective").selectOption("amina");
      await open();
    };

    await compose("Instructor");
    await control("Continue to review").click();
    await control("Cancel").click();
    await expect(card("Instructor").getByText("Not secured", { exact: true })).toBeVisible();
    await card("Instructor").getByRole("button", { name: "Review invitation" }).click();
    await completeTerms();
    await preview("Instructor", "Patrick");
    await respond("Request changes", "Try a shorter exercise");
    await expect(card("Instructor").getByText("Changes requested", { exact: true })).toBeVisible();
    await invitation("Instructor");
    await expect(modal.getByText("Requested change · Try a shorter exercise")).toBeVisible();
    await control("Revise invitation").click();
    await completeTerms();
    await preview("Instructor", "Patrick");
    await respond("Decline");
    await expect(card("Instructor").getByText("Declined", { exact: true })).toBeVisible();
    await card("Instructor").getByRole("button", { name: "Find contributions" }).click();
    await expect(card("Instructor").getByText("No eligible contributions found.", { exact: false })).toBeVisible();

    await compose("Room inquiry");
    await completeTerms();
    await invitation("Room inquiry");
    await control("Cancel invitation").click();
    await expect(modal.getByRole("heading", { name: "Cancel invitation?" })).toBeVisible();
    await control("Cancel invitation").click();
    await expect(card("Room inquiry").getByText("Cancelled", { exact: true })).toBeVisible();
    await compose("Room inquiry");
    await completeTerms();
    await preview("Room inquiry", "Daniel");
    await respond("Accept these terms");
    await expect(card("Room inquiry").getByText("Confirmed", { exact: true })).toBeVisible();
    await expect(card("Room approval").getByText("Approval needed", { exact: true })).toBeVisible();
    await preview("Room inquiry", "Daniel");
    await respond("Withdraw commitment");
    await expect(card("Room inquiry").getByText("Withdrawn", { exact: true })).toBeVisible();
    await expect(card("Room approval").getByText("Approval needed", { exact: true })).toBeVisible();
  }, { width: 1366, height: 900 }));

test("Participant empty feedback reflects both invitation flows", () =>
  withWorkspace(async (context, url) => {
    const page = await context.newPage();
    await page.goto(url);
    const post = async (path, data) => {
      const response = await context.request.post(url + path, { headers: { Origin: url }, data });
      assert.equal(response.status(), 200);
      return response.json();
    };
    const base = await post("/api/opportunity", { title: "Workshop", purpose: "Practice Python", revision: null });
    const { draft } = await post("/api/draft", {
      purpose: "Practice Python", first_trial: "A short trial", unknowns: "Creator-only notes",
      sources: [{ id: "patrick", version: 1 }], revision: base.opportunity.revision,
    });
    const sendCanvas = async (source_id, label, description) => {
      const created = await post("/api/requirements", {
        label, description, type: "contribution", approval_path: null, opportunity_revision: draft.revision,
      });
      const receipt = await post("/api/canvas/invitations/review", {
        requirement_id: created.requirements.at(-1).id, source_id, source_version: 1,
        work: description, timing: "", timing_status: "open", conditions: "", covers_requirement: true,
      });
      await post("/api/canvas/invitations/send", receipt);
    };
    await sendCanvas("daniel", "Room inquiry", "Ask about a room");
    const perspective = page.getByLabel("Demo perspective");
    const empty = page.getByText("You have no invitations in this demo workspace.", { exact: true });
    const inbox = page.getByRole("region", { name: "Canvas invitations" });
    await page.getByRole("navigation").getByRole("button", { name: "Participation & Activity" }).click();
    await perspective.selectOption("daniel");
    await expect(inbox.getByRole("heading", { name: "Room inquiry" })).toBeVisible();
    await expect(empty).toBeHidden();
    await expect(page.getByText("Creator-only notes")).toHaveCount(0);

    await perspective.selectOption("patrick");
    await expect(empty).toBeVisible();
    await expect(page.getByText("You have no Canvas invitations", { exact: false })).toHaveCount(0);
    await post("/api/participation/invite", { recipient: "patrick", draft_revision: draft.revision, previous_revision: null });
    await perspective.selectOption("daniel");
    await perspective.selectOption("patrick");
    await expect(page.getByRole("button", { name: "Express interest" })).toBeVisible();
    await expect(empty).toBeHidden();
    await expect(inbox).toBeHidden();

    await sendCanvas("patrick", "Instructor", "Teach Python");
    await perspective.selectOption("daniel");
    await perspective.selectOption("patrick");
    await expect(inbox.getByRole("heading", { name: "Instructor" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Express interest" })).toBeVisible();
    await expect(empty).toBeHidden();
  }, { width: 1366, height: 900 }));

test("Room-pathway handoff checks eligibility again for the newly saved inquiry", () =>
  withWorkspace(async (context, url) => {
    const page = await context.newPage();
    await page.goto(url);
    const post = async (path, data, headers = {}) => {
      const response = await context.request.post(url + path, { headers: { Origin: url, ...headers }, data });
      assert.equal(response.status(), 200);
      return response.json();
    };
    const base = await post("/api/opportunity", { title: "Workshop", purpose: "Practice Python", revision: null });
    const { draft } = await post("/api/draft", {
      purpose: "Practice Python", first_trial: "A short trial", unknowns: "",
      sources: [{ id: "daniel", version: 1 }], revision: base.opportunity.revision,
    });
    await post("/api/requirements", {
      label: "Room permission", description: "Get approval", type: "approval",
      approval_path: "room", opportunity_revision: draft.revision,
    });
    const legacy = await post("/api/participation/invite", {
      recipient: "daniel", draft_revision: draft.revision, previous_revision: null,
    });
    const invitation = legacy.entries.find(entry => entry.recipient === "daniel").invitation;
    await page.getByRole("navigation").getByRole("button", { name: "Opportunity Canvas" }).click();
    const approval = page.getByRole("article", { name: "Room permission", exact: true });
    await approval.getByRole("button", { name: "Review approval pathway" }).press("Enter");
    await expect(approval.getByText("Daniel", { exact: true })).toBeVisible();
    await approval.getByRole("button", { name: "Add room inquiry requirement" }).press("Enter");
    const { token } = await post("/api/participation/perspective", { role: "daniel" });
    await post("/api/participation/respond", {
      invitation_id: invitation.id, revision: invitation.revision, decision: "declined", note: "",
    }, { "X-NeighborLoop-Perspective": token });

    const modal = page.getByRole("dialog");
    await modal.getByLabel("Requirement name").fill("Ask the club about space");
    await modal.getByRole("button", { name: "Add requirement", exact: true }).press("Enter");
    const inquiry = page.getByRole("article", { name: "Ask the club about space", exact: true });
    await expect(inquiry.getByRole("heading", { name: "Relevant contributions" })).toBeFocused();
    await expect(inquiry.getByText("No eligible contributions found.", { exact: false })).toBeVisible();
    await expect(inquiry.getByRole("button", { name: "Review invitation" })).toHaveCount(0);
    await expect(approval.getByText("Approval needed", { exact: true })).toBeVisible();
  }, { width: 390, height: 900 }));

async function saveIdea(page) {
  await page.getByRole("navigation").getByRole("button", { name: "Express an Idea" }).click();
  await page.getByRole("button", { name: /save and see/i }).click();
  await expect(page.getByRole("heading", { name: "See what already exists" })).toBeFocused();
}

async function canvas(page) {
  await page.getByRole("navigation").getByRole("button", { name: "Opportunity Canvas" }).click();
  await page.getByRole("button", { name: "Open workshop demo" }).click();
}

function trial(page) {
  return page.getByLabel("Proposed first trial");
}

function badge(page) {
  return page.locator("#draft-state");
}

async function saveDraft(page) {
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
}
