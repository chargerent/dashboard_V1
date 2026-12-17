import {AccountingCompanyContext, accountingMoney, useAccountingCompany, useAccountingMoney} from '../utils/accountingCompanyContext.jsx';
import {useCallback, useEffect, useRef, useState} from 'react';
import {callFunctionWithAuth} from '../utils/callableRequest.js';
import {exportAccountingCsv, moneyToCents, parseBankCsv} from '../utils/accountingCsv.js';
import DashboardPageActions from '../components/UI/DashboardPageActions.jsx';
import AccountingProductsPanel from '../components/AccountingProductsPanel.jsx';
import AccountingRecurringPanel from '../components/AccountingRecurringPanel.jsx';
import AccountingInvoiceEmailStatus from '../components/AccountingInvoiceEmailStatus.jsx';
import AccountingQuotesPanel from '../components/AccountingQuotesPanel.jsx';
import AccountingClientsPanel from '../components/AccountingClientsPanel.jsx';
import AccountingReportsPanel from '../components/AccountingReportsPanel.jsx';
import AccountingBankFeedPanel from '../components/AccountingBankFeedPanel.jsx';
import {isBankReturn} from '../utils/accountingBankFeed.js';

const input = 'mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
const button = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40';
const secondary = 'rounded-md bg-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-40';
const dateToday = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Phoenix'}).format(new Date());
const requestId = () => globalThis.crypto.randomUUID();
const empty = {company: {legalName: '', baseCurrency: 'USD', nextInvoiceNumber: 1000}, products: [], recurringSchedules: [], quotes: [], clients: [], invoices: [], bankAccounts: [], bankConnections: [], bankFeedIssues: [], bankTransactions: [], entries: [], reconciliations: [], categories: [], balances: {}, summary: {}};

