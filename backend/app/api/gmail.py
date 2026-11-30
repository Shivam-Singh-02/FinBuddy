import asyncio
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import secrets
from urllib.parse import urlencode

from bson import ObjectId
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from fastapi.responses import RedirectResponse

from app.core.config import get_settings
from app.core.security import get_current_user
from app.db.database import get_database
from app.services.gmail_oauth import (
    GmailOAuthError,
    authorization_url,
    decrypt_refresh_token,
    encrypt_refresh_token,
    exchange_authorization_code,
    fetch_google_account,
    revoke_google_token,
)
from app.schemas.gmail import (
    GmailDiscoveryRequest,
    GmailPasswordDetailsUpdate,
    GmailSearchFiltersUpdate,
    GmailSenderRequest,
    GmailStatementImportRequest,
)
from app.services.gmail_statement_sync import (
    DEFAULT_SEARCH_SENDERS,
    DEFAULT_SUBJECT_TERMS,
    GmailSyncError,
    approve_sender,
    delete_gmail_derived_data,
    discover_statements,
    ignore_import,
    process_import,
    process_queued_imports,
    queue_import,
    remove_sender,
    save_search_filters,
)
from app.services.user_pii import UserPIIError, build_statement_password, encrypt_date_of_birth


router = APIRouter(prefix="/integrations/gmail", tags=["integrations"])
OAUTH_STATE_TTL = timedelta(minutes=10)


@router.get("/password-details")
async def gmail_password_details(response: Response, user=Depends(get_current_user)):
    response.headers["Cache-Control"] = "no-store"
    saved = bool(user.get("encrypted_statement_date_of_birth") or user.get("encrypted_statement_password_details"))
    return {"date_of_birth_saved": saved}


@router.put("/password-details")
async def save_gmail_password_details(payload: GmailPasswordDetailsUpdate, user=Depends(get_current_user)):
    try:
        encrypted_dob = encrypt_date_of_birth(
            get_settings(),
            user["_id"],
            payload.date_of_birth.isoformat(),
        )
    except UserPIIError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    await get_database().users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "encrypted_statement_date_of_birth": encrypted_dob,
                "updated_at": datetime.now(timezone.utc),
            },
            "$unset": {"encrypted_statement_password_details": ""},
        },
    )
    await get_database().gmail_imports.update_many(
        {"user_id": user["_id"], "status": "needs_password"},
        {"$set": {"attempt_count": 0, "updated_at": datetime.now(timezone.utc)}},
    )
    return {"saved": True, "date_of_birth_saved": True}


@router.delete("/password-details")
async def delete_gmail_password_details(user=Depends(get_current_user)):
    await get_database().users.update_one(
        {"_id": user["_id"]},
        {"$unset": {"encrypted_statement_password_details": "", "encrypted_statement_date_of_birth": ""}, "$set": {"updated_at": datetime.now(timezone.utc)}},
    )
    return {"deleted": True}


@router.get("")
async def gmail_status(response: Response, user=Depends(get_current_user)):
    response.headers["Cache-Control"] = "no-store"
    connection = await get_database().gmail_connections.find_one({"user_id": user["_id"]})
    if connection is None:
        return {
            "connected": False,
            "email": None,
            "connected_at": None,
            "status": "disconnected",
            "sync_enabled": False,
            "approved_senders": [],
            "search_senders": DEFAULT_SEARCH_SENDERS,
            "subject_terms": DEFAULT_SUBJECT_TERMS,
            "last_sync_at": None,
        }
    return {
        "connected": True,
        "email": connection["email"],
        "connected_at": connection.get("connected_at"),
        "status": connection.get("status", "connected"),
        "sync_enabled": connection.get("sync_enabled", False),
        "approved_senders": connection.get("approved_senders", []),
        "search_senders": connection.get("search_senders", DEFAULT_SEARCH_SENDERS),
        "subject_terms": connection.get("subject_terms", DEFAULT_SUBJECT_TERMS),
        "last_sync_at": connection.get("last_sync_at"),
    }


@router.put("/filters")
async def gmail_update_search_filters(payload: GmailSearchFiltersUpdate, user=Depends(get_current_user)):
    try:
        return await save_search_filters(
            user["_id"],
            [str(value) for value in payload.sender_addresses],
            payload.subject_terms,
        )
    except GmailSyncError as error:
        raise _sync_http_error(error) from error


@router.post("/discover")
async def gmail_discover(payload: GmailDiscoveryRequest, background_tasks: BackgroundTasks, user=Depends(get_current_user)):
    try:
        result = await discover_statements(user["_id"], payload.days_back)
        if result["queued"]:
            background_tasks.add_task(process_queued_imports, user["_id"], result["queued"])
        return result
    except GmailSyncError as error:
        raise _sync_http_error(error) from error


