import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { ApiError } from "../api/client";
import { approveGmailSender, beginGmailConnection, deleteCardLastSix, deleteCreditCard, deleteGmailDerivedData, deleteGmailPasswordDetails, discoverGmailStatements, disconnectGmail, fetchCardAnalysis, fetchCardStatements, fetchCreditCards, fetchGmailConnection, fetchGmailImports, fetchGmailPasswordDetails, ignoreGmailImport, importAndDetectCardStatement, importCardStatement, queueGmailImport, removeGmailSender, saveCardLastSix, saveGmailPasswordDetails, saveGmailSearchFilters, updateCardTransactionCategory, updateCreditCard, type GmailConnectionStatus, type GmailImport, type GmailPasswordDetailsStatus, type GmailPasswordFormat } from "../api/finance";
import type { CardAnalysis, CreditCard, CreditCardStatement } from "../api/types";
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
  const importPage = location.pathname === "/credit-cards/import";
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [analysis, setAnalysis] = useState<CardAnalysis | null>(null);
  const [statements, setStatements] = useState<CreditCardStatement[]>([]);
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [monthlyTrend, setMonthlyTrend] = useState<Array<{ month: string; total: number }>>([]);
  const [selectedMonth, setSelectedMonth] = useState("");
  const [transactionCategoryFilter, setTransactionCategoryFilter] = useState("all");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<ImportNotice | null>(null);
  const [reviewIssuer, setReviewIssuer] = useState("");
  const [reviewName, setReviewName] = useState("");
  const [reviewLastFour, setReviewLastFour] = useState("");
  const [uploadCardId, setUploadCardId] = useState(new URLSearchParams(location.search).get("cardId") ?? "");
  const [statementNameInput, setStatementNameInput] = useState("");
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
  const [editingCardId, setEditingCardId] = useState("");
  const [cardLastSixInput, setCardLastSixInput] = useState("");
  const [passwordDetailsBusy, setPasswordDetailsBusy] = useState(false);
  const [passwordDetailsError, setPasswordDetailsError] = useState("");
  const [passwordDetailsNotice, setPasswordDetailsNotice] = useState("");

  useEffect(() => {
    if (!token || !importPage) return;
    void fetchGmailConnection(token)
      .then(setGmailConnection)
      .catch((value) => setGmailError(value instanceof ApiError ? value.message : "Unable to check Gmail connection."));
    void fetchGmailPasswordDetails(token)
      .then(setPasswordDetails)
      .catch((value) => setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to check saved statement password details."));
  }, [token, importPage]);

  useEffect(() => {
    setUploadCardId(new URLSearchParams(location.search).get("cardId") ?? "");
    setNotice(null);
    setFile(null);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!gmailConnection) return;
    setSearchSendersInput((gmailConnection.search_senders ?? DEFAULT_GMAIL_SEARCH_SENDERS).join("\n"));
    setSubjectTermsInput((gmailConnection.subject_terms ?? DEFAULT_GMAIL_SUBJECT_TERMS).join("\n"));
  }, [gmailConnection]);

  const reloadGmailImports = useCallback(async () => {
    if (!token || !importPage || !gmailConnection?.connected) { setGmailImports([]); return; }
    try { setGmailImports(await fetchGmailImports(token)); }
    catch (value) { setGmailError(value instanceof ApiError ? value.message : "Unable to load Gmail statement candidates."); }
  }, [token, importPage, gmailConnection?.connected]);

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
      const cardList = await fetchCreditCards(token);
      setCards(cardList);
      if (cardId) {
        const [report, cardStatements] = await Promise.all([
          fetchCardAnalysis(token, cardId),
          fetchCardStatements(token, cardId),
        ]);
        setAnalysis(report);
        setStatements(cardStatements);
        setMonthlyTrend(report.monthly_trend);
      } else if (overall) {
        const allMonths = await fetchCardAnalysis(token);
        const months = allMonths.monthly_trend.map((item) => item.month).sort();
        setAvailableMonths(months);
        setMonthlyTrend(allMonths.monthly_trend);
        const month = selectedMonth || months[months.length - 1] || new Date().toISOString().slice(0, 7);
        if (!selectedMonth) setSelectedMonth(month);
        const [year, monthNumber] = month.split("-").map(Number);
        const fromDate = `${year}-${String(monthNumber).padStart(2, "0")}-01`;
        const toDate = `${year}-${String(monthNumber).padStart(2, "0")}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, "0")}`;
        setAnalysis(await fetchCardAnalysis(token, undefined, fromDate, toDate, transactionCategoryFilter === "all" ? undefined : transactionCategoryFilter));
        setStatements([]);
      } else {
        setAnalysis(null);
        setStatements([]);
        setMonthlyTrend([]);
      }
    } catch (value) {
      setError(value instanceof ApiError ? value.message : "Unable to load card data.");
    }
  }, [token, cardId, overall, selectedMonth, transactionCategoryFilter]);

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
      const result = await saveGmailPasswordDetails(token, dateOfBirth);
      setPasswordDetails(result);
      setDateOfBirth("");
      setGmailPasswords({});
      setPasswordDetailsNotice("Your statement password details are encrypted and saved.");
    } catch (value) {
      setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to save statement password details.");
    } finally { setPasswordDetailsBusy(false); }
  }

  async function handleDeletePasswordDetails() {
    if (!token || !window.confirm("Remove your saved date of birth? Card digits saved on individual cards will remain.")) return;
    setPasswordDetailsBusy(true); setPasswordDetailsError(""); setPasswordDetailsNotice("");
    try {
      await deleteGmailPasswordDetails(token);
      setPasswordDetails({ date_of_birth_saved: false });
      setGmailPasswords({});
      setPasswordDetailsNotice("Saved statement password details removed.");
    } catch (value) {
      setPasswordDetailsError(value instanceof ApiError ? value.message : "Unable to remove saved statement password details.");
    } finally { setPasswordDetailsBusy(false); }
  }

  async function handleImportWithSavedDetails(importId: string, passwordFormat: GmailPasswordFormat, selectedCardId?: string) {
    if (!token) return;
    await handleGmailImport(async () => {
      await queueGmailImport(token, importId, undefined, passwordFormat, selectedCardId);
      setGmailPasswords((current) => { const remaining = { ...current }; delete remaining[importId]; return remaining; });
    });
  }

  async function handleSaveCardDetails(event: FormEvent, card: CreditCard) {
    event.preventDefault();
    const statementName = statementNameInput.trim();
    if (!token || statementName.length < 2 || (cardLastSixInput.length > 0 && cardLastSixInput.length !== 6)) return;
    setBusy(true); setError("");
    try {
      await updateCreditCard(token, card.id, { statement_name: statementName });
      if (cardLastSixInput.length === 6) await saveCardLastSix(token, card.id, cardLastSixInput);
      setCardLastSixInput(""); setStatementNameInput(""); setEditingCardId("");
      await reload();
    } catch (value) { setError(value instanceof ApiError ? value.message : "Unable to save card details."); }
    finally { setBusy(false); }
  }

  async function handleRemoveCardDigits(card: CreditCard) {
    if (!token || !window.confirm(`Remove saved password digits for ${card.name}?`)) return;
    setBusy(true); setError("");
    try { await deleteCardLastSix(token, card.id); await reload(); }
    catch (value) { setError(value instanceof ApiError ? value.message : "Unable to remove saved card digits."); }
    finally { setBusy(false); }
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

  async function handleAutoImport(event: FormEvent) {
    event.preventDefault();
    if (!token || !file) return;
    const targetCard = uploadCardId ? cards.find((card) => card.id === uploadCardId) : undefined;
    if (uploadCardId && !targetCard) {
      setError("The selected card is unavailable. Choose another card or use automatic detection.");
      return;
    }
    setBusy(true); setError(""); setNotice(null);
    try {
      if (targetCard) {
        await importCardStatement(token, targetCard.id, file);
        setNotice({ card: targetCard, needsReview: false, reason: `Statement imported to ${targetCard.name}.` });
      } else {
        const result = await importAndDetectCardStatement(token, file);
        setNotice({ card: result.card, needsReview: result.card_detection?.needs_review ?? false, reason: result.card_detection?.reason });
        setReviewIssuer(result.card.issuer); setReviewName(result.card.name); setReviewLastFour(result.card.last_four ?? "");
      }
      setFile(null);
      await reload();
    } catch (value) { setError(value instanceof ApiError ? value.message : "Unable to analyze this statement."); }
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
  const title = importPage ? "Import statements" : overall ? "Overall analysis" : selectedCard?.name ?? "My cards";
  const description = importPage ? "Upload statements or find them in Gmail." : overall ? "Review card spending by month across your wallet." : selectedCard ? `${selectedCard.issuer}${selectedCard.last_four ? ` · ending ${selectedCard.last_four}` : ""}` : "Your credit card wallet.";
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
        <Link to="/credit-cards" className={!overall && !importPage ? "section-tab is-active" : "section-tab"}>My cards <span>{cards.length}</span></Link>
        <Link to="/credit-cards/analysis" className={overall ? "section-tab is-active" : "section-tab"}>Overall analysis</Link>
        <Link to="/credit-cards/import" className={importPage ? "section-tab is-active" : "section-tab"}>Import statements</Link>
      </div>
      {importPage ? <>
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
          <div className="section-heading"><div><span className="eyebrow">Inbox review</span><h2 id="gmail-review-title">Find card statements</h2><p>Sync checks the last six months. Trusted senders are queued automatically, and saved DOB plus card digits let FinBuddy try supported bank password patterns. Other matches wait for review.</p></div><button className="primary-button" type="button" disabled={gmailBusy || gmailConnection.status === "reauth_required"} onClick={() => void handleDiscoverGmail()}>{gmailBusy ? "Syncing Gmail…" : "Sync Gmail now"}</button></div>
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
            <div><h3 id="gmail-password-details-title">Statement password details</h3><p>Save your date of birth for supported bank password formats. Card-specific digits are saved separately on each card and encrypted before storage.</p></div>
            {passwordDetails?.date_of_birth_saved ? <p className="gmail-password-details-status">Saved encrypted details are ready for statement imports.</p> : null}
            <form className="gmail-password-details-form" onSubmit={(event) => void handleSavePasswordDetails(event)}>
              <label>Date of birth<input type="date" autoComplete="off" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} required disabled={passwordDetailsBusy} /></label>
              <button className="secondary-button" type="submit" disabled={passwordDetailsBusy || !dateOfBirth}>{passwordDetailsBusy ? "Saving…" : passwordDetails?.date_of_birth_saved ? "Replace saved date of birth" : "Save encrypted date of birth"}</button>
              {passwordDetails?.date_of_birth_saved ? <button className="text-button" type="button" disabled={passwordDetailsBusy} onClick={() => void handleDeletePasswordDetails()}>Remove saved details</button> : null}
            </form>
            {passwordDetailsError ? <p className="gmail-inline-message is-error" role="alert">{passwordDetailsError}</p> : null}
            {passwordDetailsNotice ? <p className="gmail-inline-message" role="status">{passwordDetailsNotice}</p> : null}
          </section>
          <form className="gmail-sender-form" onSubmit={(event) => { event.preventDefault(); if (senderInput.trim()) void handleApproveSender(senderInput.trim()); setSenderInput(""); }}><label htmlFor="gmail-sender">Auto-import this sender’s statements when you sync</label><div><input id="gmail-sender" type="email" placeholder="statements@bank.com" value={senderInput} onChange={(event) => setSenderInput(event.target.value)} required /><button className="secondary-button" disabled={gmailBusy}>Trust sender</button></div></form>
          <div className="gmail-import-list">{gmailImports.length ? gmailImports.map((item) => <article className="gmail-import-item" key={item.id}><div><strong>{item.filename}</strong><p>{item.sender_email} · {item.subject || "Card statement"}</p><small>{formatDate(item.received_at)} · {item.sender_verified ? "sender authentication passed" : "sender could not be verified"} · {item.status.replace(/_/g, " ")}</small>{item.error_message ? <small className="gmail-inline-message is-error">{item.error_message}</small> : null}{item.status === "needs_password" ? <small>FinBuddy uses a password for this import only. Manual passwords are not saved.</small> : null}{item.card_detection_reason ? <small>{item.card_detection_reason}</small> : null}</div><div className="gmail-import-actions">{item.card_id && item.status !== "candidate" ? <Link className="text-link" to={`/credit-cards/${item.card_id}`}>View card</Link> : null}{["candidate", "failed"].includes(item.status) ? <><button className="secondary-button" type="button" disabled={gmailBusy} onClick={() => token && void handleGmailImport(() => queueGmailImport(token, item.id))}>Import</button><button className="text-button" type="button" disabled={gmailBusy || !item.sender_verified || gmailConnection.approved_senders?.includes(item.sender_email)} onClick={() => void handleApproveSender(item.sender_email)}>Trust sender</button><button className="text-button" type="button" disabled={gmailBusy} onClick={() => token && void handleGmailImport(() => ignoreGmailImport(token, item.id))}>Ignore</button></> : null}{item.status === "needs_password" ? <div className="gmail-password-form"><label htmlFor={`gmail-password-${item.id}`}>Statement PDF password</label><input id={`gmail-password-${item.id}`} type="password" autoComplete="off" value={gmailPasswords[item.id] ?? ""} onChange={(event) => setGmailPasswords((current) => ({...current, [item.id]: event.target.value}))} /><GmailPasswordHelper item={item} cards={cards} disabled={gmailBusy || !passwordDetails?.date_of_birth_saved} onUse={(format, selectedCardId) => void handleImportWithSavedDetails(item.id, format, selectedCardId)} hasSavedDetails={Boolean(passwordDetails?.date_of_birth_saved)} /><button className="secondary-button" type="button" disabled={gmailBusy || !gmailPasswords[item.id] || !token} onClick={() => { const password = gmailPasswords[item.id] ?? ""; if (!token || !password) return; void handleGmailImport(async () => { await queueGmailImport(token, item.id, password); setGmailPasswords((current) => { const remaining = { ...current }; delete remaining[item.id]; return remaining; }); }); }}>Unlock and import</button></div> : null}</div></article>) : <p className="gmail-empty">No statement candidates yet. Search Gmail to find recent statements.</p>}</div>
          <button className="danger-button" type="button" onClick={() => void handleDeleteGmailData()} disabled={gmailBusy}>Delete Gmail-imported statements</button>
        </section> : null}
        <section className="upload-card">
          <div className="upload-card-copy"><span className="eyebrow">Statement upload</span><h2>Import a card statement</h2><p>Choose a card or let FinBuddy detect it from the statement. PDF and Excel statements are supported.</p></div>
          <form className="statement-dropzone" onSubmit={handleAutoImport}>
            <label className="upload-target-control">Add statement to<select value={uploadCardId} onChange={(event) => setUploadCardId(event.target.value)}><option value="">Automatically detect card</option>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}{card.last_four ? ` · •••• ${card.last_four}` : ""}</option>)}</select></label>
            <label className="file-picker"><span className="file-picker-icon" aria-hidden="true">↑</span><span><strong>{file?.name ?? "Choose a statement"}</strong><small>PDF, XLS, or XLSX · up to 20 MB</small></span><input type="file" accept=".pdf,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required /></label>
            <button className="primary-button" type="submit" disabled={busy || !file}>{busy ? "Reading statement…" : uploadCardId ? "Import to card" : "Analyze statement"}</button>
          </form>
        </section>
        {notice ? <section className={notice.needsReview ? "detection-review" : "import-success"}>
          <div className="detection-status"><span className="status-icon" aria-hidden="true">{notice.needsReview ? "!" : "✓"}</span><div><strong>{notice.needsReview ? "Review detected card details" : "Statement imported"}</strong><p>{notice.reason ?? `${notice.card.issuer} · ${notice.card.last_four ? `ending ${notice.card.last_four}` : notice.card.name}`}</p></div></div>
          {notice.needsReview ? <form className="detected-card-form" onSubmit={(event) => void saveDetectedCard(event)}><label>Issuer<input value={reviewIssuer} onChange={(event) => setReviewIssuer(event.target.value)} required /></label><label>Card name<input value={reviewName} onChange={(event) => setReviewName(event.target.value)} required /></label><label>Last four digits<input value={reviewLastFour} maxLength={4} onChange={(event) => setReviewLastFour(event.target.value.replace(/\D/g, ""))} /></label><button className="secondary-button" disabled={busy}>Save card details</button></form> : <Link to={`/credit-cards/${notice.card.id}`} className="text-link">Open card analysis →</Link>}
        </section> : null}
      </> : overall ? <AnalysisView analysis={analysis} cards={cards} onCategoryChange={changeCategory} selectedMonth={selectedMonth} availableMonths={availableMonths} monthlyTrend={monthlyTrend} onMonthChange={setSelectedMonth} transactionCategoryFilter={transactionCategoryFilter} onTransactionCategoryFilterChange={setTransactionCategoryFilter} /> : <section className="page-section cards-page-section">
        <div className="section-heading"><div><span className="eyebrow">Your wallet</span><h2>Cards</h2></div><span className="card-count-label">{cards.length} {cards.length === 1 ? "card" : "cards"}</span></div>
        {cards.length ? <div className="card-grid">{cards.map((card) => <article className="credit-card-item" key={card.id}>
          <Link to={`/credit-cards/${card.id}`} className="credit-card-tile"><div className="credit-card-tile-top"><span className="card-chip" aria-hidden="true" /><span className="card-brand">{card.issuer}</span></div><div className="credit-card-tile-name">{card.name}</div><div className="credit-card-tile-bottom"><span>{card.last_four ? `•••• ${card.last_four}` : "Card details"}</span><span aria-hidden="true">→</span></div></Link>
          <div className="card-password-editor">
            {editingCardId === card.id ? <form onSubmit={(event) => void handleSaveCardDetails(event, card)}>
              <label htmlFor={`card-statement-name-${card.id}`}>Statement name for matching</label>
              <input id={`card-statement-name-${card.id}`} type="text" maxLength={120} value={statementNameInput} onChange={(event) => setStatementNameInput(event.target.value)} placeholder="e.g. HSBC RuPay" required />
              <label htmlFor={`card-last-six-${card.id}`}>Last six digits for statement password</label>
              <input id={`card-last-six-${card.id}`} type="password" inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}" value={cardLastSixInput} onChange={(event) => setCardLastSixInput(event.target.value.replace(/\D/g, ""))} placeholder={card.last_six_saved ? "Leave blank to keep saved digits" : "Enter six digits"} />
              <div><button className="secondary-button" type="submit" disabled={busy || statementNameInput.trim().length < 2 || (cardLastSixInput.length > 0 && cardLastSixInput.length !== 6)}>{busy ? "Saving…" : "Save card details"}</button><button className="text-button" type="button" onClick={() => { setEditingCardId(""); setCardLastSixInput(""); setStatementNameInput(""); }}>Cancel</button></div>
            </form> : <div className="card-password-editor-actions"><span>{card.statement_name || card.name} · {card.last_six_saved ? "Password digits saved securely" : "No password digits saved"}</span><button className="text-button" type="button" onClick={() => { setEditingCardId(card.id); setCardLastSixInput(""); setStatementNameInput(card.statement_name || card.name); }}>{card.last_six_saved ? "Edit details" : "Add details"}</button>{card.last_six_saved ? <button className="text-button is-danger" type="button" onClick={() => void handleRemoveCardDigits(card)}>Remove digits</button> : null}</div>}
          </div>
        </article>)}</div> : <div className="empty-state"><span className="empty-state-icon">▤</span><h3>No cards yet</h3><p>Import a statement and FinBuddy will add the detected card.</p><Link to="/credit-cards/import" className="secondary-button">Import a statement</Link></div>}
      </section>}
    </> : <>
      <div className="card-detail-toolbar"><div className="card-toolbar-actions"><Link to="/credit-cards" className="back-link">← All cards</Link><Link to={`/credit-cards/import?cardId=${cardId}`} className="secondary-button">Import statement</Link>{selectedCard ? <button className="danger-button" type="button" onClick={() => void handleDeleteCard()} disabled={busy}>Remove card</button> : null}</div></div>
      <AnalysisView analysis={analysis} cards={cards} selectedCardId={cardId} statements={statements} monthlyTrend={monthlyTrend} onCategoryChange={changeCategory} />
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

