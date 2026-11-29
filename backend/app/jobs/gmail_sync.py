import asyncio
import logging

from app.db.database import close_mongo_connection, connect_to_mongo, initialize_database
from app.services.gmail_statement_sync import run_scheduled_gmail_sync


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("finbuddy.gmail_sync")


async def main() -> None:
    await connect_to_mongo()
    try:
        await initialize_database()
        summary = await run_scheduled_gmail_sync()
        # Aggregate counts only; never log account identities, subjects, or filenames.
        logger.info("Gmail sync finished: %s", summary)
    finally:
        await close_mongo_connection()


if __name__ == "__main__":
    asyncio.run(main())
