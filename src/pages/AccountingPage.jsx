import { useMemo, useState } from 'react';
import { PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import AccountingWorkspace from './AccountingWorkspace.jsx';
import AccountingProductDialog from '../components/AccountingProductDialog.jsx';
import {productLine} from '../utils/accountingProducts.js';
import AccountingClientPicker from '../components/AccountingClientPicker.jsx';
import {applyClientToDraft} from '../utils/accountingClients.js';

function dateInputValue(date) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Phoenix'}).format(date);
}

function newInvoiceDraft() {
  const issued = new Date();
  const issueDate = dateInputValue(issued);
  const due = new Date(`${issueDate}T12:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 30);
  return {
    requestId: globalThis.crypto?.randomUUID?.() || `invoice-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    clientId: '',
    customerName: '',
    customerEmail: '',
    billingAddress: '',
    shippingAddress: '',
    paymentTerms: 'Net 30',
    purchaseOrder: '',
    notes: '',
    issueDate,
    dueDate: due.toISOString().slice(0, 10),
    taxEnabled: false,
    taxRatePercent: '',
    lineItems: [{productId: '', productName: '', sku: '', pricingMode: 'one_time', eventDays: null, description: '', quantity: '1', unitPrice: ''}],
  };
}

function invoicePayload(draft, currency) {
  return {
    requestId: draft.requestId,
    clientId: draft.clientId || '',
    customerName: draft.customerName,
    customerEmail: draft.customerEmail,
    billingAddress: draft.billingAddress,
    shippingAddress: draft.shippingAddress,
    paymentTerms: draft.paymentTerms,
    purchaseOrder: draft.purchaseOrder,
    notes: draft.notes,
    issueDate: draft.issueDate,
    dueDate: draft.dueDate,
    currency,
    taxEnabled: draft.taxEnabled,
    taxRateBps: draft.taxEnabled ? Number(draft.taxRatePercent) * 100 : 0,
    taxRateMilliPercent: draft.taxEnabled ? Math.round(Number(draft.taxRatePercent) * 1000) : 0,
    lineItems: draft.lineItems.map((item) => ({
      description: item.description,
      productId: item.productId || '',
      productName: item.productName || '',
      sku: item.sku || '',
      pricingMode: item.pricingMode || 'one_time',
      eventDays: item.eventDays || null,
      quantityMillis: Math.round(Number(item.quantity) * 1000),
      unitPriceCents: item.unitPrice === '' ? null : Math.round(Number(item.unitPrice) * 100),
    })),
  };
}

function calculateDraftTotals(payload) {
  const subtotalCents = payload.lineItems.reduce((total, item) => (
    total + Math.round((item.quantityMillis * item.unitPriceCents) / 1000)
  ), 0);
  const taxCents = payload.taxEnabled && Number.isSafeInteger(subtotalCents) && Number.isSafeInteger(payload.taxRateMilliPercent)
    ? Number((BigInt(subtotalCents) * BigInt(payload.taxRateMilliPercent) + 50000n) / 100000n) : 0;
  return {subtotalCents, taxCents, totalCents: subtotalCents + taxCents};
}

function formatMoney(cents, currency = 'USD') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(Number(cents || 0) / 100);
}

