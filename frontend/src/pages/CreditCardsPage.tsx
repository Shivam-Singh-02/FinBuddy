import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { ApiError } from "../api/client";
import { approveGmailSender, beginGmailConnection, createCreditCard, deleteCreditCard, deleteGmailDerivedData, deleteGmailPasswordDetails, discoverGmailStatements, disconnectGmail, fetchCardAnalysis, fetchCreditCards, fetchGmailConnection, fetchGmailImports, fetchGmailPasswordDetails, ignoreGmailImport, importAndDetectCardStatement, importCardStatement, queueGmailImport, removeGmailSender, saveGmailPasswordDetails, saveGmailSearchFilters, updateCardTransactionCategory, updateCreditCard, type GmailConnectionStatus, type GmailImport, type GmailPasswordDetailsStatus, type GmailPasswordFormat } from "../api/finance";
import type { CardAnalysis, CreditCard } from "../api/types";
import { useAuth } from "../contexts/AuthContext";
import { AppShell } from "../layouts/AppShell";
import { formatCurrency, formatDate } from "../utils/format";

const CATEGORIES = ["Food & Dining", "Groceries", "Shopping", "Transport", "Travel", "Bills & Utilities", "Rent & Housing", "Healthcare", "Entertainment", "Education", "Fees & Charges", "Transfers", "Investments", "Income", "Other"];
const DEFAULT_GMAIL_SEARCH_SENDERS = [
  "creditcardstatement@mail.hsbc.bank.in",
  "statement@idfcfirst.bank.in",
  "emailstatements.cards@hdfcbank.bank.in",
  "cc.statements@axis.bank.in",
  "credit_cards@icici.bank.in",
  "statements@rbl.bank.in",
];
const DEFAULT_GMAIL_SUBJECT_TERMS = [
  "Your HSBC Credit Card statement",
  "Your FIRST Millennia Credit Card Statement",
  "Your HDFC Bank - UPI RuPay Credit Card Statement",
  "Your HDFC Bank - Regalia Gold Credit Card Statement",
  "Your HDFC Bank - Swiggy HDFC Bank Credit Card Statement",
  "Flipkart Axis Bank Credit Card Statement",
  "ICICI Bank Credit Card Statement for the period",
  "RBL Bank Platinum Choice Credit Card E-statement dated",
];
type ImportNotice = { card: CreditCard; needsReview: boolean; reason?: string | null };

