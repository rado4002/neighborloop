import json
import re
import sqlite3
from base64 import b64decode
from contextlib import contextmanager
from pathlib import Path
from secrets import token_urlsafe


PREFILL = (
    "I want to learn Python with other students, preferably on weekends. "
    "I would like to explore a small workshop."
)
DRAFT_PHOTO_LIMIT = 240_000
DRAFT_PHOTO_PREFIX = "data:image/jpeg;base64,"
SCHEMA = """
CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY, topic TEXT NOT NULL, icon TEXT NOT NULL, title TEXT NOT NULL,
    schedule TEXT NOT NULL, description TEXT NOT NULL, published INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS campus_posts (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('idea', 'recent')),
    icon TEXT NOT NULL, title TEXT NOT NULL, schedule TEXT NOT NULL, description TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contributions (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL, topic TEXT NOT NULL,
    publisher TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    audience TEXT NOT NULL, published INTEGER NOT NULL, withdrawn INTEGER NOT NULL,
    expires_at TEXT
);
CREATE TABLE IF NOT EXISTS actors (
    token TEXT PRIMARY KEY, audience TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intentions (
    owner TEXT PRIMARY KEY REFERENCES actors(token), text TEXT NOT NULL, revision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
    owner TEXT PRIMARY KEY REFERENCES actors(token), purpose TEXT NOT NULL,
    first_trial TEXT NOT NULL, unknowns TEXT NOT NULL, sources TEXT NOT NULL, revision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS draft_photos (
    owner TEXT PRIMARY KEY REFERENCES drafts(owner) ON DELETE CASCADE,
    photo TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS demo_perspectives (
    token TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES actors(token), role TEXT NOT NULL,
    UNIQUE(owner, role)
);
CREATE TABLE IF NOT EXISTS invitations (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES actors(token), recipient TEXT NOT NULL,
    draft_revision TEXT NOT NULL, source_version INTEGER NOT NULL,
    purpose TEXT NOT NULL, first_trial TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invitations_recipient ON invitations(owner, recipient);
CREATE TABLE IF NOT EXISTS participation_decisions (
    revision TEXT PRIMARY KEY, invitation_id TEXT NOT NULL REFERENCES invitations(id),
    status TEXT NOT NULL, note TEXT NOT NULL, reinvite_opt_in INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS decisions_invitation ON participation_decisions(invitation_id);
"""


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def initialize(path, *, demo_data=False):
    with connect(path) as db:
        db.executescript(SCHEMA)
        if not db.execute("PRAGMA user_version").fetchone()[0]:
            seed = Path(__file__).with_name("seed.sql").read_text(encoding="utf-8")
            db.executescript("BEGIN IMMEDIATE;\n" + seed + "\nCOMMIT;")
        if demo_data:
            seed = Path(__file__).with_name("seed_demo.sql").read_text(encoding="utf-8")
            db.executescript("BEGIN IMMEDIATE;\n" + seed + "\nCOMMIT;")
    with connect(path, write=True) as db:
        if db.execute("PRAGMA user_version").fetchone()[0] in (0, 1):
            db.execute("ALTER TABLE drafts ADD COLUMN title TEXT")
            db.execute("""
                CREATE TABLE requirements (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES actors(token),
                    label TEXT NOT NULL, description TEXT NOT NULL,
                    type TEXT NOT NULL CHECK (type IN ('contribution', 'approval')),
                    approval_path TEXT CHECK (
                        approval_path IS NULL OR (type = 'approval' AND approval_path = 'room')
                    ),
                    revision TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1))
                )
            """)
            db.execute("CREATE INDEX requirements_owner ON requirements(owner)")
            db.execute("PRAGMA user_version = 2")
        if db.execute("PRAGMA user_version").fetchone()[0] == 2:
            db.execute("ALTER TABLE drafts ADD COLUMN canvas_revision TEXT")
            db.execute("""
                CREATE TABLE canvas_invitations (
                    id TEXT PRIMARY KEY, requirement_id TEXT NOT NULL REFERENCES requirements(id),
                    recipient TEXT NOT NULL, source_version INTEGER NOT NULL,
                    terms TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 1
                )
            """)
            db.execute("""
                CREATE UNIQUE INDEX canvas_current_invitation
                ON canvas_invitations(requirement_id) WHERE current = 1
            """)
            db.execute("""
                CREATE TABLE canvas_decisions (
                    revision TEXT PRIMARY KEY, invitation_id TEXT NOT NULL REFERENCES canvas_invitations(id),
                    state TEXT NOT NULL, note TEXT NOT NULL, allow_recontact INTEGER NOT NULL
                )
            """)
            db.execute("CREATE INDEX canvas_decision_history ON canvas_decisions(invitation_id)")
            db.execute("PRAGMA user_version = 3")


