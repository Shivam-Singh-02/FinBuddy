from datetime import datetime, timezone
from hashlib import sha256

from bson import ObjectId

from app.db.database import get_database
from app.services.expense_tracker import (
    ExpenseTrackerError,
    InvalidStatementPassword,
    StatementPasswordRequired,
    build_expense_report,
    detect_credit_card_details,
    extract_card_detection_text,
    unlock_statement_pdf,
)


MAX_STATEMENT_BYTES = 20 * 1024 * 1024


class StatementAlreadyImported(Exception):
    def __init__(self, statement: dict):
        super().__init__("This statement has already been imported.")
        self.statement = statement

async def import_detected_card_statement(
    user_id: ObjectId,
    filename: str,
    content_type: str | None,
    data: bytes,
    *,
    source_provider: str = "upload",
    gmail_import_id: ObjectId | None = None,
    statement_password: str | None = None,
) -> dict:
    if not data:
        raise ExpenseTrackerError("Upload a non-empty statement file.")
    if len(data) > MAX_STATEMENT_BYTES:
        raise ExpenseTrackerError("The statement file must be 20 MB or smaller.")

    digest = sha256(data).hexdigest()
    data = unlock_statement_pdf(filename, content_type, data, statement_password)

    db = get_database()
    existing = await db.credit_card_statements.find_one({"user_id": user_id, "file_hash": digest})
    if existing:
        raise StatementAlreadyImported(existing)

    statement_text = extract_card_detection_text(filename, content_type, data)
    issuer, last_four, card_name, detection_confidence, needs_review = detect_credit_card_details(statement_text, filename)
    report = await build_expense_report(filename, content_type, data)

    now = datetime.now(timezone.utc)
    card = await db.credit_cards.find_one({"user_id": user_id, "issuer": issuer, "last_four": last_four}) if last_four else None
    if card is None and not last_four and issuer != "Imported Card":
        issuer_matches = await db.credit_cards.find({"user_id": user_id, "issuer": issuer}).to_list(None)
        if len(issuer_matches) == 1:
            card = issuer_matches[0]
    card_created = card is None
    if card_created:
        card = {
            "issuer": issuer,
            "name": card_name,
            "last_four": last_four,
            "credit_limit": None,
            "billing_cycle_day": None,
            "payment_due_day": None,
            "user_id": user_id,
            "created_via": "gmail" if source_provider == "gmail" else "statement_upload",
            "created_at": now,
            "updated_at": now,
        }
        card["_id"] = (await db.credit_cards.insert_one(card)).inserted_id

    transactions = [
        {**item.model_dump(mode="json"), "transaction_id": str(ObjectId()), "transaction_type": "purchase"}
        for item in report.transactions
    ]
    statement = {
        "user_id": user_id,
        "card_id": card["_id"],
        "file_hash": digest,
        "source_filename": report.source_filename,
        "statement_period_start": report.statement_period_start.isoformat() if report.statement_period_start else None,
        "statement_period_end": report.statement_period_end.isoformat() if report.statement_period_end else None,
        "total_spend": report.total_spend,
        "currency": report.currency,
        "parser": report.parser,
        "transactions": transactions,
        "source_provider": source_provider,
        "created_at": now,
    }
    if gmail_import_id:
        statement["gmail_import_id"] = gmail_import_id
    statement["_id"] = (await db.credit_card_statements.insert_one(statement)).inserted_id

    reason = None
    if issuer == "Imported Card":
        reason = "Issuer could not be identified from the statement."
    elif not last_four:
        reason = "Card number suffix could not be identified from the statement."
    elif detection_confidence < 0.8:
        reason = "Card details were only partially identified."
    return {
        "card": card,
        "card_created": card_created,
        "statement": statement,
        "card_detection": {
            "confidence": detection_confidence,
            "needs_review": needs_review,
            "reason": reason,
        },
    }
