import { apiRequest } from "./client";
import type {
  Account,
  AccountEntry,
  AddAccountEntryPayload,
  AddInvestmentEntryPayload,
  CreateAccountPayload,
  CreateInvestmentPayload,
  DashboardSummary,
  DashboardTrend,
  ExpenseReport,
  Investment,
  InvestmentEntry,
  Period,
  CreditCard,
  CreditCardStatement,
  CardAnalysis,
} from "./types";

export function fetchCreditCards(token: string) { return apiRequest<CreditCard[]>("/credit-cards", { token }); }
export function createCreditCard(token: string, payload: {issuer:string;name:string;last_four?:string;credit_limit?:number}) { return apiRequest<CreditCard>("/credit-cards", {method:"POST",body:JSON.stringify(payload),token}); }
export function fetchCardAnalysis(token: string, cardId?: string, fromDate?: string, toDate?: string, category?: string) {
  const path = cardId ? `/credit-cards/${cardId}/analysis` : "/credit-cards/analysis";
  const params = new URLSearchParams();
  if (fromDate) params.set("from", fromDate);
  if (toDate) params.set("to", toDate);
  if (category) params.set("category", category);
  const query = params.toString();
  return apiRequest<CardAnalysis>(`${path}${query ? `?${query}` : ""}`, {token});
}
export function fetchCardStatements(token: string, cardId: string) { return apiRequest<CreditCardStatement[]>(`/credit-cards/${cardId}/statements`, {token}); }
export function importCardStatement(token: string, cardId: string, file: File) { const body = new FormData(); body.append("statement", file); return apiRequest(`/credit-cards/${cardId}/statements/import`, {method:"POST",body,token}); }
export function importAndDetectCardStatement(token: string, file: File) { const body = new FormData(); body.append("statement", file); return apiRequest<{card:CreditCard;card_created:boolean;statement:{id:string};card_detection?:{confidence:number;needs_review:boolean;reason?:string|null}}>("/credit-cards/statements/import", {method:"POST",body,token}); }
export function updateCreditCard(token: string, cardId: string, payload: Partial<Pick<CreditCard,"issuer"|"name"|"statement_name"|"last_four"|"credit_limit"|"billing_cycle_day"|"payment_due_day">>) { return apiRequest<CreditCard>(`/credit-cards/${cardId}`, {method:"PATCH",body:JSON.stringify(payload),token}); }
export function deleteCreditCard(token: string, cardId: string) { return apiRequest<void>(`/credit-cards/${cardId}`, {method:"DELETE",token}); }
export function updateCardTransactionCategory(token: string, cardId: string, transactionId: string, category: string) { return apiRequest(`/credit-cards/${cardId}/transactions/${transactionId}`, {method:"PATCH",body:JSON.stringify({category}),token}); }

