import argparse
import json
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import token_bytes
from urllib.parse import parse_qs, urlsplit

import canvas_requests
import participation
import storage
import synthesis


ROOT = Path(__file__).resolve().parent
COOKIE = "neighborloop_actor"
ASSETS = {
    "/": ("index.html", "text/html"),
    "/styles.css": ("styles.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
    "/participation.js": ("participation.js", "text/javascript"),
    "/pulse.js": ("pulse.js", "text/javascript"),
    "/memories/photo-walk-group.jpg": ("memories/photo-walk-group.jpg", "image/jpeg"),
    "/memories/photo-walk-detail.jpg": ("memories/photo-walk-detail.jpg", "image/jpeg"),
    "/memories/herb-bed-planting.jpg": ("memories/herb-bed-planting.jpg", "image/jpeg"),
    "/memories/herb-bed-finished.jpg": ("memories/herb-bed-finished.jpg", "image/jpeg"),
}
WRITES = {"/api/intention", "/api/draft", "/api/draft/discard"}
OPPORTUNITY_WRITES = {
    "/api/opportunity", "/api/opportunity/notes", "/api/requirements",
    "/api/requirements/edit", "/api/requirements/remove",
}
CANVAS_READS = {"/api/canvas/contributions", "/api/canvas/invitations"}
CANVAS_WRITES = {"/api/canvas/invitations/review", "/api/canvas/invitations/send", "/api/canvas/invitations/respond"}
BODY_LIMITS = {
    "/api/draft": 32768 + storage.DRAFT_PHOTO_LIMIT,
    # A signed review includes both the submitted fields and the server's shared text snapshot.
    "/api/canvas/invitations/send": 192 * 1024,
}
SUGGESTION_ROUTES = {"/api/synthesis", "/api/synthesis/apply"}
PARTICIPATION_WRITES = {"/api/participation/perspective", "/api/participation/invite", "/api/participation/respond"}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
        port = self.server.server_port
        host = self.headers.get("Host", "")
        try:
            if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
                raise storage.Problem(403, "Use the local NeighborLoop address.")
            url = urlsplit(self.path)
            path = url.path
            write = self.command == "POST"
            if write and self.headers.get("Origin") != f"http://{host}":
                raise storage.Problem(403, "This change must come from the local workspace.")
            if not write and path in ASSETS:
                self.serve_asset(path)
                return
            if (write and path not in WRITES | OPPORTUNITY_WRITES | SUGGESTION_ROUTES | PARTICIPATION_WRITES | CANVAS_WRITES) or (
                not write and path not in {"/api/workspace", "/api/participation", "/api/opportunity"} | CANVAS_READS
                and not path.startswith("/api/source/")
            ):
                raise storage.Problem(404, "This page or action is unavailable.")
            payload = self.read_payload(path) if write else None
            if path in SUGGESTION_ROUTES:
                self.send_json(200, self.suggestion_request(path, payload))
                return
            with storage.connect(self.server.db_path, write=write) as db:
                actor = storage.get_actor(db, self.session_token())
                if actor is None:
                    raise storage.Problem(403, "Open the local workspace before continuing.")
                role = self.demo_role(db, actor["token"])
                if path == "/api/participation" or path in PARTICIPATION_WRITES:
                    result = self.participation_request(db, actor, role, path, payload)
                elif path in CANVAS_READS | CANVAS_WRITES:
                    result = self.canvas_request(db, actor, role, path, url.query, payload)
                elif path in OPPORTUNITY_WRITES:
                    result = self.opportunity_request(db, actor, role, path, payload)
                else:
                    result = self.workspace_request(db, actor, role, path, payload)
            self.send_json(200, result)
        except storage.Problem as error:
            self.send_json(error.status, {"error": str(error)})

    def demo_role(self, db, owner):
        return participation.perspective(db, owner, self.headers.get("X-NeighborLoop-Perspective"))

    def participation_request(self, db, actor, role, path, payload):
        if path == "/api/participation/perspective":
            role, token = participation.select_perspective(db, actor["token"], payload)
            return {"token": token, "participation": participation.view(db, actor, role)}
        if path == "/api/participation/invite":
            participation.invite(db, actor, role, payload)
        if path == "/api/participation/respond":
            participation.respond(db, actor, role, payload)
        return participation.view(db, actor, role)

    def opportunity_request(self, db, actor, role, path, payload):
        if role != "amina":
            raise storage.Problem(403, "Only the creator can access this opportunity.")
        owner = actor["token"]
        if self.command == "POST":
            if path == "/api/opportunity":
                storage.save_opportunity(db, owner, payload)
            elif path == "/api/opportunity/notes":
                storage.save_opportunity_notes(db, owner, payload)
            elif path == "/api/requirements/remove":
                storage.remove_requirement(db, owner, payload)
            else:
                storage.save_requirement(db, owner, payload, editing=path == "/api/requirements/edit")
        return storage.opportunity_canvas(db, owner)

    def canvas_request(self, db, actor, role, path, query, payload):
        if path == "/api/canvas/invitations/respond":
            canvas_requests.respond(db, actor, role, payload)
        elif path != "/api/canvas/invitations":
            if role != "amina":
                raise storage.Problem(403, "Only the creator can review contributions or send invitations.")
            if path == "/api/canvas/contributions":
                params = parse_qs(query, keep_blank_values=True)
                if params.keys() != {"requirement_id"} or len(params["requirement_id"]) != 1:
                    raise storage.Problem(422, "Choose one requirement.")
                requirement = storage.active_requirement(db, actor["token"], {"id": params["requirement_id"][0]})
                return {"contributions": canvas_requests.sources(db, actor, requirement)}
            if path == "/api/canvas/invitations/review":
                return canvas_requests.review(db, actor, self.server.canvas_review_key, payload)
            canvas_requests.send(db, actor, self.server.canvas_review_key, payload)
        return canvas_requests.view(db, actor, role)

    def workspace_request(self, db, actor, role, path, payload):
        if role != "amina":
            if path != "/api/workspace":
                raise storage.Problem(403, "Only Amina can open or edit her workshop workspace.")
            return {
                "role": role, "intention": {"text": "", "revision": None}, "activities": storage.activities(db),
                "campus_posts": storage.campus_posts(db), "matches": [], "sources": [], "draft": None,
                "ai_enabled": False, "ai_provider": None,
            }
        owner = actor["token"]
        if path == "/api/intention":
            storage.save_intention(db, owner, payload)
        intention = storage.intention(db, owner)
        match = storage.topic(intention["text"])
        sources = storage.eligible(db, actor, match)
        if path.startswith("/api/source/"):
            source = sources.get(path.removeprefix("/api/source/"))
            if source is None:
                raise storage.Problem(404, "This source is no longer available.")
            return source
        if path == "/api/draft":
            storage.save_draft(db, actor, payload, sources)
        if path == "/api/draft/discard":
            storage.discard_draft(db, owner, payload, sources)
        provider = self.server.synthesis.provider
        provider_name = getattr(provider, "provider_name", None)
        return {
            "role": role,
            "intention": intention,
            "activities": storage.activities(db),
            "campus_posts": storage.campus_posts(db),
            "matches": storage.activities(db, match),
            "sources": list(sources.values()),
            "draft": storage.draft(db, owner, sources),
            "draft_photo_enabled": True,
            "ai_enabled": provider is not None,
            "ai_provider": provider_name if isinstance(provider_name, str) else None,
        }

    def suggestion_context(self, owner):
        with storage.connect(self.server.db_path) as db:
            actor = storage.get_actor(db, owner)
            if actor is None:
                raise storage.Problem(403, "Open the local workspace before continuing.")
            if self.demo_role(db, owner) != "amina":
                raise storage.Problem(403, "Only Amina can request or apply her workshop suggestion.")
            intention = storage.intention(db, owner)
            sources = storage.eligible(db, actor, storage.topic(intention["text"]))
            draft = storage.draft(db, owner, sources)
            revisions = [intention["revision"], draft["revision"] if draft else None]
            return intention, sources, revisions

    def suggestion_request(self, path, payload):
        service = self.server.synthesis
        owner = self.session_token()
        intention, sources, revisions = self.suggestion_context(owner)
        if path == "/api/synthesis/apply":
            storage.require_fields(payload, {"ticket", "source_ids", "expires"})
            return {
                "sources": service.verify(owner, revisions, sources, payload),
                "eligible_sources": list(sources.values()),
            }

        storage.require_fields(payload, {"intention_revision", "draft_revision"})
        if not revisions[0] or revisions != [payload["intention_revision"], payload["draft_revision"]]:
            raise storage.Problem(409, synthesis.STALE)
        # Release the SQLite read transaction while the provider runs.
        candidate = service.generate(intention["text"], sources)
        _, current, current_revisions = self.suggestion_context(owner)
        if current_revisions != revisions or any(
            current.get(source_id) != sources[source_id] for source_id in candidate["source_ids"]
        ):
            raise storage.Problem(409, synthesis.STALE)
        return service.preview(owner, revisions, candidate, current)

    def session_token(self):
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        return cookie[COOKIE].value if COOKIE in cookie else None

    def serve_asset(self, path):
        name, content_type = ASSETS[path]
        cookie = None
        if path == "/":
            with storage.connect(self.server.db_path, write=True) as db:
                if storage.get_actor(db, self.session_token()) is None:
                    token = storage.create_actor(db)
                    cookie = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000"
        self.send_content(200, content_type, (ROOT / "web" / name).read_bytes(), cookie)

    def read_payload(self, path):
        if self.headers.get_content_type() != "application/json":
            raise storage.Problem(415, "Send changes as JSON.")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            limit = BODY_LIMITS.get(path, 32768)
            if not 0 < length <= limit:
                raise storage.Problem(413, "The request is too large or empty.")
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, RecursionError):
            raise storage.Problem(400, "The request is unreadable.") from None

    def send_json(self, status, value):
        self.send_content(status, "application/json", json.dumps(value).encode("utf-8"))

    def send_content(self, status, content_type, content, cookie=None):
        self.send_response(status)
        if content_type.startswith("text/") or content_type == "application/json":
            content_type += "; charset=utf-8"
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'",
        )
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(content)


def create_server(db_path, port=8000, provider=None, provider_timeout=synthesis.PROVIDER_TIMEOUT, *, demo_data=False):
    storage.initialize(db_path, demo_data=demo_data)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.db_path = db_path
    server.canvas_review_key = token_bytes(32)
    server.synthesis = synthesis.Synthesis(provider, token_bytes(32), provider_timeout)
    return server


def main():
    parser = argparse.ArgumentParser(description="Run the local synthetic NeighborLoop workspace.")
    parser.add_argument("--db", type=Path, help="override the default workspace database")
    parser.add_argument("--demo-data", action="store_true", help="load the expanded fictional campus")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    default_db = "neighborloop-demo.sqlite3" if args.demo_data else "neighborloop.sqlite3"
    with create_server(
        args.db or ROOT / default_db, args.port,
        provider=synthesis.configured_provider(), demo_data=args.demo_data,
    ) as server:
        print(f"NeighborLoop is available at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