@router.get("/imports")
async def gmail_imports(
    response: Response,
    status_filter: str | None = Query(default=None, alias="status"),
    user=Depends(get_current_user),
):
    response.headers["Cache-Control"] = "no-store"
    allowed = {"candidate", "queued", "processing", "imported", "needs_review", "needs_password", "duplicate", "failed", "ignored"}
    if status_filter and status_filter not in allowed:
        raise HTTPException(422, "Unsupported Gmail import status.")
    query = {"user_id": user["_id"]}
    if status_filter:
        query["status"] = status_filter
    rows = await get_database().gmail_imports.find(query).sort("received_at", -1).limit(200).to_list(None)
    return [_public_import(row) for row in rows]


@router.post("/imports/{import_id}/import", status_code=202)
async def gmail_import_statement(
    import_id: str,
    background_tasks: BackgroundTasks,
    payload: GmailStatementImportRequest | None = None,
    user=Depends(get_current_user),
):
    if not ObjectId.is_valid(import_id):
        raise HTTPException(404, "Statement candidate not found.")
    if await get_database().gmail_connections.find_one({"user_id": user["_id"]}) is None:
        raise HTTPException(409, "Reconnect Gmail before importing this statement.")
    statement_password = None
    if payload and payload.password and payload.password_format:
        raise HTTPException(422, "Choose a manual password or a saved bank format, not both.")
    if payload and payload.password:
        statement_password = payload.password.get_secret_value()
    elif payload and payload.password_format:
        try:
            card = None
            if payload.card_id:
                if not ObjectId.is_valid(payload.card_id):
                    raise HTTPException(404, "Credit card not found.")
                card = await get_database().credit_cards.find_one({"_id": ObjectId(payload.card_id), "user_id": user["_id"]})
                if card is None:
                    raise HTTPException(404, "Credit card not found.")
            statement_password = build_statement_password(get_settings(), user, payload.password_format, card)
        except UserPIIError as error:
            code = status.HTTP_503_SERVICE_UNAVAILABLE if error.configuration_error else status.HTTP_409_CONFLICT
            raise HTTPException(code, str(error)) from error
    if not await queue_import(user["_id"], ObjectId(import_id)):
        raise HTTPException(409, "This statement cannot be imported in its current state.")
    background_tasks.add_task(process_import, user["_id"], ObjectId(import_id), statement_password)
    return {"queued": True}


@router.post("/senders", status_code=200)
async def gmail_approve_sender(payload: GmailSenderRequest, background_tasks: BackgroundTasks, user=Depends(get_current_user)):
    try:
        result = await approve_sender(user["_id"], str(payload.sender_email))
    except GmailSyncError as error:
        raise _sync_http_error(error) from error
    if result["queued"]:
        background_tasks.add_task(process_queued_imports, user["_id"], 100)
    return result


@router.delete("/senders/{sender_email}")
async def gmail_remove_sender(sender_email: str, user=Depends(get_current_user)):
    try:
        await remove_sender(user["_id"], sender_email)
    except GmailSyncError as error:
        raise _sync_http_error(error) from error
    return {"removed": True}


@router.post("/imports/{import_id}/ignore")
async def gmail_ignore_import(import_id: str, user=Depends(get_current_user)):
    if not ObjectId.is_valid(import_id) or not await ignore_import(user["_id"], ObjectId(import_id)):
        raise HTTPException(404, "Statement candidate not found or already processed.")
    return {"ignored": True}


@router.delete("/data")
async def gmail_delete_data(user=Depends(get_current_user)):
    return await delete_gmail_derived_data(user["_id"])


@router.post("/connect")
async def begin_gmail_connection(user=Depends(get_current_user)):
    settings = get_settings()
    state = secrets.token_urlsafe(32)
    try:
        url = authorization_url(settings, state)
        # Validate the external encryption key before a user completes consent.
        encrypt_refresh_token(settings, "configuration-check")
    except GmailOAuthError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error

    now = datetime.now(timezone.utc)
    await get_database().gmail_oauth_states.insert_one(
        {
            "state_hash": sha256(state.encode()).hexdigest(),
            "user_id": user["_id"],
            "created_at": now,
            "expires_at": now + OAUTH_STATE_TTL,
        }
    )
    return {"authorization_url": url}


