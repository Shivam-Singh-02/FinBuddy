# Decision 0001: Gmail statement sync is user initiated

- **Status:** Accepted
- **Date:** 2026-11-29
- **Scope:** Architecture decision for Gmail statement import and sync

## Context

FinBuddy currently imports PDF and spreadsheet credit card statements through an authenticated upload flow. Automatic Gmail fetching requires access to each user's mailbox when the user is not actively using FinBuddy.

The product also has a privacy goal that each user's financial data is private to that user. With server-side Gmail access, a strict guarantee that the backend operator can never access plaintext data cannot be provided: the backend must obtain Gmail attachments and parse their contents when a user requests a sync.

## Decision

Use **user-initiated server-side sync** for the Gmail statement feature. Users connect Gmail to their FinBuddy account through OAuth and press Sync Gmail when they want a new inbox search. The authenticated backend searches eligible messages, fetches trusted-sender attachments, and passes them through FinBuddy's statement import pipeline. Other matching senders remain reviewable candidates.

This is a deliberate choice of unattended convenience. It provides per-user isolation and security controls, but **does not provide client-side-only or zero-knowledge decryption**. The backend can technically use a connected Gmail refresh token and access statement contents while processing. Privileged access to the application runtime or its key-management controls could expose this data.

## Required design constraints

1. **Least requested Gmail access:** Request `https://www.googleapis.com/auth/gmail.readonly` for the initial implementation. Do not request send, modify, delete, or mailbox-settings scopes. This scope permits reading Gmail messages and is classified as restricted by Google; mailbox search filters limit the app's intended processing, but do not narrow the OAuth grant itself.
2. **Per-user ownership:** Every Gmail connection, sync job, import record, and resulting statement must be associated with the authenticated FinBuddy `user_id`. All reads and writes must enforce that ownership.
3. **Credential protection:** Store the long-lived refresh token encrypted at rest with an encryption key managed outside MongoDB. Keep access tokens short-lived and in memory where possible. Never log OAuth codes, tokens, message bodies, or attachment contents.
4. **Minimal retention:** Fetch only eligible statement attachments. Process attachment bytes in memory or short-lived protected temporary storage, then remove them. Do not persist raw emails or original attachments. Persist only connection metadata, sync cursors, import status/deduplication metadata, and the parsed statement data required by FinBuddy.
5. **Existing analysis safeguards:** Reuse the current statement parser and card detector. Preserve PII redaction before any statement text is sent to an LLM. Treat email and statement contents as untrusted input.
6. **User controls:** Provide a way to see connection and sync status, initiate a sync from the website, disconnect the account, and request removal of Gmail-derived data. Disconnect stops future sync and revokes or discards stored credentials. Parsed statements already imported remain in FinBuddy until the user deletes them separately.
7. **Protected statements:** Detect encrypted PDFs and request the password from the user for that import. Decrypt only in memory, do not persist the password or decrypted attachment, and leave the import waiting for the user. Future encrypted statements require another password entry unless a separate, explicitly opted-in password-vault design is approved.
7. **No mailbox changes:** The integration must not mark messages as read, move, label, send, or delete messages.

## Planned data boundaries

- `gmail_connections`: FinBuddy `user_id`, connected Gmail address, encrypted refresh token, granted scope, connection status, last sync time, and incremental sync cursor.
- `gmail_imports`: FinBuddy `user_id`, Gmail message and attachment identifiers, content hash, status, resulting statement ID, and a safe user-facing error code.
- Existing `credit_cards` and `credit_card_statements`: continue to hold the detected card and parsed transaction records. No original email or statement file is added to those records.

`gmail_connections` and `gmail_imports` are implemented by the Gmail connection and statement import flows. Sync runs only in response to an authenticated user action; there is no scheduled Render Cron or unattended mailbox polling.

## Consequences

- The user controls when Gmail is searched and does not need to upload each statement manually. New messages are not discovered until the user runs another sync.
- The feature has a larger trust boundary than manual upload because FinBuddy receives an OAuth credential that can read Gmail messages. Encryption at rest protects stored credentials but does not prevent the authorized backend worker from using them.
- Before public production use, review Google's Gmail OAuth verification and restricted-scope requirements. Google currently classifies `gmail.readonly` as restricted and states that server-side storage or transmission of restricted-scope data requires a security assessment, subject to applicable exceptions.
- If the product later requires a guarantee that only the end user's device can decrypt financial data, this server-side access decision must be revisited. A client-side or user-operated sync agent would be needed.

## References

- [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Gmail synchronization guide](https://developers.google.com/workspace/gmail/api/guides/sync)
