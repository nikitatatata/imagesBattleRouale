import os

from pymongo import ASCENDING, MongoClient
from pymongo.collection import Collection
from pymongo.database import Database

DEFAULT_MONGO_URI = "mongodb://root:example@127.0.0.1:27017/"
DEFAULT_MONGO_DB = "projDB"


class DB:
    def __init__(
        self,
        db_link: str | None = None,
        db_name: str | None = None,
        client: MongoClient | None = None,
    ):
        uri = db_link or os.getenv("MONGO_URI", DEFAULT_MONGO_URI)
        name = db_name or os.getenv("MONGO_DB", DEFAULT_MONGO_DB)
        self.client: MongoClient = client or MongoClient(uri, serverSelectionTimeoutMS=5000)
        self.db: Database = self.client[name]

    def getDB(self, collection_name: str) -> Collection:
        return self.db[collection_name]

    @property
    def users(self) -> Collection:
        return self.db["users"]

    @property
    def rooms(self) -> Collection:
        return self.db["rooms"]

    @property
    def rounds(self) -> Collection:
        return self.db["rounds"]

    def ensure_indexes(self) -> None:
        self.rooms.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0)
        self.rounds.create_index([("room_id", ASCENDING), ("round_number", ASCENDING)])

    def close(self) -> None:
        self.client.close()
