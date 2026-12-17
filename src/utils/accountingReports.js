const dayMs = 86400000;
const names = {accounts_receivable: 'Accounts receivable', sales_tax_payable: 'Sales tax payable', opening_equity: 'Opening balance equity', owner_equity: 'Owner contributions / distributions', service_income: 'Service and rental income', equipment_income: 'Equipment sales', equipment_expense: 'Equipment and supplies', processing_fees: 'Bank and processing fees', software_expense: 'Software and subscriptions', shipping_expense: 'Shipping and freight', other_expense: 'Other business expenses'};
const income = new Set(['service_income', 'equipment_income']);
const expenses = new Set(['equipment_expense', 'processing_fees', 'software_expense', 'shipping_expense', 'other_expense']);
const column = (key, label, money = false) => ({key, label, money});
const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
export const reportTypes = {profit_loss: 'Profit and loss', balance_sheet: 'Balance sheet', trial_balance: 'Trial balance', receivables: 'Receivables aging', sales: 'Sales by client', ledger: 'General ledger'};

export function buildAccountingReport(workspace, {type, startDate, endDate}) {
  if (!Object.hasOwn(reportTypes, type) || !validDate(endDate) || !validDate(startDate) || startDate > endDate) throw new Error('Choose a valid report and date range.');
  const entries = workspace.entries.filter((entry) => entry.entryDate <= endDate);
  const period = entries.filter((entry) => entry.entryDate >= startDate);
  const label = (id) => workspace.bankAccounts.find((bank) => bank.id === id)?.name || names[id] || id.replaceAll('_', ' ');
  const allBalances = (source) => {
    const balances = new Map();
    for (const entry of source) for (const line of entry.lines) balances.set(line.accountId, (balances.get(line.accountId) || 0) + line.debitCents - line.creditCents);
    return balances;
  };
  const balances = allBalances(entries), during = allBalances(period);
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  const base = {title: reportTypes[type], type, startDate, endDate, asOf: ['balance_sheet', 'trial_balance', 'receivables'].includes(type), basis: 'Accrual', rows: [], summary: []};
  if (type === 'profit_loss') {
    const rows = [...during].filter(([id, amount]) => amount && (income.has(id) || expenses.has(id))).sort(([a], [b]) => Number(expenses.has(a)) - Number(expenses.has(b)) || label(a).localeCompare(label(b))).map(([id, amount]) => ({label: label(id), group: income.has(id) ? 'Income' : 'Expenses', amountCents: income.has(id) ? -amount : amount}));
    const revenue = sum(rows.filter((row) => row.group === 'Income').map((row) => row.amountCents)), cost = sum(rows.filter((row) => row.group === 'Expenses').map((row) => row.amountCents));
    return {...base, columns: [column('label', 'Account'), column('group', 'Type'), column('amountCents', 'Amount', true)], rows, summary: [{label: 'Total income', amountCents: revenue}, {label: 'Total expenses', amountCents: cost}, {label: 'Net income', amountCents: revenue - cost}]};
  }
  if (type === 'balance_sheet') {
    const group = (id) => id === 'accounts_receivable' || workspace.bankAccounts.some((bank) => bank.id === id) ? 'Assets' : id === 'sales_tax_payable' ? 'Liabilities' : ['owner_equity', 'opening_equity'].includes(id) ? 'Equity' : 'Unclassified';
    const rows = [...balances].filter(([id, amount]) => amount && !income.has(id) && !expenses.has(id)).map(([id, amount]) => ({label: label(id), group: group(id), amountCents: ['Liabilities', 'Equity'].includes(group(id)) ? -amount : amount}));
    const earnings = -sum([...balances].filter(([id]) => income.has(id) || expenses.has(id)).map(([, amount]) => amount));
    if (earnings) rows.push({label: 'Accumulated net income', group: 'Equity', amountCents: earnings});
    rows.sort((a, b) => ['Assets', 'Liabilities', 'Equity', 'Unclassified'].indexOf(a.group) - ['Assets', 'Liabilities', 'Equity', 'Unclassified'].indexOf(b.group) || a.label.localeCompare(b.label));
    const total = (groupName) => sum(rows.filter((row) => row.group === groupName).map((row) => row.amountCents));
    return {...base, columns: [column('label', 'Account'), column('group', 'Type'), column('amountCents', 'Balance', true)], rows, summary: [{label: 'Total assets', amountCents: total('Assets')}, {label: 'Total liabilities', amountCents: total('Liabilities')}, {label: 'Total equity', amountCents: total('Equity')}, {label: 'Assets less liabilities and equity', amountCents: total('Assets') - total('Liabilities') - total('Equity')}], warning: rows.some((row) => row.group === 'Unclassified') ? 'Unclassified accounts need review before relying on this balance sheet.' : ''};
  }
  if (type === 'trial_balance') {
    const rows = [...balances].filter(([, amount]) => amount).sort(([a], [b]) => label(a).localeCompare(label(b))).map(([id, amount]) => ({label: label(id), debitCents: Math.max(amount, 0), creditCents: Math.max(-amount, 0)}));
    const debit = sum(rows.map((row) => row.debitCents)), credit = sum(rows.map((row) => row.creditCents));
    return {...base, columns: [column('label', 'Account'), column('debitCents', 'Debit', true), column('creditCents', 'Credit', true)], rows, summary: [{label: 'Total debits', amountCents: debit}, {label: 'Total credits', amountCents: credit}, {label: 'Difference', amountCents: debit - credit}]};
  }
  if (type === 'receivables') {
    const amounts = new Map();
    for (const entry of entries) for (const line of entry.lines) if (line.accountId === 'accounts_receivable' && entry.invoiceId) amounts.set(entry.invoiceId, (amounts.get(entry.invoiceId) || 0) + line.debitCents - line.creditCents);
    const bucketKeys = ['currentCents', 'days30Cents', 'days60Cents', 'days90Cents', 'olderCents'];
    const rows = workspace.invoices.filter((invoice) => (amounts.get(invoice.id) || 0) > 0).map((invoice) => {
      const age = Math.floor((Date.parse(endDate) - Date.parse(invoice.dueDate)) / dayMs), bucket = age <= 0 ? 0 : age <= 30 ? 1 : age <= 60 ? 2 : age <= 90 ? 3 : 4;
      return {client: invoice.customerName, invoice: `#${invoice.invoiceNumber}`, dueDate: invoice.dueDate, ...Object.fromEntries(bucketKeys.map((key, i) => [key, i === bucket ? amounts.get(invoice.id) : 0])), totalCents: amounts.get(invoice.id)};
    }).sort((a, b) => a.client.localeCompare(b.client) || a.dueDate.localeCompare(b.dueDate));
    const total = sum(rows.map((row) => row.totalCents)), unallocated = (balances.get('accounts_receivable') || 0) - total;
    return {...base, columns: [column('client', 'Client'), column('invoice', 'Invoice'), column('dueDate', 'Due date'), ...bucketKeys.map((key, i) => column(key, ['Current', '1–30 days', '31–60 days', '61–90 days', '90+ days'][i], true)), column('totalCents', 'Balance', true)], rows, summary: [{label: 'Total receivables', amountCents: total}, ...bucketKeys.map((key, i) => ({label: ['Current', '1–30 days', '31–60 days', '61–90 days', '90+ days'][i], amountCents: sum(rows.map((row) => row[key]))}))], warning: unallocated ? 'The receivables ledger includes amounts that could not be assigned to an invoice. Review the general ledger.' : ''};
  }
  if (type === 'sales') {
    const grouped = new Map();
    for (const entry of period) {
      const revenue = sum(entry.lines.filter((line) => income.has(line.accountId)).map((line) => line.creditCents - line.debitCents));
      if (!revenue) continue;
      const invoice = workspace.invoices.find((item) => item.id === entry.invoiceId), key = invoice?.clientId || invoice?.customerName?.toLowerCase() || 'other_sales';
      const row = grouped.get(key) || {client: invoice?.customerName || 'Other sales', revenueCents: 0, taxCents: 0, totalCents: 0};
      row.revenueCents += revenue; row.taxCents += sum(entry.lines.filter((line) => line.accountId === 'sales_tax_payable').map((line) => line.creditCents - line.debitCents)); row.totalCents = row.revenueCents + row.taxCents; grouped.set(key, row);
    }
    const rows = [...grouped.values()].sort((a, b) => b.revenueCents - a.revenueCents);
    return {...base, columns: [column('client', 'Client'), column('revenueCents', 'Sales excluding tax', true), column('taxCents', 'Sales tax', true), column('totalCents', 'Total', true)], rows, summary: [{label: 'Sales excluding tax', amountCents: sum(rows.map((row) => row.revenueCents))}, {label: 'Sales tax', amountCents: sum(rows.map((row) => row.taxCents))}, {label: 'Total sales', amountCents: sum(rows.map((row) => row.totalCents))}]};
  }
  const rows = period.sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id.localeCompare(b.id)).flatMap((entry) => entry.lines.map((line) => ({date: entry.entryDate, description: entry.description, account: label(line.accountId), debitCents: line.debitCents, creditCents: line.creditCents})));
  return {...base, columns: [column('date', 'Date'), column('description', 'Description'), column('account', 'Account'), column('debitCents', 'Debit', true), column('creditCents', 'Credit', true)], rows, summary: [{label: 'Total debits', amountCents: sum(rows.map((row) => row.debitCents))}, {label: 'Total credits', amountCents: sum(rows.map((row) => row.creditCents))}]};
}