function Field({label, children}) { return <label className="block text-sm font-semibold text-gray-700">{label}{children}</label>; }
function Panel({title, children}) { return <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"><h2 className="mb-4 text-lg font-bold">{title}</h2>{children}</section>; }
function Empty({children}) { return <p className="rounded-lg bg-gray-50 p-5 text-sm text-gray-600">{children}</p>; }

export default function AccountingWorkspace({InvoiceComposer, previewMode, onNavigateToDashboard, onNavigateToAdmin, onLogout, t}) {
  const [workspace, setWorkspace] = useState(empty);
  const [companyId] = useState(() => new URLSearchParams(window.location.search).get('company') || undefined);
  const currency = workspace.company.baseCurrency;
  const money = (value) => accountingMoney(value, currency);
  const [tab, setTab] = useState(() => isBankReturn() ? 'banking' : 'invoices');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [composing, setComposing] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [initialClient, setInitialClient] = useState(null);
  const [bankId, setBankId] = useState('');
  const requests = useRef(new Map());
  const pending = useRef(false);
  const rpc = useCallback(async (action, payload = {}) => {
    payload = {...payload, ...(companyId ? {companyId} : {})};
    if (previewMode && import.meta.env.DEV) {
      const response = await fetch('/__accountingPreview', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action, ...payload})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Preview request failed.');
      return result;
    }
    if (action.startsWith('bankFeed.')) return callFunctionWithAuth('accounting_httpBankFeed', {action: action.slice('bankFeed.'.length), ...payload});
    if (action.startsWith('recurring.')) return callFunctionWithAuth('accounting_httpRecurring', {action: action.slice('recurring.'.length), ...payload});
    return action === 'createDraftInvoice'
      ? callFunctionWithAuth('accounting_createDraftInvoice', payload)
      : callFunctionWithAuth('accounting_httpWorkspace', {action, ...payload});
  }, [previewMode, companyId]);
  const refresh = useCallback(async () => {
    const result = await rpc('getWorkspace');
    setWorkspace(result);
    setBankId((current) => current || result.bankAccounts[0]?.id || '');
    setLoading(false);
  }, [rpc]);
  useEffect(() => { refresh().catch((err) => { setError(err.message); setLoading(false); }); }, [refresh]);

  const run = async (action, payload = {}, {rethrow = false} = {}) => {
    if (pending.current) return false;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    const key = JSON.stringify({action, payload});
    if (!requests.current.has(key)) requests.current.set(key, requestId());
    try {
      const result = await rpc(action, {...payload, requestId: payload.requestId || requests.current.get(key)});
      setNotice(action === 'importTransactions' ? `${result.imported} transactions imported; ${result.duplicates} duplicates skipped.` : action === 'recurring.checkEmailSetup' ? 'Billing email connection verified.' : action === 'recurring.retryDelivery' ? 'Email retry queued. Paused leases wait until resumed.' : action === 'createQuote' || action === 'updateQuote' ? `Quote ${result.quoteNumber} saved.` : action === 'convertQuoteToInvoice' ? `Draft invoice #${result.invoiceNumber} is ready to review.` : 'Saved.');
      await refresh();
      requests.current.delete(key);
      return result;
    } catch (err) { setError(err.message || 'The request failed. You can retry safely.'); if (rethrow) throw err; return false; }
    finally { pending.current = false; setBusy(false); }
  };
  const saveProduct = (product, existing) => existing
    ? run('updateProduct', {productId: existing.id, expectedVersion: existing.version, product}, {rethrow: true})
    : run('createProduct', {product}, {rethrow: true});
  const selectedInvoice = workspace.invoices.find((invoice) => invoice.id === selectedInvoiceId);
  const account = workspace.bankAccounts.find((bank) => bank.id === bankId);
  const summary = workspace.summary;
  const exportLedger = () => {
    const rows = workspace.entries.flatMap((entry) => entry.lines.map((line) => [entry.id, entry.entryDate, entry.description, line.accountId, (line.debitCents / 100).toFixed(2), (line.creditCents / 100).toFixed(2)]));
    const blob = new Blob([exportAccountingCsv(['Entry ID', 'Date', 'Description', 'Account', `Debit ${currency}`, `Credit ${currency}`], rows)], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `Chargerent-${workspace.company.id || "preview"}-ledger-${dateToday()}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <AccountingCompanyContext.Provider value={workspace.company}><div className="min-h-screen bg-gray-100 text-gray-900">
    <header className="bg-white shadow-sm"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
      <div><h1 className="text-xl font-bold text-gray-900">Accounting</h1><p className="text-sm text-gray-500">{workspace.company.legalName} · {currency} · {workspace.company.country === 'CA' ? 'Chargerent & Wade' : 'Chargerent admin only'}</p></div>
      {workspace.companies?.length > 1 && <label className="text-sm font-semibold">Company<select aria-label="Accounting company" className={input} value={workspace.company.id} disabled={busy || loading} onChange={(event) => {const url = new URL(window.location.href); url.searchParams.set('page', 'accounting'); url.searchParams.set('company', event.target.value); url.searchParams.delete('bankReturn'); window.location.assign(url);}}>{workspace.companies.map((company) => <option key={company.id} value={company.id}>{company.legalName} · {company.baseCurrency}</option>)}</select></label>}
      <DashboardPageActions onNavigateToDashboard={onNavigateToDashboard} onNavigateToAdmin={onNavigateToAdmin} onLogout={onLogout} t={t} />
    </div></header>
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {previewMode && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">Local preview · Temporary sample data only. No production records are changed.</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {loading ? <Empty>Loading accounting…</Empty> : <>
        <div className="grid gap-4 sm:grid-cols-3">
          <Panel title="Open invoices"><p className="text-3xl font-bold">{money(summary.openInvoiceCents)}</p><p className="mt-2 text-sm text-gray-500">{summary.openInvoiceCount || 0} open · {summary.overdueInvoiceCount || 0} overdue</p></Panel>
          <Panel title="Bank review"><p className="text-3xl font-bold">{summary.unreviewedTransactionCount || 0}</p><p className="mt-2 text-sm text-gray-500">Imported transactions awaiting review</p></Panel>
          <Panel title="Books locked through"><p className="text-2xl font-bold">{workspace.company.lockedThrough || 'No closed period'}</p><p className="mt-2 text-sm text-gray-500">Completed statements protect posted entries</p></Panel>
        </div>
        <nav aria-label="Accounting sections" className="flex gap-2 overflow-auto border-b border-gray-200 pb-3">
          {['invoices', 'quotes', 'clients', 'recurring', 'products', 'banking', 'reconciliation', 'accounting', 'ledger'].map((name) => <button key={name} aria-current={tab === name ? 'page' : undefined} className={`${tab === name ? button : secondary} capitalize`} onClick={() => { setTab(name); setInitialClient(null); setComposing(false); }}>{name}</button>)}
          <button className={`${secondary} ml-auto`} disabled={busy} onClick={() => { setError(''); refresh().catch((err) => setError(err.message)); }}>Refresh</button>
        </nav>
        {tab === 'invoices' && <>
          <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Invoices</h2><button className={button} disabled={busy} onClick={() => { setInitialClient(null); setComposing(true); setSelectedInvoiceId(''); }}>New invoice</button></div>
          {composing && <InvoiceComposer initialClient={initialClient} company={workspace.company} products={workspace.products || []} clients={workspace.clients || []} onSaveProduct={saveProduct} saving={busy} onCancel={() => { setComposing(false); setInitialClient(null); }} onCreate={async (payload) => { const result = await run('createDraftInvoice', payload); if (result) { setComposing(false); setInitialClient(null); setSelectedInvoiceId(result.invoice?.id || ''); } }} />}
          {selectedInvoice && <InvoiceDetail key={selectedInvoice.id} invoice={selectedInvoice} workspace={workspace} InvoiceComposer={InvoiceComposer} onSaveProduct={saveProduct} busy={busy} run={run} onClose={() => setSelectedInvoiceId('')} onError={setError} />}
          {!workspace.invoices.length ? <Empty>Create your first invoice. Numbering begins at #{workspace.company.nextInvoiceNumber}; sales tax is optional per invoice.</Empty> : <div className="overflow-x-auto rounded-lg bg-white shadow"><table className="w-full text-left text-sm"><thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500"><tr>{['Invoice', 'Customer', 'Due', 'Status', 'Balance', ''].map((name, i) => <th className="px-4 py-3" key={i}>{name}</th>)}</tr></thead><tbody>{workspace.invoices.map((invoice) => <tr className="border-t" key={invoice.id}><td className="px-4 py-3 font-semibold">#{invoice.invoiceNumber}</td><td className="px-4 py-3">{invoice.customerName}</td><td className="whitespace-nowrap px-4 py-3">{invoice.dueDate}</td><td className="px-4 py-3 capitalize">{invoice.status.replace('_', ' ')}</td><td className="px-4 py-3">{money(invoice.balanceDueCents)}</td><td className="px-4 py-3"><button className={secondary} onClick={() => { setSelectedInvoiceId(invoice.id); setComposing(false); }}>View</button></td></tr>)}</tbody></table></div>}
        </>}
        {tab === 'quotes' && <AccountingQuotesPanel workspace={workspace} initialClient={initialClient} onClearInitialClient={() => setInitialClient(null)} InvoiceComposer={InvoiceComposer} onSaveProduct={saveProduct} busy={busy} run={run} onError={setError} onOpenInvoice={(invoiceId) => { setSelectedInvoiceId(invoiceId); setComposing(false); setInitialClient(null); setTab('invoices'); }} />}
        {tab === 'clients' && <AccountingClientsPanel workspace={workspace} busy={busy} run={run} onNewDocument={(type, client) => { setInitialClient(client); setSelectedInvoiceId(''); setComposing(type === 'invoice'); setTab(type === 'quote' ? 'quotes' : 'invoices'); }} />}
        {tab === 'accounting' && <AccountingReportsPanel workspace={workspace} />}
        {tab === 'products' && <AccountingProductsPanel products={workspace.products || []} saving={busy} onSaveProduct={saveProduct} />}
        {tab === 'recurring' && <AccountingRecurringPanel schedules={workspace.recurringSchedules || []} products={workspace.products || []} clients={workspace.clients || []} busy={busy} run={run} />}
        {(tab === 'banking' || tab === 'reconciliation') && <div className="max-w-md"><Field label="Bank account"><select className={input} value={bankId} onChange={(e) => setBankId(e.target.value)}><option value="">Select account</option>{workspace.bankAccounts.map((bank) => <option key={bank.id} value={bank.id}>{bank.name} · {money(bank.ledgerBalanceCents)}</option>)}</select></Field></div>}
        {tab === 'banking' && <>
          <AccountingBankFeedPanel workspace={workspace} busy={busy} run={run} rpc={rpc} onError={setError} />
          <BankSetup busy={busy} run={run} />
          {account && <BankReview key={account.id} account={account} workspace={workspace} busy={busy} run={run} onError={setError} />}
          <p className="text-sm text-gray-500">Bank feeds and CSV imports enter review before posting. Use CSV imports for older history outside the connected feed.</p>
        </>}
        {tab === 'reconciliation' && (account ? <Reconciliation key={account.id} account={account} workspace={workspace} busy={busy} run={run} /> : <Empty>Add a bank account under Banking first.</Empty>)}
        {tab === 'ledger' && <>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">General ledger</h2><p className="text-sm text-gray-500">All posted activity, including opening balances. Drafts are excluded.</p></div><button className={secondary} onClick={exportLedger} disabled={!workspace.entries.length}>Export ledger CSV</button></div>
          <Panel title="Account balances"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(workspace.balances).map(([id, amount]) => <div key={id} className="flex justify-between gap-3 rounded-lg bg-gray-50 p-3 text-sm"><span>{workspace.bankAccounts.find((bank) => bank.id === id)?.name || workspace.categories.find((cat) => cat.id === id)?.name || id.replaceAll('_', ' ')}</span><strong>{money(amount)} {amount < 0 ? 'Cr' : 'Dr'}</strong></div>)}</div><p className="mt-4 text-sm text-gray-500">Debit balances are positive; credit balances are negative. Exports include each debit and credit separately.</p></Panel>
          {!workspace.entries.length ? <Empty>Issued invoices and reviewed bank transactions will appear here.</Empty> : workspace.entries.map((entry) => <div className="rounded-lg border bg-white p-4" key={entry.id}><div className="flex flex-wrap justify-between gap-2"><p className="font-semibold">{entry.description}</p><p className="text-sm text-gray-500">{entry.entryDate}{entry.reconciled ? ' · Reconciled' : ''}</p></div><p className="mt-2 text-sm text-gray-600">Debits {money(entry.lines.reduce((sum, line) => sum + line.debitCents, 0))} · Credits {money(entry.lines.reduce((sum, line) => sum + line.creditCents, 0))}</p></div>)}
        </>}
      </>}
    </main>
  </div></AccountingCompanyContext.Provider>;
}

function InvoiceDetail({invoice, workspace, InvoiceComposer, onSaveProduct, busy, run, onClose, onError}) {
  const money = useAccountingMoney();
  const {baseCurrency: currency} = useAccountingCompany();
  const [bankId, setBankId] = useState(workspace.bankAccounts[0]?.id || '');
  const [amount, setAmount] = useState((invoice.balanceDueCents / 100).toFixed(2));
  const [entryDate, setEntryDate] = useState(dateToday());
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => setAmount((invoice.balanceDueCents / 100).toFixed(2)), [invoice.balanceDueCents]);
  const open = ['issued', 'partially_paid'].includes(invoice.status);
  const download = async () => { try { const {createAccountingInvoicePdf} = await import('../utils/accountingInvoicePdf.js'); createAccountingInvoicePdf(invoice, workspace.company).save(`Chargerent-${workspace.company.id || "preview"}-Invoice-${invoice.invoiceNumber}.pdf`); } catch (err) { onError(err.message); } };
  if (editing) return <InvoiceComposer initialInvoice={invoice} company={workspace.company} products={workspace.products || []} clients={workspace.clients || []} onSaveProduct={onSaveProduct} saving={busy} onCancel={() => setEditing(false)} onCreate={async (payload) => { if (await run('updateDraftInvoice', {invoiceId: invoice.id, invoice: payload})) setEditing(false); }} />;
  return <Panel title={`Invoice #${invoice.invoiceNumber} · ${invoice.status.replace('_', ' ')}`}>
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="font-semibold">{invoice.customerName}</p><p className="text-sm text-gray-500">{invoice.customerEmail}</p><p className="mt-2 text-sm">Issued {invoice.issueDate} · Due {invoice.dueDate}</p></div><div className="flex gap-2"><button className={secondary} onClick={download}>Download PDF</button><button className={secondary} onClick={onClose}>Close</button></div></div>
    <div className="my-4 space-y-2">{invoice.lineItems.map((item, index) => <div className="flex justify-between gap-3 text-sm" key={index}><span>{item.description} · {item.quantityMillis / 1000} × {money(item.unitPriceCents)}</span><strong>{money(item.lineTotalCents)}</strong></div>)}</div>
    <div className="border-t pt-3 text-sm"><p>Subtotal {money(invoice.subtotalCents)} · Sales tax {money(invoice.taxCents)} · Total {money(invoice.totalCents)}</p><p className="mt-2 text-lg font-bold">Balance due {money(invoice.balanceDueCents)}</p></div>
    {invoice.sourceQuoteNumber && <p className="mt-3 text-sm text-gray-500">Created from quote {invoice.sourceQuoteNumber}.</p>}
    <AccountingInvoiceEmailStatus key={invoice.id} invoice={invoice} busy={busy} run={run} />
    {invoice.status === 'draft' && <div className="mt-4 flex flex-wrap gap-3"><button className={secondary} disabled={busy} onClick={() => setEditing(true)}>Edit draft</button><button className={button} disabled={busy} onClick={() => run('issueInvoice', {invoiceId: invoice.id})}>Issue invoice and post to ledger</button></div>}
    {open && <form className="mt-5 grid gap-3 border-t pt-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); try { run('recordPayment', {invoiceId: invoice.id, bankAccountId: bankId, amountCents: moneyToCents(amount), entryDate, reference}); } catch (err) { onError(err.message); } }}>
      <h3 className="font-bold sm:col-span-2">Record a payment already received</h3>
      <Field label="Deposited bank account"><select className={input} required value={bankId} onChange={(e) => setBankId(e.target.value)}><option value="">Select account</option>{workspace.bankAccounts.map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}</select></Field>
      <Field label={`Amount (${currency})`}><input className={input} required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Posted bank date"><input className={input} type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} /></Field>
      <Field label="Check / payment reference"><input className={input} required maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <p className="text-sm text-gray-500 sm:col-span-2">This records an existing deposit; no money is moved. If importing the deposit CSV, match it to this ledger entry to avoid counting it twice.</p>
      <div><button className={button} disabled={busy}>Record payment</button></div>
    </form>}
    {['draft', 'issued'].includes(invoice.status) && <div className="mt-4 border-t pt-4"><button className={secondary} disabled={busy} onClick={() => setVoiding(!voiding)}>Void invoice…</button>{voiding && <form className="mt-3 flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); run('voidInvoice', {invoiceId: invoice.id, entryDate: dateToday(), reason}); }}><input className={`${input} max-w-sm`} aria-label="Reason for voiding" required maxLength={240} placeholder="Reason for voiding" value={reason} onChange={(e) => setReason(e.target.value)} /><button className={button} disabled={busy}>Confirm void</button></form>}</div>}
  </Panel>;
}

function BankSetup({busy, run}) {
  const {baseCurrency: currency} = useAccountingCompany();
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState('');
  const [openingDate, setOpeningDate] = useState('');
  const [balance, setBalance] = useState('');
  const [error, setError] = useState('');
  return <Panel title="Bank accounts"><button className={secondary} onClick={() => setExpanded(!expanded)}>Add bank account</button>{expanded && <form className="mt-4 grid gap-4 sm:grid-cols-3" onSubmit={async (e) => { e.preventDefault(); setError(''); try { if (await run('createBankAccount', {name, openingDate, openingBalanceCents: moneyToCents(balance)})) { setExpanded(false); setName(''); setBalance(''); } } catch (err) { setError(err.message); } }}>
    <Field label="Account label"><input className={input} required maxLength={100} placeholder="Chase checking · 7130" value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <Field label="Opening balance date"><input className={input} required max={dateToday()} type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} /></Field>
    <Field label={`Ending balance on that date (${currency})`}><input className={input} required inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} /></Field>
    <p className="text-sm text-gray-500 sm:col-span-3">Use a verified bank statement balance. Import only transactions after this date. The opening balance is fixed once saved.</p>
    {error && <p role="alert" className="text-sm text-red-700 sm:col-span-3">{error}</p>}<div><button className={button} disabled={busy}>Save opening balance</button></div>
  </form>}</Panel>;
}

function BankReview({account, workspace, busy, run, onError}) {
  const money = useAccountingMoney();
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState('');
  const transactions = workspace.bankTransactions.filter((row) => row.bankAccountId === account.id && row.status === 'pending');
  return <>
    <Panel title={`Import transactions · ${account.name}`}>
      <p className="mb-3 text-sm text-gray-600">Select a {workspace.company.country === 'CA' ? 'RBC CAD' : 'Chase checking'} CSV, or a file with Date, Description, and Amount columns. Deposits are positive; withdrawals are negative. Up to 100 transactions per file.</p>
      <p className="mb-3 text-sm text-gray-500">Keep identical same-day transactions together in one file. Repeated imports skip matching rows.</p>
      <input aria-label="Bank transaction CSV" type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => { setRows([]); const file = e.target.files?.[0]; if (!file) return; try { if (file.size > 500000) throw new Error('Choose a CSV smaller than 500 KB.'); setRows(parseBankCsv(await file.text(), {currency: workspace.company.baseCurrency})); setFileName(file.name); } catch (err) { onError(err.message); } }} />
      {rows.length > 0 && <div className="mt-4"><h3 className="font-semibold">Preview: {fileName} · {rows.length} transactions</h3><p className="mt-1 text-sm">Net change {money(rows.reduce((sum, row) => sum + row.amountCents, 0))}. Importing does not post entries to the ledger.</p><div className="my-3 max-h-56 overflow-auto text-sm">{rows.map((row, index) => <div key={index} className="grid grid-cols-[100px_1fr_100px] gap-3 border-b py-2"><span>{row.postedDate}</span><span>{row.description}</span><strong className="text-right">{money(row.amountCents)}</strong></div>)}</div><button className={button} disabled={busy} onClick={async () => { if (await run('importTransactions', {bankAccountId: account.id, rows})) setRows([]); }}>Import for review</button></div>}
    </Panel>
    <Panel title={`Review transactions · ${transactions.length} pending`}>
      {!transactions.length ? <Empty>No imported transactions awaiting review for this account.</Empty> : <div className="space-y-4">{transactions.map((transaction) => <TransactionReview key={transaction.id} transaction={transaction} workspace={workspace} busy={busy} run={run} />)}</div>}
    </Panel>
  </>;
}

function TransactionReview({transaction, workspace, busy, run}) {
  const money = useAccountingMoney();
  const [mode, setMode] = useState('category');
  const [categoryId, setCategoryId] = useState(transaction.amountCents > 0 ? 'service_income' : 'other_expense');
  const [invoiceId, setInvoiceId] = useState('');
  const [journalEntryId, setJournalEntryId] = useState('');
  const [reason, setReason] = useState('');
  const entries = workspace.entries.filter((entry) => entry.bankAccountId === transaction.bankAccountId && entry.bankAmountCents === transaction.amountCents && entry.entryDate === transaction.postedDate && !entry.bankTransactionId && !entry.reconciled);
  return <form className="rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); run('reviewTransaction', {transactionId: transaction.id, mode, categoryId, invoiceId, journalEntryId, reason}); }}>
    <div className="flex flex-wrap justify-between gap-2"><div><p className="font-semibold">{transaction.description}</p><p className="text-sm text-gray-500">{transaction.postedDate}</p></div><strong>{money(transaction.amountCents)}</strong></div>
    <div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_2fr_auto]">
      <Field label="Review as"><select className={input} value={mode} onChange={(e) => setMode(e.target.value)}><option value="category">Categorize</option>{transaction.amountCents > 0 && <option value="invoice">Invoice payment</option>}<option value="match">Match recorded deposit</option><option value="exclude">Exclude duplicate / irrelevant row</option></select></Field>
      {mode === 'category' && <Field label="Category"><select className={input} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>{workspace.categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></Field>}
      {mode === 'invoice' && <Field label="Unpaid invoice"><select className={input} required value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}><option value="">Select invoice</option>{workspace.invoices.filter((invoice) => ['issued', 'partially_paid'].includes(invoice.status) && invoice.balanceDueCents >= transaction.amountCents).map((invoice) => <option key={invoice.id} value={invoice.id}>#{invoice.invoiceNumber} · {invoice.customerName} · {money(invoice.balanceDueCents)}</option>)}</select></Field>}
      {mode === 'match' && <Field label="Same date and amount"><select className={input} required value={journalEntryId} onChange={(e) => setJournalEntryId(e.target.value)}><option value="">Select recorded entry</option>{entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.description}</option>)}</select></Field>}
      {mode === 'exclude' && <Field label="Reason for excluding"><input className={input} required maxLength={240} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
      <button className={button} disabled={busy}>{mode === 'exclude' ? 'Exclude row' : 'Post review'}</button>
    </div>
  </form>;
}

function Reconciliation({account, workspace, busy, run}) {
  const money = useAccountingMoney();
  const {baseCurrency: currency} = useAccountingCompany();
  const [endDate, setEndDate] = useState(dateToday());
  const [ending, setEnding] = useState('');
  const [selected, setSelected] = useState([]);
  const eligible = workspace.entries.filter((entry) => entry.bankAccountId === account.id && !entry.reconciled && entry.entryDate <= endDate);
  const selectedIds = selected.filter((id) => eligible.some((entry) => entry.id === id));
  const cleared = account.reconciledBalanceCents + eligible.filter((entry) => selectedIds.includes(entry.id)).reduce((sum, entry) => sum + entry.bankAmountCents, 0);
  let difference = null;
  try { if (ending.trim()) difference = moneyToCents(ending) - cleared; } catch { /* Invalid amounts disable completion. */ }
  const pending = workspace.bankTransactions.filter((row) => row.bankAccountId === account.id && row.status === 'pending' && row.postedDate <= endDate).length;
  const feedIssues = (workspace.bankFeedIssues || []).filter((issue) => issue.bankAccountId === account.id && [issue.originalDate, issue.proposedDate].filter(Boolean).some((value) => value <= endDate)).length;
  return <>
    <Panel title={`Reconcile statement · ${account.name}`}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run('reconcile', {bankAccountId: account.id, statementEndDate: endDate, statementEndingBalanceCents: moneyToCents(ending), entryIds: selectedIds})) { setSelected([]); setEnding(''); } }}>
        <p className="text-sm text-gray-600">Last reconciled through {account.reconciledThrough} · Starting balance {money(account.reconciledBalanceCents)}</p>
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2"><Field label="Statement end date"><input className={input} type="date" required max={dateToday()} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field><Field label={`Statement ending balance (${currency})`}><input className={input} required inputMode="decimal" value={ending} onChange={(e) => setEnding(e.target.value)} /></Field></div>
        <h3 className="font-bold">Select entries cleared on this statement</h3>
        {!eligible.length ? <Empty>No uncleared entries through this date.</Empty> : <div className="max-h-96 overflow-auto divide-y rounded-lg border">{eligible.map((entry) => <label className="flex items-center gap-3 p-3 text-sm" key={entry.id}><input type="checkbox" checked={selectedIds.includes(entry.id)} onChange={(e) => setSelected((current) => e.target.checked ? [...current, entry.id] : current.filter((id) => id !== entry.id))} /><span className="flex-1">{entry.entryDate} · {entry.description}</span><strong>{money(entry.bankAmountCents)}</strong></label>)}</div>}
        <div className="rounded-lg bg-gray-50 p-4"><p>Cleared balance: <strong>{money(cleared)}</strong></p><p className={`mt-2 font-bold ${difference === 0 ? 'text-emerald-700' : 'text-amber-800'}`}>Difference: {difference === null ? 'Enter statement balance' : money(difference)}</p>{pending > 0 && <p className="mt-2 text-sm text-amber-800">Review {pending} imported transactions before completing this statement.</p>}{feedIssues > 0 && <p className="mt-2 text-sm text-amber-800">Resolve {feedIssues} bank-feed changes under Banking before completing this statement.</p>}</div>
        <p className="text-sm text-gray-500">Completing locks the books through this date. Only select entries confirmed on your bank statement.</p>
        <button className={button} disabled={busy || difference !== 0 || pending > 0 || feedIssues > 0 || endDate <= account.reconciledThrough}>Complete reconciliation</button>
      </form>
    </Panel>
    <Panel title="Completed statements">{workspace.reconciliations.filter((row) => row.bankAccountId === account.id).map((row) => <p className="border-b py-3 text-sm" key={row.id}>{row.statementEndDate} · {money(row.statementEndingBalanceCents)} · {row.clearedEntryCount} cleared entries</p>)}</Panel>
  </>;
}