function GmailPasswordHelper({ item, cards, disabled, hasSavedDetails, onUse }: { item: GmailImport; cards: CreditCard[]; disabled: boolean; hasSavedDetails: boolean; onUse: (format: GmailPasswordFormat, cardId?: string) => void }) {
  const sourceText = `${item.sender_email} ${item.subject} ${item.filename}`.toLowerCase();
  const suggestedFormat = PASSWORD_FORMATS.find(({ id }) => sourceText.includes(id))?.id
    ?? (sourceText.includes("idfc first") ? "idfc" : undefined);
  const [format, setFormat] = useState<PasswordFormat | "">(suggestedFormat ?? "");
  const [selectedCardId, setSelectedCardId] = useState("");
  const [helperOpen, setHelperOpen] = useState(Boolean(suggestedFormat));
  const cardsWithDigits = cards.filter((card) => card.last_six_saved);
  const canUnlock = hasSavedDetails && Boolean(format) && (format !== "hsbc" || cardsWithDigits.some((card) => card.id === selectedCardId));
  return <details className="gmail-password-helper" open={helperOpen} onToggle={(event) => setHelperOpen(event.currentTarget.open)}>
    <summary>Generate using a bank format</summary>
    <p>Uses your saved DOB. HSBC also uses the last six digits saved for the selected card; name-based formats use the first four letters of your FinBuddy profile name.</p>
    <div className="gmail-password-helper-fields">
      <label>Bank format<select value={format} onChange={(event) => setFormat(event.target.value as PasswordFormat | "")} disabled={disabled}><option value="">Choose a bank format</option>{PASSWORD_FORMATS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      {format === "hsbc" ? <label>Card for HSBC password<select value={selectedCardId} onChange={(event) => setSelectedCardId(event.target.value)} disabled={disabled}><option value="">Choose a card</option>{cardsWithDigits.map((card) => <option key={card.id} value={card.id}>{card.name}{card.last_four ? ` · ending ${card.last_four}` : ""}</option>)}</select></label> : null}
      {!hasSavedDetails ? <small>Save your DOB above to use this helper.</small> : null}
      {format === "hsbc" && !cardsWithDigits.length ? <small>Add the last six digits on the My Cards page first.</small> : null}
      <button className="text-button" type="button" onClick={() => format && onUse(format, format === "hsbc" ? selectedCardId : undefined)} disabled={disabled || !canUnlock}>Unlock with saved details</button>
    </div>
  </details>;
}

function AnalysisView({ analysis, cards, selectedCardId, statements = [], selectedMonth, availableMonths = [], monthlyTrend = [], onMonthChange, transactionCategoryFilter = "all", onTransactionCategoryFilterChange, onCategoryChange }: {
  analysis: CardAnalysis | null;
  cards: CreditCard[];
  selectedCardId?: string;
  statements?: CreditCardStatement[];
  selectedMonth?: string;
  availableMonths?: string[];
  monthlyTrend?: Array<{ month: string; total: number }>;
  onMonthChange?: (month: string) => void;
  transactionCategoryFilter?: string;
  onTransactionCategoryFilterChange?: (category: string) => void;
  onCategoryChange: (id: string | undefined, cardId: string, category: string) => Promise<void>;
}) {
  const [cardFilter, setCardFilter] = useState("all");
  const [amountSort, setAmountSort] = useState<"recent" | "low-to-high" | "high-to-low">("recent");
  const transactions = analysis?.recent_transactions ?? [];
  const filteredTransactions = transactions.filter((transaction) => selectedCardId || cardFilter === "all" || transaction.card_id === cardFilter);
  const amountForSort = (transaction: CardAnalysis["recent_transactions"][number]) => transaction.category.toLowerCase() === "income" ? -Math.abs(transaction.amount) : transaction.amount;
  const visibleTransactions = amountSort === "recent"
    ? filteredTransactions
    : [...filteredTransactions].sort((left, right) => amountSort === "low-to-high" ? amountForSort(left) - amountForSort(right) : amountForSort(right) - amountForSort(left));
  const orderedStatements = [...statements].sort((left, right) => {
    const leftDate = left.statement_period_end ?? left.statement_period_start ?? left.created_at;
    const rightDate = right.statement_period_end ?? right.statement_period_start ?? right.created_at;
    return rightDate.localeCompare(leftDate);
  });
  return <>
    {!selectedCardId ? <section className="analysis-month-control">
      <div><span className="eyebrow">Monthly snapshot</span><h2>Card spend</h2><p>Choose a month to update purchases, refunds, fees, and transaction counts.</p></div>
      <label>Display month<input type="month" list="credit-card-month-options" value={selectedMonth ?? ""} onChange={(event) => onMonthChange?.(event.target.value)} /><datalist id="credit-card-month-options">{availableMonths.map((month) => <option key={month} value={month} />)}</datalist></label>
    </section> : null}
    <section className="summary-grid analysis-metrics">
      <article className="summary-card summary-card-primary"><span>Net spend</span><strong>{formatCurrency(analysis?.total_spend ?? 0)}</strong></article>
      <article className="summary-card"><span>Refunds</span><strong>{formatCurrency(analysis?.refunds ?? 0)}</strong></article>
      <article className="summary-card"><span>Fees</span><strong>{formatCurrency(analysis?.fees ?? 0)}</strong></article>
      <article className="summary-card"><span>Transactions</span><strong>{analysis?.transaction_count ?? 0}</strong></article>
    </section>
    <section className="analysis-grid">
      <div className="panel analysis-chart-panel"><div className="section-heading"><div><span className="eyebrow">Spending pattern</span><h2>Monthly spend</h2></div></div>{monthlyTrend.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={monthlyTrend} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}><CartesianGrid vertical={false} stroke="#edf0f4" /><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#718096", fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "#718096", fontSize: 12 }} tickFormatter={(value: number) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(value)} /><Tooltip formatter={(value: number) => formatCurrency(value)} /><Bar dataKey="total" fill="#168b79" radius={[6, 6, 0, 0]} maxBarSize={46} /></BarChart></ResponsiveContainer></div> : <p className="chart-empty">Monthly spending will appear after a statement is imported.</p>}</div>
      <div className="panel"><div className="section-heading"><div><span className="eyebrow">Where it goes</span><h2>Categories</h2></div></div>{analysis?.category_totals.length ? <div className="breakdown-list">{analysis.category_totals.map((item) => { const largestCategory = Math.max(...analysis.category_totals.map((category) => Math.abs(category.total)), 0); return <div className={item.total < 0 ? "breakdown-row is-credit" : "breakdown-row"} key={item.category}><div><span>{item.category}</span><strong>{formatCurrency(item.total)}</strong></div><div className="breakdown-track"><span style={{ width: `${largestCategory ? Math.abs(item.total) / largestCategory * 100 : 0}%` }} /></div></div>; })}</div> : <p className="chart-empty">Category totals will appear here.</p>}</div>
    </section>
    {!selectedCardId ? <section className="panel card-comparison"><div className="section-heading"><div><span className="eyebrow">Across your wallet</span><h2>Cards</h2></div></div><div className="comparison-list">{cards.map((card) => { const spend = analysis?.card_totals.find((item) => item.card_id === card.id)?.total_spend ?? 0; return <Link key={card.id} to={`/credit-cards/${card.id}`}><span className="comparison-dot" /><span className="comparison-name"><strong>{card.name}</strong><small>{card.issuer}{card.last_four ? ` · •••• ${card.last_four}` : ""}</small></span><strong>{formatCurrency(spend)}</strong><span aria-hidden="true">→</span></Link>; })}{!cards.length ? <p>No cards have been added yet.</p> : null}</div></section> : null}
    {selectedCardId ? <section className="billing-cycle-list">
      <div className="section-heading"><div><span className="eyebrow">Statement activity</span><h2>Billing cycles</h2><p>Transactions are grouped by the statement period they came from.</p></div></div>
      {orderedStatements.length ? orderedStatements.map((statement) => <article className="panel billing-cycle-card" key={statement.id}>
        <div className="billing-cycle-heading"><div><span className="eyebrow">Billing cycle</span><h3>{statement.statement_period_start && statement.statement_period_end ? `${formatDate(statement.statement_period_start)} – ${formatDate(statement.statement_period_end)}` : formatDate(statement.created_at)}</h3></div><div><strong>{formatCurrency(statement.total_spend)}</strong><span>{statement.transactions.length} transactions</span></div></div>
        {statement.transactions.length ? <TransactionTable transactions={statement.transactions.map((transaction, index) => ({ ...transaction, transaction_id: transaction.transaction_id ?? `legacy_${statement.id}_${index}`, card_id: statement.card_id }))} cards={cards} showCard={false} onCategoryChange={onCategoryChange} /> : <p className="chart-empty">No transactions were found in this statement.</p>}
      </article>) : <div className="panel empty-state compact-empty"><h3>No statement cycles yet</h3><p>Import a statement to see transactions grouped by billing cycle.</p><Link to={`/credit-cards/import?cardId=${selectedCardId}`} className="secondary-button">Import a statement</Link></div>}
    </section> : <section className="panel transaction-panel">
      <div className="section-heading">
        <div><span className="eyebrow">Selected month</span><h2>Transactions</h2></div>
        <div className="transaction-toolbar">
          {!selectedCardId ? <label className="transaction-control"><span>Filter by card</span><select value={cardFilter} onChange={(event) => setCardFilter(event.target.value)} aria-label="Filter transactions by card"><option value="all">All cards</option>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}{card.last_four ? ` · •••• ${card.last_four}` : ""}</option>)}</select></label> : null}
          {!selectedCardId ? <label className="transaction-control"><span>Filter by category</span><select value={transactionCategoryFilter} onChange={(event) => onTransactionCategoryFilterChange?.(event.target.value)} aria-label="Filter transactions by category"><option value="all">All categories</option>{CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></label> : null}
          <label className="transaction-control"><span>Sort by amount</span><select value={amountSort} onChange={(event) => setAmountSort(event.target.value as typeof amountSort)} aria-label="Sort transactions by amount"><option value="recent">Recent order</option><option value="low-to-high">Lowest first</option><option value="high-to-low">Highest first</option></select></label>
          <span className="result-count">{transactionCategoryFilter === "all" ? `${visibleTransactions.length} recent` : `${visibleTransactions.length} matching transaction${visibleTransactions.length === 1 ? "" : "s"}`}</span>
        </div>
      </div>
      {visibleTransactions.length ? <TransactionTable transactions={visibleTransactions} cards={cards} showCard onCategoryChange={onCategoryChange} /> : <div className="empty-state compact-empty"><h3>No transactions for this month</h3><p>Choose another month or import a statement to see card activity.</p></div>}
    </section>}
  </>;
}

