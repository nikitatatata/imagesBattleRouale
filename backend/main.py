import asyncio
import hashlib
import os
import secrets
import time
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from db import DB
from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from starlette.responses import Response
from starlette.middleware.base import BaseHTTPMiddleware
from models import (
    CreateRoomRequest,
    CreateRoomResponse,
    DrawPayload,
    PredictPayload,
    RoomInfoResponse,
    RoomStatus,
    StartRoundPayload,
    UserPublic,
    WSMessage,
)
from metrics import HTTP_REQUESTS_TOTAL
from pydantic import ValidationError
from svg_sanitizer import sanitize_svg
from ws_manager import ConnectionManager

MAX_AVATAR_BYTES = 5 * 1024 * 1024  # 5 MB
ROOM_TTL_HOURS = 24
POINTS_PER_WIN = 10

EXT_TO_MEDIA_TYPE = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}

UPLOAD_ROOT = Path(
    os.getenv("UPLOAD_DIR", str(Path(__file__).resolve().parent / "upload"))
)
AVATARS_DIR = UPLOAD_ROOT / "avatars"
AVATARS_DIR.mkdir(parents=True, exist_ok=True)
DEFAULT_STATIC_DIR = Path(
    os.getenv("STATIC_DIR", str(Path(__file__).resolve().parent / "static"))
)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def detect_image_extension(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    return None


def build_user_public(doc: dict[str, Any]) -> UserPublic:
    user_id = doc["_id"]
    avatar_url = f"/api/users/{user_id}/avatar" if doc.get("avatar_hash") else None
    return UserPublic(user_id=user_id, nickname=doc["nickname"], avatar_url=avatar_url)


def create_app(
    database: DB | None = None,
    avatars_dir: Path | None = None,
    static_dir: Path | None = None,
) -> FastAPI:
    db_instance = database or DB()
    avatar_storage = avatars_dir or AVATARS_DIR
    avatar_storage.mkdir(parents=True, exist_ok=True)
    frontend_dir = (static_dir or DEFAULT_STATIC_DIR).resolve()
    ws_manager = ConnectionManager()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        avatar_storage.mkdir(parents=True, exist_ok=True)
        for attempt in range(5):
            try:
                db_instance.ensure_indexes()
                break
            except Exception:
                if attempt < 4:
                    await asyncio.sleep(1)
        yield

    application = FastAPI(title="Images Battle Royale API", lifespan=lifespan)

    class PrometheusMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            response = await call_next(request)
            if request.url.path != "/metrics":
                route = request.scope.get("route")
                HTTP_REQUESTS_TOTAL.labels(
                    request.method,
                    getattr(route, "path", "unmatched"),
                    str(response.status_code),
                ).inc()
            return response

    application.add_middleware(PrometheusMiddleware)
    @application.get("/metrics", include_in_schema=False)
    def metrics():
        return Response(generate_latest(), headers={"Content-Type": CONTENT_TYPE_LATEST})
    application.state.db = db_instance
    application.state.ws_manager = ws_manager
    application.state.avatars_dir = avatar_storage

    cors_origins_raw = os.getenv("CORS_ORIGINS", "*")
    cors_origins = [o.strip() for o in cors_origins_raw.split(",") if o.strip()]
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=cors_origins != ["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health")
    def health():
        req_time = time.time_ns()
        try:
            db_instance.getDB("Requests").insert_one(
                {"time": req_time, "random": str(uuid.uuid4())}
            )
        except Exception:
            return {"status": "degraded", "time": req_time}
        return {"status": "ok", "time": req_time}

    @application.post("/api/users", response_model=UserPublic, status_code=201)
    async def create_user(
        nickname: str = Form(...),
        avatar: UploadFile | None = File(default=None),
    ):
        clean_nick = nickname.strip()
        if not clean_nick or len(clean_nick) > 32:
            raise HTTPException(
                status_code=422, detail="Nickname must be between 1 and 32 characters"
            )

        avatar_hash: str | None = None
        avatar_ext: str | None = None

        if avatar is not None and avatar.filename:
            image_bytes = await avatar.read()
            if len(image_bytes) > 0:
                if len(image_bytes) > MAX_AVATAR_BYTES:
                    raise HTTPException(
                        status_code=413, detail="Avatar exceeds 5 MB limit"
                    )

                ext = detect_image_extension(image_bytes)
                if ext is None:
                    raise HTTPException(
                        status_code=415,
                        detail="Unsupported image format (use PNG, JPEG, or WebP)",
                    )

                avatar_hash = hashlib.sha256(image_bytes).hexdigest()
                avatar_ext = ext
                target_path = avatar_storage / f"{avatar_hash}.{avatar_ext}"
                if not target_path.exists():
                    target_path.write_bytes(image_bytes)

        user_id = str(uuid.uuid4())
        now = datetime.now(UTC)
        user_doc = {
            "_id": user_id,
            "nickname": clean_nick,
            "avatar_hash": avatar_hash,
            "avatar_ext": avatar_ext,
            "created_at": now,
        }
        db_instance.users.insert_one(user_doc)
        return build_user_public(user_doc)

    @application.get("/api/users/{user_id}", response_model=UserPublic)
    def get_user(user_id: str):
        doc = db_instance.users.find_one({"_id": user_id})
        if not doc:
            raise HTTPException(status_code=404, detail="User not found")
        return build_user_public(doc)

    @application.get("/api/users/{user_id}/avatar")
    def get_user_avatar(user_id: str):
        doc = db_instance.users.find_one({"_id": user_id})
        if not doc or not doc.get("avatar_hash") or not doc.get("avatar_ext"):
            raise HTTPException(status_code=404, detail="Avatar not found")

        avatar_path = avatar_storage / f"{doc['avatar_hash']}.{doc['avatar_ext']}"
        if not avatar_path.exists():
            raise HTTPException(status_code=404, detail="Avatar file missing on server")

        media_type = EXT_TO_MEDIA_TYPE.get(
            doc["avatar_ext"], "application/octet-stream"
        )
        return FileResponse(
            avatar_path,
            media_type=media_type,
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )

    @application.post("/api/rooms", response_model=CreateRoomResponse, status_code=201)
    def create_room(body: CreateRoomRequest):
        host_doc = db_instance.users.find_one({"_id": body.host_id})
        if not host_doc:
            raise HTTPException(status_code=404, detail="Host user not found")

        room_id = str(uuid.uuid4())
        host_token = secrets.token_urlsafe(32)
        now = datetime.now(UTC)
        clean_title = body.title.strip() if body.title and body.title.strip() else None

        room_doc = {
            "_id": room_id,
            "title": clean_title,
            "host_id": body.host_id,
            "host_token_hash": hash_token(host_token),
            "status": RoomStatus.WAITING.value,
            "current_round": 0,
            "current_secret_word": None,
            "current_svg": None,
            "players": [
                {
                    "user_id": body.host_id,
                    "score": 0,
                    "joined_at": now,
                }
            ],
            "created_at": now,
            "expires_at": now + timedelta(hours=ROOM_TTL_HOURS),
        }
        db_instance.rooms.insert_one(room_doc)
        return CreateRoomResponse(
            room_id=room_id,
            host_id=body.host_id,
            host_token=host_token,
            title=clean_title,
        )

    @application.get("/api/rooms/{room_id}", response_model=RoomInfoResponse)
    def get_room_info(room_id: str):
        room = db_instance.rooms.find_one({"_id": room_id})
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")

        online_ids = ws_manager.get_online_user_ids(room_id)
        return RoomInfoResponse(
            room_id=room["_id"],
            title=room.get("title"),
            host_id=room["host_id"],
            status=RoomStatus(room["status"]),
            current_round=room.get("current_round", 0),
            players_count=len(room.get("players", [])),
            online_count=len(online_ids),
        )

    @application.websocket("/ws/{room_id}")
    async def room_websocket(
        websocket: WebSocket,
        room_id: str,
        user_id: str = Query(..., min_length=1),
        host_token: str | None = Query(default=None),
    ):
        room = db_instance.rooms.find_one({"_id": room_id})
        if not room:
            await websocket.accept()
            await ws_manager.send_personal(
                websocket,
                "error",
                {"code": "ROOM_NOT_FOUND", "message": "Комната не найдена"},
            )
            await websocket.close(code=4404)
            return

        user = db_instance.users.find_one({"_id": user_id})
        if not user:
            await websocket.accept()
            await ws_manager.send_personal(
                websocket,
                "error",
                {"code": "USER_NOT_FOUND", "message": "Пользователь не найден"},
            )
            await websocket.close(code=4401)
            return

        is_host = (
            user_id == room["host_id"]
            and bool(host_token)
            and secrets.compare_digest(
                hash_token(host_token or ""), room["host_token_hash"]
            )
        )

        # Ensure player is listed in room players
        existing_players = room.get("players", [])
        if not any(p["user_id"] == user_id for p in existing_players):
            now = datetime.now(UTC)
            new_player = {"user_id": user_id, "score": 0, "joined_at": now}
            db_instance.rooms.update_one(
                {"_id": room_id}, {"$push": {"players": new_player}}
            )
            room = db_instance.rooms.find_one({"_id": room_id}) or room

        conn = await ws_manager.connect(
            room_id, websocket, user_id=user_id, is_host=is_host
        )

        # Hydrate in-memory SVG cache from DB if needed
        current_svg = ws_manager.get_svg(room_id)
        if current_svg is None and room.get("current_svg"):
            current_svg = room["current_svg"]
            ws_manager.set_svg(room_id, current_svg)

        try:
            online_ids = ws_manager.get_online_user_ids(room_id)
            online_set = set(online_ids)
            is_playing = room["status"] == RoomStatus.PLAYING.value
            secret_word = room.get("current_secret_word")

            players_payload = [
                {
                    "user_id": p["user_id"],
                    "score": p.get("score", 0),
                    "online": p["user_id"] in online_set,
                    "user_link": f"/api/users/{p['user_id']}",
                }
                for p in room.get("players", [])
            ]

            await ws_manager.send_personal(
                websocket,
                "room_state",
                {
                    "room_id": room_id,
                    "title": room.get("title"),
                    "status": room["status"],
                    "host_id": room["host_id"],
                    "is_host": is_host,
                    "current_round": room.get("current_round", 0),
                    "word_length": len(secret_word)
                    if (is_playing and secret_word)
                    else None,
                    "secret_word": secret_word if (is_host and is_playing) else None,
                    "players": players_payload,
                    "online_user_ids": online_ids,
                    "current_svg": current_svg,
                },
            )

            await ws_manager.broadcast(
                room_id,
                "player_joined",
                {
                    "user_id": user_id,
                    "user_link": f"/api/users/{user_id}",
                    "players_count": len(online_ids),
                },
            )

            while True:
                try:
                    raw_data = await websocket.receive_json()
                except WebSocketDisconnect:
                    raise
                except Exception:
                    await ws_manager.send_personal(
                        websocket,
                        "error",
                        {
                            "code": "INVALID_JSON",
                            "message": "Ожидается корректный JSON",
                        },
                    )
                    continue

                try:
                    msg = WSMessage.model_validate(raw_data)
                except ValidationError:
                    await ws_manager.send_personal(
                        websocket,
                        "error",
                        {
                            "code": "INVALID_MESSAGE",
                            "message": "Сообщение должно содержать ключ type",
                        },
                    )
                    continue

                event_type = msg.type
                payload = msg.payload

                if event_type == "ping":
                    await ws_manager.send_personal(
                        websocket, "pong", ws_manager.get_pong_payload(room_id)
                    )

                elif event_type == "draw":
                    if not is_host:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "FORBIDDEN",
                                "message": "Только хост может рисовать",
                            },
                        )
                        continue
                    try:
                        draw_data = DrawPayload.model_validate(payload)
                        clean_svg = sanitize_svg(draw_data.svg)
                    except (ValidationError, ValueError) as exc:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "INVALID_SVG",
                                "message": f"Некорректный SVG: {exc}",
                            },
                        )
                        continue

                    ws_manager.set_svg(room_id, clean_svg)
                    db_instance.rooms.update_one(
                        {"_id": room_id}, {"$set": {"current_svg": clean_svg}}
                    )
                    await ws_manager.broadcast(
                        room_id, "draw", {"svg": clean_svg}, exclude=websocket
                    )

                elif event_type == "clear_canvas":
                    if not is_host:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "FORBIDDEN",
                                "message": "Только хост может очищать холст",
                            },
                        )
                        continue

                    ws_manager.set_svg(room_id, None)
                    db_instance.rooms.update_one(
                        {"_id": room_id}, {"$set": {"current_svg": None}}
                    )
                    await ws_manager.broadcast(room_id, "clear_canvas", {})

                elif event_type == "start_round":
                    if not is_host:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "FORBIDDEN",
                                "message": "Только хост может начинать раунд",
                            },
                        )
                        continue
                    try:
                        start_data = StartRoundPayload.model_validate(payload)
                    except ValidationError:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "INVALID_PAYLOAD",
                                "message": "Укажите загаданное слово (secret_word)",
                            },
                        )
                        continue

                    clean_word = start_data.secret_word.strip()
                    if not clean_word:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "INVALID_PAYLOAD",
                                "message": "Загаданное слово не может быть пустым",
                            },
                        )
                        continue

                    latest_room = db_instance.rooms.find_one({"_id": room_id})
                    if not latest_room:
                        continue

                    new_round_number = latest_room.get("current_round", 0) + 1
                    now = datetime.now(UTC)

                    ws_manager.set_svg(room_id, None)
                    db_instance.rooms.update_one(
                        {"_id": room_id},
                        {
                            "$set": {
                                "status": RoomStatus.PLAYING.value,
                                "current_round": new_round_number,
                                "current_secret_word": clean_word,
                                "current_svg": None,
                            }
                        },
                    )
                    db_instance.rounds.insert_one(
                        {
                            "_id": str(uuid.uuid4()),
                            "room_id": room_id,
                            "round_number": new_round_number,
                            "secret_word": clean_word,
                            "final_svg": None,
                            "winner_id": None,
                            "started_at": now,
                            "ended_at": None,
                        }
                    )

                    await ws_manager.broadcast(
                        room_id,
                        "round_started",
                        {
                            "round_number": new_round_number,
                            "word_length": len(clean_word),
                        },
                    )

                elif event_type == "end_round":
                    if not is_host:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "FORBIDDEN",
                                "message": "Только хост может завершать раунд",
                            },
                        )
                        continue

                    latest_room = db_instance.rooms.find_one({"_id": room_id})
                    if (
                        not latest_room
                        or latest_room["status"] != RoomStatus.PLAYING.value
                    ):
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "INVALID_STATE",
                                "message": "Сейчас нет активного раунда",
                            },
                        )
                        continue

                    revealed_word = latest_room.get("current_secret_word") or ""
                    round_num = latest_room.get("current_round", 0)
                    now = datetime.now(UTC)
                    final_svg = ws_manager.get_svg(room_id) or latest_room.get(
                        "current_svg"
                    )

                    db_instance.rooms.update_one(
                        {"_id": room_id},
                        {
                            "$set": {
                                "status": RoomStatus.WAITING.value,
                                "current_secret_word": None,
                            }
                        },
                    )
                    db_instance.rounds.update_one(
                        {"room_id": room_id, "round_number": round_num},
                        {"$set": {"ended_at": now, "final_svg": final_svg}},
                    )

                    scores = {
                        p["user_id"]: p.get("score", 0)
                        for p in latest_room.get("players", [])
                    }
                    await ws_manager.broadcast(
                        room_id,
                        "round_ended",
                        {
                            "round_number": round_num,
                            "secret_word": revealed_word,
                            "scores": scores,
                        },
                    )

                elif event_type == "predict":
                    try:
                        pred_data = PredictPayload.model_validate(payload)
                    except ValidationError:
                        await ws_manager.send_personal(
                            websocket,
                            "error",
                            {
                                "code": "INVALID_PAYLOAD",
                                "message": "Поле prediction не может быть пустым",
                            },
                        )
                        continue

                    clean_prediction = pred_data.prediction.strip()
                    if not clean_prediction:
                        continue

                    latest_room = db_instance.rooms.find_one({"_id": room_id})
                    if not latest_room:
                        continue

                    secret_word = latest_room.get("current_secret_word")
                    is_playing = latest_room["status"] == RoomStatus.PLAYING.value
                    is_correct = (
                        not is_host
                        and is_playing
                        and bool(secret_word)
                        and clean_prediction.lower()
                        == (secret_word or "").strip().lower()
                    )

                    now = datetime.now(UTC)
                    await ws_manager.broadcast(
                        room_id,
                        "predict",
                        {
                            "user_id": user_id,
                            "prediction": clean_prediction,
                            "is_correct": is_correct,
                            "timestamp": now.isoformat(),
                        },
                    )

                    if is_correct and secret_word:
                        players = list(latest_room.get("players", []))
                        updated = False
                        for p in players:
                            if p["user_id"] == user_id:
                                p["score"] = p.get("score", 0) + POINTS_PER_WIN
                                updated = True
                                break
                        if not updated:
                            players.append(
                                {
                                    "user_id": user_id,
                                    "score": POINTS_PER_WIN,
                                    "joined_at": now,
                                }
                            )

                        round_num = latest_room.get("current_round", 0)
                        final_svg = ws_manager.get_svg(room_id) or latest_room.get(
                            "current_svg"
                        )

                        db_instance.rooms.update_one(
                            {"_id": room_id},
                            {
                                "$set": {
                                    "status": RoomStatus.WAITING.value,
                                    "current_secret_word": None,
                                    "players": players,
                                }
                            },
                        )
                        db_instance.rounds.update_one(
                            {"room_id": room_id, "round_number": round_num},
                            {
                                "$set": {
                                    "winner_id": user_id,
                                    "ended_at": now,
                                    "final_svg": final_svg,
                                }
                            },
                        )

                        scores = {p["user_id"]: p.get("score", 0) for p in players}
                        await ws_manager.broadcast(
                            room_id,
                            "round_won",
                            {
                                "round_number": round_num,
                                "winner_id": user_id,
                                "secret_word": secret_word,
                                "scores": scores,
                            },
                        )

                else:
                    await ws_manager.send_personal(
                        websocket,
                        "error",
                        {
                            "code": "UNKNOWN_EVENT",
                            "message": f"Неизвестный тип события: {event_type}",
                        },
                    )

        except WebSocketDisconnect:
            pass
        finally:
            ws_manager.disconnect(room_id, conn)
            remaining_ids = ws_manager.get_online_user_ids(room_id)
            if remaining_ids:
                await ws_manager.broadcast(
                    room_id,
                    "player_left",
                    {
                        "user_id": user_id,
                        "players_count": len(remaining_ids),
                    },
                )

    if frontend_dir.is_dir() and (frontend_dir / "index.html").is_file():
        assets_dir = frontend_dir / "assets"
        if assets_dir.is_dir():
            application.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")

        @application.get("/{full_path:path}", include_in_schema=False)
        def serve_frontend(full_path: str):
            normalized = full_path.lstrip("/")
            if normalized == "api" or normalized.startswith("api/") or normalized == "ws" or normalized.startswith("ws/"):
                raise HTTPException(status_code=404, detail="Not found")

            if normalized:
                candidate = (frontend_dir / normalized).resolve()
                if candidate.is_relative_to(frontend_dir) and candidate.is_file():
                    return FileResponse(candidate)

            return FileResponse(frontend_dir / "index.html")

    return application


app = create_app()