function InvoiceComposer({company, products = [], clients = [], onSaveProduct, onCancel, onCreate, saving, initialInvoice = null, initialClient = null, documentType = 'invoice'}) {
  const isQuote = documentType === 'quote';
  const number = initialInvoice?.invoiceNumber || (isQuote ? `Q-${company.nextQuoteNumber || 1000}` : company.nextInvoiceNumber || 1000);
  const [productDialog, setProductDialog] = useState(null);
  const [draft, setDraft] = useState(() => { const initial = initialInvoice ? {
    ...newInvoiceDraft(),
    clientId: initialInvoice.clientId || '',
    customerName: initialInvoice.customerName,
    customerEmail: initialInvoice.customerEmail,
    billingAddress: initialInvoice.billingAddress || '',
    shippingAddress: initialInvoice.shippingAddress || '',
    paymentTerms: initialInvoice.paymentTerms || 'Net 30',
    purchaseOrder: initialInvoice.purchaseOrder || '',
    notes: initialInvoice.notes || '',
    issueDate: initialInvoice.issueDate,
    dueDate: initialInvoice.dueDate,
    taxEnabled: initialInvoice.taxEnabled,
    taxRatePercent: String(initialInvoice.taxRateMilliPercent / 1000),
    lineItems: initialInvoice.lineItems.map((item) => ({...item, quantity: String(item.quantityMillis / 1000), unitPrice: (item.unitPriceCents / 100).toFixed(2)})),
  } : newInvoiceDraft(); return initialClient ? applyClientToDraft(initial, initialClient, isQuote) : initial; });
  const payload = useMemo(() => invoicePayload(draft, company.baseCurrency || 'USD'), [company.baseCurrency, draft]);
  const totals = useMemo(() => calculateDraftTotals(payload), [payload]);
  const inputClass = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

  const updateLineItem = (index, field, value) => {
    setDraft((current) => ({
      ...current,
      lineItems: current.lineItems.map((item, itemIndex) => itemIndex === index ? {...item, [field]: value} : item),
    }));
  };
  const selectProduct = (index, product, mode) => {
    setDraft((current) => ({...current, lineItems: current.lineItems.map((item, i) => i === index ? {...item, ...productLine(product, mode)} : item)}));
  };
  const updateDate = (field, value) => setDraft((current) => {
    const changed = {...current, [field]: value};
    const days = Math.round((Date.parse(changed.dueDate) - Date.parse(changed.issueDate)) / 86400000);
    return isQuote ? changed : {...changed, paymentTerms: days === 0 ? 'Due on receipt' : Number.isFinite(days) && days > 0 ? `Net ${days}` : ''};
  });

  const submit = async (event) => {
    event.preventDefault();
    await onCreate(payload);
  };

  return (
    <section className="mb-6 rounded-lg border border-gray-200 bg-white shadow">
      <div className="flex items-start justify-between gap-4 border-b border-gray-200 bg-gray-50 px-5 py-4">
        <div>
          <h2 className="text-lg font-bold">{initialInvoice ? 'Edit draft' : isQuote ? 'New quote' : 'New invoice'} {isQuote ? number : `#${number}`}</h2>
          <p className="mt-1 text-sm text-gray-500">{company.legalName || 'Ocharge LLC'} · {company.baseCurrency || 'USD'} · Saved as a draft</p>
        </div>
        <button className="rounded-lg p-2 text-gray-500 hover:bg-gray-100" onClick={onCancel} title={isQuote ? 'Close quote' : 'Close invoice'} type="button">
          <XMarkIcon className="h-5 w-5" />
        </button>
      </div>

      <form className="p-5" onSubmit={submit}>
        <div className="mb-5"><AccountingClientPicker clients={clients} value={draft.clientId} disabled={saving} onChange={(client) => setDraft((current) => applyClientToDraft(current, client, isQuote))} /></div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="text-sm font-semibold text-gray-700">
            Customer name
            <input className={inputClass} maxLength={160} onChange={(event) => setDraft({...draft, customerName: event.target.value})} required value={draft.customerName} />
          </label>
          <label className="text-sm font-semibold text-gray-700">
            Customer email <span className="font-normal text-gray-400">optional</span>
            <input className={inputClass} onChange={(event) => setDraft({...draft, customerEmail: event.target.value})} type="email" value={draft.customerEmail} />
          </label>
          <label className="text-sm font-semibold text-gray-700">
            {isQuote ? 'Quote date' : 'Issue date'}
            <input className={inputClass} onChange={(event) => updateDate('issueDate', event.target.value)} required type="date" value={draft.issueDate} />
          </label>
          <label className="text-sm font-semibold text-gray-700">
            {isQuote ? 'Valid until' : 'Due date'}
            <input className={inputClass} min={draft.issueDate} onChange={(event) => updateDate('dueDate', event.target.value)} required type="date" value={draft.dueDate} />
          </label>
          <label className="text-sm font-semibold text-gray-700">Bill-to address <span className="font-normal text-gray-400">optional</span><textarea className={inputClass} rows={3} maxLength={600} value={draft.billingAddress} onChange={(event) => setDraft({...draft, billingAddress: event.target.value})} /></label>
          <label className="text-sm font-semibold text-gray-700">Ship-to address <span className="font-normal text-gray-400">optional</span><textarea className={inputClass} rows={3} maxLength={600} value={draft.shippingAddress} onChange={(event) => setDraft({...draft, shippingAddress: event.target.value})} /></label>
          <label className="text-sm font-semibold text-gray-700">Payment terms<input className={inputClass} maxLength={80} value={draft.paymentTerms} onChange={(event) => setDraft({...draft, paymentTerms: event.target.value})} /></label>
          <label className="text-sm font-semibold text-gray-700">PO / reference <span className="font-normal text-gray-400">optional</span><input className={inputClass} maxLength={100} value={draft.purchaseOrder} onChange={(event) => setDraft({...draft, purchaseOrder: event.target.value})} /></label>
        </div>

        <div className="mt-6">
          <div className="space-y-4">{draft.lineItems.map((item, index) => {
            const selected = products.find((product) => product.id === item.productId);
            return <div className="rounded-lg border border-gray-200 p-4" key={`${draft.requestId}-${index}`}>
              <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_85px_125px_36px]">
                <label className="text-sm font-semibold text-gray-700">Product / service<select aria-label={`Line ${index + 1} product`} className={inputClass} value={item.productId || ''} onChange={(event) => {
                  if (event.target.value === '__add__') { setProductDialog({index, product: null}); return; }
                  const product = products.find((value) => value.id === event.target.value);
                  if (product) selectProduct(index, product);
                  else setDraft((current) => ({...current, lineItems: current.lineItems.map((value, i) => i === index ? {...value, productId: '', productName: '', sku: '', pricingMode: 'one_time', eventDays: null} : value)}));
                }}><option value="">Custom line</option>{products.filter((product) => product.active || product.id === item.productId).map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}{product.active ? '' : ' (archived)'}</option>)}<option value="__add__">＋ Add new product…</option></select></label>
                <label className="text-sm font-semibold text-gray-700">Quantity<input aria-label={`Line ${index + 1} quantity`} className={inputClass} min="0.001" onChange={(event) => updateLineItem(index, 'quantity', event.target.value)} required step="0.001" type="number" value={item.quantity} /></label>
                <label className="text-sm font-semibold text-gray-700">Unit price (USD)<input aria-label={`Line ${index + 1} unit price`} className={inputClass} min="0" onChange={(event) => updateLineItem(index, 'unitPrice', event.target.value)} required step="0.01" type="number" value={item.unitPrice} placeholder="Enter rate" /></label>
                <button aria-label={`Remove line ${index + 1}`} className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30" disabled={draft.lineItems.length === 1} onClick={() => setDraft((current) => ({...current, lineItems: current.lineItems.filter((_, i) => i !== index)}))} type="button"><TrashIcon className="h-5 w-5" /></button>
              </div>
              {selected && <div className="mt-3 grid items-end gap-3 sm:grid-cols-3">
                <label className="text-sm font-semibold text-gray-700">Pricing<select aria-label={`Line ${index + 1} pricing`} className={inputClass} value={item.pricingMode} onChange={(event) => selectProduct(index, selected, event.target.value)}><option value="one_time">One-time price</option><option value="monthly">Monthly lease</option><option value="event">Event (1–7 days)</option></select></label>
                {item.pricingMode === 'event' && <p className="text-sm text-gray-500">One flat rate for an event lasting 1–7 days.</p>}
                <button type="button" className="justify-self-start rounded-md bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-700" onClick={() => setProductDialog({index, product: selected})}>Edit product / rates</button>
                {selected.pricingNotes && <p className="text-sm text-gray-500 sm:col-span-3">{selected.pricingNotes}</p>}
                {item.unitPrice === '' && <p className="text-sm font-semibold text-amber-800 sm:col-span-3">No saved rate for this option. Enter an invoice price or set the product rate.</p>}
              </div>}
              <label className="mt-3 block text-sm font-semibold text-gray-700">Description<textarea aria-label={`Line ${index + 1} description`} className={inputClass} rows={2} maxLength={2000} onChange={(event) => updateLineItem(index, 'description', event.target.value)} required value={item.description} /></label>
            </div>;
          })}</div>
          <button
            className="mt-3 inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
            disabled={draft.lineItems.length >= 50}
            onClick={() => setDraft((current) => ({...current, lineItems: [...current.lineItems, {productId: '', productName: '', sku: '', pricingMode: 'one_time', eventDays: null, description: '', quantity: '1', unitPrice: ''}]}))}
            type="button"
          >
            <PlusIcon className="h-4 w-4" /> Add line
          </button>
        </div>

        <label className="mt-5 block text-sm font-semibold text-gray-700">{isQuote ? 'Quote notes' : 'Invoice notes'} <span className="font-normal text-gray-400">optional</span><textarea className={inputClass} rows={3} maxLength={2000} value={draft.notes} onChange={(event) => setDraft({...draft, notes: event.target.value})} /></label>

        <div className="mt-5 grid grid-cols-1 gap-5 border-t border-gray-200 pt-5 md:grid-cols-2">
          <div>
            <label className="flex items-center gap-3 text-sm font-semibold text-gray-800">
              <input
                checked={draft.taxEnabled}
                className="h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                onChange={(event) => setDraft({...draft, taxEnabled: event.target.checked, taxRatePercent: event.target.checked ? draft.taxRatePercent : ''})}
                type="checkbox"
              />
              {isQuote ? 'Apply sales tax to this quote' : 'Apply sales tax to this invoice'}
            </label>
            <p className="mt-1 pl-8 text-xs text-gray-500">Leave this off for non-taxable or tax-exempt invoices.</p>
            {draft.taxEnabled && (
              <label className="mt-4 block max-w-[180px] text-sm font-semibold text-gray-700">
                Sales tax rate
                <div className="relative">
                  <input className={`${inputClass} pr-8`} max="25" min="0.001" onChange={(event) => setDraft({...draft, taxRatePercent: event.target.value})} required step="0.001" type="number" value={draft.taxRatePercent} />
                  <span className="pointer-events-none absolute right-3 top-3 text-sm text-gray-400">%</span>
                </div>
              </label>
            )}
          </div>
          <div className="space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
            <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span className="font-semibold">{formatMoney(totals.subtotalCents, company.baseCurrency)}</span></div>
            <div className="flex justify-between"><span className="text-gray-500">Sales tax{draft.taxEnabled && draft.taxRatePercent ? ` (${draft.taxRatePercent}%)` : ''}</span><span className="font-semibold">{formatMoney(totals.taxCents, company.baseCurrency)}</span></div>
            <div className="flex justify-between border-t border-gray-200 pt-2 text-base"><span className="font-bold">Total</span><span className="font-bold">{formatMoney(totals.totalCents, company.baseCurrency)}</span></div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-200" disabled={saving} onClick={onCancel} type="button">Cancel</button>
          <button className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300" disabled={saving} type="submit">
            {saving ? 'Saving…' : isQuote ? `Save quote ${number}` : `Save draft #${number}`}
          </button>
        </div>
      </form>
      {productDialog && <AccountingProductDialog product={productDialog.product} saving={saving} onClose={() => setProductDialog(null)} onSave={async (value) => {
        const result = await onSaveProduct(value, productDialog.product);
        if (!result?.product) return false;
        const previous = draft.lineItems[productDialog.index];
        selectProduct(productDialog.index, result.product, productDialog.product ? previous.pricingMode : undefined);
        setProductDialog(null);
        return true;
      }} />}
    </section>
  );
}

export default function AccountingPage(props) {
  return <AccountingWorkspace {...props} InvoiceComposer={InvoiceComposer} />;
}
