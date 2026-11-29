from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, field_validator


class GmailDiscoveryRequest(BaseModel):
    days_back: int = Field(default=180, ge=1, le=365)


class GmailSenderRequest(BaseModel):
    sender_email: EmailStr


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