@contextmanager
def connect(path, write=False):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        with db:
            yield db
    finally:
        db.close()


def get_actor(db, token):
    return db.execute("SELECT * FROM actors WHERE token = ?", (token,)).fetchone()


def create_actor(db):
    token = token_urlsafe(32)
    db.execute("INSERT INTO actors VALUES (?, 'campus')", (token,))
    return token


def intention(db, owner):
    row = db.execute("SELECT text, revision FROM intentions WHERE owner = ?", (owner,)).fetchone()
    return dict(row) if row else {"text": PREFILL, "revision": None}


def topic(text):
    words = set(re.findall(r"\w+", text.casefold()))
    if "python" in words:
        return "python"
    if {"board", "games"} <= words:
        return "games"
    return ""


def activities(db, match=None):
    rows = db.execute(
        """SELECT id, icon, title, schedule, description FROM activities
           WHERE published = 1 AND (? IS NULL OR topic = ?) ORDER BY rowid""",
        (match, match),
    )
    return [dict(row) for row in rows]


def campus_posts(db):
    rows = db.execute("SELECT id, kind, icon, title, schedule, description FROM campus_posts ORDER BY rowid")
    return [dict(row) for row in rows]


def eligible(db, actor, match):
    rows = db.execute(
        """SELECT id, version, publisher, title, body FROM contributions
           WHERE topic = ? AND published = 1 AND withdrawn = 0 AND audience = ?
             AND trim(body) <> ''
             AND (expires_at IS NULL OR julianday(expires_at) > julianday('now'))
           ORDER BY rowid""",
        (match, actor["audience"]),
    )
    return {row["id"]: dict(row) for row in rows}


def draft(db, owner, sources):
    row = db.execute(
        """SELECT purpose, first_trial, unknowns, sources, revision, photo
           FROM drafts LEFT JOIN draft_photos USING (owner) WHERE drafts.owner = ?""",
        (owner,),
    ).fetchone()
    if row is None:
        return None
    result = dict(row)
    references = json.loads(result.pop("sources"))
    result["sources"] = [
        ref for ref in references
        if ref["id"] in sources and sources[ref["id"]]["version"] == ref["version"]
    ]
    result["unavailable_count"] = len(references) - len(result["sources"])
    return result


def opportunity(db, owner):
    row = db.execute(
        """SELECT title, purpose, first_trial, unknowns AS private_notes, revision, photo
           FROM drafts LEFT JOIN draft_photos USING (owner) WHERE drafts.owner = ?""",
        (owner,),
    ).fetchone()
    return dict(row) if row else None


def opportunity_canvas(db, owner):
    active, removed = [], []
    rows = db.execute(
        """SELECT id, label, description, type, approval_path, revision, removed
           FROM requirements WHERE owner = ? ORDER BY rowid""",
        (owner,),
    )
    for row in rows:
        record = dict(row)
        group = removed if record.pop("removed") else active
        group.append(record)
    return {
        "opportunity": opportunity(db, owner),
        "requirements": active,
        "removed_requirements": removed,
        "active_count": len(active),
    }


def save_opportunity(db, owner, payload):
    require_fields(payload, {"title", "purpose", "revision"})
    previous = opportunity(db, owner)
    check_revision(payload, previous)
    title, purpose = field(payload, "title").strip(), field(payload, "purpose").strip()
    if previous and (title, purpose) != (previous["title"], previous["purpose"]):
        retire_canvas_requests(db, owner)
    db.execute(
        """INSERT INTO drafts (owner, title, purpose, first_trial, unknowns, sources, revision, canvas_revision)
           VALUES (?, ?, ?, '', '', '[]', ?, ?)
           ON CONFLICT(owner) DO UPDATE SET title = excluded.title,
             purpose = excluded.purpose, revision = excluded.revision,
             canvas_revision = CASE WHEN drafts.title IS NOT excluded.title OR drafts.purpose <> excluded.purpose
                                    THEN excluded.canvas_revision ELSE drafts.canvas_revision END""",
        (owner, title, purpose, token_urlsafe(16), token_urlsafe(16)),
    )


