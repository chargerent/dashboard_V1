export default function AccountingClientPicker({clients = [], value = '', onChange, disabled = false}) {
  return <label className="block text-sm font-semibold text-gray-700">Client
    <select className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500" value={value || ''} disabled={disabled} onChange={(event) => onChange(clients.find((client) => client.id === event.target.value) || null)}>
      <option value="">Enter billing details manually</option>
      {clients.filter((client) => client.active || client.id === value).map((client) => <option key={client.id} value={client.id}>{client.name}{client.active ? '' : ' (archived)'}</option>)}
    </select>
  </label>;
}
