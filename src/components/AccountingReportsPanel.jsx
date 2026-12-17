import {useAccountingCompany, useAccountingMoney} from '../utils/accountingCompanyContext.jsx';
import {useMemo, useState} from 'react';
import {buildAccountingReport, reportTypes} from '../utils/accountingReports.js';
import {exportAccountingCsv} from '../utils/accountingCsv.js';
const input = 'mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm';
const button = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700';
const secondary = 'rounded-md bg-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-300';
export default function AccountingReportsPanel({workspace}) {
  const {baseCurrency: currency, timezone} = useAccountingCompany();
  const money = useAccountingMoney();
  const today = new Intl.DateTimeFormat('en-CA', {timeZone: timezone}).format(new Date());
  const [type, setType] = useState('profit_loss'), [startDate, setStartDate] = useState(`${today.slice(0, 7)}-01`), [endDate, setEndDate] = useState(today);
  const [applied, setApplied] = useState({type, startDate, endDate});
  const [error, setError] = useState('');
  const report = useMemo(() => buildAccountingReport(workspace, applied), [workspace, applied]);
  const asOf = ['balance_sheet', 'trial_balance', 'receivables'].includes(type);
  const exportReport = () => {
    const rows = [[report.title], [workspace.company.legalName], [report.asOf ? 'As of' : 'From', report.asOf ? report.endDate : report.startDate, ...(report.asOf ? [] : ['To', report.endDate])], ['Basis', 'Accrual', 'Currency', currency], [], report.columns.map((column) => column.label), ...report.rows.map((row) => report.columns.map((column) => column.money ? (row[column.key] / 100).toFixed(2) : row[column.key])), [], ...report.summary.map((item) => [item.label, (item.amountCents / 100).toFixed(2)])];
    if (report.warning) rows.push(['Review', report.warning]);
    const blob = new Blob([exportAccountingCsv([], rows)], {type: 'text/csv;charset=utf-8'}), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `Chargerent-${report.type}-${report.endDate}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section className="space-y-4">
    <div><h2 className="text-lg font-bold">Accounting reports</h2><p className="mt-1 text-sm text-gray-500">{currency} · Accrual basis · Includes transactions recorded in this app. Historical QuickBooks transactions have not been imported.</p></div>
    <form className="grid items-end gap-4 rounded-lg border border-gray-200 bg-white p-5 shadow-sm sm:grid-cols-4" onSubmit={(event) => { event.preventDefault(); try { const next = {type, startDate: asOf ? `${endDate.slice(0, 4)}-01-01` : startDate, endDate}; buildAccountingReport(workspace, next); setApplied(next); setError(''); } catch (err) { setError(err.message); } }}>
      <label className="text-sm font-semibold">Report<select className={input} value={type} onChange={(event) => setType(event.target.value)}>{Object.entries(reportTypes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {!asOf && <label className="text-sm font-semibold">From<input className={input} type="date" required value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label>}
      <label className="text-sm font-semibold">{asOf ? 'As of' : 'Through'}<input className={input} type="date" required value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><div><button className={button}>Run report</button></div>
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"><div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-bold">{report.title}</h3><p className="text-sm text-gray-500">{workspace.company.legalName} · {report.asOf ? `As of ${report.endDate}` : `${report.startDate} to ${report.endDate}`}</p></div><button className={secondary} onClick={exportReport}>Export report CSV</button></div>
      {report.warning && <p className="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{report.warning}</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b bg-gray-50 text-xs uppercase text-gray-500"><tr>{report.columns.map((column) => <th key={column.key} className={`px-3 py-3 ${column.money ? 'text-right' : ''}`}>{column.label}</th>)}</tr></thead><tbody>{report.rows.map((row, index) => <tr key={index} className="border-b border-gray-100">{report.columns.map((column) => <td key={column.key} className={`px-3 py-3 ${column.money ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{column.money ? money(row[column.key]) : row[column.key]}</td>)}</tr>)}</tbody></table>{!report.rows.length && <p className="py-6 text-center text-sm text-gray-500">No posted activity for this report period.</p>}</div>
      <div className="ml-auto mt-5 max-w-sm space-y-2">{report.summary.map((item, index) => <div className={`flex justify-between gap-4 text-sm ${index === report.summary.length - 1 ? 'border-t pt-3 font-bold' : ''}`} key={item.label}><span>{item.label}</span><span className="tabular-nums">{money(item.amountCents)}</span></div>)}</div>
    </div>
  </section>;
}