export function CreditCardsPage() {
  const { token } = useAuth();
  const { cardId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const overall = location.pathname === "/credit-cards/analysis";
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [analysis, setAnalysis] = useState<CardAnalysis | null>(null);
  const [issuer, setIssuer] = useState("");
  const [name, setName] = useState("");
  const [lastFour, setLastFour] = useState("");
  const [limit, setLimit] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<ImportNotice | null>(null);
  const [reviewIssuer, setReviewIssuer] = useState("");
  const [reviewName, setReviewName] = useState("");
  const [reviewLastFour, setReviewLastFour] = useState("");
  const [gmailConnection, setGmailConnection] = useState<GmailConnectionStatus | null>(null);
  const [gmailImports, setGmailImports] = useState<GmailImport[]>([]);
  const [gmailPasswords, setGmailPasswords] = useState<Record<string, string>>({});
  const [senderInput, setSenderInput] = useState("");
  const [searchSendersInput, setSearchSendersInput] = useState(DEFAULT_GMAIL_SEARCH_SENDERS.join("\n"));
  const [subjectTermsInput, setSubjectTermsInput] = useState(DEFAULT_GMAIL_SUBJECT_TERMS.join("\n"));
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailError, setGmailError] = useState("");
  const [gmailNotice, setGmailNotice] = useState("");
  const [passwordDetails, setPasswordDetails] = useState<GmailPasswordDetailsStatus | null>(null);
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [primaryCardLastSix, setPrimaryCardLastSix] = useState("");
  const [passwordDetailsBusy, setPasswordDetailsBusy] = useState(false);
  const [passwordDetailsError, setPasswordDetailsError] = useState("");
  const [passwordDetailsNotice, setPasswordDetailsNotice] = useState("");

  useEffect(() => {
    if (!token) return;
    void fetchGmailConnection(token)
      .then(setGmailConnection)
      .catch((value) => setGmailError(value instanceof ApiError ? value.message : "Unable to check Gmail connection."));
    void fetchGmailPasswordDetails(token)
      .then(setPasswordDetails)
      .catch((value) => setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to check saved statement password details."));
  }, [token]);

  useEffect(() => {
    if (!gmailConnection) return;
    setSearchSendersInput((gmailConnection.search_senders ?? DEFAULT_GMAIL_SEARCH_SENDERS).join("\n"));
    setSubjectTermsInput((gmailConnection.subject_terms ?? DEFAULT_GMAIL_SUBJECT_TERMS).join("\n"));
  }, [gmailConnection]);

  const reloadGmailImports = useCallback(async () => {
    if (!token || !gmailConnection?.connected) { setGmailImports([]); return; }
    try { setGmailImports(await fetchGmailImports(token)); }
    catch (value) { setGmailError(value instanceof ApiError ? value.message : "Unable to load Gmail statement candidates."); }
  }, [token, gmailConnection?.connected]);

  useEffect(() => { void reloadGmailImports(); }, [reloadGmailImports]);
  useEffect(() => {
    if (!gmailImports.some((item) => item.status === "queued" || item.status === "processing")) return;
    const timer = window.setInterval(() => void reloadGmailImports(), 2500);
    return () => window.clearInterval(timer);
  }, [gmailImports, reloadGmailImports]);

  const reload = useCallback(async () => {
    if (!token) return;
    setError("");
    try {
      const [cardList, report] = await Promise.all([fetchCreditCards(token), fetchCardAnalysis(token, cardId)]);
      setCards(cardList);
      setAnalysis(report);
    } catch (value) {
      setError(value instanceof ApiError ? value.message : "Unable to load card data.");
    }
  }, [token, cardId]);

  useEffect(() => { void reload(); }, [reload]);

  async function handleConnectGmail() {
    if (!token) return;
    setGmailBusy(true); setGmailError("");
    try {
      const result = await beginGmailConnection(token);
      window.location.assign(result.authorization_url);
    } catch (value) {
      setGmailError(value instanceof ApiError ? value.message : "Unable to start Gmail connection.");
      setGmailBusy(false);
    }
  }

  async function handleDisconnectGmail() {
    if (!token) return;
    setGmailBusy(true); setGmailError("");
    try {
      const result = await disconnectGmail(token);
      setGmailConnection({ connected: false, email: null, connected_at: null });
      setGmailImports([]);
      if (!result.google_access_revoked) setGmailError("FinBuddy removed the saved connection, but Google did not confirm access revocation. You can revoke FinBuddy from your Google Account connections.");
    } catch (value) {
      setGmailError(value instanceof ApiError ? value.message : "Unable to disconnect Gmail.");
    } finally { setGmailBusy(false); }
  }

  async function handleDiscoverGmail() {
    if (!token) return;
    setGmailBusy(true); setGmailError(""); setGmailNotice("");
    try {
      const result = await discoverGmailStatements(token);
      await Promise.all([
        reloadGmailImports(),
        fetchGmailConnection(token).then(setGmailConnection),
      ]);
      setGmailNotice(result.discovered
        ? `Gmail checked: ${result.discovered} statement attachment${result.discovered === 1 ? "" : "s"} found; ${result.queued} trusted statement${result.queued === 1 ? "" : "s"} queued for import.`
        : "Gmail checked. No statement attachments were found in the last six months.");
    }
    catch (value) { setGmailError(value instanceof ApiError ? value.message : "Unable to search Gmail for statements."); }
    finally { setGmailBusy(false); }
  }

  async function handleSaveGmailSearchFilters(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    const senderAddresses = [...new Set(searchSendersInput.split(/[\n,]+/).map((value) => value.trim().toLowerCase()).filter(Boolean))];
    const subjectTerms = [...new Set(subjectTermsInput.split(/\n+/).map((value) => value.trim()).filter(Boolean))];
    setGmailBusy(true); setGmailError(""); setGmailNotice("");
    try {
      const filters = await saveGmailSearchFilters(token, senderAddresses, subjectTerms);
      setGmailConnection((current) => current ? { ...current, ...filters } : current);
      setGmailNotice("Gmail search filters saved.");
    } catch (value) {
      setGmailError(value instanceof ApiError ? value.message : "Unable to save Gmail search filters.");
    } finally { setGmailBusy(false); }
  }

  async function handleGmailImport(action: () => Promise<unknown>) {
    setGmailBusy(true); setGmailError("");
    try { await action(); await reloadGmailImports(); await reload(); }
    catch (value) { setGmailError(value instanceof ApiError ? value.message : "Unable to update this Gmail statement."); }
    finally { setGmailBusy(false); }
  }

  async function handleSavePasswordDetails(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setPasswordDetailsBusy(true); setPasswordDetailsError(""); setPasswordDetailsNotice("");
    try {
      const result = await saveGmailPasswordDetails(token, dateOfBirth, primaryCardLastSix);
      setPasswordDetails(result);
      setDateOfBirth(""); setPrimaryCardLastSix("");
      setGmailPasswords({});
      setPasswordDetailsNotice("Your statement password details are encrypted and saved.");
    } catch (value) {
      setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to save statement password details.");
    } finally { setPasswordDetailsBusy(false); }
  }

  async function handleDeletePasswordDetails() {
    if (!token || !window.confirm("Remove your saved date of birth and primary card digits? Imported statements will remain.")) return;
    setPasswordDetailsBusy(true); setPasswordDetailsError(""); setPasswordDetailsNotice("");
    try {
      await deleteGmailPasswordDetails(token);
      setPasswordDetails({ date_of_birth_saved: false, primary_card_last_six_saved: false });
      setGmailPasswords({});
      setPasswordDetailsNotice("Saved statement password details removed.");
    } catch (value) {
      setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to remove saved statement password details.");
    } finally { setPasswordDetailsBusy(false); }
  }

  async function handleImportWithSavedDetails(importId: string, passwordFormat: GmailPasswordFormat) {
    if (!token) return;
    await handleGmailImport(async () => {
      await queueGmailImport(token, importId, undefined, passwordFormat);
      setGmailPasswords((current) => { const remaining = { ...current }; delete remaining[importId]; return remaining; });
    });
  }

  async function handleApproveSender(sender: string) {
    if (!token) return;
    await handleGmailImport(() => approveGmailSender(token, sender));
    setGmailConnection((current) => current ? { ...current, approved_senders: [...new Set([...(current.approved_senders ?? []), sender])], sync_enabled: true } : current);
  }

  async function handleDeleteGmailData() {
    if (!token || !window.confirm("Delete all statements imported from Gmail and any Gmail-created cards that have no other statements?")) return;
    await handleGmailImport(async () => { await deleteGmailDerivedData(token); setGmailImports([]); });
  }

  async function handleManualCreate(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setBusy(true); setError("");
    try {
      await createCreditCard(token, { issuer, name, last_four: lastFour || undefined, credit_limit: limit ? Number(limit) : undefined });
      setIssuer(""); setName(""); setLastFour(""); setLimit("");
      await reload();
    } catch (value) { setError(value instanceof ApiError ? value.message : "Unable to add the card."); }
    finally { setBusy(false); }
  }

  async function handleAutoImport(event: FormEvent) {
    event.preventDefault();
    if (!token || !file) return;
    setBusy(true); setError(""); setNotice(null);
    try {
      const result = await importAndDetectCardStatement(token, file);
      setNotice({ card: result.card, needsReview: result.card_detection?.needs_review ?? false, reason: result.card_detection?.reason });
      setReviewIssuer(result.card.issuer); setReviewName(result.card.name); setReviewLastFour(result.card.last_four ?? "");
      setFile(null);
      await reload();
    } catch (value) { setError(value instanceof ApiError ? value.message : "Unable to analyze this statement."); }
    finally { setBusy(false); }
  }

  async function handleSelectedImport(event: FormEvent) {
    event.preventDefault();
    if (!token || !cardId || !file) return;
    setBusy(true); setError("");
    try { await importCardStatement(token, cardId, file); setFile(null); await reload(); }
    catch (value) { setError(value instanceof ApiError ? value.message : "Unable to import the statement."); }
    finally { setBusy(false); }
  }

  async function saveDetectedCard(event: FormEvent) {
    event.preventDefault();
    if (!token || !notice) return;
    setBusy(true); setError("");
    try {
      const updated = await updateCreditCard(token, notice.card.id, { issuer: reviewIssuer, name: reviewName, last_four: reviewLastFour || null });
      setNotice({ card: updated, needsReview: false });
      await reload();
    } catch (value) { setError(value instanceof ApiError ? value.message : "Unable to update card details."); }
    finally { setBusy(false); }
  }

  async function handleDeleteCard() {
    if (!token || !cardId || !selectedCard) return;
    const confirmed = window.confirm(`Remove ${selectedCard.name}? This will permanently delete this card and all its statements and transactions.`);
    if (!confirmed) return;
    setBusy(true); setError("");
    try {
      await deleteCreditCard(token, cardId);
      navigate("/credit-cards", { replace: true });
    } catch (value) {
      setError(value instanceof ApiError ? value.message : "Unable to remove this card.");
    } finally { setBusy(false); }
  }

  async function changeCategory(transactionId: string | undefined, transactionCardId: string, category: string) {
    if (!token || !transactionId) return;
    try { await updateCardTransactionCategory(token, transactionCardId, transactionId, category); await reload(); }
    catch (value) { setError(value instanceof ApiError ? value.message : "Unable to update the category."); }
  }

  const selectedCard = cards.find((card) => card.id === cardId);
  const title = overall ? "Card overview" : selectedCard?.name ?? "Credit cards";
  const description = overall ? "Compare spending across all your cards." : selectedCard ? `${selectedCard.issuer}${selectedCard.last_four ? ` · ending ${selectedCard.last_four}` : ""}` : "Add a statement to get your card analysis started.";
  const gmailResult = new URLSearchParams(location.search).get("gmail");
  const gmailReason = new URLSearchParams(location.search).get("reason");
  const gmailCallbackMessage = gmailResult === "connected"
    ? "Gmail is connected. Search your inbox for card statements below."
    : gmailResult === "cancelled"
      ? "Gmail connection was cancelled."
      : gmailResult === "error"
        ? gmailReason === "invalid_state" ? "The Gmail connection expired. Please try again." : gmailReason === "missing_refresh_token" ? "Google did not provide ongoing access. Please try connecting again." : "Unable to connect Gmail. Please try again."
        : "";
  return <AppShell title={title} description={description}>
    {error ? <div className="alert-banner" role="alert">{error}</div> : null}
    {!cardId ? <>
      <div className="section-tabs" role="tablist" aria-label="Credit card views">
        <Link to="/credit-cards" className={!overall ? "section-tab is-active" : "section-tab"}>My cards <span>{cards.length}</span></Link>
        <Link to="/credit-cards/analysis" className={overall ? "section-tab is-active" : "section-tab"}>Overall analysis</Link>
      </div>
      {!overall ? <>
        <section className="panel gmail-connect-panel" aria-labelledby="gmail-connect-title">
          <div className="gmail-connect-copy"><span className="eyebrow">Statement import</span><h2 id="gmail-connect-title">Connect Gmail</h2><p>Google grants FinBuddy read-only access to Gmail messages. When you sync, FinBuddy checks recent emails for card statements. Disconnecting stops future access; statements already imported remain in your account.</p></div>
          <div className="gmail-connect-action">
            {gmailConnection?.connected ? <><span className="gmail-connection-status"><span className="gmail-status-dot" /> {gmailConnection.status === "reauth_required" ? "Reconnect required" : "Connected as"} <strong>{gmailConnection.email}</strong></span><button className="secondary-button" type="button" onClick={() => gmailConnection.status === "reauth_required" ? void handleConnectGmail() : void handleDisconnectGmail()} disabled={gmailBusy}>{gmailBusy ? "Please wait…" : gmailConnection.status === "reauth_required" ? "Reconnect Gmail" : "Disconnect Gmail"}</button></> : <button className="secondary-button" type="button" onClick={() => void handleConnectGmail()} disabled={gmailBusy}>{gmailBusy ? "Opening Google…" : "Connect Gmail"}</button>}
            {gmailConnection === null && !gmailError ? <small>Checking connection…</small> : null}
          </div>
          {gmailCallbackMessage ? <p className={gmailResult === "error" ? "gmail-inline-message is-error" : "gmail-inline-message"} role="status">{gmailCallbackMessage}</p> : null}
          {gmailError ? <p className="gmail-inline-message is-error" role="alert">{gmailError}{gmailError.includes("Google Account connections") ? <> <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Open Google settings</a>.</> : null}</p> : null}
        </section>
        {!gmailConnection?.connected && passwordDetails?.date_of_birth_saved ? <section className="panel gmail-password-details" aria-label="Saved statement password details"><p>Encrypted statement password details are saved.</p><button className="text-button" type="button" onClick={() => void handleDeletePasswordDetails()} disabled={passwordDetailsBusy}>Remove saved details</button>{passwordDetailsError ? <p className="gmail-inline-message is-error" role="alert">{passwordDetailsError}</p> : null}{passwordDetailsNotice ? <p className="gmail-inline-message" role="status">{passwordDetailsNotice}</p> : null}</section> : null}
        {gmailConnection?.connected ? <section className="panel gmail-review-panel" aria-labelledby="gmail-review-title">
          <div className="section-heading"><div><span className="eyebrow">Inbox review</span><h2 id="gmail-review-title">Find card statements</h2><p>Sync when you’re ready. FinBuddy checks the last six months; statements from trusted senders are queued for import, and other matches wait for your review.</p></div><button className="primary-button" type="button" disabled={gmailBusy || gmailConnection.status === "reauth_required"} onClick={() => void handleDiscoverGmail()}>{gmailBusy ? "Syncing Gmail…" : "Sync Gmail now"}</button></div>
          {gmailConnection.last_sync_at ? <small>Last checked: {formatDate(gmailConnection.last_sync_at)}</small> : null}
          {gmailNotice ? <p className="gmail-inline-message" role="status">{gmailNotice}</p> : null}
          {(gmailConnection.approved_senders ?? []).length ? <div className="gmail-approved-senders"><strong>Trusted statement senders</strong>{gmailConnection.approved_senders?.map((sender) => <span className="gmail-sender-chip" key={sender}>{sender}<button type="button" aria-label={`Remove ${sender} from trusted senders`} onClick={() => token && void handleGmailImport(async () => { await removeGmailSender(token, sender); setGmailConnection((current) => current ? { ...current, approved_senders: current.approved_senders?.filter((value) => value !== sender), sync_enabled: (current.approved_senders?.length ?? 1) > 1 } : current); })}>×</button></span>)}</div> : null}
          <section className="gmail-search-filters" aria-labelledby="gmail-search-filters-title">
            <div><h3 id="gmail-search-filters-title">Email search filters</h3><p>Limit Gmail searches to known bank senders and subject phrases. Leave either field blank to search without that filter. These filters only narrow the search; trusting a sender is still required for automatic import.</p></div>
            <form onSubmit={(event) => void handleSaveGmailSearchFilters(event)}>
              <label>Sender email addresses<textarea rows={3} value={searchSendersInput} onChange={(event) => setSearchSendersInput(event.target.value)} placeholder="statement@idfcfirst.bank.in&#10;statements@yourbank.com" /></label>
              <label>Subject phrases<textarea rows={3} value={subjectTermsInput} onChange={(event) => setSubjectTermsInput(event.target.value)} placeholder="Your credit card statement&#10;Monthly card bill" /></label>
              <small>One sender or phrase per line. Defaults cover HSBC, IDFC FIRST, HDFC, Axis, ICICI, and RBL. Subject filters omit the changing month or statement date.</small>
              <button className="secondary-button" type="submit" disabled={gmailBusy}>{gmailBusy ? "Saving…" : "Save search filters"}</button>
            </form>
          </section>
          <section className="gmail-password-details" aria-labelledby="gmail-password-details-title">
            <div><h3 id="gmail-password-details-title">Statement password details</h3><p>Save your date of birth and primary card’s last six digits to generate supported bank passwords. They are encrypted before storage and used only when unlocking a statement.</p></div>
            {passwordDetails?.date_of_birth_saved ? <p className="gmail-password-details-status">Saved encrypted details are ready for statement imports.</p> : null}
            <form className="gmail-password-details-form" onSubmit={(event) => void handleSavePasswordDetails(event)}>
              <label>Date of birth<input type="date" autoComplete="off" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} required disabled={passwordDetailsBusy} /></label>
              <label>Primary credit card last six digits<input type="password" inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}" value={primaryCardLastSix} onChange={(event) => setPrimaryCardLastSix(event.target.value.replace(/\D/g, ""))} required disabled={passwordDetailsBusy} /></label>
              <button className="secondary-button" type="submit" disabled={passwordDetailsBusy || !dateOfBirth || primaryCardLastSix.length !== 6}>{passwordDetailsBusy ? "Saving…" : passwordDetails?.date_of_birth_saved ? "Replace saved details" : "Save encrypted details"}</button>
              {passwordDetails?.date_of_birth_saved ? <button className="text-button" type="button" disabled={passwordDetailsBusy} onClick={() => void handleDeletePasswordDetails()}>Remove saved details</button> : null}
            </form>
            {passwordDetailsError ? <p className="gmail-inline-message is-error" role="alert">{passwordDetailsError}</p> : null}
            {passwordDetailsNotice ? <p className="gmail-inline-message" role="status">{passwordDetailsNotice}</p> : null}
          </section>
          <form className="gmail-sender-form" onSubmit={(event) => { event.preventDefault(); if (senderInput.trim()) void handleApproveSender(senderInput.trim()); setSenderInput(""); }}><label htmlFor="gmail-sender">Auto-import this sender’s statements when you sync</label><div><input id="gmail-sender" type="email" placeholder="statements@bank.com" value={senderInput} onChange={(event) => setSenderInput(event.target.value)} required /><button className="secondary-button" disabled={gmailBusy}>Trust sender</button></div></form>
          <div className="gmail-import-list">{gmailImports.length ? gmailImports.map((item) => <article className="gmail-import-item" key={item.id}><div><strong>{item.filename}</strong><p>{item.sender_email} · {item.subject || "Card statement"}</p><small>{formatDate(item.received_at)} · {item.sender_verified ? "sender authentication passed" : "sender could not be verified"} · {item.status.replace(/_/g, " ")}</small>{item.error_message ? <small className="gmail-inline-message is-error">{item.error_message}</small> : null}{item.status === "needs_password" ? <small>FinBuddy uses a password for this import only. Manual passwords are not saved.</small> : null}{item.card_detection_reason ? <small>{item.card_detection_reason}</small> : null}</div><div className="gmail-import-actions">{item.card_id && item.status !== "candidate" ? <Link className="text-link" to={`/credit-cards/${item.card_id}`}>View card</Link> : null}{["candidate", "failed"].includes(item.status) ? <><button className="secondary-button" type="button" disabled={gmailBusy} onClick={() => token && void handleGmailImport(() => queueGmailImport(token, item.id))}>Import</button><button className="text-button" type="button" disabled={gmailBusy || !item.sender_verified || gmailConnection.approved_senders?.includes(item.sender_email)} onClick={() => void handleApproveSender(item.sender_email)}>Trust sender</button><button className="text-button" type="button" disabled={gmailBusy} onClick={() => token && void handleGmailImport(() => ignoreGmailImport(token, item.id))}>Ignore</button></> : null}{item.status === "needs_password" ? <div className="gmail-password-form"><label htmlFor={`gmail-password-${item.id}`}>Statement PDF password</label><input id={`gmail-password-${item.id}`} type="password" autoComplete="off" value={gmailPasswords[item.id] ?? ""} onChange={(event) => setGmailPasswords((current) => ({...current, [item.id]: event.target.value}))} /><GmailPasswordHelper item={item} disabled={gmailBusy || !passwordDetails?.date_of_birth_saved || !passwordDetails?.primary_card_last_six_saved} onUse={(format) => void handleImportWithSavedDetails(item.id, format)} hasSavedDetails={Boolean(passwordDetails?.date_of_birth_saved && passwordDetails?.primary_card_last_six_saved)} /><button className="secondary-button" type="button" disabled={gmailBusy || !gmailPasswords[item.id] || !token} onClick={() => { const password = gmailPasswords[item.id] ?? ""; if (!token || !password) return; void handleGmailImport(async () => { await queueGmailImport(token, item.id, password); setGmailPasswords((current) => { const remaining = { ...current }; delete remaining[item.id]; return remaining; }); }); }}>Unlock and import</button></div> : null}</div></article>) : <p className="gmail-empty">No statement candidates yet. Search Gmail to find recent statements.</p>}</div>
          <button className="danger-button" type="button" onClick={() => void handleDeleteGmailData()} disabled={gmailBusy}>Delete Gmail-imported statements</button>
        </section> : null}
        <section className="upload-card">
          <div className="upload-card-copy"><span className="eyebrow">Start with a statement</span><h2>See where your card spend goes</h2><p>Upload a PDF or spreadsheet. FinBuddy will identify the card details and organize its transactions.</p></div>
          <form className="statement-dropzone" onSubmit={handleAutoImport}>
            <label className="file-picker"><span className="file-picker-icon" aria-hidden="true">↑</span><span><strong>{file?.name ?? "Choose a statement"}</strong><small>PDF, XLS, or XLSX · up to 20 MB</small></span><input type="file" accept=".pdf,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required /></label>
            <button className="primary-button" type="submit" disabled={busy || !file}>{busy ? "Reading statement…" : "Analyze statement"}</button>
          </form>
        </section>
        {notice ? <section className={notice.needsReview ? "detection-review" : "import-success"}>
          <div className="detection-status"><span className="status-icon" aria-hidden="true">{notice.needsReview ? "!" : "✓"}</span><div><strong>{notice.needsReview ? "Review detected card details" : "Statement imported"}</strong><p>{notice.reason ?? `${notice.card.issuer} · ${notice.card.last_four ? `ending ${notice.card.last_four}` : notice.card.name}`}</p></div></div>
          {notice.needsReview ? <form className="detected-card-form" onSubmit={(event) => void saveDetectedCard(event)}><label>Issuer<input value={reviewIssuer} onChange={(event) => setReviewIssuer(event.target.value)} required /></label><label>Card name<input value={reviewName} onChange={(event) => setReviewName(event.target.value)} required /></label><label>Last four digits<input value={reviewLastFour} maxLength={4} onChange={(event) => setReviewLastFour(event.target.value.replace(/\D/g, ""))} /></label><button className="secondary-button" disabled={busy}>Save card details</button></form> : <Link to={`/credit-cards/${notice.card.id}`} className="text-link">Open card analysis →</Link>}
        </section> : null}
        <section className="page-section"><div className="section-heading"><div><span className="eyebrow">Your wallet</span><h2>Cards</h2></div><details className="manual-card-disclosure"><summary>Add card manually</summary><form className="manual-card-form" onSubmit={(event) => void handleManualCreate(event)}><label>Issuer<input value={issuer} onChange={(event) => setIssuer(event.target.value)} placeholder="e.g. HDFC Bank" required /></label><label>Card name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Regalia Gold" required /></label><label>Last four<input value={lastFour} maxLength={4} onChange={(event) => setLastFour(event.target.value.replace(/\D/g, ""))} /></label><label>Credit limit<input type="number" min="1" value={limit} onChange={(event) => setLimit(event.target.value)} placeholder="Optional" /></label><button className="primary-button" disabled={busy}>Add card</button></form></details></div>
          {cards.length ? <div className="card-grid">{cards.map((card) => <Link to={`/credit-cards/${card.id}`} className="credit-card-tile" key={card.id}><div className="credit-card-tile-top"><span className="card-chip" aria-hidden="true" /><span className="card-brand">{card.issuer}</span></div><div className="credit-card-tile-name">{card.name}</div><div className="credit-card-tile-bottom"><span>{card.last_four ? `•••• ${card.last_four}` : "Card details"}</span><span aria-hidden="true">→</span></div></Link>)}</div> : <div className="empty-state"><span className="empty-state-icon">▤</span><h3>No cards yet</h3><p>Upload your first statement and we’ll create the card from its details.</p></div>}
        </section>
      </> : <AnalysisView analysis={analysis} cards={cards} onCategoryChange={changeCategory} />}
    </> : <>
      <div className="card-detail-toolbar"><div className="card-toolbar-actions"><Link to="/credit-cards" className="back-link">← All cards</Link>{selectedCard ? <button className="danger-button" type="button" onClick={() => void handleDeleteCard()} disabled={busy}>Remove card</button> : null}</div><form className="inline-upload-form" onSubmit={(event) => void handleSelectedImport(event)}><label className="compact-file-picker">{file?.name ?? "Choose statement"}<input type="file" accept=".pdf,.xlsx,.xls" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required /></label><button className="secondary-button" disabled={busy || !file}>{busy ? "Importing…" : "Import to this card"}</button></form></div>
      <AnalysisView analysis={analysis} cards={cards} selectedCardId={cardId} onCategoryChange={changeCategory} />
    </>}
  </AppShell>;
}

