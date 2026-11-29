from pydantic import BaseModel, EmailStr, Field, SecretStr


class GmailDiscoveryRequest(BaseModel):
    days_back: int = Field(default=180, ge=1, le=365)


class GmailSenderRequest(BaseModel):
    sender_email: EmailStr


class GmailStatementImportRequest(BaseModel):
    password: SecretStr | None = Field(default=None, max_length=256)
