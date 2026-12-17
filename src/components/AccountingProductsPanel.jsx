import {useAccountingMoney} from '../utils/accountingCompanyContext.jsx';
import {useState} from 'react';
import AccountingProductDialog from './AccountingProductDialog.jsx';

export default function AccountingProductsPanel({products, saving, onSaveProduct}) {
  const money = useAccountingMoney();
  const price = (value) => value == null ? 'Not set' : money(value);
  const [dialog, setDialog] = useState(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-gray-900">Products & rates</h2><p className="text-sm text-gray-500">Saved rates prefill invoice lines. Blank rates require an amount when invoicing.</p></div><button className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700" disabled={saving} onClick={() => setDialog({product: null})}>Add product</button></div>
    <label className="flex items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />Show archived products</label>
    <div className="overflow-x-auto rounded-lg bg-white shadow"><table className="min-w-full text-left text-sm"><thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500"><tr><th className="px-4 py-3">SKU / product</th><th className="px-4 py-3">One-time</th><th className="px-4 py-3">Monthly lease</th><th className="px-4 py-3">Event (1–7 days)</th><th className="px-4 py-3">Action</th></tr></thead><tbody>{products.filter((product) => includeArchived || product.active).map((product) => <tr className="border-t align-top" key={product.id}><td className="min-w-[220px] px-4 py-3"><p className="font-semibold text-gray-900">{product.sku}{product.active ? '' : ' · Archived'}</p><p className="text-gray-600">{product.name}</p></td><td className="whitespace-nowrap px-4 py-3">{price(product.oneTimeCents)}</td><td className="whitespace-nowrap px-4 py-3">{price(product.monthlyLeaseCents)}</td><td className="whitespace-nowrap px-4 py-3">{price(product.eventPriceCents)}</td><td className="px-4 py-3"><button className="rounded-md bg-gray-200 px-3 py-2 font-semibold text-gray-700 hover:bg-gray-300" onClick={() => setDialog({product})}>Edit</button></td></tr>)}</tbody></table>{products.length === 0 && <p className="p-6 text-sm text-gray-500">Add a product to start building your catalog.</p>}</div>
    {dialog && <AccountingProductDialog product={dialog.product} saving={saving} onClose={() => setDialog(null)} onSave={async (value) => { const result = await onSaveProduct(value, dialog.product); if (result) setDialog(null); return !!result; }} />}
  </>;
}