type PasswordFormat = "idfc" | "hdfc" | "axis" | "icici" | "hsbc" | "rbl";

const PASSWORD_FORMATS: { id: PasswordFormat; label: string }[] = [
  { id: "idfc", label: "IDFC FIRST Bank" },
  { id: "hdfc", label: "HDFC Bank" },
  { id: "axis", label: "Axis Bank" },
  { id: "icici", label: "ICICI Bank" },
  { id: "hsbc", label: "HSBC" },
  { id: "rbl", label: "RBL Bank" },
];

function GmailPasswordHelper({ item, disabled, hasSavedDetails, onUse }: { item: GmailImport; disabled: boolean; hasSavedDetails: boolean; onUse: (format: GmailPasswordFormat) => void }) {
  const sourceText = `${item.sender_email} ${item.subject} ${item.filename}`.toLowerCase();
  const suggestedFormat = PASSWORD_FORMATS.find(({ id }) => sourceText.includes(id))?.id
    ?? (sourceText.includes("idfc first") ? "idfc" : undefined);
  const [format, setFormat] = useState<PasswordFormat | "">(suggestedFormat ?? "");
  const [helperOpen, setHelperOpen] = useState(Boolean(suggestedFormat));
  return <details className="gmail-password-helper" open={helperOpen} onToggle={(event) => setHelperOpen(event.currentTarget.open)}>
    <summary>Generate using a bank format</summary>
    <p>Uses saved DOB and card digits; name-based formats use the first four letters of your FinBuddy profile name. Use the manual field if that differs from the cardholder name.</p>
    <div className="gmail-password-helper-fields">
      <label>Bank format<select value={format} onChange={(event) => setFormat(event.target.value as PasswordFormat | "")} disabled={disabled}><option value="">Choose a bank format</option>{PASSWORD_FORMATS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      {!hasSavedDetails ? <small>Save your DOB and primary card digits above to use this helper.</small> : null}
      <button className="text-button" type="button" onClick={() => format && onUse(format)} disabled={disabled || !hasSavedDetails || !format}>Unlock with saved details</button>
    </div>
  </details>;
}

function AnalysisView({ analysis, cards, selectedCardId, onCategoryChange }: { analysis: CardAnalysis | null; cards: CreditCard[]; selectedCardId?: string; onCategoryChange: (id: string | undefined, cardId: string, category: string) => Promise<void> }) {
  const [cardFilter, setCardFilter] = useState("all");
  const [amountSort, setAmountSort] = useState<"recent" | "low-to-high" | "high-to-low">("recent");
  const transactions = analysis?.recent_transactions ?? [];
  const filteredTransactions = transactions.filter((transaction) => selectedCardId || cardFilter === "all" || transaction.card_id === cardFilter);
  const visibleTransactions = amountSort === "recent"
    ? filteredTransactions
    : [...filteredTransactions].sort((left, right) => amountSort === "low-to-high" ? left.amount - right.amount : right.amount - left.amount);
  return <>
    <section className="summary-grid analysis-metrics">
      <article className="summary-card summary-card-primary"><span>Purchases</span><strong>{formatCurrency(analysis?.total_spend ?? 0)}</strong></article>
      <article className="summary-card"><span>Refunds</span><strong>{formatCurrency(analysis?.refunds ?? 0)}</strong></article>
      <article className="summary-card"><span>Fees</span><strong>{formatCurrency(analysis?.fees ?? 0)}</strong></article>
      <article className="summary-card"><span>Transactions</span><strong>{analysis?.transaction_count ?? 0}</strong></article>
    </section>
    <section className="analysis-grid">
      <div className="panel analysis-chart-panel"><div className="section-heading"><div><span className="eyebrow">Spending pattern</span><h2>Monthly spend</h2></div></div>{analysis?.monthly_trend.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={analysis.monthly_trend} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}><CartesianGrid vertical={false} stroke="#edf0f4" /><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#718096", fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "#718096", fontSize: 12 }} tickFormatter={(value: number) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(value)} /><Tooltip formatter={(value: number) => formatCurrency(value)} /><Bar dataKey="total" fill="#168b79" radius={[6, 6, 0, 0]} maxBarSize={46} /></BarChart></ResponsiveContainer></div> : <p className="chart-empty">Monthly spending will appear after a statement is imported.</p>}</div>
      <div className="panel"><div className="section-heading"><div><span className="eyebrow">Where it goes</span><h2>Categories</h2></div></div>{analysis?.category_totals.length ? <div className="breakdown-list">{analysis.category_totals.map((item) => <div className="breakdown-row" key={item.category}><div><span>{item.category}</span><strong>{formatCurrency(item.total)}</strong></div><div className="breakdown-track"><span style={{ width: `${Math.min(100, analysis.total_spend ? item.total / analysis.total_spend * 100 : 0)}%` }} /></div></div>)}</div> : <p className="chart-empty">Category totals will appear here.</p>}</div>
    </section>
    {!selectedCardId ? <section className="panel card-comparison"><div className="section-heading"><div><span className="eyebrow">Across your wallet</span><h2>Cards</h2></div></div><div className="comparison-list">{cards.map((card) => { const spend = analysis?.card_totals.find((item) => item.card_id === card.id)?.total_spend ?? 0; return <Link key={card.id} to={`/credit-cards/${card.id}`}><span className="comparison-dot" /><span className="comparison-name"><strong>{card.name}</strong><small>{card.issuer}{card.last_four ? ` · •••• ${card.last_four}` : ""}</small></span><strong>{formatCurrency(spend)}</strong><span aria-hidden="true">→</span></Link>; })}{!cards.length ? <p>No cards have been added yet.</p> : null}</div></section> : null}
    <section className="panel transaction-panel">
      <div className="section-heading">
        <div><span className="eyebrow">Statement activity</span><h2>Transactions</h2></div>
        <div className="transaction-toolbar">
          {!selectedCardId ? <label className="transaction-control"><span>Filter by card</span><select value={cardFilter} onChange={(event) => setCardFilter(event.target.value)} aria-label="Filter transactions by card"><option value="all">All cards</option>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}{card.last_four ? ` · •••• ${card.last_four}` : ""}</option>)}</select></label> : null}
          <label className="transaction-control"><span>Sort by amount</span><select value={amountSort} onChange={(event) => setAmountSort(event.target.value as typeof amountSort)} aria-label="Sort transactions by amount"><option value="recent">Recent order</option><option value="low-to-high">Lowest first</option><option value="high-to-low">Highest first</option></select></label>
          <span className="result-count">{visibleTransactions.length === transactions.length ? `${transactions.length} recent` : `${visibleTransactions.length} of ${transactions.length} recent`}</span>
        </div>
      </div>
      {visibleTransactions.length ? <div className="expense-table-wrap"><table className="expense-table transaction-table"><thead><tr><th>Transaction</th><th>Card</th><th>Date</th><th>Category</th><th>Amount</th></tr></thead><tbody>{visibleTransactions.map((transaction, index) => { const card = cards.find((item) => item.id === transaction.card_id); return <tr key={transaction.transaction_id ?? `${transaction.transaction_date}-${index}`}><td><strong>{transaction.merchant || transaction.description}</strong><small>{transaction.description}</small></td><td>{card?.name ?? "Card"}</td><td>{formatDate(transaction.transaction_date)}</td><td><select value={transaction.category} onChange={(event) => void onCategoryChange(transaction.transaction_id ?? undefined, transaction.card_id, event.target.value)} aria-label={`Category for ${transaction.merchant || transaction.description}`}>{CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></td><td className="amount-cell">{formatCurrency(transaction.amount)}</td></tr>; })}</tbody></table></div> : transactions.length ? <div className="empty-state compact-empty"><h3>No transactions match this card</h3><p>Choose another card to see its activity.</p><button className="secondary-button" type="button" onClick={() => setCardFilter("all")}>Show all cards</button></div> : <div className="empty-state compact-empty"><h3>No transactions for this period</h3><p>Import a statement to see card activity here.</p></div>}
    </section>
  </>;
}