def save_opportunity_notes(db, owner, payload):
    require_fields(payload, {"private_notes", "revision"})
    previous = opportunity(db, owner)
    if previous is None:
        raise Problem(409, "Save an opportunity before editing private notes.")
    check_revision(payload, previous)
    db.execute(
        "UPDATE drafts SET unknowns = ?, revision = ? WHERE owner = ?",
        (field(payload, "private_notes", required=False), token_urlsafe(16), owner),
    )


def save_requirement(db, owner, payload, *, editing=False):
    fields = {"label", "description", "type", "approval_path"}
    require_fields(payload, fields | {"id", "revision"} if editing else fields | {"opportunity_revision"})
    if editing:
        previous = active_requirement(db, owner, payload)
        check_revision(payload, previous)
    else:
        parent = opportunity(db, owner)
        if parent is None:
            raise Problem(409, "Save an opportunity before adding requirements.")
        check_revision({"revision": payload["opportunity_revision"]}, parent)

    kind, path = payload["type"], payload["approval_path"]
    if kind not in ("contribution", "approval") or (path is not None and (kind != "approval" or path != "room")):
        raise Problem(422, "Choose a requirement type and a valid approval pathway.")
    values = (field(payload, "label").strip(), field(payload, "description").strip(), kind, path, token_urlsafe(16))
    if editing:
        if values[:4] != tuple(previous[k] for k in ("label", "description", "type", "approval_path")):
            retire_canvas_requests(db, owner, payload["id"])
        db.execute(
            """UPDATE requirements SET label = ?, description = ?, type = ?, approval_path = ?, revision = ?
               WHERE owner = ? AND id = ?""",
            (*values, owner, payload["id"]),
        )
    else:
        db.execute(
            """INSERT INTO requirements (label, description, type, approval_path, revision, owner, id)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (*values, owner, token_urlsafe(16)),
        )


def active_requirement(db, owner, payload):
    requirement_id = field(payload, "id")
    row = db.execute(
        """SELECT id, label, description, type, approval_path, revision, removed
           FROM requirements WHERE owner = ? AND id = ?""", (owner, requirement_id),
    ).fetchone()
    if row is None:
        raise Problem(404, "This requirement is unavailable.")
    if row["removed"]:
        raise Problem(409, "This requirement was removed. Reopen the saved opportunity.")
    return row


def remove_requirement(db, owner, payload):
    require_fields(payload, {"id", "revision"})
    check_revision(payload, active_requirement(db, owner, payload))
    retire_canvas_requests(db, owner, payload["id"], removing=True)
    db.execute("UPDATE requirements SET removed = 1 WHERE owner = ? AND id = ?", (owner, payload["id"]))


def canvas_decision(db, invitation_id, state, note="", allow_recontact=False):
    db.execute(
        "INSERT INTO canvas_decisions VALUES (?, ?, ?, ?, ?)",
        (token_urlsafe(16), invitation_id, state, note, int(allow_recontact)),
    )


def retire_canvas_requests(db, owner, requirement_id=None, *, removing=False):
    rows = db.execute(
        """SELECT i.id, d.state FROM canvas_invitations i
           JOIN requirements r ON r.id = i.requirement_id
           JOIN canvas_decisions d ON d.rowid = (
               SELECT MAX(rowid) FROM canvas_decisions WHERE invitation_id = i.id
           )
           WHERE r.owner = ? AND (? IS NULL OR r.id = ?) AND i.current = 1""",
        (owner, requirement_id, requirement_id),
    ).fetchall()
    for row in rows:
        if removing and row["state"] == "pending":
            canvas_decision(db, row["id"], "cancelled")
        db.execute("UPDATE canvas_invitations SET current = 0 WHERE id = ?", (row["id"],))


def canvas_contact_blocked(db, owner, recipient):
    return db.execute(
        """SELECT 1 FROM canvas_invitations i JOIN requirements r ON r.id = i.requirement_id
           JOIN canvas_decisions d ON d.rowid = (
               SELECT MAX(rowid) FROM canvas_decisions WHERE invitation_id = i.id
           )
           WHERE r.owner = ? AND i.recipient = ? AND d.state IN ('declined', 'withdrawn')
             AND d.allow_recontact = 0 LIMIT 1""",
        (owner, recipient),
    ).fetchone() is not None


def save_intention(db, owner, payload):
    require_fields(payload, {"text", "revision"})
    text = field(payload, "text")
    check_revision(payload, intention(db, owner))
    db.execute(
        """INSERT INTO intentions VALUES (?, ?, ?)
           ON CONFLICT(owner) DO UPDATE SET text = excluded.text, revision = excluded.revision""",
        (owner, text, token_urlsafe(16)),
    )


def save_draft(db, actor, payload, sources):
    fields = {"purpose", "first_trial", "unknowns", "sources", "revision"}
    has_photo_field = isinstance(payload, dict) and "photo" in payload
    require_fields(payload, fields | {"photo"} if has_photo_field else fields)
    owner = actor["token"]
    previous = draft(db, owner, sources)
    check_revision(payload, previous)
    refs = payload["sources"]
    if not isinstance(refs, list) or len(refs) > len(sources):
        raise Problem(422, "One or more sources are unavailable. Review your selection and retry.")
    seen = set()
    for ref in refs:
        require_fields(ref, {"id", "version"})
        source_id = ref["id"]
        if (
            not isinstance(source_id, str)
            or source_id not in sources
            or source_id in seen
            or type(ref["version"]) is not int
            or sources[source_id]["version"] != ref["version"]
        ):
            raise Problem(422, "One or more sources are unavailable. Review your selection and retry.")
        seen.add(source_id)
    purpose = field(payload, "purpose")
    if previous and purpose != previous["purpose"]:
        retire_canvas_requests(db, owner)
    db.execute(
        """INSERT INTO drafts (owner, purpose, first_trial, unknowns, sources, revision, canvas_revision)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(owner) DO UPDATE SET purpose = excluded.purpose,
           first_trial = excluded.first_trial, unknowns = excluded.unknowns,
             sources = excluded.sources, revision = excluded.revision,
             canvas_revision = CASE WHEN drafts.purpose <> excluded.purpose
                                    THEN excluded.canvas_revision ELSE drafts.canvas_revision END""",
        (owner, purpose, field(payload, "first_trial"),
         field(payload, "unknowns", required=False), json.dumps(refs), token_urlsafe(16), token_urlsafe(16)),
    )
    if has_photo_field:
        save_draft_photo(db, owner, payload["photo"])


def save_draft_photo(db, owner, photo):
    if photo is None:
        db.execute("DELETE FROM draft_photos WHERE owner = ?", (owner,))
        return
    error = Problem(422, "Choose a valid photo that fits in the draft.")
    if not isinstance(photo, str) or len(photo) > DRAFT_PHOTO_LIMIT or not photo.startswith(DRAFT_PHOTO_PREFIX):
        raise error
    try:
        decoded = b64decode(photo[len(DRAFT_PHOTO_PREFIX):], validate=True)
    except ValueError:
        raise error from None
    if not decoded.startswith(b"\xff\xd8\xff") or not decoded.endswith(b"\xff\xd9"):
        raise error
    db.execute(
        """INSERT INTO draft_photos VALUES (?, ?)
           ON CONFLICT(owner) DO UPDATE SET photo = excluded.photo""",
        (owner, photo),
    )


def discard_draft(db, owner, payload, sources):
    require_fields(payload, {"revision"})
    check_revision(payload, draft(db, owner, sources))
    retire_canvas_requests(db, owner, removing=True)
    db.execute("UPDATE requirements SET removed = 1 WHERE owner = ? AND removed = 0", (owner,))
    db.execute("DELETE FROM drafts WHERE owner = ?", (owner,))


def require_fields(payload, names):
    if not isinstance(payload, dict) or payload.keys() != names:
        raise Problem(422, "The request contains missing or unsupported fields.")


def check_revision(payload, record):
    revision = record["revision"] if record else None
    if payload["revision"] != revision:
        raise Problem(409, "This was changed in another tab. Reopen the saved version before editing.")


def field(payload, name, required=True):
    value = payload[name]
    if (
        not isinstance(value, str)
        or len(value) > 2000
        or (required and not value.strip())
        or re.search(r"[\ud800-\udfff]", value)
    ):
        raise Problem(422, "Enter up to 2,000 characters in each required field.")
    return value
