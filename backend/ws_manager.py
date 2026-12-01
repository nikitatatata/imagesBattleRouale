from dataclasses import dataclass
from typing import Any

from fastapi import WebSocket


@dataclass
class RoomConnection:
    websocket: WebSocket
    user_id: str
    is_host: bool


class ConnectionManager:
    def __init__(self) -> None:
        self._rooms: dict[str, list[RoomConnection]] = {}
        self._svg_cache: dict[str, str | None] = {}

    async def connect(
        self,
        room_id: str,
        websocket: WebSocket,
        user_id: str,
        is_host: bool,
    ) -> RoomConnection:
        await websocket.accept()
        conn = RoomConnection(websocket=websocket, user_id=user_id, is_host=is_host)
        self._rooms.setdefault(room_id, []).append(conn)
        return conn

    def disconnect(self, room_id: str, conn: RoomConnection) -> None:
        conns = self._rooms.get(room_id)
        if not conns:
            return
        if conn in conns:
            conns.remove(conn)
        if not conns:
            self._rooms.pop(room_id, None)
            self._svg_cache.pop(room_id, None)

    def get_online_user_ids(self, room_id: str) -> list[str]:
        conns = self._rooms.get(room_id, [])
        seen: set[str] = set()
        result: list[str] = []
        for conn in conns:
            if conn.user_id not in seen:
                seen.add(conn.user_id)
                result.append(conn.user_id)
        return result

    def is_user_online(self, room_id: str, user_id: str) -> bool:
        return any(c.user_id == user_id for c in self._rooms.get(room_id, []))

    def get_pong_payload(self, room_id: str) -> dict[str, Any]:
        player_ids = self.get_online_user_ids(room_id)
        return {
            "players_count": len(player_ids),
            "player_ids": player_ids,
            "player_links": [f"/api/users/{uid}" for uid in player_ids],
        }

    def set_svg(self, room_id: str, svg: str | None) -> None:
        self._svg_cache[room_id] = svg

    def get_svg(self, room_id: str) -> str | None:
        return self._svg_cache.get(room_id)

    async def send_personal(
        self,
        websocket: WebSocket,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        await websocket.send_json({"type": event_type, "payload": payload})

    async def broadcast(
        self,
        room_id: str,
        event_type: str,
        payload: dict[str, Any],
        exclude: WebSocket | None = None,
    ) -> None:
        conns = list(self._rooms.get(room_id, []))
        dead: list[RoomConnection] = []
        message = {"type": event_type, "payload": payload}
        for conn in conns:
            if exclude is not None and conn.websocket is exclude:
                continue
            try:
                await conn.websocket.send_json(message)
            except Exception:
                dead.append(conn)
        for conn in dead:
            self.disconnect(room_id, conn)
