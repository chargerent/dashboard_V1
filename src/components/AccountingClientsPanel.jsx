import {useState} from 'react';
const button = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40';
const secondary = 'rounded-md bg-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-300 disabled:opacity-40';
const input = 'mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm';
const blank = () => ({name: '', toEmails: '', ccEmails: '', phone: '', billingAddress: '', shippingAddress: '', termsDays: '30', notes: '', active: true});

export default function AccountingClientsPanel({workspace, busy, run, onNewDocument}) {
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(blank);
  const [search, setSearch] = useState('');
  const open = (client = null) => { setEditing(client || {}); setForm(client ? {...client, toEmails: client.toEmails.join(', '), ccEmails: client.ccEmails.join(', '), termsDays: String(client.termsDays)} : blank()); };
  const change = (field, value) => setForm((current) => ({...current, [field]: value}));
  const clients = workspace.clients.filter((client) => `${client.name} ${client.toEmails.join(' ')}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Clients</h2><p className="text-sm text-gray-500">Billing contacts, addresses, terms, and account activity.</p></div><button className={button} disabled={busy} onClick={() => open()}>New client</button></div>
    {editing && <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"><h3 className="mb-4 text-lg font-bold">{editing.id ? 'Edit client' : 'New client'}</h3><form className="grid gap-4 sm:grid-cols-2" onSubmit={async (event) => { event.preventDefault(); const client = {...form, termsDays: Number(form.termsDays)}; const result = await run(editing.id ? 'updateClient' : 'createClient', editing.id ? {clientId: editing.id, expectedVersion: editing.version, client} : {client}); if (result) setEditing(null); }}>
      <label className="text-sm font-semibold">Client name<input className={input} required maxLength={160} value={form.name} onChange={(event) => change('name', event.target.value)} /></label>
      <label className="text-sm font-semibold">Phone<input className={input} maxLength={80} value={form.phone} onChange={(event) => change('phone', event.target.value)} /></label>
      <label className="text-sm font-semibold">Billing emails (To)<input className={input} value={form.toEmails} onChange={(event) => change('toEmails', event.target.value)} placeholder="billing@example.com, finance@example.com" /></label>
      <label className="text-sm font-semibold">CC emails<input className={input} value={form.ccEmails} onChange={(event) => change('ccEmails', event.target.value)} placeholder="Separate addresses with commas" /></label>
      <label className="text-sm font-semibold">Bill-to address<textarea className={input} rows={3} maxLength={600} value={form.billingAddress} onChange={(event) => change('billingAddress', event.target.value)} /></label>
      <label className="text-sm font-semibold">Ship-to address<textarea className={input} rows={3} maxLength={600} value={form.shippingAddress} onChange={(event) => change('shippingAddress', event.target.value)} /></label>
      <label className="text-sm font-semibold">Payment terms (days)<input className={input} type="number" min="0" max="90" required value={form.termsDays} onChange={(event) => change('termsDays', event.target.value)} /><span className="mt-1 block text-xs font-normal text-gray-500">Use 0 for due on receipt.</span></label>
      <label className="flex items-center gap-2 self-center text-sm font-semibold"><input type="checkbox" checked={form.active} onChange={(event) => change('active', event.target.checked)} /> Active client</label>
      <label className="text-sm font-semibold sm:col-span-2">Internal notes<textarea className={input} rows={2} maxLength={1000} value={form.notes} onChange={(event) => change('notes', event.target.value)} /><span className="text-xs font-normal text-gray-500">Client notes stay off quotes and invoices.</span></label>
      <div className="flex gap-2 sm:col-span-2"><button className={button} disabled={busy}>Save client</button><button className={secondary} type="button" onClick={() => setEditing(null)}>Cancel</button></div>
    </form></section>}
    <label className="block max-w-md text-sm font-semibold">Search clients<input className={input} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or billing email" /></label>
    {!clients.length ? <p className="rounded-lg bg-white p-5 text-sm text-gray-600">No matching clients.</p> : <div className="overflow-x-auto rounded-lg bg-white shadow"><table className="w-full text-left text-sm"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>{['Client', 'Billing contacts', 'Terms', 'Open balance', 'Activity', ''].map((label, i) => <th key={i} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{clients.map((client) => {
      const matches = (record) => record.clientId === client.id || !record.clientId && record.customerName.toLowerCase() === client.name.toLowerCase();
      const invoices = workspace.invoices.filter(matches), quotes = workspace.quotes.filter(matches), leases = workspace.recurringSchedules.filter(matches);
      const balance = invoices.filter((invoice) => ['issued', 'partially_paid'].includes(invoice.status)).reduce((sum, invoice) => sum + invoice.balanceDueCents, 0);
      return <tr className="border-t align-top" key={client.id}><td className="px-4 py-3"><p className="font-semibold">{client.name}</p><p className="mt-1 text-xs text-gray-500">{client.active ? 'Active' : 'Archived'}{client.phone ? ` · ${client.phone}` : ''}</p></td><td className="px-4 py-3"><p>{client.toEmails.join(', ') || 'No billing email'}</p>{client.ccEmails.length > 0 && <p className="mt-1 text-xs text-gray-500">CC: {client.ccEmails.join(', ')}</p>}</td><td className="whitespace-nowrap px-4 py-3">{client.termsDays ? `Net ${client.termsDays}` : 'Due on receipt'}</td><td className="px-4 py-3">{new Intl.NumberFormat('en-US', {style: 'currency', currency: workspace.company.baseCurrency}).format(balance / 100)}</td><td className="px-4 py-3 text-xs text-gray-500">{invoices.length} invoices · {quotes.length} quotes · {leases.length} leases</td><td className="px-4 py-3"><div className="flex flex-wrap gap-2"><button className={secondary} onClick={() => open(client)}>Edit client</button>{client.active && <><button className={secondary} onClick={() => onNewDocument('quote', client)}>New quote</button><button className={secondary} onClick={() => onNewDocument('invoice', client)}>New invoice</button></>}</div></td></tr>;
    })}</tbody></table></div>}
  </div>;
}
