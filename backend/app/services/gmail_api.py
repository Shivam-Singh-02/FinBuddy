import asyncio
import base64
import json
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen


GMAIL_API_ROOT = "https://gmail.googleapis.com/gmail/v1/users/me"
MAX_API_RESPONSE_BYTES = 32 * 1024 * 1024


class GmailAPIError(Exception):
    def __init__(self, message: str, status_code: int | None = None, code: str | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


async def list_messages(access_token: str, query: str, max_results: int = 100) -> list[dict]:
    payload = await _get_json(
        access_token,
        "/messages",
        {"q": query, "maxResults": min(max_results, 100)},
    )
    return payload.get("messages", [])


async def get_message(access_token: str, message_id: str) -> dict:
    return await _get_json(
        access_token,
        f"/messages/{quote(message_id, safe='')}",
        {"format": "full"},
    )


async def get_attachment(access_token: str, message_id: str, attachment_id: str) -> bytes:
    payload = await _get_json(
        access_token,
        f"/messages/{quote(message_id, safe='')}/attachments/{quote(attachment_id, safe='')}",
        {},
    )
    encoded = payload.get("data")
    if not encoded:
        raise GmailAPIError("The statement attachment was empty.")
    try:
        return base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    except (ValueError, TypeError) as error:
        raise GmailAPIError("Google returned an unreadable attachment.") from error


async def _get_json(access_token: str, path: str, params: dict) -> dict:
    url = f"{GMAIL_API_ROOT}{path}"
    if params:
        url = f"{url}?{urlencode(params)}"
    return await asyncio.to_thread(_get_json_sync, url, access_token)


def _get_json_sync(url: str, access_token: str) -> dict:
    request = Request(url, headers={"Authorization": f"Bearer {access_token}"})
    try:
        with urlopen(request, timeout=30) as response:
            payload = response.read(MAX_API_RESPONSE_BYTES + 1)
            if len(payload) > MAX_API_RESPONSE_BYTES:
                raise GmailAPIError("Gmail returned an attachment larger than FinBuddy can process.")
    except HTTPError as error:
        status_code = error.code
        code = None
        try:
            body = json.loads(error.read())
            api_error = body.get("error", {})
            code = str(api_error.get("status") or api_error.get("code") or "") or None
        except (ValueError, AttributeError):
            pass
        if status_code == 401:
            message = "Google authorization expired or was revoked."
        elif status_code == 429:
            message = "Gmail is temporarily rate-limiting this request."
        else:
            message = "Gmail could not complete the request."
        raise GmailAPIError(message, status_code=status_code, code=code) from error
    except (URLError, TimeoutError) as error:
        raise GmailAPIError("Gmail is temporarily unavailable.") from error
    try:
        return json.loads(payload)
    except (ValueError, TypeError) as error:
        raise GmailAPIError("Gmail returned an invalid response.") from error
