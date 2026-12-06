"""Local demo participation and consent for the two reviewed workshop roles."""

from secrets import token_urlsafe

import storage


RECIPIENTS = {
    "patrick": {
        "name": "Patrick",
        "request": "Help teach the proposed beginner Python trial. Agree on a time separately.",
        "commitment": "Patrick agreed to teach the trial described here. A time is still unconfirmed.",
        "body": "Patrick has published an offer to help beginners learn Python.",
    },
    "daniel": {
        "name": "Daniel",
        "request": "Ask about a room for the proposed trial. Venue approval is a separate decision.",
        "commitment": "Daniel agreed to ask about a room. Venue approval is still unconfirmed.",
        "body": "Daniel’s club has published a pathway for requesting a room for student activities.",
    },
}
ROLES = ("amina", *RECIPIENTS, "observer")
OPTED_OUT = ("declined", "withdrawn")


def perspective(db, owner, token):
    if token is None:
        return "amina"
    row = db.execute(
        "SELECT role FROM demo_perspectives WHERE token = ? AND owner = ?", (token, owner),
    ).fetchone()
    if row is None:
        raise storage.Problem(403, "This demo perspective does not belong to this workspace.")
    return row["role"]


def select_perspective(db, owner, payload):
    storage.require_fields(payload, {"role"})
    role = payload["role"]
    if role not in ROLES:
        raise storage.Problem(422, "Choose a fictional demo perspective.")
    if role == "amina":
        return role, None
    db.execute(
        "INSERT INTO demo_perspectives VALUES (?, ?, ?) ON CONFLICT(owner, role) DO NOTHING",
        (token_urlsafe(32), owner, role),
    )
    row = db.execute(
        "SELECT token FROM demo_perspectives WHERE owner = ? AND role = ?", (owner, role),
    ).fetchone()
    return role, row["token"]


def plan_context(db, actor):
    owner = actor["token"]
    intention = storage.intention(db, owner)
    sources = storage.eligible(db, actor, storage.topic(intention["text"]))
    draft = storage.draft(db, owner, sources)
    versions = {
        ref["id"]: ref["version"] for ref in (draft["sources"] if draft else [])
        if ref["id"] in RECIPIENTS and sources[ref["id"]]["body"] == RECIPIENTS[ref["id"]]["body"]
    }
    return draft, versions


def latest_invitation(db, owner, recipient):
    return db.execute(
        """SELECT i.id, i.draft_revision, i.source_version, i.purpose, i.first_trial,
                  d.revision, d.status, d.note, d.reinvite_opt_in
           FROM invitations AS i
           JOIN participation_decisions AS d ON d.invitation_id = i.id
           WHERE i.owner = ? AND i.recipient = ?
           ORDER BY i.rowid DESC, d.rowid DESC LIMIT 1""",
        (owner, recipient),
    ).fetchone()


def is_current(invitation, draft, source_version):
    return (
        draft is not None
        and invitation["draft_revision"] == draft["revision"]
        and invitation["source_version"] == source_version
    )


def can_invite(invitation, draft, source_version):
    if source_version is None:
        return False
    if invitation is None:
        return True
    if invitation["status"] in OPTED_OUT:
        return bool(invitation["reinvite_opt_in"])
    return not is_current(invitation, draft, source_version)


def response_actions(invitation, current):
    state = invitation["status"]
    if state in OPTED_OUT:
        return ["revoke_opt_in" if invitation["reinvite_opt_in"] else "opt_in"]
    if state == "confirmed":
        return ["withdraw"]
    if not current:
        return ["declined", "withdraw"]
    actions = [action for action in ("interested", "changes_requested", "declined", "withdraw") if state != action]
    if state == "interested":
        actions.append("confirmed")
    return actions


