import {useAccountingCompany} from '../utils/accountingCompanyContext.jsx';
import {useEffect, useRef, useState} from 'react';
import {newProductForm, productForm, productPayload} from '../utils/accountingProducts.js';

const input = 'mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
export default function AccountingProductDialog({product = null, saving, onSave, onClose}) {
  const {baseCurrency: currency} = useAccountingCompany();
  const [form, setForm] = useState(() => product ? productForm(product) : newProductForm());
  const [error, setError] = useState('');
  const dialog = useRef(null);
  const firstInput = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    firstInput.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);
  const update = (key, value) => setForm((current) => ({...current, [key]: value}));
  const submit = async (event) => {
    event.preventDefault(); setError('');
    try { const result = await onSave(productPayload(form)); if (!result) setError('Product was not saved. Review the error on the page and try again.'); }
    catch (err) { setError(err.message); }
  };
  const keyDown = (event) => {
    if (event.key === 'Escape' && !saving) onClose();
    if (event.key !== 'Tab') return;
    const fields = Array.from(dialog.current.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])'));
    const first = fields[0], last = fields[fields.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-gray-900/50 p-4" onKeyDown={keyDown}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="accounting-product-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-white shadow-xl">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-5 py-4"><div><h2 id="accounting-product-title" className="text-lg font-bold text-gray-900">{product ? 'Edit product' : 'Add new product'}</h2><p className="text-sm text-gray-500">Product details and invoice rates · {currency}</p></div><button type="button" className="rounded-md bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-700" disabled={saving} onClick={onClose} aria-label="Close product popup">Close</button></div>
      <form className="space-y-5 p-5" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold text-gray-700">SKU<input ref={firstInput} className={input} required maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}" readOnly={!!product} value={form.sku} onChange={(e) => update('sku', e.target.value.toUpperCase())} /></label>
          <label className="text-sm font-semibold text-gray-700">Product name<input className={input} required maxLength={120} value={form.name} onChange={(e) => update('name', e.target.value)} /></label>
          <label className="text-sm font-semibold text-gray-700">Product type<select className={input} value={form.kind} onChange={(e) => update('kind', e.target.value)}><option value="station">Charging station</option><option value="equipment">Power bank / equipment</option><option value="service">Service / fee</option></select></label>
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700"><input type="checkbox" checked={form.active} onChange={(e) => update('active', e.target.checked)} />Available in invoice dropdown</label>
          <label className="text-sm font-semibold text-gray-700 sm:col-span-2">Default description<textarea className={input} rows={3} maxLength={2000} value={form.description} onChange={(e) => update('description', e.target.value)} /></label>
        </div>
        <div><h3 className="font-bold text-gray-900">Default rates</h3><p className="mt-1 text-sm text-gray-500">Leave a rate blank until it is agreed. Enter 0 only when the item is intentionally free.</p><div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold text-gray-700">One-time price ({currency})<input className={input} inputMode="decimal" value={form.oneTime} onChange={(e) => update('oneTime', e.target.value)} placeholder="Not set" /></label>
          <label className="text-sm font-semibold text-gray-700">Monthly lease ({currency})<input className={input} inputMode="decimal" value={form.monthly} onChange={(e) => update('monthly', e.target.value)} placeholder="Not set" /></label>
        </div></div>
        <div><h3 className="font-bold text-gray-900">Event price</h3><p className="mt-1 text-sm text-gray-500">One flat price per station for an event lasting 1–7 days.</p><label className="mt-3 block text-sm font-semibold text-gray-700">Event price, 1–7 days ({currency})<input className={input} inputMode="decimal" value={form.event} placeholder="Not set" onChange={(e) => update('event', e.target.value)} /></label></div>
        <label className="block text-sm font-semibold text-gray-700">Pricing notes<textarea className={input} rows={3} maxLength={1000} value={form.pricingNotes} onChange={(e) => update('pricingNotes', e.target.value)} /></label>
        {product?.pricingSource && <p className="text-sm text-gray-500">Rate source: {product.pricingSource}</p>}
        {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="flex justify-end gap-2 border-t pt-4"><button type="button" className="rounded-md bg-gray-200 px-4 py-2 text-sm font-semibold text-gray-700" disabled={saving} onClick={onClose}>Cancel</button><button className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40" disabled={saving}>{saving ? 'Saving…' : product ? 'Save product' : 'Add product'}</button></div>
      </form>
    </section>
  </div>;
}