function TransactionTable({ transactions, cards, showCard, onCategoryChange }: {
  transactions: CardAnalysis["recent_transactions"];
  cards: CreditCard[];
  showCard: boolean;
  onCategoryChange: (id: string | undefined, cardId: string, category: string) => Promise<void>;
}) {
  return <div className="expense-table-wrap"><table className="expense-table transaction-table"><thead><tr><th>Transaction</th>{showCard ? <th>Card</th> : null}<th>Date</th><th>Category</th><th>Amount</th></tr></thead><tbody>{transactions.map((transaction, index) => { const card = cards.find((item) => item.id === transaction.card_id); const amount = transaction.category.toLowerCase() === "income" ? -Math.abs(transaction.amount) : transaction.amount; return <tr key={transaction.transaction_id ?? `${transaction.transaction_date}-${index}`}><td><strong>{transaction.merchant || transaction.description}</strong><small>{transaction.description}</small></td>{showCard ? <td>{card?.name ?? "Card"}</td> : null}<td>{formatDate(transaction.transaction_date)}</td><td><select value={transaction.category} onChange={(event) => void onCategoryChange(transaction.transaction_id ?? undefined, transaction.card_id, event.target.value)} aria-label={`Category for ${transaction.merchant || transaction.description}`}>{CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></td><td className="amount-cell">{formatCurrency(amount)}</td></tr>; })}</tbody></table></div>;
}
