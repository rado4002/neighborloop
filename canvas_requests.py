"""Requirement-specific discovery and reviewed invitations for the fictional Canvas."""

import hmac
import json
import re
from secrets import token_urlsafe

import participation
import storage


KEYWORDS = {
    "patrick": {"python", "programming", "coding", "instructor", "teaching", "teach", "tutor"},
    "daniel": {"room", "venue", "space", "club", "inquiry", "booking"},
}
TERMS = {"work", "timing", "timing_status", "conditions", "covers_requirement"}


def sources(db, actor, requirement, *, include_blocked=False):
    eligible = storage.eligible(db, actor, "python")
    words = set(re.findall(r"\w+", (requirement["label"] + " " + requirement["description"]).casefold()))
    approval = requirement["type"] == "approval"
    result = []
    for recipient, keywords in KEYWORDS.items():
        offer = eligible.get(recipient)
        if offer is None or offer["body"] != participation.RECIPIENTS[recipient]["body"]:
            continue
        if approval:
            if requirement["approval_path"] == "room" and recipient == "daniel":
                result.append({**offer, "can_invite": False})
        elif words & keywords and (include_blocked or not contact_blocked(db, actor["token"], recipient)):
            result.append({**offer, "can_invite": True})
    return result


def contact_blocked(db, owner, recipient):
    legacy = participation.latest_invitation(db, owner, recipient)
    return (
        legacy is not None and legacy["status"] in participation.OPTED_OUT and not legacy["reinvite_opt_in"]
    ) or storage.canvas_contact_blocked(db, owner, recipient)


def invitations(db, owner, *, recipient=None):
    rows = db.execute(
        """SELECT i.id, i.requirement_id, i.recipient, i.source_version, i.terms, i.current,
                  d.revision, d.state, d.note, d.allow_recontact
           FROM canvas_invitations i JOIN requirements r ON r.id = i.requirement_id
           JOIN canvas_decisions d ON d.rowid = (
               SELECT MAX(rowid) FROM canvas_decisions WHERE invitation_id = i.id
           )
           WHERE r.owner = ? AND (? IS NULL OR i.recipient = ?) ORDER BY i.rowid""",
        (owner, recipient, recipient),
    )
    return [dict(row) for row in rows]


def current_for(rows, requirement_id):
    return next((row for row in rows if row["requirement_id"] == requirement_id and row["current"]), None)


def source_is_current(db, actor, requirement, invitation, *, include_blocked=False):
    return any(s["id"] == invitation["recipient"] and s["version"] == invitation["source_version"]
               and s["can_invite"] for s in sources(db, actor, requirement, include_blocked=include_blocked))


def review_snapshot(db, actor, payload, review_id):
    storage.require_fields(payload, TERMS | {"requirement_id", "source_id", "source_version"})
    owner = actor["token"]
    requirement = storage.active_requirement(db, owner, {"id": payload["requirement_id"]})
    source_id = storage.field(payload, "source_id")
    if type(payload["source_version"]) is not int:
        raise storage.Problem(422, "Use the reviewed contribution version.")
    if requirement["type"] != "contribution":
        raise storage.Problem(422, "An external approval cannot receive a contribution invitation.")
    if not source_is_current(db, actor, requirement, {
        "recipient": source_id, "source_version": payload["source_version"],
    }):
        raise storage.Problem(409, "This contribution is unavailable for the requirement. Review eligible offers again.")
    opportunity = db.execute(
        "SELECT title, purpose, canvas_revision FROM drafts WHERE owner = ?", (owner,),
    ).fetchone()
    if not opportunity or not opportunity["title"]:
        raise storage.Problem(409, "Save the opportunity title and purpose before inviting anyone.")
    previous = current_for(invitations(db, owner), requirement["id"])
    if previous and (
        previous["state"] == "pending" or
        (previous["state"] in ("accepted", "changes_requested") and previous["recipient"] != source_id)
    ):
        raise storage.Problem(409, "Resolve the current invitation before sending another.")
    work = storage.field(payload, "work").strip()
    timing = storage.field(payload, "timing", required=False).strip()
    conditions = storage.field(payload, "conditions", required=False).strip()
    timing_status, coverage = payload["timing_status"], payload["covers_requirement"]
    if timing_status not in ("open", "settled") or type(coverage) is not bool:
        raise storage.Problem(422, "Specify timing status and whether the request covers the requirement.")
    if timing_status == "settled" and not timing:
        raise storage.Problem(422, "Specify timing or effort, or explain why it is not needed.")
    return {
        "id": review_id, "requirement_id": requirement["id"], "source_id": source_id,
        "source_version": payload["source_version"], "requirement_revision": requirement["revision"],
        "shared_revision": opportunity["canvas_revision"], "previous_revision": previous["revision"] if previous else None,
        "terms": {
            "title": opportunity["title"], "purpose": opportunity["purpose"], "label": requirement["label"],
            "description": requirement["description"], "work": work, "timing": timing,
            "timing_status": timing_status, "conditions": conditions, "covers_requirement": coverage,
        },
    }


def signature(key, owner, snapshot):
    content = json.dumps([owner, snapshot], sort_keys=True, separators=(",", ":")).encode()
    return hmac.digest(key, content, "sha256").hex()


def review(db, actor, key, payload):
    snapshot = review_snapshot(db, actor, payload, token_urlsafe(16))
    return {"review": snapshot, "ticket": signature(key, actor["token"], snapshot)}


