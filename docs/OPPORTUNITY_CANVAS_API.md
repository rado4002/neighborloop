# Opportunity Canvas V3 API

B1C-1 adds creator-only opportunity and requirement operations. B1C-2 adds requirement-specific discovery, reviewed demo invitations, decisions and derived status. B1C-3 uses these routes in Opportunity Canvas and Participation & Activity. The separate workshop demo continues to use the legacy routes. Both views share the same local fictional workspace.

## Architecture and persistence

- `web/app.js` renders Canvas state and submits user actions. `web/participation.js` presents the fictional recipient inbox. Both consume same-origin JSON and display server-derived requirement and invitation states.
- `app.py` serves assets and routes requests using the browser's workspace cookie and demo perspective. `canvas_requests.py` checks source visibility, publication status, revision, and recontact permission, then derives requirement status from the current eligible request and recorded decision. `participation.py` still supports the earlier workshop demo.
- `storage.py` initializes and upgrades SQLite using `PRAGMA user_version`. The workspace owns one draft and multiple requirements. V3 invitations belong to a requirement and retain a published source version and immutable reviewed terms. Decisions are recorded separately. Removed requirements retain their history outside active counts. The draft's private revision is separate from the revision for shared opportunity terms.
- Review issues a signed snapshot without writing an invitation. Send validates that snapshot and records a pending request inside a write transaction. Accepted terms confirm a requirement only when coverage, timing or effort, and conditions are settled. Revisions need a new decision. An inquiry commitment leaves authority with the venue approver.

## Requirements and current status

| Area | Expected behavior | Evidence |
|---|---|---|
| Formation | Save incomplete opportunities, edit requirements independently, inspect eligible contributions, and show empty results when nothing qualifies. | HTTP persistence and eligibility cases, desktop and mobile Canvas journeys |
| Mobilization | Send the reviewed terms explicitly, let each demo recipient decide, preserve decision history, and show conditions and remaining approvals. | Review, revision, withdrawal, recontact, and requirement removal cases |
| Data integrity and privacy | Reject stale or unauthorized writes, keep private notes outside recipient views, and preserve legacy draft and invitation records on upgrade. | Owner/perspective checks, migration and restart tests |
| Accessibility and recovery | Support keyboard paths, labeled dialogs, focus return, responsive layout, and recovery without losing draft text. | Chromium checks at 1366 px and 390 px, including stale notes and the inquiry handoff |

This is the Phase B local prototype. The current backend models fictional perspectives within a browser workspace. A real-user deployment would require independent identity, recipient authorization and delivery, and evidence that the workflow improves real coordination. Scripted checks establish application behavior in the exercised cases.

## Responses

The opportunity and requirement operations below return HTTP 200 and this shape:

- `opportunity` is null until a draft exists. Otherwise it contains `title`, `purpose`, `first_trial`, `private_notes`, `photo`, and `revision`. A pre-upgrade draft has a null title until it is named. An incomplete new opportunity has an empty first trial; private notes start empty and photo starts null.
- `requirements` and `removed_requirements` contain records with `id`, `label`, `description`, `type`, `approval_path`, and `revision`. The requirement ID stays stable through edits and removal.
- `active_count` is the number of active requirements. For derived status and decision history, use the invitation view below.

## Operations

