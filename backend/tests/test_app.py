import copy
import hashlib
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from main import create_app
from svg_sanitizer import sanitize_svg

# Minimal valid 1x1 PNG bytes
SAMPLE_PNG = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


class FakeCollection:
    def __init__(self) -> None:
        self._docs: list[dict[str, Any]] = []

    def create_index(self, *args: Any, **kwargs: Any) -> str:
        return "fake_index"

    def insert_one(self, doc: dict[str, Any]) -> None:
        self._docs.append(copy.deepcopy(doc))

    def _matches(self, doc: dict[str, Any], query: dict[str, Any]) -> bool:
        for k, v in query.items():
            if doc.get(k) != v:
                return False
        return True

    def find_one(self, query: dict[str, Any]) -> dict[str, Any] | None:
        for doc in self._docs:
            if self._matches(doc, query):
                return copy.deepcopy(doc)
        return None

    def update_one(self, query: dict[str, Any], update: dict[str, Any]) -> None:
        for doc in self._docs:
            if self._matches(doc, query):
                if "$set" in update:
                    for k, v in update["$set"].items():
                        doc[k] = copy.deepcopy(v)
                if "$push" in update:
                    for k, v in update["$push"].items():
                        doc.setdefault(k, []).append(copy.deepcopy(v))
                return


class FakeDB:
    def __init__(self) -> None:
        self._collections: dict[str, FakeCollection] = {}

    def getDB(self, name: str) -> FakeCollection:
        return self._collections.setdefault(name, FakeCollection())

    @property
    def users(self) -> FakeCollection:
        return self.getDB("users")

    @property
    def rooms(self) -> FakeCollection:
        return self.getDB("rooms")

    @property
    def rounds(self) -> FakeCollection:
        return self.getDB("rounds")

    def ensure_indexes(self) -> None:
        pass


@pytest.fixture()
def client(tmp_path: Path):
    fake_db = FakeDB()
    avatars_dir = tmp_path / "avatars"
    app = create_app(database=fake_db, avatars_dir=avatars_dir)
    with TestClient(app) as c:
        yield c, avatars_dir, fake_db


def test_svg_sanitizer_strips_xss():
    dirty = (
        '<svg viewBox="0 0 100 100" onload="alert(1)">'
        '<script>alert("xss")</script>'
        '<path d="M 0 0 L 10 10" stroke="#000" onclick="evil()"/>'
        "<foreignObject><body>bad</body></foreignObject>"
        "</svg>"
    )
    clean = sanitize_svg(dirty)
    assert "script" not in clean
    assert "onload" not in clean
    assert "onclick" not in clean
    assert "foreignObject" not in clean
    assert 'd="M 0 0 L 10 10"' in clean
    assert 'stroke="#000"' in clean


def test_create_user_and_avatar_deduplication(client):
    c, avatars_dir, _ = client

    r1 = c.post(
        "/api/users",
        data={"nickname": "Alice"},
        files={"avatar": ("pic1.png", SAMPLE_PNG, "image/png")},
    )
    assert r1.status_code == 201
    u1 = r1.json()
    assert u1["nickname"] == "Alice"
    assert u1["avatar_url"] == f"/api/users/{u1['user_id']}/avatar"

    # Second user uploads the exact same image -> should deduplicate by SHA-256 hash
    r2 = c.post(
        "/api/users",
        data={"nickname": "Bob"},
        files={"avatar": ("copy.png", SAMPLE_PNG, "image/png")},
    )
    assert r2.status_code == 201
    u2 = r2.json()
    assert u1["user_id"] != u2["user_id"]

    expected_hash = hashlib.sha256(SAMPLE_PNG).hexdigest()
    saved_files = list(avatars_dir.iterdir())
    assert len(saved_files) == 1
    assert saved_files[0].name == f"{expected_hash}.png"

    # Fetch user profile and avatar
    prof = c.get(f"/api/users/{u1['user_id']}")
    assert prof.status_code == 200
    assert prof.json()["nickname"] == "Alice"

    av = c.get(u1["avatar_url"])
    assert av.status_code == 200
    assert av.content == SAMPLE_PNG


