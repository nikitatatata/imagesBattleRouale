from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class UserDB(BaseModel):
    id: str
    nickname: str
    avatar_hash: str | None = None
    avatar_ext: str | None = None
    created_at: datetime


class UserPublic(BaseModel):
    user_id: str
    nickname: str
    avatar_url: str | None = None


class RoomStatus(str, Enum):
    WAITING = "waiting"
    PLAYING = "playing"
    FINISHED = "finished"


class RoomPlayer(BaseModel):
    user_id: str
    score: int = 0
    joined_at: datetime


class RoomDB(BaseModel):
    id: str
    title: str | None = None
    host_id: str
    host_token_hash: str
    status: RoomStatus = RoomStatus.WAITING
    current_round: int = 0
    current_secret_word: str | None = None
    current_svg: str | None = None
    players: list[RoomPlayer] = Field(default_factory=list)
    created_at: datetime
    expires_at: datetime


class RoundDB(BaseModel):
    id: str
    room_id: str
    round_number: int
    secret_word: str
    final_svg: str | None = None
    winner_id: str | None = None
    started_at: datetime
    ended_at: datetime | None = None


class CreateRoomRequest(BaseModel):
    host_id: str = Field(..., min_length=1)
    title: str | None = Field(default=None, max_length=100)


class CreateRoomResponse(BaseModel):
    room_id: str
    host_id: str
    host_token: str
    title: str | None = None


class RoomInfoResponse(BaseModel):
    room_id: str
    title: str | None = None
    host_id: str
    status: RoomStatus
    current_round: int
    players_count: int
    online_count: int


class WSMessage(BaseModel):
    type: str = Field(..., min_length=1)
    payload: dict[str, Any] = Field(default_factory=dict)


class PredictPayload(BaseModel):
    prediction: str = Field(..., min_length=1, max_length=200)


class DrawPayload(BaseModel):
    svg: str = Field(..., min_length=1, max_length=524_288)


class StartRoundPayload(BaseModel):
    secret_word: str = Field(..., min_length=1, max_length=100)