| Canvas V3 action | Method and route | JSON request | Persistence and regression coverage |
|---|---|---|---|
| Open or reopen Canvas | GET `/api/opportunity` | None | Reads the current fictional workspace's draft, active requirements, and removed history without writing. Restart and migration tests. |
| Save title and purpose | POST `/api/opportunity` | `title`, `purpose`, `revision` | Use null revision for a new opportunity and the last returned opportunity revision for an edit. Updates the shared draft row and rotates its revision. Preserves its first trial, selected sources, private notes, and photo. Restart, validation, and migration tests. |
| Save private notes | POST `/api/opportunity/notes` | `private_notes`, `revision` | Updates only the creator’s notes and draft revision. A first trial is optional. Shared terms, decisions, requirements and photos keep their saved values. Stale revisions and a missing draft return 409. |
| Add requirement | POST `/api/requirements` | `label`, `description`, `type`, `approval_path`, `opportunity_revision` | Requires a saved opportunity and its current revision. Allocates a stable ID and requirement revision. The response appends the new row to `requirements` in creation order. Restart and validation tests. |
| Save requirement edits | POST `/api/requirements/edit` | `id`, `revision`, `label`, `description`, `type`, `approval_path` | Takes the current requirement revision. Changes only that requirement and rotates its revision. Restart and validation tests. |
| Confirm removal | POST `/api/requirements/remove` | `id`, `revision` | Retains the row in removed history and excludes it from active counts. Cancels a pending demo invitation and preserves accepted terms. Restart, validation, and history tests. |

## Discovery and invitations

| Canvas V3 action | Method and route | Request | HTTP 200 response |
|---|---|---|---|
| Find and inspect contributions | GET `/api/canvas/contributions` | Query `requirement_id` | `{contributions: […]}`. Each record has `id`, `version`, `publisher`, `title`, `body`, and `can_invite`. Use these published details in the source display. Empty results are valid. Room approval can show an inquiry pathway with `can_invite: false`; an unspecified pathway has no offer. |
| Review or revise invitation | POST `/api/canvas/invitations/review` | `requirement_id`, `source_id`, `source_version`, `work`, `timing`, `timing_status`, `conditions`, `covers_requirement` | `{review, ticket}`. Display `review.terms`, `review.source_id`, and the selected published offer before confirmation. Review does not write. Dropping the response cancels review. |
| Send demo invitation | POST `/api/canvas/invitations/send` | Submit the returned `{review, ticket}` unchanged after explicit confirmation. The body limit is 192 KiB to accommodate the server-generated text snapshot. | Creator invitation view. The server rechecks ownership, requirement, source eligibility and version, revisions, and recontact permission before recording immutable terms and a pending decision. Retrying the same ticket in the same server session does not duplicate or reactivate a request. |
| Read decisions and counts | GET `/api/canvas/invitations` | None | Creator view extends the opportunity response with each requirement's `invitations`, active requirement `status` and `reasons`, and `counts`. Contributor view returns only `{invitations: […]}` for that fictional recipient. |
| Accept, decline, request changes, withdraw, or cancel | POST `/api/canvas/invitations/respond` | `id`, current decision `revision`, `decision`, `note`, `allow_recontact` | The caller's invitation view, including the recorded decision. Supported actions are `accepted`, `declined`, `changes_requested`, `withdrawn` and creator-only `cancelled`. |

- Each invitation exposes `id`, `requirement_id`, `recipient`, `source_version`, `current`, `revision`, `state`, `note`, `allow_recontact`, `terms`, and ordered `history` of decision states, notes, and recontact flags. The shared terms include opportunity title and purpose, requirement label and description, work, timing, timing status, conditions, and coverage. Private notes and photos are outside this snapshot.
- Timing is `open` or `settled`. Settled timing requires a description or an explicit reason it is unnecessary. Coverage and recontact are booleans. A change request requires a note up to 400 characters. Use an empty note for other decisions. Recontact permission defaults to blocked on decline or withdrawal when `allow_recontact` is false. The restriction persists across requirement removal and is enforced in both demo flows.
- Only pending current requests can be accepted, declined, changed, or cancelled. The creator can revise accepted or change-requested terms with the same recipient. A pending request must be cancelled before sending another. Sending revised terms supersedes the earlier request and requires a fresh decision. Historical accepted terms stay readable and their contributor can withdraw.
- Discovery, review, and send are creator-only. The recipient alone can respond or withdraw; the creator alone can cancel. Unknown or other recipients' invitations return 404 on an otherwise permitted action. Invalid fields and trying to invite against an approval return 422. Stale or mismatched tickets, unavailable evidence, permission or state conflicts, and stale decisions return 409. Reopen review after a server restart. Archived requirements retain decision history.
- Active requirement statuses are `not_secured`, `approval_needed`, `pending`, `declined`, `changes_requested`, `withdrawn`, `cancelled`, `accepted_open`, `conditional`, and `confirmed`. Reasons can include `coverage_open`, `timing_open`, `conditions_open`, and `source_unavailable`. Counts group active requirements into `confirmed`, `awaiting_reply`, `accepted_open` (includes conditional commitments), and `other_outstanding`. Approval stays outstanding even after someone accepts a separate inquiry.

