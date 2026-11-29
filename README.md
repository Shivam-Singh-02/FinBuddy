# FinBuddy

FinBuddy is a personal finance tracker with a React frontend, a FastAPI backend, and MongoDB for persistence. The current backend targets Python 3.13.13, and the first version supports:

- user authentication
- bank account tracking with dated balance snapshots
- investment tracking for mutual funds, FDs, stocks, and similar assets
- PDF/Excel account statement imports for categorical expense reports
- dashboard summaries and trend charts for weekly and monthly portfolio movement

## Stack

- Frontend: React + TypeScript + Vite + Recharts
- Backend: FastAPI + PyMongo Async + PyJWT + pwdlib
- Database: MongoDB Atlas

## Project structure

```text
.
├── backend
│   ├── app
│   ├── requirements.txt
│   └── .env.example
├── frontend
│   ├── src
│   ├── package.json
│   └── .env.example
└── README.md
```

## Backend setup

```bash
cd backend
python3.13 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload
```

Set `MONGODB_URI`, `MONGODB_DATABASE`, and `JWT_SECRET_KEY` in `backend/.env`.
Expense statement extraction supports Amazon Bedrock and OpenAI. Before text is sent to either provider, FinBuddy locally redacts common card/account identifiers, emails and UPI IDs, phone numbers, Indian PAN/Aadhaar-like numbers, expiry/CVV/OTP values, and labeled cardholder/contact/address fields. This rule-based redaction may not detect unlabelled names or every country-specific identifier. For Kimi K3 through Bedrock, set `LLM_PROVIDER=bedrock`, use a Bedrock API key, and set `BEDROCK_MODEL=us.moonshotai.kimi-k3` with `BEDROCK_REGION=us-east-1`. FinBuddy falls back to a local heuristic parser if the selected provider is unavailable.

For Gmail statement imports, enable the Gmail API in a Google Cloud project and configure an OAuth web client. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GMAIL_TOKEN_ENCRYPTION_KEY`, `FINBUDDY_PII_ENCRYPTION_KEY`, and `FRONTEND_BASE_URL` in `backend/.env`. The local callback URI is `http://localhost:8000/api/integrations/gmail/callback`; register that exact value as an authorized redirect URI in Google Cloud. Generate each encryption key separately with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep them outside MongoDB.

On the Credit Cards page, connect Gmail and select **Sync Gmail now** whenever you want FinBuddy to check the last six months. Statements from trusted senders are queued for import; other matches remain for your review. The statement password details section lets users save DOB and the primary card’s last six digits. FinBuddy encrypts both with the separate `FINBUDDY_PII_ENCRYPTION_KEY` before storing them in the user's MongoDB record. The key is kept outside MongoDB; do not reuse `GMAIL_TOKEN_ENCRYPTION_KEY`. When a user chooses a bank format, the backend decrypts those details in memory and generates the statement password. HDFC and Axis use the first four letters of the FinBuddy profile name in capitals followed by `DDMM`; ICICI uses lowercase letters followed by `DDMM`; IDFC FIRST uses `DDMM`; HSBC uses `DDMMYY` followed by the stored primary-card last six digits; RBL uses capital letters followed by `DDMMYY`. The generated password and decrypted PDF are used only for that import and are not saved. A user may instead enter a manual password, which is also used only for that import. Gmail is checked only when the user requests a sync; there is no scheduled Render Cron. The Gmail `gmail.readonly` scope is restricted by Google; public launch requires completing the applicable OAuth verification and security assessment.

## Frontend setup

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

Set `VITE_API_BASE_URL` in `frontend/.env` if your API is not running at `http://localhost:8000/api`.

## Initial API surface

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `GET /api/accounts`
- `POST /api/accounts`
- `POST /api/accounts/{account_id}/entries`
- `GET /api/investments`
- `POST /api/investments`
- `POST /api/investments/{investment_id}/entries`
- `GET /api/dashboard/summary`
- `GET /api/dashboard/trends?period=weekly|monthly`
- `POST /api/expenses/import`
- `GET /api/expenses/reports`

## Next enhancements

- category tags and notes filters
- liabilities and net worth minus debt
- edit and delete flows
- richer dashboard comparisons and allocations
- CSV import/export
