"""Encryption helpers for user-provided statement password details."""

import json
import re
import unicodedata
from datetime import date

from bson import ObjectId
from cryptography.fernet import Fernet, InvalidToken

from app.core.config import Settings


class UserPIIError(Exception):
    """A safe-to-display error for encrypted user password details."""

    def __init__(self, message: str, *, configuration_error: bool = False):
        super().__init__(message)
        self.configuration_error = configuration_error


def encrypt_statement_password_details(
    settings: Settings,
    user_id: ObjectId,
    date_of_birth: str,
    primary_card_last_six: str,
) -> str:
    payload = json.dumps(
        {
            "purpose": "statement-password-details",
            "user_id": str(user_id),
            "date_of_birth": date_of_birth,
            "primary_card_last_six": primary_card_last_six,
        },
        separators=(",", ":"),
    ).encode()
    return _fernet(settings).encrypt(payload).decode()


def decrypt_statement_password_details(
    settings: Settings,
    user_id: ObjectId,
    encrypted_details: str,
) -> dict[str, str]:
    try:
        payload = json.loads(_fernet(settings).decrypt(encrypted_details.encode()))
    except (InvalidToken, ValueError, TypeError, UnicodeDecodeError) as error:
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.") from error
    if not isinstance(payload, dict) or payload.get("purpose") != "statement-password-details" or payload.get("user_id") != str(user_id):
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.")
    date_of_birth = payload.get("date_of_birth")
    primary_card_last_six = payload.get("primary_card_last_six")
    if not isinstance(date_of_birth, str) or not isinstance(primary_card_last_six, str):
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.")
    return {
        "date_of_birth": date_of_birth,
        "primary_card_last_six": primary_card_last_six,
    }


def encrypt_date_of_birth(settings: Settings, user_id: ObjectId, date_of_birth: str) -> str:
    payload = json.dumps(
        {"purpose": "statement-date-of-birth", "user_id": str(user_id), "date_of_birth": date_of_birth},
        separators=(",", ":"),
    ).encode()
    return _fernet(settings).encrypt(payload).decode()


def decrypt_date_of_birth(settings: Settings, user_id: ObjectId, encrypted_value: str) -> str:
    try:
        payload = json.loads(_fernet(settings).decrypt(encrypted_value.encode()))
    except (InvalidToken, ValueError, TypeError, UnicodeDecodeError) as error:
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.") from error
    if not isinstance(payload, dict) or payload.get("purpose") != "statement-date-of-birth" or payload.get("user_id") != str(user_id):
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.")
    value = payload.get("date_of_birth")
    if not isinstance(value, str):
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.")
    return value


def encrypt_card_last_six(settings: Settings, user_id: ObjectId, card_id: ObjectId, last_six: str) -> str:
    if not re.fullmatch(r"\d{6}", last_six):
        raise UserPIIError("Enter the last six digits of the card.")
    payload = json.dumps(
        {"purpose": "credit-card-last-six", "user_id": str(user_id), "card_id": str(card_id), "last_six": last_six},
        separators=(",", ":"),
    ).encode()
    return _fernet(settings).encrypt(payload).decode()


def decrypt_card_last_six(settings: Settings, user_id: ObjectId, card_id: ObjectId, encrypted_value: str) -> str:
    try:
        payload = json.loads(_fernet(settings).decrypt(encrypted_value.encode()))
    except (InvalidToken, ValueError, TypeError, UnicodeDecodeError) as error:
        raise UserPIIError("Saved card digits could not be decrypted. Please enter them again.") from error
    if not isinstance(payload, dict) or payload.get("purpose") != "credit-card-last-six" or payload.get("user_id") != str(user_id) or payload.get("card_id") != str(card_id):
        raise UserPIIError("Saved card digits could not be decrypted. Please enter them again.")
    last_six = payload.get("last_six")
    if not isinstance(last_six, str) or not re.fullmatch(r"\d{6}", last_six):
        raise UserPIIError("Saved card digits could not be decrypted. Please enter them again.")
    return last_six


def build_statement_password(
    settings: Settings,
    user: dict,
    password_format: str,
    card: dict | None = None,
) -> str:
    user_id = user["_id"]
    encrypted_dob = user.get("encrypted_statement_date_of_birth")
    if encrypted_dob:
        date_of_birth = decrypt_date_of_birth(settings, user_id, encrypted_dob)
    else:
        # Read existing encrypted DOB records until users save the new DOB-only setting.
        encrypted_details = user.get("encrypted_statement_password_details")
        if not encrypted_details:
            raise UserPIIError("Save your date of birth in statement password details first.")
        date_of_birth = decrypt_statement_password_details(settings, user_id, encrypted_details)["date_of_birth"]
    try:
        birth_date = date.fromisoformat(date_of_birth)
    except ValueError as error:
        raise UserPIIError("Saved password details could not be decrypted. Please save them again.") from error

    ddmm = birth_date.strftime("%d%m")
    ddmmyy = birth_date.strftime("%d%m%y")
    if password_format == "idfc":
        return ddmm
    if password_format in {"hdfc", "axis", "icici", "rbl"}:
        name = unicodedata.normalize("NFD", user.get("full_name", ""))
        name_prefix = re.sub(r"[^a-z]", "", name.casefold())[:4]
        if len(name_prefix) < 4:
            raise UserPIIError("Your profile name needs at least four letters to build this password.")
        if password_format == "icici":
            return f"{name_prefix}{ddmm}"
        if password_format in {"hdfc", "axis"}:
            return f"{name_prefix.upper()}{ddmm}"
        return f"{name_prefix.upper()}{ddmmyy}"
    if password_format == "hsbc":
        if card is None or not card.get("encrypted_last_six"):
            raise UserPIIError("Enter the last six digits for this card on the My Cards page first.")
        last_six = decrypt_card_last_six(settings, user_id, card["_id"], card["encrypted_last_six"])
        return f"{ddmmyy}{last_six}"
    raise UserPIIError("Choose a supported bank password format.")


def _fernet(settings: Settings) -> Fernet:
    if not settings.finbuddy_pii_encryption_key:
        raise UserPIIError("Personal data encryption is not configured on the server.", configuration_error=True)
    try:
        return Fernet(settings.finbuddy_pii_encryption_key.encode())
    except (ValueError, TypeError) as error:
        raise UserPIIError("Personal data encryption key is invalid.", configuration_error=True) from error
