export function moneyToCents(value) {
  let input = String(value ?? '').trim();
  if (/^\(.*\)$/.test(input)) input = `-${input.slice(1, -1)}`;
  if (!/^[+-]?\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input)) throw new Error('Enter an amount with no more than two decimal places.');
  input = input.replace(/[$,]/g, '');
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(input)) throw new Error('Enter an amount with no more than two decimal places.');
  const negative = input.startsWith('-');
  const [whole, fraction = ''] = input.replace(/^[+-]/, '').split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount > 1000000000000) throw new Error('Amount is too large.');
  return negative ? -amount : amount;
}

function csvRows(input) {
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false;
  const source = String(input).replace(/^\uFEFF/, '');
  for (let i = 0; i <= source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else if (char === undefined) throw new Error('The CSV contains an unclosed quoted field.');
      else cell += char;
    } else if (char === '"' && cell === '' && !closed) quoted = true;
    else if (char === ',' || char === '\n' || char === undefined) {
      row.push(cell.trim()); cell = ''; closed = false;
      if (char !== ',') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else if (char !== '\r') {
      if (closed && char.trim()) throw new Error('Invalid characters after a quoted CSV field.');
      if (char === '"') throw new Error('Invalid quote in CSV field.');
      if (!closed) cell += char;
    }
  }
  return rows;
}

function bankDate(input) {
  let result = input;
  const match = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) result = `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0, 10) !== result) throw new Error(`Invalid transaction date: ${input}`);
  return result;
}

export function parseBankCsv(input, {currency = 'USD'} = {}) {
  if (String(input).length > 500000) throw new Error('Choose a CSV smaller than 500 KB.');
  const [header, ...rows] = csvRows(input);
  if (!header) throw new Error('The CSV is empty.');
  const names = header.map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const find = (...options) => names.findIndex((value) => options.includes(value));
  const dateIndex = find('postingdate', 'postdate', 'date', 'transactiondate');
  const descriptionIndex = find('description', 'description1', 'memo', 'payee');
  const amountIndex = find('amount', currency.toLowerCase());
  const otherCurrencyIndex = find(currency === 'CAD' ? 'usd' : 'cad');
  const description2Index = find('description2');
  const debitIndex = find('debit', 'withdrawal', 'withdrawals');
  const creditIndex = find('credit', 'deposit', 'deposits');
  if (dateIndex < 0 || descriptionIndex < 0 || (amountIndex < 0 && (debitIndex < 0 || creditIndex < 0))) throw new Error('CSV needs Date (or Posting Date), Description, and Amount columns, or separate Debit and Credit columns.');
  if (!rows.length || rows.length > 100) throw new Error('Choose a CSV containing between 1 and 100 transactions.');
  return rows.map((row, index) => {
    try {
      if (row.length !== header.length) throw new Error('Column count does not match the header.');
      if (otherCurrencyIndex >= 0 && row[otherCurrencyIndex] && moneyToCents(row[otherCurrencyIndex]) !== 0) throw new Error(`This company accepts ${currency} transactions only.`);
      const description = [row[descriptionIndex], description2Index >= 0 ? row[description2Index] : ''].filter(Boolean).join(' · ');
      if (!description || description.length > 240) throw new Error('Description must contain 1–240 characters.');
      let amountCents;
      if (amountIndex >= 0) amountCents = moneyToCents(row[amountIndex]);
      else {
        const debit = row[debitIndex] ? moneyToCents(row[debitIndex]) : 0;
        const credit = row[creditIndex] ? moneyToCents(row[creditIndex]) : 0;
        if (debit < 0 || credit < 0 || (debit && credit)) throw new Error('Use a positive value in either Debit or Credit.');
        amountCents = credit - debit;
      }
      if (!amountCents) throw new Error('Zero-amount rows cannot be imported.');
      return {postedDate: bankDate(row[dateIndex]), description, amountCents};
    } catch (error) { throw new Error(`Row ${index + 2}: ${error.message}`); }
  });
}

export function exportAccountingCsv(headers, rows) {
  const escape = (value) => {
    let cell = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(cell)) cell = `'${cell}`;
    return `"${cell.replace(/"/g, '""')}"`;
  };
  return [headers, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
}
