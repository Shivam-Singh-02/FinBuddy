from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, field_validator


class GmailDiscoveryRequest(BaseModel):
    days_back: int = Field(default=180, ge=1, le=365)


class GmailSenderRequest(BaseModel):
    sender_email: EmailStr


class GmailSearchFiltersUpdate(BaseModel):
    sender_addresses: list[EmailStr] = Field(default_factory=list, max_length=20)
    subject_terms: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("sender_addresses", mode="before")
    @classmethod
    def normalize_sender_addresses(cls, values: list[str]) -> list[str]:
        if not isinstance(values, list):
            return values
        return list(dict.fromkeys(str(value).strip().lower() for value in values))

    @field_validator("subject_terms")
    @classmethod
    def normalize_subject_terms(cls, values: list[str]) -> list[str]:
        normalized = []
        for value in values:
            term = " ".join(value.split()).strip()
            if not term or len(term) > 100:
                raise ValueError("Subject terms must contain 1 to 100 characters.")
            if term.lower() not in {item.lower() for item in normalized}:
                normalized.append(term)
        return normalized


class GmailStatementImportRequest(BaseModel):
    password: SecretStr | None = Field(default=None, max_length=256)
    password_format: Literal["idfc", "hdfc", "axis", "icici", "hsbc", "rbl"] | None = None


class GmailPasswordDetailsUpdate(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    date_of_birth: date
    primary_card_last_six: str = Field(pattern=r"^\d{6}$")

    @field_validator("date_of_birth")
    @classmethod
    def birth_date_must_not_be_in_future(cls, value: date) -> date:
        if value > date.today():
            raise ValueError("Date of birth must not be in the future.")
        return value
