# NeighborLoop

**Plan a campus activity, find the help it needs, and make clear what people have agreed to.**

Campus organizers often coordinate teaching, equipment, and venue requests across informal conversations. An offer to help can be mistaken for a commitment, and agreement to ask about a room can be mistaken for approval. NeighborLoop gives organizers a private Opportunity Canvas that tracks each requirement, its published evidence, invitation terms, and the decision that followed.

![Opportunity Canvas with a confirmed room inquiry, a conditional teaching commitment, and two outstanding requirements](docs/screenshots/opportunity-canvas.jpg)

## What you can try

1. Open **Opportunity Canvas** and create a beginner Python workshop with a title and purpose. The date and room can stay open.
2. Add **Python instructor** as a contribution requirement. Choose **Find contributions** and inspect Patrick’s published offer.
3. Review a teaching request and choose **Send demo invitation**. Preview Patrick’s fictional perspective and accept the terms. If timing or other conditions remain open, the Canvas shows a conditional commitment.
4. Add **Room permission** as an **External approval** and choose **Permission to use a room** as its pathway. Create a separate room inquiry. Daniel can agree to ask about a room while venue approval remains outstanding.

[Contribution discovery](docs/screenshots/contribution-discovery.jpg) · [Invitation review](docs/screenshots/invitation-review.jpg) · [Contributor decision](docs/screenshots/contributor-decision.jpg)

The current application also includes Campus Pulse for browsing fictional activities, private planning notes, saved requirement and decision history, and a separate workshop demo. The main Canvas works without API keys or AI. Screenshots show the integrated application with fictional data.

## Run locally

Requires **Python 3.10+**. From the repository directory:

```sh
python -B app.py
```

Open [NeighborLoop on localhost](http://127.0.0.1:8000/) and select **Opportunity Canvas**. The app binds to loopback and creates `neighborloop.sqlite3` on first run. Reopen the same URL with the same browser profile to recover your fictional workspace. Use `--db portfolio-demo.sqlite3` for a separate database, `--port 8001` if port 8000 is occupied, or `--demo-data` for an expanded fictional Campus Pulse.

On Windows, `Start-NeighborLoop.cmd` launches a separate workshop demo at port 59112 with a fixed suggestion. Use `Start-NeighborLoop.cmd --mode manual` for the manual version. Follow the [technical notes](docs/OPPORTUNITY_CANVAS_API.md#local-demo-and-validation) for test setup and optional workshop provider configuration.

## Architecture

```mermaid
flowchart LR
    UI["Browser · HTML, CSS, vanilla JavaScript"] -->|"Same-origin JSON"| API["Python standard-library HTTP server"]
    API --> RULES["Eligibility, reviewed terms and consent rules"]
    RULES --> DB[("SQLite · drafts, requirements, invitations, decisions")]
    API --> DB
```

| Path | Responsibility |
|---|---|
| `web/` | Campus Pulse, Canvas, dialogs, and fictional participant views |
| `app.py` | Loopback HTTP server, JSON routes, and workspace checks |
| `storage.py`, `seed*.sql` | SQLite schema, additive upgrades, transactions, and fictional fixtures |
| `canvas_requests.py`, `participation.py` | V3 discovery and consent rules, and the separate workshop participation flow |
| `demo.py`, `synthesis.py` | Workshop launcher and optional suggestion adapters |
| `tests/`, `docs/` | Regression tests and the [current architecture, API, and requirements](docs/OPPORTUNITY_CANVAS_API.md) |

## Tests

```sh
python -B -m unittest discover -s tests -v
```

For browser tests, use **Node.js 18+** and install the pinned Playwright test dependency and Chromium:

```sh
npm install --no-save --package-lock=false playwright@1.57.0
npx playwright install chromium
node --test tests/test_draft_browser.cjs
```

Latest local verification passed **37 Python tests** and **12 Chromium browser tests**. Coverage includes persistence, eligibility, stale edits, consent transitions, and keyboard and responsive workflows at desktop and mobile widths. Provider responses in regression tests are mocked.

## Development approach and limits

NeighborLoop began as a university HCI and human–AI interaction project. Its current approach combines small vertical slices, iterative prototyping, scenario walkthroughs, and regression tests. The interface makes evidence and status visible through the **Shape → Review → Decide** workflow. People decide when to send a request, whether to accept its terms, and when they have authority to grant approval. The server checks ownership, source versions, and consent before recording decisions. Creator notes stay outside recipient views.

The current build uses fictional identities, a small seeded set of contributions, and local demo invitations. Real accounts, live delivery, venue approvals, and public contribution requests are outside this build. Whether the tool saves coordinators time remains an open question. The next step is a moderated creator comparison with current coordination methods.

The portfolio edition includes the runnable app, synthetic fixtures, and product regression tests. Academic materials are held separately. Campus Pulse recap images in this edition are original people-free illustrations.
