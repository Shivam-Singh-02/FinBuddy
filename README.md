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

For Gmail statement imports, enable the Gmail API in a Google Cloud project and configure an OAuth web client. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GMAIL_TOKEN_ENCRYPTION_KEY`, and `FRONTEND_BASE_URL` in `backend/.env`. The local callback URI is `http://localhost:8000/api/integrations/gmail/callback`; register that exact value as an authorized redirect URI in Google Cloud. Generate the token encryption key with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep it outside MongoDB.

On the Credit Cards page, connect Gmail, search the last six months, and manually import candidates or trust a verified sender for automatic imports. Password-protected PDFs appear as requiring a password; enter it in the app to import that statement. The password is used in memory for that import only and is not saved, so later protected statements from that sender need another entry. The Render Blueprint at `render.yaml` defines a daily cron at 09:00 India time (03:30 UTC); enter the existing backend's MongoDB, Google OAuth, token encryption, and Bedrock values when creating the cron service. Render cron jobs have a minimum $1/month charge. Deploying that Blueprint is separate from deploying the API and requires confirming the service and environment values in Render. The Gmail `gmail.readonly` scope is restricted by Google; public launch requires completing the applicable OAuth verification and security assessment. This server-side sync means the backend can access statement contents while processing, and does not provide zero-knowledge encryption.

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