def view(db, actor, role):
    draft, versions = plan_context(db, actor)
    entries = []
    recipients = RECIPIENTS if role == "amina" else [role] if role in RECIPIENTS else []
    for recipient in recipients:
        invitation = latest_invitation(db, actor["token"], recipient)
        version = versions.get(recipient)
        if role != "amina" and invitation is None:
            continue
        current = invitation is not None and is_current(invitation, draft, version)
        record = None
        if invitation is not None:
            record = {field: invitation[field] for field in ("id", "purpose", "first_trial", "revision", "status", "note")}
            record.update(current=current, reinvite_opt_in=bool(invitation["reinvite_opt_in"]))
        target = RECIPIENTS[recipient]
        entries.append({
            "recipient": recipient, "name": target["name"], "request": target["request"],
            "commitment": target["commitment"], "invitation": record,
            "can_invite": (role == "amina" and can_invite(invitation, draft, version)
                           and not storage.canvas_contact_blocked(db, actor["token"], recipient)),
            "has_source": role == "amina" and version is not None,
            "actions": response_actions(invitation, current) if role != "amina" and invitation else [],
        })
    return {
        "role": role, "entries": entries, "has_draft": role == "amina" and draft is not None,
        "draft_revision": draft["revision"] if draft and role == "amina" else None,
        "terms": {"purpose": draft["purpose"], "first_trial": draft["first_trial"]} if draft and role == "amina" else None,
    }


def invite(db, actor, role, payload):
    if role != "amina":
        raise storage.Problem(403, "Only Amina can request participation for her draft.")
    storage.require_fields(payload, {"recipient", "draft_revision", "previous_revision"})
    recipient = payload["recipient"]
    if not isinstance(recipient, str) or recipient not in RECIPIENTS:
        raise storage.Problem(422, "Choose an eligible workshop contributor.")
    draft, versions = plan_context(db, actor)
    if draft is None or draft["revision"] != payload["draft_revision"]:
        raise storage.Problem(409, "Save and review the current draft before inviting anyone.")
    version = versions.get(recipient)
    if version is None:
        raise storage.Problem(422, "This invitation needs an eligible source selected in the saved draft.")
    owner = actor["token"]
    if storage.canvas_contact_blocked(db, owner, recipient):
        raise storage.Problem(409, "This recipient declined or withdrew without allowing another invitation.")
    previous = latest_invitation(db, owner, recipient)
    if not can_invite(previous, draft, version):
        if previous["status"] == "invited":
            # Repeated delivery of a successful invitation request is harmless.
            return
        if previous["status"] in OPTED_OUT:
            raise storage.Problem(409, "This recipient must explicitly opt in before another invitation.")
        raise storage.Problem(409, "An invitation for this draft already has a response.")
    if payload["previous_revision"] != (previous["revision"] if previous else None):
        raise storage.Problem(409, "Participation changed. Refresh the decisions and review them again.")
    invitation_id = token_urlsafe(16)
    db.execute(
        "INSERT INTO invitations VALUES (?, ?, ?, ?, ?, ?, ?)",
        (invitation_id, owner, recipient, draft["revision"], version, draft["purpose"], draft["first_trial"]),
    )
    record_decision(db, invitation_id, "invited")


def respond(db, actor, role, payload):
    if role not in RECIPIENTS:
        raise storage.Problem(403, "Only the invited recipient can respond.")
    storage.require_fields(payload, {"invitation_id", "revision", "decision", "note"})
    invitation = latest_invitation(db, actor["token"], role)
    if invitation is None or invitation["id"] != payload["invitation_id"]:
        raise storage.Problem(403, "This invitation is unavailable to this recipient.")
    storage.check_revision(payload, invitation)
    draft, versions = plan_context(db, actor)
    decision = payload["decision"]
    if decision not in response_actions(invitation, is_current(invitation, draft, versions.get(role))):
        raise storage.Problem(409, "That decision is unavailable. Review the current invitation.")
    note = storage.field(payload, "note", required=decision == "changes_requested")
    if len(note) > 400 or (decision != "changes_requested" and note):
        raise storage.Problem(422, "Use up to 400 characters for a change request.")
    if decision in ("opt_in", "revoke_opt_in"):
        record_decision(db, invitation["id"], invitation["status"], opt_in=decision == "opt_in")
    else:
        record_decision(db, invitation["id"], "withdrawn" if decision == "withdraw" else decision, note)


def record_decision(db, invitation_id, status, note="", opt_in=False):
    db.execute(
        "INSERT INTO participation_decisions VALUES (?, ?, ?, ?, ?)",
        (token_urlsafe(16), invitation_id, status, note, int(opt_in)),
    )