## Validation and compatibility

- The existing session cookie and creator perspective are required. The server scopes reads and writes to the session owner. POST requests require the exact local origin and JSON. Missing sessions, other perspectives, and invalid origins return 403. An unknown or another workspace's requirement returns 404.
- Title, purpose, label, and description must be nonblank text up to 2,000 characters, with surrounding whitespace stripped. Type must be `contribution` or `approval`. Use null for no approval pathway. Only an approval requirement may set `approval_path` to `room`. Invalid or extra fields return 422. Malformed JSON returns 400, an unsupported content type returns 415, and an empty or oversized request body returns 413.
- Stale revisions, edits to removed requirements, and adding before a draft is saved return 409. Errors use `{"error":"…"}` and leave saved state unchanged. Keep unsaved input on the page and reload server state before retrying a conflict.
- Legacy draft payloads and responses stay compatible. The legacy draft editor can still update purpose and private fields without clearing the V3 title. Its existing discard action clears the draft and archives active requirements for that workspace. Requirement writes preserve the draft revision, other requirement revisions, and legacy decision history.
- Private notes accept up to 2,000 characters, including an empty string. Only the creator can read or write them. The notes-only operation keeps existing legacy request and response shapes compatible.
- SQLite schema version 2 adds the title and requirements. Version 3 adds a separate revision for the shared title and purpose, plus V3 invitation and decision tables. Legacy invitation rows remain in the legacy flow and are excluded from V3 counts. Editing private notes, photos, or unrelated requirements preserves existing V3 decisions. Editing shared opportunity or requirement terms supersedes affected invitations.

The `test_v3_*` cases in `tests/test_step61.py` cover the foundation. The `test_canvas_*` cases cover discovery and review, conditional acceptance, fresh acceptance after revision, restart, cancellation, stale evidence, history, privacy and recontact. After an opportunity or requirement write, refresh the invitation view for the new counts and history.

The Canvas uses the creator invitation view for cards and counts. Opening source details refreshes the eligible list and checks the published version. Forms preserve input after failed writes. On a stale note, opportunity, or requirement save, the creator can compare current values before explicitly retrying with the latest revision. Review and Send are separate actions. Participant cards display only the invitation view for the selected fictional perspective, and the same terms renderer is used for creator review and contributor decisions. Desktop and mobile Playwright cases exercise these reads and writes against the local server.

## Local demo and validation

See the [README](../README.md#tests) for the full Python and pinned Playwright commands. Python uses temporary SQLite databases, and the browser suite starts temporary loopback servers. The browser suite accepts `NEIGHBORLOOP_BROWSER` as an explicit Chromium executable path. The default uses the Chromium installed by Playwright.

The separate workshop demo defaults to a fixed suggestion. On Windows, run `Start-NeighborLoop.cmd --check` to verify its fixed-response path in a temporary workspace. The equivalent command is `python -B demo.py --check`. The manual Canvas needs only the Python standard library.

Live provider experiments are optional and use fictional records. The server recognizes `NEIGHBORLOOP_AI_ENABLED=1`, `NEIGHBORLOOP_AI_PROVIDER`, and `NEIGHBORLOOP_AI_MODEL`. Use the selected provider's environment variable for its key (`DEEPSEEK_API_KEY`, `GROQ_API_KEY`, or `OPENAI_API_KEY`). GroqCloud additionally uses the dependency pinned in [requirements-groq.txt](../requirements-groq.txt). Keep credentials outside Git. Workshop regression checks use mocked or fixed responses.
