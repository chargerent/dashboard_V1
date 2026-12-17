import {useAccountingMoney} from '../utils/accountingCompanyContext.jsx';
import {useState} from 'react';

const button = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40';
const secondary = 'rounded-md bg-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-300 disabled:opacity-40';
const input = 'mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm';
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Phoenix'}).format(new Date());
const formInvoice = (quote) => ({...quote, invoiceNumber: quote.quoteNumber, issueDate: quote.quoteDate, dueDate: quote.validUntil});

export default function AccountingQuotesPanel({workspace, InvoiceComposer, onSaveProduct, busy, run, onOpenInvoice, onError, initialClient, onClearInitialClient}) {
  const money = useAccountingMoney();
  const [composing, setComposing] = useState(Boolean(initialClient));
  const [selectedId, setSelectedId] = useState('');
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const selected = workspace.quotes.find((quote) => quote.id === selectedId);
  const download = async (quote) => { try { const {createAccountingQuotePdf} = await import('../utils/accountingInvoicePdf.js'); createAccountingQuotePdf(quote, workspace.company).save(`Chargerent-Quote-${quote.quoteNumber}.pdf`); } catch (error) { onError(error.message); } };
  const changeStatus = (quote, status) => run('setQuoteStatus', {quoteId: quote.id, expectedVersion: quote.version, status});
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Quotes</h2><p className="text-sm text-gray-500">Prepare an offer, download its PDF, then convert it to an invoice when the client is ready.</p></div><button className={button} disabled={busy} onClick={() => { onClearInitialClient(); setComposing(true); setSelectedId(''); setEditing(false); setConverting(false); }}>New quote</button></div>
    {(composing || editing && selected) && <InvoiceComposer key={editing ? `${selected.id}-${selected.version}` : 'new-quote'} documentType="quote" initialClient={editing ? null : initialClient} initialInvoice={editing ? formInvoice(selected) : null} company={workspace.company} products={workspace.products} clients={workspace.clients} saving={busy} onSaveProduct={onSaveProduct} onCancel={() => { onClearInitialClient(); setComposing(false); setEditing(false); }} onCreate={async (quote) => {
      const result = await run(editing ? 'updateQuote' : 'createQuote', editing ? {quoteId: selected.id, expectedVersion: selected.version, quote} : {quote});
      if (result) { onClearInitialClient(); setComposing(false); setEditing(false); setSelectedId(result.quoteId); }
    }} />}
    {selected && !editing && <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-bold">{selected.quoteNumber} · <span className="capitalize">{selected.status}</span></h3><p className="mt-1 font-semibold">{selected.customerName}</p><p className="text-sm text-gray-500">{selected.customerEmail}</p><p className="mt-2 text-sm">Quote date {selected.quoteDate} · Valid until {selected.validUntil}</p></div><div className="flex gap-2"><button className={secondary} onClick={() => download(selected)}>Download PDF</button><button className={secondary} onClick={() => { setSelectedId(''); setConverting(false); }}>Close</button></div></div>
      <div className="my-4 space-y-2">{selected.lineItems.map((item, index) => <div key={index} className="flex justify-between gap-3 text-sm"><span className="whitespace-pre-line">{item.description} · {item.quantityMillis / 1000} × {money(item.unitPriceCents)}</span><strong>{money(item.lineTotalCents)}</strong></div>)}</div>
      <p className="border-t pt-3 text-sm">Subtotal {money(selected.subtotalCents)} · Sales tax {money(selected.taxCents)} · <strong>Total {money(selected.totalCents)}</strong></p>
      {selected.notes && <p className="mt-3 whitespace-pre-line text-sm text-gray-600">{selected.notes}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {selected.status === 'draft' && <button className={secondary} disabled={busy} onClick={() => setEditing(true)}>Edit quote</button>}
        {selected.status === 'draft' && <button className={secondary} disabled={busy} onClick={() => changeStatus(selected, 'sent')}>Mark as sent</button>}
        {['draft', 'sent'].includes(selected.status) && <><button className={secondary} disabled={busy} onClick={() => changeStatus(selected, 'accepted')}>Mark accepted</button><button className={secondary} disabled={busy} onClick={() => changeStatus(selected, 'declined')}>Mark declined</button></>}
        {['sent', 'declined'].includes(selected.status) && <button className={secondary} disabled={busy} onClick={() => changeStatus(selected, 'draft')}>Reopen draft</button>}
        {selected.convertedInvoiceId ? <button className={button} onClick={() => onOpenInvoice(selected.convertedInvoiceId)}>Open invoice #{selected.convertedInvoiceNumber}</button> : selected.status !== 'declined' && <button className={button} disabled={busy} onClick={() => {
          const issued = today(), match = selected.paymentTerms.match(/^Net\s+(\d+)$/i), days = selected.paymentTerms.toLowerCase() === 'due on receipt' ? 0 : match ? Number(match[1]) : 30;
          const due = new Date(`${issued}T12:00:00Z`); due.setUTCDate(due.getUTCDate() + days);
          setIssueDate(issued); setDueDate(due.toISOString().slice(0, 10)); setConverting(true);
        }}>Convert to invoice</button>}
      </div>
      {converting && !selected.convertedInvoiceId && <form className="mt-4 grid gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4 sm:grid-cols-2" onSubmit={async (event) => { event.preventDefault(); const result = await run('convertQuoteToInvoice', {quoteId: selected.id, expectedVersion: selected.version, issueDate, dueDate}); if (result) { setConverting(false); onOpenInvoice(result.invoiceId); } }}>
        <h4 className="font-bold sm:col-span-2">Create an invoice from {selected.quoteNumber}</h4>
        <label className="text-sm font-semibold">Invoice date<input className={input} type="date" required value={issueDate} onChange={(event) => setIssueDate(event.target.value)} /></label><label className="text-sm font-semibold">Invoice due date<input className={input} type="date" required min={issueDate} value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
        <p className="text-sm text-gray-600 sm:col-span-2">The quoted items, quantities, prices, and tax carry over. You can review the draft before issuing it.</p>
        <div className="flex gap-2 sm:col-span-2"><button className={button} disabled={busy}>Create draft invoice</button><button className={secondary} type="button" onClick={() => setConverting(false)}>Cancel</button></div>
      </form>}
    </section>}
    {!workspace.quotes.length ? <p className="rounded-lg bg-white p-5 text-sm text-gray-600">No quotes yet. Quote numbering starts at Q-{workspace.company.nextQuoteNumber || 1000}.</p> : <div className="overflow-x-auto rounded-lg bg-white shadow"><table className="w-full text-left text-sm"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>{['Quote', 'Client', 'Valid until', 'Status', 'Total', ''].map((name, index) => <th key={index} className="px-4 py-3">{name}</th>)}</tr></thead><tbody>{workspace.quotes.map((quote) => <tr key={quote.id} className="border-t"><td className="px-4 py-3 font-semibold">{quote.quoteNumber}</td><td className="px-4 py-3">{quote.customerName}</td><td className="px-4 py-3">{quote.validUntil}</td><td className="px-4 py-3 capitalize">{!['accepted', 'converted', 'declined'].includes(quote.status) && quote.validUntil < today() ? 'Expired' : quote.status}</td><td className="px-4 py-3">{money(quote.totalCents)}</td><td className="px-4 py-3"><button className={secondary} onClick={() => { setSelectedId(quote.id); setComposing(false); setEditing(false); setConverting(false); }}>View quote</button></td></tr>)}</tbody></table></div>}
  </div>;
}