@router.get("/callback")
async def gmail_oauth_callback(
    state: str | None = None,
    code: str | None = None,
    error: str | None = None,
):
    if not state or len(state) > 256:
        return _frontend_redirect("error", "invalid_state")

    now = datetime.now(timezone.utc)
    state_record = await get_database().gmail_oauth_states.find_one_and_delete(
        {
            "state_hash": sha256(state.encode()).hexdigest(),
            "expires_at": {"$gt": now},
        }
    )
    if state_record is None:
        return _frontend_redirect("error", "invalid_state")
    if error:
        return _frontend_redirect("cancelled", "")
    if not code:
        return _frontend_redirect("error", "oauth_failed")

    settings = get_settings()
    try:
        tokens = await asyncio.to_thread(exchange_authorization_code, settings, code)
        account = await asyncio.to_thread(fetch_google_account, tokens["access_token"])
        user_id = state_record["user_id"]
        db = get_database()
        previous = await db.gmail_connections.find_one({"user_id": user_id})
        refresh_token = tokens.get("refresh_token")

        if refresh_token:
            encrypted_refresh_token = encrypt_refresh_token(settings, refresh_token)
        elif previous and previous.get("google_subject") == account["sub"]:
            encrypted_refresh_token = previous.get("encrypted_refresh_token")
        else:
            return _frontend_redirect("error", "missing_refresh_token")

        if not encrypted_refresh_token:
            return _frontend_redirect("error", "missing_refresh_token")

        connected_at = now
        if previous and previous.get("google_subject") == account["sub"]:
            connected_at = previous.get("connected_at", now)
        connection = {
            "user_id": user_id,
            "google_subject": account["sub"],
            "email": account["email"].lower(),
            "encrypted_refresh_token": encrypted_refresh_token,
            "granted_scope": tokens.get("scope", ""),
            "status": "connected",
            "approved_senders": previous.get("approved_senders", []) if previous and previous.get("google_subject") == account["sub"] else [],
            "search_senders": previous.get("search_senders", DEFAULT_SEARCH_SENDERS) if previous and previous.get("google_subject") == account["sub"] else DEFAULT_SEARCH_SENDERS,
            "subject_terms": previous.get("subject_terms", DEFAULT_SUBJECT_TERMS) if previous and previous.get("google_subject") == account["sub"] else DEFAULT_SUBJECT_TERMS,
            "sync_enabled": bool(previous and previous.get("google_subject") == account["sub"] and previous.get("approved_senders")),
            "connected_at": connected_at,
            "updated_at": now,
        }
        await db.gmail_connections.update_one(
            {"user_id": user_id},
            {
                "$set": connection,
                "$setOnInsert": {"created_at": now},
            },
            upsert=True,
        )

        if previous and previous.get("google_subject") != account["sub"]:
            try:
                old_token = decrypt_refresh_token(settings, previous["encrypted_refresh_token"])
                await asyncio.to_thread(revoke_google_token, old_token)
            except (GmailOAuthError, KeyError, TypeError):
                pass
    except GmailOAuthError:
        return _frontend_redirect("error", "oauth_failed")
    except (KeyError, TypeError, ValueError):
        return _frontend_redirect("error", "oauth_failed")

    return _frontend_redirect("connected", "")


@router.delete("")
async def disconnect_gmail(user=Depends(get_current_user)):
    db = get_database()
    connection = await db.gmail_connections.find_one_and_delete({"user_id": user["_id"]})
    google_access_revoked = False
    if connection:
        try:
            token = decrypt_refresh_token(
                get_settings(), connection["encrypted_refresh_token"]
            )
            google_access_revoked = await asyncio.to_thread(revoke_google_token, token)
        except (GmailOAuthError, KeyError, TypeError):
            # Local credentials are already removed. The response prompts the
            # user to revoke access from Google if the remote call did not work.
            pass
    return {"disconnected": True, "google_access_revoked": google_access_revoked}


def _frontend_redirect(result: str, reason: str) -> RedirectResponse:
    base_url = get_settings().frontend_base_url.rstrip("/")
    query = {"gmail": result}
    if reason:
        query["reason"] = reason
    return RedirectResponse(
        f"{base_url}/credit-cards/import?{urlencode(query)}",
        status_code=status.HTTP_303_SEE_OTHER,
    )


def _sync_http_error(error: GmailSyncError) -> HTTPException:
    code = status.HTTP_503_SERVICE_UNAVAILABLE if error.code in {"gmail_not_configured", "gmail_unavailable"} else status.HTTP_400_BAD_REQUEST
    if error.code == "gmail_not_connected":
        code = status.HTTP_409_CONFLICT
    return HTTPException(code, str(error))


def _public_import(row: dict) -> dict:
    return {
        "id": str(row["_id"]),
        "sender_email": row.get("sender_email"),
        "sender_verified": row.get("sender_verified", False),
        "subject": row.get("subject"),
        "filename": row.get("filename"),
        "mime_type": row.get("mime_type"),
        "received_at": row.get("received_at"),
        "status": row.get("status"),
        "error_message": row.get("error_message"),
        "card_detection_reason": row.get("card_detection_reason"),
        "card_id": str(row["card_id"]) if row.get("card_id") else None,
        "statement_id": str(row["statement_id"]) if row.get("statement_id") else None,
    }