def send(db, actor, key, payload):
    storage.require_fields(payload, {"review", "ticket"})
    snapshot, ticket = payload["review"], payload["ticket"]
    owner = actor["token"]
    if (
        not isinstance(snapshot, dict) or not isinstance(ticket, str)
        or not re.fullmatch(r"[a-f0-9]{64}", ticket)
        or not hmac.compare_digest(signature(key, owner, snapshot), ticket)
    ):
        raise storage.Problem(409, "Review the invitation again before sending.")
    rows = invitations(db, owner)
    if any(row["id"] == snapshot["id"] for row in rows):
        return
    fields = {k: snapshot[k] for k in ("requirement_id", "source_id", "source_version")}
    fields.update({k: snapshot["terms"][k] for k in TERMS})
    fresh = review_snapshot(db, actor, fields, snapshot["id"])
    if fresh != snapshot:
        raise storage.Problem(409, "The opportunity, requirement or decision changed. Review the invitation again.")
    previous = current_for(rows, snapshot["requirement_id"])
    if previous:
        db.execute("UPDATE canvas_invitations SET current = 0 WHERE id = ?", (previous["id"],))
    db.execute(
        "INSERT INTO canvas_invitations (id, requirement_id, recipient, source_version, terms) VALUES (?, ?, ?, ?, ?)",
        (snapshot["id"], snapshot["requirement_id"], snapshot["source_id"], snapshot["source_version"],
         json.dumps(snapshot["terms"])),
    )
    storage.canvas_decision(db, snapshot["id"], "pending")


def respond(db, actor, role, payload):
    storage.require_fields(payload, {"id", "revision", "decision", "note", "allow_recontact"})
    invitation_id = storage.field(payload, "id")
    decision = payload["decision"]
    if role == "observer" or (role == "amina") != (decision == "cancelled"):
        raise storage.Problem(403, "This perspective cannot record that decision.")
    rows = invitations(db, actor["token"], recipient=None if role == "amina" else role)
    row = next((record for record in rows if record["id"] == invitation_id), None)
    if row is None:
        raise storage.Problem(404, "This invitation is unavailable.")
    storage.check_revision(payload, row)
    note = storage.field(payload, "note", required=decision == "changes_requested").strip()
    permission = payload["allow_recontact"]
    if (len(note) > 400 or (decision != "changes_requested" and note)
        or type(permission) is not bool or (permission and decision not in ("declined", "withdrawn"))):
        raise storage.Problem(422, "Use a short note for requested changes or recontact permission for decline or withdrawal.")
    if row["state"] == "accepted" and decision == "withdrawn":
        storage.canvas_decision(db, invitation_id, decision, allow_recontact=permission)
        return
    if not row["current"] or row["state"] != "pending" or decision not in (
        "accepted", "declined", "changes_requested", "cancelled",
    ):
        raise storage.Problem(409, "That invitation decision is no longer available.")
    if decision == "accepted":
        requirement = storage.active_requirement(db, actor["token"], {"id": row["requirement_id"]})
        if not source_is_current(db, actor, requirement, row):
            raise storage.Problem(409, "The contribution changed or is no longer eligible. Request fresh terms.")
    storage.canvas_decision(db, invitation_id, decision, note, permission)


def public_invitation(db, row):
    result = dict(row)
    result.update(current=bool(row["current"]), allow_recontact=bool(row["allow_recontact"]),
                  terms=json.loads(row["terms"]))
    result["history"] = [dict(event) for event in db.execute(
        """SELECT state, note, allow_recontact
           FROM canvas_decisions WHERE invitation_id = ? ORDER BY rowid""", (row["id"],),
    )]
    for event in result["history"]:
        event["allow_recontact"] = bool(event["allow_recontact"])
    return result


def requirement_state(db, actor, requirement, current):
    if requirement["type"] == "approval":
        return "approval_needed", []
    if not current:
        return "not_secured", []
    if current["state"] == "pending" and not source_is_current(db, actor, requirement, current):
        return "pending", ["source_unavailable"]
    if current["state"] != "accepted":
        return current["state"], []
    terms = json.loads(current["terms"])
    reasons = []
    if not terms["covers_requirement"]:
        reasons.append("coverage_open")
    if terms["timing_status"] != "settled":
        reasons.append("timing_open")
    if terms["conditions"]:
        reasons.append("conditions_open")
    if not source_is_current(db, actor, requirement, current, include_blocked=True):
        reasons.append("source_unavailable")
    if "coverage_open" in reasons or "source_unavailable" in reasons:
        return "accepted_open", reasons
    return ("conditional" if reasons else "confirmed"), reasons


def view(db, actor, role):
    owner = actor["token"]
    if role == "observer":
        raise storage.Problem(403, "This perspective cannot view invitations.")
    rows = invitations(db, owner, recipient=None if role == "amina" else role)
    if role != "amina":
        return {"invitations": [public_invitation(db, row) for row in rows]}
    canvas = storage.opportunity_canvas(db, owner)
    counts = dict(confirmed=0, awaiting_reply=0, accepted_open=0, other_outstanding=0)
    for requirement in canvas["requirements"]:
        current = current_for(rows, requirement["id"])
        state, reasons = requirement_state(db, actor, requirement, current)
        requirement.update(status=state, reasons=reasons)
        bucket = {"confirmed": "confirmed", "pending": "awaiting_reply", "accepted_open": "accepted_open",
                  "conditional": "accepted_open"}.get(state, "other_outstanding")
        counts[bucket] += 1
    for requirement in canvas["requirements"] + canvas["removed_requirements"]:
        requirement["invitations"] = [public_invitation(db, row) for row in rows
                                      if row["requirement_id"] == requirement["id"]]
    canvas["counts"] = counts
    return canvas
