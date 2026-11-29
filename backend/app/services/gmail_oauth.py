"""Small Gmail OAuth helpers. Tokens must never be logged or returned to clients."""

import json
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import Settings


GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
OAUTH_SCOPES = ("openid", "email", GMAIL_READONLY_SCOPE)
AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo"
REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke"


class GmailOAuthError(Exception):
    """An OAuth or token-storage failure safe to report without secret values."""

    def __init__(self, message: str, code: str | None = None):
        super().__init__(message)
        self.code = code


def authorization_url(settings: Settings, state: str) -> str:
    if not settings.google_client_id or not settings.google_client_secret:
        raise GmailOAuthError("Gmail connection is not configured on the server.")
    query = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": settings.google_oauth_redirect_uri,
            "response_type": "code",
            "scope": " ".join(OAUTH_SCOPES),
            "access_type": "offline",
            "include_granted_scopes": "true",
            "prompt": "consent",
            "state": state,
        }
    )
    return f"{AUTHORIZATION_ENDPOINT}?{query}"


def exchange_authorization_code(settings: Settings, code: str) -> dict:
    if not settings.google_client_id or not settings.google_client_secret:
        raise GmailOAuthError("Gmail connection is not configured on the server.")
    payload = urlencode(
        {
            "code": code,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "redirect_uri": settings.google_oauth_redirect_uri,
            "grant_type": "authorization_code",
        }
    ).encode()
    response = _post_form(TOKEN_ENDPOINT, payload)
    if not response.get("access_token"):
        raise GmailOAuthError("Google did not return an access token.")
    return response


def refresh_access_token(settings: Settings, refresh_token: str) -> str:
    if not settings.google_client_id or not settings.google_client_secret:
        raise GmailOAuthError("Gmail connection is not configured on the server.")
    payload = urlencode(
        {
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    ).encode()
    response = _post_form(TOKEN_ENDPOINT, payload)
    if not response.get("access_token"):
        raise GmailOAuthError("Google did not return an access token.")
    return response["access_token"]


def fetch_google_account(access_token: str) -> dict:
    request = Request(
        USERINFO_ENDPOINT,
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urlopen(request, timeout=15) as response:
            data = json.loads(response.read())
    except (HTTPError, URLError, TimeoutError, ValueError) as error:
        raise GmailOAuthError("Unable to verify the connected Google account.") from error
    if not data.get("sub") or not data.get("email") or not data.get("email_verified"):
        raise GmailOAuthError("Google did not verify the connected email address.")
    return data


def encrypt_refresh_token(settings: Settings, refresh_token: str) -> str:
    if not settings.gmail_token_encryption_key:
        raise GmailOAuthError("Gmail token encryption is not configured on the server.")
    try:
        return Fernet(settings.gmail_token_encryption_key.encode()).encrypt(refresh_token.encode()).decode()
    except (ValueError, TypeError) as error:
        raise GmailOAuthError("Gmail token encryption key is invalid.") from error


def decrypt_refresh_token(settings: Settings, encrypted_token: str) -> str:
    if not settings.gmail_token_encryption_key:
        raise GmailOAuthError("Gmail token encryption is not configured on the server.")
    try:
        return Fernet(settings.gmail_token_encryption_key.encode()).decrypt(encrypted_token.encode()).decode()
    except (InvalidToken, ValueError, TypeError) as error:
        raise GmailOAuthError("Stored Gmail credentials could not be decrypted.") from error


def revoke_google_token(token: str) -> bool:
    payload = urlencode({"token": token}).encode()
    try:
        _post_form(REVOCATION_ENDPOINT, payload)
    except GmailOAuthError:
        return False
    return True


def _post_form(url: str, payload: bytes) -> dict:
    request = Request(
        url,
        data=payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=15) as response:
            body = response.read()
    except HTTPError as error:
        code = None
        try:
            error_payload = json.loads(error.read())
            code = error_payload.get("error")
        except (ValueError, AttributeError):
            pass
        raise GmailOAuthError("Google OAuth request failed.", code=code) from error
    except (URLError, TimeoutError) as error:
        raise GmailOAuthError("Google OAuth request failed.") from error
    try:
        return json.loads(body) if body else {}
    except ValueError as error:
        raise GmailOAuthError("Google returned an invalid OAuth response.") from error
