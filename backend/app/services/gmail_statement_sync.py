from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta, timezone
from email.utils import parseaddr
from hashlib import sha256
import re
from pathlib import PurePosixPath

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.config import get_settings
from app.db.database import get_database
from app.services.credit_card_statement_importer import (
    InvalidStatementPassword,
    MAX_STATEMENT_BYTES,
    StatementPasswordRequired,
    StatementAlreadyImported,
    import_detected_card_statement,
)
from app.services.expense_tracker import ExpenseTrackerError
from app.services.gmail_api import GmailAPIError, get_attachment, get_message, list_messages
from app.services.gmail_oauth import (
    GmailOAuthError,
    decrypt_refresh_token,
    refresh_access_token,
)
from app.services.user_pii import UserPIIError, build_statement_password


MAX_DISCOVERY_MESSAGES = 100
MAX_APPROVED_SENDERS = 20
MAX_IMPORT_ATTEMPTS = 4
MAX_SEARCH_SENDERS = 20
MAX_SUBJECT_TERMS = 20
DEFAULT_SEARCH_SENDERS = [
    "creditcardstatement@mail.hsbc.bank.in",
    "statement@idfcfirst.bank.in",
    "emailstatements.cards@hdfcbank.bank.in",
    "cc.statements@axis.bank.in",
    "credit_cards@icici.bank.in",
    "statements@rbl.bank.in",
]
DEFAULT_SUBJECT_TERMS = [
    "Your HSBC Credit Card statement",
    "Your FIRST Millennia Credit Card Statement",
    "Your HDFC Bank - UPI RuPay Credit Card Statement",
    "Your HDFC Bank - Regalia Gold Credit Card Statement",
    "Your HDFC Bank - Swiggy HDFC Bank Credit Card Statement",
    "Flipkart Axis Bank Credit Card Statement",
    "ICICI Bank Credit Card Statement for the period",
    "RBL Bank Platinum Choice Credit Card E-statement dated",
]
STATEMENT_HINTS = re.compile(r"statement|e.?statement|credit.?card|card.?bill|bill", re.I)
SUPPORTED_EXTENSIONS = {".pdf", ".xls", ".xlsx"}
SUPPORTED_MIME_TYPES = {
    "application/pdf",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


class GmailSyncError(Exception):
    def __init__(self, message: str, code: str = "gmail_sync_failed"):
        super().__init__(message)
        self.code = code


async def discover_statements(user_id: ObjectId, days_back: int = 180) -> dict:
    db = get_database()
    connection = await db.gmail_connections.find_one({"user_id": user_id})
    if connection is None:
        raise GmailSyncError("Connect Gmail before looking for statements.", "gmail_not_connected")
    try:
        access_token = await _connection_access_token(connection)
        approved_senders = {sender.lower() for sender in connection.get("approved_senders", [])}
        result = await _discover_with_token(
            user_id,
            connection,
            access_token,
            days_back=days_back,
            approved_senders=approved_senders,
            search_senders={sender.lower() for sender in connection.get("search_senders", DEFAULT_SEARCH_SENDERS)},
            subject_terms=connection.get("subject_terms", DEFAULT_SUBJECT_TERMS),
        )
        await db.gmail_connections.update_one(
            {"_id": connection["_id"], "user_id": user_id},
            {"$set": {"last_sync_at": datetime.now(timezone.utc), "last_sync_status": "complete", "last_sync_error": None}},
        )
        return result
    except GmailOAuthError as error:
        if error.code == "invalid_grant":
            await _mark_connection_reauth(user_id)
        raise GmailSyncError("Gmail authorization needs attention. Reconnect Gmail and try again.", "gmail_authorization_failed") from error
    except GmailAPIError as error:
        if error.status_code == 401:
            await _mark_connection_reauth(user_id)
        raise GmailSyncError(str(error), "gmail_unavailable") from error


async def approve_sender(user_id: ObjectId, sender_email: str) -> dict:
    sender = sender_email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", sender):
        raise GmailSyncError("Enter a valid sender email address.", "invalid_sender")
    db = get_database()
    connection = await db.gmail_connections.find_one({"user_id": user_id})
    if connection is None:
        raise GmailSyncError("Connect Gmail before approving a sender.", "gmail_not_connected")
    senders = {value.lower() for value in connection.get("approved_senders", [])}
    if sender not in senders and len(senders) >= MAX_APPROVED_SENDERS:
        raise GmailSyncError("You can approve up to 20 statement senders.", "sender_limit")
    await db.gmail_connections.update_one(
        {"_id": connection["_id"], "user_id": user_id},
        {
            "$addToSet": {"approved_senders": sender},
            "$set": {"sync_enabled": True, "updated_at": datetime.now(timezone.utc)},
        },
    )
    candidates = await db.gmail_imports.find(
        {"user_id": user_id, "sender_email": sender, "status": "candidate", "sender_verified": True}
    ).limit(MAX_DISCOVERY_MESSAGES).to_list(None)
    queued = 0
    for item in candidates:
        if await _queue_import(user_id, item["_id"]):
            queued += 1
    return {"sender_email": sender, "queued": queued}


async def save_search_filters(
    user_id: ObjectId,
    sender_addresses: list[str],
    subject_terms: list[str],
) -> dict:
    if len(sender_addresses) > MAX_SEARCH_SENDERS:
        raise GmailSyncError("You can add up to 20 Gmail sender filters.", "search_filter_limit")
    if len(subject_terms) > MAX_SUBJECT_TERMS:
        raise GmailSyncError("You can add up to 20 Gmail subject filters.", "search_filter_limit")
    db = get_database()
    connection = await db.gmail_connections.find_one({"user_id": user_id})
    if connection is None:
        raise GmailSyncError("Connect Gmail before changing search filters.", "gmail_not_connected")
    senders = list(dict.fromkeys(value.strip().lower() for value in sender_addresses))
    terms = list(dict.fromkeys(" ".join(value.split()).strip() for value in subject_terms))
    await db.gmail_connections.update_one(
        {"_id": connection["_id"], "user_id": user_id},
        {
            "$set": {
                "search_senders": senders,
                "subject_terms": terms,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    return {"search_senders": senders, "subject_terms": terms}


async def remove_sender(user_id: ObjectId, sender_email: str) -> None:
    db = get_database()
    connection = await db.gmail_connections.find_one({"user_id": user_id})
    if connection is None:
        raise GmailSyncError("Gmail is not connected.", "gmail_not_connected")
    senders = [value for value in connection.get("approved_senders", []) if value.lower() != sender_email.lower()]
    await db.gmail_connections.update_one(
        {"_id": connection["_id"], "user_id": user_id},
        {
            "$set": {
                "approved_senders": senders,
                "sync_enabled": bool(senders),
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    await db.gmail_imports.update_many(
        {"user_id": user_id, "sender_email": sender_email.lower(), "status": "queued"},
        {"$set": {"status": "candidate", "updated_at": datetime.now(timezone.utc)}},
    )


async def ignore_import(user_id: ObjectId, import_id: ObjectId) -> bool:
    result = await get_database().gmail_imports.update_one(
        {"_id": import_id, "user_id": user_id, "status": {"$in": ["candidate", "failed"]}},
        {"$set": {"status": "ignored", "updated_at": datetime.now(timezone.utc)}},
    )
    return result.modified_count == 1


async def queue_import(user_id: ObjectId, import_id: ObjectId) -> bool:
    return await _queue_import(user_id, import_id)


async def _queue_import(user_id: ObjectId, import_id: ObjectId) -> bool:
    now = datetime.now(timezone.utc)
    result = await get_database().gmail_imports.update_one(
        {
            "_id": import_id,
            "user_id": user_id,
            "status": {"$in": ["candidate", "failed", "needs_password"]},
            "attempt_count": {"$lt": MAX_IMPORT_ATTEMPTS},
        },
        {
            "$set": {"status": "queued", "error_code": None, "error_message": None, "updated_at": now},
            "$inc": {"attempt_count": 1},
        },
    )
    return result.modified_count == 1


async def process_import(user_id: ObjectId, import_id: ObjectId, statement_password: str | None = None) -> None:
    db = get_database()
    now = datetime.now(timezone.utc)
    item = await db.gmail_imports.find_one_and_update(
        {"_id": import_id, "user_id": user_id, "status": "queued"},
        {
            "$set": {"status": "processing", "processing_started_at": now, "updated_at": now},
        },
        return_document=ReturnDocument.AFTER,
    )
    if item is None:
        return

    connection = await db.gmail_connections.find_one({"user_id": user_id})
    if connection is None:
        await _mark_import_failed(item, "gmail_disconnected", "Reconnect Gmail to import this statement.")
        return

    try:
        access_token = await _connection_access_token(connection)
        data = await _download_candidate_attachment(access_token, item)
        if len(data) > MAX_STATEMENT_BYTES:
            raise GmailSyncError("The statement file must be 20 MB or smaller.", "file_too_large")
        digest = sha256(data).hexdigest()
        duplicate = await db.credit_card_statements.find_one({"user_id": user_id, "file_hash": digest})
        if duplicate:
            await db.gmail_imports.update_one(
                {"_id": item["_id"], "user_id": user_id},
                {
                    "$set": {
                        "status": "duplicate",
                        "file_hash": digest,
                        "statement_id": duplicate["_id"],
                        "card_id": duplicate["card_id"],
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
            return

        try:
            result = await import_detected_card_statement(
                user_id,
                item["filename"],
                item.get("mime_type"),
                data,
                source_provider="gmail",
                gmail_import_id=item["_id"],
                statement_password=statement_password,
            )
        except StatementPasswordRequired:
            if statement_password is not None:
                raise
            try:
                statement_password = await _automatic_statement_password(user_id, item)
            except UserPIIError as error:
                if error.configuration_error:
                    await _mark_import_failed(item, "password_configuration_error", str(error))
                else:
                    await _mark_import_needs_password(item, str(error))
                return
            if statement_password is None:
                raise
            result = await import_detected_card_statement(
                user_id,
                item["filename"],
                item.get("mime_type"),
                data,
                source_provider="gmail",
                gmail_import_id=item["_id"],
                statement_password=statement_password,
            )
        status = "needs_review" if result["card_detection"]["needs_review"] else "imported"
        await db.gmail_imports.update_one(
            {"_id": item["_id"], "user_id": user_id},
            {
                "$set": {
                    "status": status,
                    "file_hash": result["statement"]["file_hash"],
                    "statement_id": result["statement"]["_id"],
                    "card_id": result["card"]["_id"],
                    "card_detection_reason": result["card_detection"]["reason"],
                    "updated_at": datetime.now(timezone.utc),
                    "completed_at": datetime.now(timezone.utc),
                }
            },
        )
    except StatementAlreadyImported as error:
        await db.gmail_imports.update_one(
            {"_id": item["_id"], "user_id": user_id},
            {
                "$set": {
                    "status": "duplicate",
                    "statement_id": error.statement["_id"],
                    "card_id": error.statement["card_id"],
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except StatementPasswordRequired:
        await _mark_import_needs_password(item, "This PDF is password-protected. Enter its statement password to import it.")
    except InvalidStatementPassword:
        await _mark_import_needs_password(item, "That password did not unlock the statement. Check it and try again.")
    except ExpenseTrackerError:
        await _mark_import_failed(item, "statement_unreadable", "FinBuddy could not read this statement file.")
    except GmailAPIError as error:
        if error.status_code == 401:
            await _mark_connection_reauth(user_id)
        await _mark_import_failed(item, "gmail_attachment_unavailable", str(error))
    except GmailOAuthError as error:
        if error.code == "invalid_grant":
            await _mark_connection_reauth(user_id)
        await _mark_import_failed(item, "gmail_authorization_failed", str(error))
    except GmailSyncError as error:
        await _mark_import_failed(item, error.code, str(error))
    except Exception:
        await _mark_import_failed(item, "import_failed", "FinBuddy could not import this statement. Please retry.")


async def process_queued_imports(user_id: ObjectId | None = None, limit: int = 100) -> int:
    db = get_database()
    stale_before = datetime.now(timezone.utc) - timedelta(minutes=30)
    stale_query = {"status": "processing", "processing_started_at": {"$lt": stale_before}}
    if user_id is not None:
        stale_query["user_id"] = user_id
    await db.gmail_imports.update_many(
        stale_query,
        {"$set": {"status": "queued", "updated_at": datetime.now(timezone.utc)}},
    )

    query = {"status": "queued"}
    if user_id is not None:
        query["user_id"] = user_id
    pending = await db.gmail_imports.find(query).sort("created_at", 1).limit(limit).to_list(None)
    for item in pending:
        await process_import(item["user_id"], item["_id"])
    return len(pending)


async def _automatic_statement_password(user_id: ObjectId, item: dict) -> str | None:
    sender = str(item.get("sender_email") or "").strip().lower()
    connection = await get_database().gmail_connections.find_one({"user_id": user_id})
    approved = {str(value).lower() for value in (connection or {}).get("approved_senders", [])}
    if not item.get("sender_verified") or sender not in approved:
        return None

    password_format = _infer_password_format(sender, str(item.get("subject") or ""))
    if password_format is None:
        return None

    db = get_database()
    user = await db.users.find_one({"_id": user_id})
    if user is None:
        raise UserPIIError("Your account details are unavailable. Please sign in and try again.")

    card = None
    if password_format == "hsbc":
        card = await _match_statement_card(db, user_id, item)
    return build_statement_password(get_settings(), user, password_format, card)


def _infer_password_format(sender: str, subject: str) -> str | None:
    known_senders = {
        "creditcardstatement@mail.hsbc.bank.in": "hsbc",
        "statement@idfcfirst.bank.in": "idfc",
        "emailstatements.cards@hdfcbank.bank.in": "hdfc",
        "cc.statements@axis.bank.in": "axis",
        "credit_cards@icici.bank.in": "icici",
        "statements@rbl.bank.in": "rbl",
    }
    if sender in known_senders:
        return known_senders[sender]
    normalized_subject = re.sub(r"[^a-z0-9]+", " ", subject.lower()).strip()
    for bank, password_format in (("hsbc", "hsbc"), ("idfc", "idfc"), ("hdfc", "hdfc"), ("axis", "axis"), ("icici", "icici"), ("rbl", "rbl")):
        if bank in normalized_subject:
            return password_format
    return None


async def _match_statement_card(db, user_id: ObjectId, item: dict) -> dict:
    cards = await db.credit_cards.find({"user_id": user_id}).to_list(None)
    hsbc_cards = [card for card in cards if "hsbc" in f"{card.get('issuer', '')} {card.get('name', '')}".lower()]
    cards_with_digits = [card for card in hsbc_cards if card.get("encrypted_last_six")]
    if not cards_with_digits:
        raise UserPIIError("Add the last six digits for this HSBC card on the My Cards page first.")
    if len(cards_with_digits) == 1:
        return cards_with_digits[0]

    subject = str(item.get("subject") or "").lower()
    product_match = re.search(r"\(([^)]+)\)", subject)
    product = product_match.group(1) if product_match else subject
    ignored = {"hsbc", "credit", "card", "statement", "your", "the", "for", "and"}
    product_tokens = {token for token in re.findall(r"[a-z0-9]+", product) if token not in ignored}
    ranked = []
    for card in cards_with_digits:
        card_label = f"{card.get('issuer', '')} {card.get('name', '')} {card.get('statement_name', '')}"
        card_tokens = {token for token in re.findall(r"[a-z0-9]+", card_label.lower()) if token not in ignored}
        score = len(product_tokens & card_tokens)
        if score:
            ranked.append((score, card))
    ranked.sort(key=lambda entry: entry[0], reverse=True)
    if ranked and (len(ranked) == 1 or ranked[0][0] > ranked[1][0]):
        return ranked[0][1]
    raise UserPIIError("FinBuddy couldn’t match this HSBC statement to one saved card. Check the card name and digits on My Cards.")


async def delete_gmail_derived_data(user_id: ObjectId) -> dict:
    db = get_database()
    statements = await db.credit_card_statements.find(
        {"user_id": user_id, "source_provider": "gmail"}, {"_id": 1, "card_id": 1}
    ).to_list(None)
    statement_ids = [statement["_id"] for statement in statements]
    affected_card_ids = {statement["card_id"] for statement in statements}
    if statement_ids:
        await db.credit_card_statements.delete_many({"user_id": user_id, "_id": {"$in": statement_ids}})
    await db.gmail_imports.delete_many({"user_id": user_id})

    removed_cards = 0
    for card_id in affected_card_ids:
        remaining = await db.credit_card_statements.count_documents({"user_id": user_id, "card_id": card_id})
        if remaining == 0:
            card = await db.credit_cards.find_one({"_id": card_id, "user_id": user_id, "created_via": "gmail"})
            if card:
                await db.credit_cards.delete_one({"_id": card_id, "user_id": user_id})
                removed_cards += 1
    return {"statements_deleted": len(statement_ids), "cards_deleted": removed_cards}


async def _discover_with_token(
    user_id: ObjectId,
    connection: dict,
    access_token: str,
    *,
    days_back: int,
    approved_senders: set[str],
    search_senders: set[str] | None = None,
    subject_terms: list[str] | None = None,
    trusted_senders_only: bool = False,
) -> dict:
    if trusted_senders_only and not approved_senders:
        return {"discovered": 0, "queued": 0}
    query = f"newer_than:{days_back}d has:attachment"
    configured_senders = search_senders if search_senders is not None else set()
    configured_terms = subject_terms if subject_terms is not None else DEFAULT_SUBJECT_TERMS
    sender_terms = sorted(configured_senders)
    if trusted_senders_only:
        sender_terms = sorted(approved_senders)
    if sender_terms:
        query += " {" + " ".join(f"from:{sender}" for sender in sender_terms) + "}"
    if configured_terms:
        safe_terms = [" ".join(term.replace('"', "").replace("\\", "").split()) for term in configured_terms]
        query += " {" + " ".join(f'subject:"{term}"' for term in safe_terms if term) + "}"
    messages = await list_messages(access_token, query, MAX_DISCOVERY_MESSAGES)
    semaphore = asyncio.Semaphore(8)

    async def load_message(item: dict):
        async with semaphore:
            try:
                return await get_message(access_token, item["id"])
            except GmailAPIError:
                return None

    full_messages = await asyncio.gather(*(load_message(item) for item in messages))
    discovered = 0
    queued_count = 0
    for message in full_messages:
        if not message:
            continue
        headers = {header.get("name", "").lower(): header.get("value", "") for header in message.get("payload", {}).get("headers", [])}
        sender = parseaddr(headers.get("from", ""))[1].lower()
        if not sender:
            continue
        sender_verified = _sender_is_authenticated(headers)
        sender_approved = sender in approved_senders
        if trusted_senders_only and (not sender_approved or not sender_verified):
            continue
        subject = headers.get("subject", "")[:240]
        received_at = _received_at(message.get("internalDate"))
        for part in _attachment_parts(message.get("payload", {})):
            filename = _safe_filename(part.get("filename", ""))
            if not filename or not _supported_attachment(filename, part.get("mimeType", "")):
                continue
            if not STATEMENT_HINTS.search(f"{subject} {filename}"):
                continue
            attachment_id = part.get("body", {}).get("attachmentId") or f"part:{part.get('partId', 'root')}"
            import_id, was_queued = await _upsert_candidate(
                user_id=user_id,
                connection=connection,
                message=message,
                sender=sender,
                sender_verified=sender_verified,
                subject=subject,
                received_at=received_at,
                part=part,
                filename=filename,
                attachment_id=attachment_id,
                sender_approved=sender_approved,
            )
            discovered += 1
            if was_queued:
                queued_count += 1

    return {"discovered": discovered, "queued": queued_count}


async def _upsert_candidate(
    *, user_id: ObjectId, connection: dict, message: dict,
    sender: str, sender_verified: bool, subject: str, received_at: datetime,
    part: dict, filename: str, attachment_id: str, sender_approved: bool,
) -> tuple[ObjectId, bool]:
    db = get_database()
    now = datetime.now(timezone.utc)
    message_id = message["id"]
    identity = {"user_id": user_id, "gmail_message_id": message_id, "attachment_id": attachment_id}
    current = await db.gmail_imports.find_one(identity)
    if current is None:
        # Some Gmail payloads can expose the same MIME part through changing
        # attachment IDs. The message and MIME part ID remain the stable key.
        current = await db.gmail_imports.find_one(
            {"user_id": user_id, "gmail_message_id": message_id, "part_id": part.get("partId", "0")}
        )
    if current:
        if current["status"] in {"candidate", "failed", "needs_password"} and sender_approved and sender_verified:
            queued = await _queue_import(user_id, current["_id"])
            return current["_id"], queued
        return current["_id"], False

    doc = {
        **identity,
        "gmail_connection_id": connection["_id"],
        "sender_email": sender,
        "sender_verified": sender_verified,
        "subject": subject,
        "filename": filename,
        "mime_type": part.get("mimeType") or _mime_type(filename),
        "attachment_size": int(part.get("body", {}).get("size") or 0),
        "part_id": part.get("partId", "0"),
        "received_at": received_at,
        "status": "candidate",
        "attempt_count": 0,
        "created_at": now,
        "updated_at": now,
    }
    try:
        result = await db.gmail_imports.insert_one(doc)
        import_id = result.inserted_id
    except DuplicateKeyError:
        current = await db.gmail_imports.find_one(identity)
        if current is None:
            raise
        import_id = current["_id"]
        if current["status"] != "candidate":
            return import_id, False
    queued = False
    if sender_approved and sender_verified:
        queued = await _queue_import(user_id, import_id)
    return import_id, queued


async def _download_candidate_attachment(access_token: str, item: dict) -> bytes:
    declared_size = int(item.get("attachment_size") or 0)
    if declared_size > MAX_STATEMENT_BYTES:
        raise GmailSyncError("The statement file must be 20 MB or smaller.", "file_too_large")
    if not item.get("attachment_id", "").startswith("part:"):
        return await get_attachment(access_token, item["gmail_message_id"], item["attachment_id"])
    message = await get_message(access_token, item["gmail_message_id"])
    part = next((candidate for candidate in _attachment_parts(message.get("payload", {})) if candidate.get("partId") == item.get("part_id")), None)
    if not part:
        raise GmailSyncError("The statement attachment could not be found in the email.", "attachment_missing")
    encoded = part.get("body", {}).get("data")
    if not encoded:
        raise GmailSyncError("The statement attachment was empty.", "empty_attachment")
    try:
        return base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    except (ValueError, TypeError) as error:
        raise GmailSyncError("Google returned an unreadable attachment.", "attachment_invalid") from error


async def _connection_access_token(connection: dict) -> str:
    settings = get_settings()
    try:
        refresh_token = decrypt_refresh_token(settings, connection["encrypted_refresh_token"])
        return await asyncio.to_thread(refresh_access_token, settings, refresh_token)
    except GmailOAuthError as error:
        if error.code == "invalid_grant":
            await _mark_connection_reauth(connection["user_id"])
        raise
    except (KeyError, TypeError) as error:
        raise GmailSyncError("Gmail credentials are unavailable.", "gmail_credentials_missing") from error


async def _mark_connection_reauth(user_id: ObjectId) -> None:
    await get_database().gmail_connections.update_one(
        {"user_id": user_id},
        {"$set": {"status": "reauth_required", "sync_enabled": False, "updated_at": datetime.now(timezone.utc)}},
    )


async def _mark_import_failed(item: dict, code: str, message: str) -> None:
    await get_database().gmail_imports.update_one(
        {"_id": item["_id"], "user_id": item["user_id"]},
        {
            "$set": {
                "status": "failed",
                "error_code": code,
                "error_message": message[:240],
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )


async def _mark_import_needs_password(item: dict, message: str) -> None:
    await get_database().gmail_imports.update_one(
        {"_id": item["_id"], "user_id": item["user_id"]},
        {
            "$set": {
                "status": "needs_password",
                "error_code": "statement_password_required",
                "error_message": message,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )


def _attachment_parts(payload: dict):
    if payload.get("filename"):
        yield payload
    for part in payload.get("parts", []):
        yield from _attachment_parts(part)


def _sender_is_authenticated(headers: dict) -> bool:
    # Only trust the Authentication-Results header added by Google's inbound
    # mail system. A sender can supply its own similarly named header.
    authentication = headers.get("authentication-results", "")
    if not re.search(r"(?:^|;)\s*mx\.google\.com\s*;", authentication, re.I):
        return False
    return bool(re.search(r"\b(?:spf|dkim|dmarc)=pass\b", authentication, re.I))


def _safe_filename(filename: str) -> str:
    name = PurePosixPath(filename.replace("\\", "/")).name.strip()
    return re.sub(r"[^\w .()\-]", "_", name)[:180]


def _supported_attachment(filename: str, mime_type: str) -> bool:
    extension = PurePosixPath(filename).suffix.lower()
    normalized_type = mime_type.lower()
    return extension in SUPPORTED_EXTENSIONS and (
        not normalized_type
        or normalized_type in SUPPORTED_MIME_TYPES
        or normalized_type == "application/octet-stream"
    )


def _mime_type(filename: str) -> str:
    extension = PurePosixPath(filename).suffix.lower()
    return {
        ".pdf": "application/pdf",
        ".xls": "application/vnd.ms-excel",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }.get(extension, "application/octet-stream")


def _received_at(value: str | int | None) -> datetime:
    try:
        return datetime.fromtimestamp(int(value) / 1000, tz=timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return datetime.now(timezone.utc)
