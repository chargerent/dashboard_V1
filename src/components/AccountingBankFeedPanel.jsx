import {useAccountingCompany, useAccountingMoney} from '../utils/accountingCompanyContext.jsx';
import {useCallback, useEffect, useRef, useState} from 'react';
import {moneyToCents} from '../utils/accountingCsv.js';
import {bankSessionKey, bankSyncStart, isBankReturn, loadBankStripe} from '../utils/accountingBankFeed.js';
const setupUrl = 'https://dashboard.stripe.com/acct_1UEdKlFSE6OZbgkE/settings/financial-connections';
const keysUrl = 'https://dashboard.stripe.com/acct_1UEdKlFSE6OZbgkE/apikeys';
const button = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40';
const secondary = 'rounded-md bg-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-300 disabled:opacity-40';
const input = 'mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm';
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Phoenix'}).format(new Date());

export default function AccountingBankFeedPanel({workspace, busy, run, rpc, onError}) {
  const {timezone} = useAccountingCompany();
  const money = useAccountingMoney();
  const [health, setHealth] = useState(null), [loading, setLoading] = useState(true), [linking, setLinking] = useState(false);
  const [key, setKey] = useState(''), [confirmed, setConfirmed] = useState(false), [disconnecting, setDisconnecting] = useState('');
  const sessionKey = `${bankSessionKey}:${workspace.company.id || 'chargerent'}`;
  const [canadianAccess, setCanadianAccess] = useState(false);
  const resumed = useRef(false), linkingInFlight = useRef(false);
  const refresh = useCallback(async () => {try {setHealth(await rpc('bankFeed.getStatus'));} catch (error) {onError(error.message);} finally {setLoading(false);}}, [rpc, onError]);
  useEffect(() => {refresh();}, [refresh]);
  const openSession = useCallback(async (resume = false) => {
    if (linkingInFlight.current) return;
    linkingInFlight.current = true;
    resumed.current = true;
    setLinking(true);
    try {
      const pendingId = resume ? sessionStorage.getItem(sessionKey) : '';
      const session = await run(pendingId ? 'bankFeed.resumeSession' : 'bankFeed.createSession', pendingId ? {sessionId: pendingId} : {});
      if (!session) return;
      sessionStorage.setItem(sessionKey, session.sessionId);
      const Stripe = await loadBankStripe();
      const result = await Stripe(session.publishableKey).collectFinancialConnectionsAccounts({clientSecret: session.clientSecret});
      if (result.error) throw new Error('Bank sign-in did not finish. You can try again or check Stripe setup.');
      if (!result.financialConnectionsSession?.accounts?.length) {sessionStorage.removeItem(sessionKey); return;}
      if (await run('bankFeed.completeSession', {sessionId: session.sessionId})) sessionStorage.removeItem(sessionKey);
      await refresh();
    } catch (error) {onError(error.message);} finally {linkingInFlight.current = false; setLinking(false);}
  }, [run, refresh, onError, sessionKey]);
  useEffect(() => {
    if (!resumed.current && health?.ready && isBankReturn() && sessionStorage.getItem(sessionKey)) {resumed.current = true; openSession(true);}
  }, [health?.ready, openSession, sessionKey]);
  const connections = workspace.bankConnections || [];
  return <section className="space-y-4 rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Bank sync</h2><p className="mt-1 text-sm text-gray-500">Secure, read-only transaction sharing through Stripe Financial Connections.</p></div><div className="flex gap-2"><button className={secondary} disabled={busy || linking} onClick={refresh}>Check setup</button><button className={button} disabled={loading || !health?.ready || busy || linking} onClick={() => openSession()}>{linking ? 'Bank sign-in open…' : 'Connect bank'}</button></div></div>
    <p className="text-sm text-gray-600">Connect a {workspace.company.country === 'CA' ? 'Canadian' : 'US'} checking or savings account. Available bank history can include up to 180 days. Stripe updates the feed daily; this dashboard checks hourly. Downloaded transactions enter review before they affect your books.</p>
    <a className="inline-block text-sm text-blue-700 underline" href="/portal/accounting-bank-privacy.html" target="_blank" rel="noreferrer">Bank data privacy notice</a>
    {loading && <p className="text-sm text-gray-500">Checking bank connection setup…</p>}
    {!loading && health && !health.ready && <form className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4" onSubmit={async (event) => {event.preventDefault(); if (await run('bankFeed.configureProvider', {publishableKey: key, confirmedActivation: confirmed, confirmedCanadianAccess: canadianAccess})) {setKey(''); await refresh();}}}>
      <h3 className="font-bold">Finish Stripe bank-data setup</h3><p className="text-sm text-gray-700">Financial Connections must be activated separately from payout onboarding. Activate it in the Ocharge Stripe account, then confirm its transaction-data pricing.</p>
      <div className="flex flex-wrap gap-3 text-sm"><a className="font-semibold text-blue-700 underline" href={setupUrl} target="_blank" rel="noreferrer">Open Stripe setup</a><a className="text-blue-700 underline" href={keysUrl} target="_blank" rel="noreferrer">Find the publishable key</a></div>
      {health.needsPublishableKey && <label className="block max-w-xl text-sm font-semibold">Live Stripe publishable key<input className={input} autoComplete="off" spellCheck={false} required pattern="pk_live_[A-Za-z0-9]+" placeholder="pk_live_…" value={key} onChange={(event) => setKey(event.target.value)} /><span className="mt-1 block text-xs font-normal text-gray-600">Use the publishable key from the same Ocharge Stripe account. Secret keys stay on the server.</span></label>}
      <label className="flex items-start gap-2 text-sm"><input className="mt-1" required type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />I’ve activated Financial Connections in Stripe and approved its transaction-data pricing.</label>
      {workspace.company.country === 'CA' && <><p className="text-sm">RBC availability depends on Stripe’s Canadian access and your RBC account type. <a className="text-blue-700 underline" href="https://www.rbcroyalbank.com/business/api/index.html" target="_blank" rel="noreferrer">RBC also offers a direct Balance and Transactions API</a> through your RBC Advisor. CSV imports are available below while connection access is arranged.</p><label className="flex items-start gap-2 text-sm"><input className="mt-1" required type="checkbox" checked={canadianAccess} onChange={(event) => setCanadianAccess(event.target.checked)} />Stripe has confirmed Canadian Financial Connections access for this Stripe account.</label></>}
      <button className={secondary} disabled={busy}>Save bank-sync setup</button>
    </form>}
    {connections.map((connection) => <div key={connection.id} className="rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{connection.institutionName}</h3><p className="mt-1 text-sm capitalize text-gray-500">{connection.status.replaceAll('_', ' ')}</p><p className="mt-1 text-xs text-gray-500">{connection.lastSyncedAt ? `Last checked successfully ${new Date(connection.lastSyncedAt).toLocaleString('en-US', {timeZone: timezone})} {timezone} time` : 'Waiting for the first completed bank update'}</p></div><div className="flex gap-2">{connection.status === 'connected' && <button className={secondary} disabled={busy || linking} onClick={async () => {await run('bankFeed.syncNow', {connectionId: connection.id}); await refresh();}}>Sync now</button>}{connection.status !== 'disconnected' && <button className={secondary} disabled={busy || linking} onClick={() => setDisconnecting(connection.id)}>Disconnect</button>}</div></div>
      {connection.lastError && <p role="alert" className="mt-3 text-sm text-red-700">{connection.lastError}</p>}
      {connection.lastSync?.waiting && <p className="mt-3 text-sm text-blue-700">Stripe is preparing the bank’s transaction update. Automatic checks will continue.</p>}
      {connection.lastSync && !connection.lastSync.waiting && <p className="mt-3 text-sm text-gray-600">Last check: {connection.lastSync.added} added · {connection.lastSync.updated} updated · {connection.lastSync.removed} removed · {connection.lastSync.needsReview} need ledger review</p>}
      {connection.accounts.map((account) => <div key={account.key} className="mt-3 border-t pt-3"><p className="text-sm font-semibold">{account.name}{account.mask ? ` · ending ${account.mask}` : ''}</p>{account.bankAccountId ? <p className="mt-1 text-sm text-gray-500">{workspace.bankAccounts.find((bank) => bank.id === account.bankAccountId)?.name || 'Ledger bank account'} · Sync after {account.syncAfterDate}</p> : connection.status !== 'disconnected' && <BankAssignment connection={connection} account={account} workspace={workspace} busy={busy} run={run} onError={onError} onAssigned={refresh} />}</div>)}
      {connection.status === 'needs_reconnect' && <p className="mt-3 text-sm text-amber-800">Bank access needs renewal. Disconnect this feed, connect the bank again, and choose the existing ledger account to retain its history.</p>}
      {disconnecting === connection.id && <div className="mt-3 rounded-md bg-gray-50 p-3 text-sm"><p>Disconnect this bank and stop future downloads? Existing transactions and ledger history will be retained.</p><div className="mt-3 flex gap-2"><button className={button} disabled={busy} onClick={async () => {if (await run('bankFeed.disconnect', {connectionId: connection.id, confirmed: true})) {setDisconnecting(''); await refresh();}}}>Confirm disconnect</button><button className={secondary} onClick={() => setDisconnecting('')}>Cancel</button></div></div>}
    </div>)}
    {workspace.bankFeedIssues?.length > 0 && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4"><h3 className="font-bold text-amber-900">Bank changes need ledger review</h3><p className="mt-1 text-sm text-amber-900">These changes are flagged for review before reconciliation. Posted ledger entries have been preserved.</p>{workspace.bankFeedIssues.map((issue) => <div key={issue.id} className="mt-3 border-t border-amber-200 pt-3 text-sm"><p className="font-semibold">{workspace.bankAccounts.find((bank) => bank.id === issue.bankAccountId)?.name} · {issue.originalDate}</p><p>{issue.message}</p><p className="mt-1">Recorded {money(issue.originalAmountCents)} · Bank now {money(issue.proposedAmountCents)}{issue.proposedDate ? ` on ${issue.proposedDate}` : ''}</p></div>)}</div>}
  </section>;
}

function BankAssignment({connection, account, workspace, busy, run, onError, onAssigned}) {
  const {baseCurrency: currency} = useAccountingCompany();
  const [bankId, setBankId] = useState(''), [name, setName] = useState(`${connection.institutionName} ${account.subtype}${account.mask ? ` · ${account.mask}` : ''}`);
  const [openingDate, setOpeningDate] = useState(''), [openingBalance, setOpeningBalance] = useState(''), [after, setAfter] = useState('');
  const creating = bankId === '__new__';
  return <form className="mt-3 grid items-end gap-3 rounded-lg bg-gray-50 p-4 sm:grid-cols-2" onSubmit={async (event) => {
    event.preventDefault();
    try {
      let targetId = bankId;
      if (creating) {const result = await run('createBankAccount', {name, openingDate, openingBalanceCents: moneyToCents(openingBalance)}); if (!result) return; targetId = result.bankAccountId; setBankId(targetId);}
      if (await run('bankFeed.bindAccount', {connectionId: connection.id, accountKey: account.key, bankAccountId: targetId, syncAfterDate: after})) {await run('bankFeed.syncNow', {connectionId: connection.id}); await onAssigned();}
    } catch (error) {onError(error.message);}
  }}>
    <label className="text-sm font-semibold">Ledger bank account<select className={input} required value={bankId} onChange={(event) => {setBankId(event.target.value); if (event.target.value !== '__new__') setAfter(bankSyncStart(workspace, event.target.value));}}><option value="">Select account</option>{workspace.bankAccounts.map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}<option value="__new__">Add a new bank account</option></select></label>
    {creating && <><label className="text-sm font-semibold">Account label<input className={input} required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label><label className="text-sm font-semibold">Opening statement date<input className={input} required type="date" max={today()} value={openingDate} onChange={(event) => {setOpeningDate(event.target.value); setAfter(event.target.value);}} /></label><label className="text-sm font-semibold">Statement ending balance ({currency})<input className={input} inputMode="decimal" required value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} /></label></>}
    <label className="text-sm font-semibold">Sync transactions after<input className={input} required type="date" max={today()} min={creating ? openingDate : bankSyncStart(workspace, bankId)} value={after} onChange={(event) => setAfter(event.target.value)} /></label>
    <p className="text-xs text-gray-600 sm:col-span-2">Use a verified bank statement balance. Transactions through this date stay outside the feed to avoid overlapping opening balances or earlier imports. Available bank history varies.</p>
    <div><button className={button} disabled={busy || !bankId}>Save account & start sync</button></div>
  </form>;
}
