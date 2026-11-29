# Decision 0001: Gmail statement sync is user initiated

- **Status:** Accepted
- **Date:** 2026-11-29
- **Scope:** Architecture decision for Gmail statement import and sync

## Context

FinBuddy currently imports PDF and spreadsheet credit card statements through an authenticated upload flow. Automatic Gmail fetching requires access to each user's mailbox when the user is not actively using FinBuddy.

The Gmail integration uses FinBuddy's server-side statement processing. Users initiate inbox syncs in the website; the backend fetches matching attachments and processes their contents.

## Decision

Use **user-initiated server-side sync** for the Gmail statement feature. Users connect Gmail to their FinBuddy account through OAuth and press Sync Gmail when they want a new inbox search. The authenticated backend searches eligible messages, fetches trusted-sender attachments, and passes them through FinBuddy's statement import pipeline. Other matching senders remain reviewable candidates.

This provides per-user isolation and lets FinBuddy import and analyze protected statements through its existing statement pipeline. Gmail sync is user initiated; statement parsing and PDF decryption happen on the backend as part of that request.

## Required design constraints

1. **Least requested Gmail access:** Request `https://www.googleapis.com/auth/gmail.readonly` for the initial implementation. Do not request send, modify, delete, or mailbox-settings scopes. This scope permits reading Gmail messages and is classified as restricted by Google; mailbox search filters limit the app's intended processing, but do not narrow the OAuth grant itself.
2. **Per-user ownership:** Every Gmail connection, sync job, import record, and resulting statement must be associated with the authenticated FinBuddy `user_id`. All reads and writes must enforce that ownership.
3. **Credential protection:** Store the long-lived Gmail refresh token and saved statement password details encrypted at rest with separate encryption keys managed outside MongoDB. Keep access tokens short-lived and in memory where possible. Never log OAuth codes, tokens, DOB, card digits, message bodies, or attachment contents.
4. **Minimal retention:** Fetch only eligible statement attachments. Process attachment bytes in memory or short-lived protected temporary storage, then remove them. Do not persist raw emails or original attachments. Persist only connection metadata, sync cursors, import status/deduplication metadata, and the parsed statement data required by FinBuddy.
5. **Existing analysis safeguards:** Reuse the current statement parser and card detector. Preserve PII redaction before any statement text is sent to an LLM. Treat email and statement contents as untrusted input.
6. **User controls:** Provide a way to see connection and sync status, initiate a sync from the website, disconnect the account, and request removal of Gmail-derived data. Disconnect stops future sync and revokes or discards stored credentials. Parsed statements already imported remain in FinBuddy until the user deletes them separately.
7. **Protected statements:** Detect encrypted PDFs and accept the password for that import. DOB and primary-card last six digits may be saved as a single Fernet-encrypted payload using `FINBUDDY_PII_ENCRYPTION_KEY`. Decrypt saved details and statements only in memory. Do not persist generated or manually entered PDF passwords or decrypted attachments.
8. **No mailbox changes:** The integration must not mark messages as read, move, label, send, or delete messages.

## Planned data boundaries

- `gmail_connections`: FinBuddy `user_id`, connected Gmail address, encrypted refresh token, granted scope, connection status, last sync time, and incremental sync cursor.
- `gmail_imports`: FinBuddy `user_id`, Gmail message and attachment identifiers, content hash, status, resulting statement ID, and a safe user-facing error code.
- `users.encrypted_statement_password_details`: one Fernet-encrypted payload containing the user's DOB and primary credit card's last six digits. The API only returns whether these details are saved, never the plaintext or ciphertext.
- Existing `credit_cards` and `credit_card_statements`: continue to hold the detected card and parsed transaction records. No original email or statement file is added to those records.

`gmail_connections` and `gmail_imports` are implemented by the Gmail connection and statement import flows. Sync runs only in response to an authenticated user action; there is no scheduled Render Cron or unattended mailbox polling.

`FINBUDDY_PII_ENCRYPTION_KEY` must be a separately generated Fernet key kept in service secrets, backed up securely, and never stored in MongoDB or checked into source control. Losing it makes saved password details unrecoverable; rotating it requires re-encrypting existing records before retiring the old key.

## Consequences

- The user controls when Gmail is searched and does not need to upload each statement manually. New messages are not discovered until the user runs another sync.
- The feature has a larger trust boundary than manual upload because FinBuddy receives an OAuth credential that can read Gmail messages. Encryption at rest protects stored credentials but does not prevent the authorized backend worker from using them.
- Before public production use, review Google's Gmail OAuth verification and restricted-scope requirements. Google currently classifies `gmail.readonly` as restricted and states that server-side storage or transmission of restricted-scope data requires a security assessment, subject to applicable exceptions.

## References

- [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Gmail synchronization guide](https://developers.google.com/workspace/gmail/api/guides/sync)
