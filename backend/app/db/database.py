from typing import Any

from pymongo import AsyncMongoClient

from app.core.config import get_settings


client: AsyncMongoClient[dict[str, Any]] | None = None
database: Any = None


async def connect_to_mongo() -> None:
    global client, database

    settings = get_settings()
    client = AsyncMongoClient(settings.mongodb_uri)
    database = client[settings.mongodb_database]
    await database.command("ping")


async def close_mongo_connection() -> None:
    global client, database

    if client is not None:
        await client.close()

    client = None
    database = None


def get_database():
    if database is None:
        raise RuntimeError("Database connection has not been initialized.")

    return database


async def initialize_database() -> None:
    db = get_database()

    await db.users.create_index("email", unique=True)
    await db.accounts.create_index([("user_id", 1), ("updated_at", -1)])
    await db.account_entries.create_index([("user_id", 1), ("account_id", 1), ("as_of_date", -1)])
    await db.investments.create_index([("user_id", 1), ("updated_at", -1)])
    await db.investment_entries.create_index([("user_id", 1), ("investment_id", 1), ("as_of_date", -1)])
    await db.expense_reports.create_index([("user_id", 1), ("created_at", -1)])
    await db.credit_cards.create_index([("user_id", 1), ("updated_at", -1)])
    await db.credit_card_statements.create_index([("user_id", 1), ("card_id", 1), ("created_at", -1)])
    await db.credit_card_statements.create_index([("user_id", 1), ("card_id", 1), ("file_hash", 1)], unique=True)
    await db.gmail_connections.create_index("user_id", unique=True)
    await db.gmail_imports.create_index(
        [("user_id", 1), ("gmail_message_id", 1), ("attachment_id", 1)], unique=True
    )
    await db.gmail_imports.create_index([("user_id", 1), ("status", 1), ("created_at", -1)])
    await db.gmail_imports.create_index([("user_id", 1), ("sender_email", 1), ("status", 1)])
    await db.gmail_oauth_states.create_index("state_hash", unique=True)
    await db.gmail_oauth_states.create_index("expires_at", expireAfterSeconds=0)