export type GmailConnectionStatus = { connected: boolean; email: string | null; connected_at: string | null; status?: string; sync_enabled?: boolean; approved_senders?: string[]; search_senders?: string[]; subject_terms?: string[]; last_sync_at?: string | null };
export type GmailSearchFilters = { search_senders: string[]; subject_terms: string[] };
export type GmailImport = { id: string; sender_email: string; sender_verified: boolean; subject: string; filename: string; mime_type: string; received_at: string; status: string; error_message?: string | null; card_detection_reason?: string | null; card_id?: string | null; statement_id?: string | null };
export type GmailPasswordFormat = "idfc" | "hdfc" | "axis" | "icici" | "hsbc" | "rbl";
export type GmailPasswordDetailsStatus = { date_of_birth_saved: boolean };
export function fetchGmailConnection(token: string) { return apiRequest<GmailConnectionStatus>("/integrations/gmail", {token}); }
export function saveGmailSearchFilters(token: string, sender_addresses: string[], subject_terms: string[]) { return apiRequest<GmailSearchFilters>("/integrations/gmail/filters", {method:"PUT",body:JSON.stringify({sender_addresses,subject_terms}),token}); }
export function beginGmailConnection(token: string) { return apiRequest<{authorization_url:string}>("/integrations/gmail/connect", {method:"POST",token}); }
export function disconnectGmail(token: string) { return apiRequest<{disconnected:boolean;google_access_revoked:boolean}>("/integrations/gmail", {method:"DELETE",token}); }
export function discoverGmailStatements(token: string, days_back = 180) { return apiRequest<{discovered:number;queued:number}>("/integrations/gmail/discover", {method:"POST",body:JSON.stringify({days_back}),token}); }
export function fetchGmailImports(token: string) { return apiRequest<GmailImport[]>("/integrations/gmail/imports", {token}); }
export function fetchGmailPasswordDetails(token: string) { return apiRequest<GmailPasswordDetailsStatus>("/integrations/gmail/password-details", {token}); }
export function saveGmailPasswordDetails(token: string, date_of_birth: string) { return apiRequest<GmailPasswordDetailsStatus & {saved:boolean}>("/integrations/gmail/password-details", {method:"PUT",body:JSON.stringify({date_of_birth}),token}); }
export function deleteGmailPasswordDetails(token: string) { return apiRequest<{deleted:boolean}>("/integrations/gmail/password-details", {method:"DELETE",token}); }
export function queueGmailImport(token: string, importId: string, password?: string, password_format?: GmailPasswordFormat, card_id?: string) { const body = password ? {password} : password_format ? {password_format, ...(card_id ? {card_id} : {})} : undefined; return apiRequest<{queued:boolean}>(`/integrations/gmail/imports/${importId}/import`, {method:"POST",body:body ? JSON.stringify(body) : undefined,token}); }
export function saveCardLastSix(token: string, cardId: string, last_six: string) { return apiRequest<{saved:boolean;last_six_saved:boolean}>(`/credit-cards/${cardId}/password-details`, {method:"PUT",body:JSON.stringify({last_six}),token}); }
export function deleteCardLastSix(token: string, cardId: string) { return apiRequest<{deleted:boolean;last_six_saved:boolean}>(`/credit-cards/${cardId}/password-details`, {method:"DELETE",token}); }
export function ignoreGmailImport(token: string, importId: string) { return apiRequest<{ignored:boolean}>(`/integrations/gmail/imports/${importId}/ignore`, {method:"POST",token}); }
export function approveGmailSender(token: string, sender_email: string) { return apiRequest<{sender_email:string;queued:number}>("/integrations/gmail/senders", {method:"POST",body:JSON.stringify({sender_email}),token}); }
export function removeGmailSender(token: string, sender_email: string) { return apiRequest<{removed:boolean}>(`/integrations/gmail/senders/${encodeURIComponent(sender_email)}`, {method:"DELETE",token}); }
export function deleteGmailDerivedData(token: string) { return apiRequest<{statements_deleted:number;cards_deleted:number}>("/integrations/gmail/data", {method:"DELETE",token}); }

export function fetchAccounts(token: string) {
  return apiRequest<Account[]>("/accounts", { token });
}

export function createAccount(token: string, payload: CreateAccountPayload) {
  return apiRequest<Account>("/accounts", {
    method: "POST",
    body: JSON.stringify(payload),
    token,
  });
}

export function deleteAccount(token: string, accountId: string) {
  return apiRequest<void>(`/accounts/${accountId}`, { method: "DELETE", token });
}

export function addAccountEntry(token: string, accountId: string, payload: AddAccountEntryPayload) {
  return apiRequest<AccountEntry>(`/accounts/${accountId}/entries`, {
    method: "POST",
    body: JSON.stringify(payload),
    token,
  });
}

export function fetchInvestments(token: string) {
  return apiRequest<Investment[]>("/investments", { token });
}

export function createInvestment(token: string, payload: CreateInvestmentPayload) {
  return apiRequest<Investment>("/investments", {
    method: "POST",
    body: JSON.stringify(payload),
    token,
  });
}

export function deleteInvestment(token: string, investmentId: string) {
  return apiRequest<void>(`/investments/${investmentId}`, { method: "DELETE", token });
}

export function addInvestmentEntry(
  token: string,
  investmentId: string,
  payload: AddInvestmentEntryPayload,
) {
  return apiRequest<InvestmentEntry>(`/investments/${investmentId}/entries`, {
    method: "POST",
    body: JSON.stringify(payload),
    token,
  });
}

export function fetchDashboardSummary(token: string) {
  return apiRequest<DashboardSummary>("/dashboard/summary", { token });
}

export function fetchDashboardTrend(token: string, period: Period) {
  const bucketCount = period === "weekly" ? 8 : 6;
  return apiRequest<DashboardTrend>(`/dashboard/trends?period=${period}&bucket_count=${bucketCount}`, {
    token,
  });
}

export function fetchExpenseReports(token: string) {
  return apiRequest<ExpenseReport[]>("/expenses/reports", { token });
}

export function importExpenseStatement(token: string, file: File) {
  const body = new FormData();
  body.append("statement", file);

  return apiRequest<ExpenseReport>("/expenses/import", {
    method: "POST",
    body,
    token,
  });
}