def test_full_room_and_websocket_game_flow(client):
    c, _, _ = client

    host = c.post("/api/users", data={"nickname": "HostUser"}).json()
    player = c.post("/api/users", data={"nickname": "PlayerUser"}).json()

    room_resp = c.post("/api/rooms", json={"host_id": host["user_id"], "title": "Test Room"})
    assert room_resp.status_code == 201
    room = room_resp.json()
    room_id = room["room_id"]
    host_token = room["host_token"]

    info = c.get(f"/api/rooms/{room_id}")
    assert info.status_code == 200
    assert info.json()["title"] == "Test Room"

    host_ws_url = f"/ws/{room_id}?user_id={host['user_id']}&host_token={host_token}"
    player_ws_url = f"/ws/{room_id}?user_id={player['user_id']}"

    with c.websocket_connect(host_ws_url) as ws_host:
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_host.receive_json()["type"] == "player_joined"

        with c.websocket_connect(player_ws_url) as ws_player:
            p_state = ws_player.receive_json()
            assert p_state["type"] == "room_state"
            assert p_state["payload"]["is_host"] is False
            assert ws_player.receive_json()["type"] == "player_joined"
            assert ws_host.receive_json()["type"] == "player_joined"

            # Ping -> Pong must return count and links to user IDs
            ws_player.send_json({"type": "ping", "payload": {}})
            pong = ws_player.receive_json()
            assert pong["type"] == "pong"
            assert pong["payload"]["players_count"] == 2
            assert set(pong["payload"]["player_ids"]) == {host["user_id"], player["user_id"]}
            assert f"/api/users/{host['user_id']}" in pong["payload"]["player_links"]
            assert f"/api/users/{player['user_id']}" in pong["payload"]["player_links"]

            # Player cannot draw
            ws_player.send_json({"type": "draw", "payload": {"svg": "<svg/>"}})
            err = ws_player.receive_json()
            assert err["type"] == "error"
            assert err["payload"]["code"] == "FORBIDDEN"

            # Host starts round with word containing "ё"
            ws_host.send_json({"type": "start_round", "payload": {"secret_word": "Ёжик"}})
            rs_host = ws_host.receive_json()
            rs_player = ws_player.receive_json()
            assert rs_host["type"] == "round_started"
            assert rs_player["type"] == "round_started"
            assert rs_player["payload"]["word_length"] == 4
            assert "secret_word" not in rs_player["payload"]

            # Host draws SVG (with malicious script stripped)
            ws_host.send_json(
                {
                    "type": "draw",
                    "payload": {
                        "svg": '<svg viewBox="0 0 200 200"><script>bad()</script><circle cx="50" cy="50" r="20"/></svg>'
                    },
                }
            )
            draw_evt = ws_player.receive_json()
            assert draw_evt["type"] == "draw"
            assert "script" not in draw_evt["payload"]["svg"]
            assert "<circle" in draw_evt["payload"]["svg"]

            # "ежик" MUST NOT match "Ёжик" (no ё -> е replacement!)
            ws_player.send_json({"type": "predict", "payload": {"prediction": "ежик"}})
            pred_wrong_h = ws_host.receive_json()
            pred_wrong_p = ws_player.receive_json()
            assert pred_wrong_h["type"] == "predict"
            assert pred_wrong_p["payload"]["is_correct"] is False

            # Unlimited rapid predictions allowed, "ёжик" matches case-insensitively
            ws_player.send_json({"type": "predict", "payload": {"prediction": "  ёжик  "}})
            pred_ok_h = ws_host.receive_json()
            pred_ok_p = ws_player.receive_json()
            assert pred_ok_h["type"] == "predict"
            assert pred_ok_p["payload"]["is_correct"] is True

            won_h = ws_host.receive_json()
            won_p = ws_player.receive_json()
            assert won_h["type"] == "round_won"
            assert won_p["type"] == "round_won"
            assert won_p["payload"]["winner_id"] == player["user_id"]
            assert won_p["payload"]["secret_word"] == "Ёжик"
            assert won_p["payload"]["scores"][player["user_id"]] == 10


def test_static_frontend_serving(tmp_path: Path):
    static_dir = tmp_path / "static"
    assets_dir = static_dir / "assets"
    assets_dir.mkdir(parents=True)
    (static_dir / "index.html").write_text("<html><body>App Shell</body></html>", encoding="utf-8")
    (static_dir / "favicon.svg").write_text("<svg></svg>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")

    app = create_app(database=FakeDB(), avatars_dir=tmp_path / "avatars", static_dir=static_dir)
    with TestClient(app) as c:
        assert c.get("/").status_code == 200
        assert "App Shell" in c.get("/").text
        assert c.get("/favicon.svg").status_code == 200
        assert c.get("/assets/app.js").status_code == 200
        # SPA fallback
        assert "App Shell" in c.get("/some/client/route").text
        # Unknown API route must still return 404, not index.html
        assert c.get("/api/does-not-exist").status_code == 404


def test_metrics_endpoint_exports_http_request_counter(client):
    c, _, _ = client

    assert c.get("/api/health").status_code == 200
    response = c.get("/metrics")

    assert response.status_code == 200
    assert "http_requests_total" in response.text
    assert 'method="GET"' in response.text
    assert 'path="/api/health"' in response.text
