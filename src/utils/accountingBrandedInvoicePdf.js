import {jsPDF} from 'jspdf';
import autoTable from 'jspdf-autotable';
import {invoiceBrand as brand, invoiceLogo} from '../assets/chargerentInvoiceBrand.js';

const business = {address: ['P.O. Box 570673', 'Tarzana, CA 91357'], email: 'info@charge.rent', phone: '+1 (844) 624-2743', website: 'charge.rent'};
const displayDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}` : String(date || '');

export function createAccountingInvoicePdf(invoice, company = {}, documentType = 'invoice') {
  const isQuote = documentType === 'quote';
  const kind = isQuote ? 'Quote' : 'Invoice';
  const pdf = new jsPDF({format: 'letter', unit: 'mm'});
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  const margin = 16;
  const right = width - margin;
  const currency = invoice.currency || 'USD';
  const money = (cents) => new Intl.NumberFormat('en-US', {style: 'currency', currency}).format(Number(cents || 0) / 100);
  const profile = {...business, ...company.invoiceProfile};
  const label = isQuote ? invoice.status === 'draft' ? 'DRAFT QUOTE' : 'QUOTE' : invoice.status === 'draft' ? 'DRAFT INVOICE' : invoice.status === 'void' ? 'VOID INVOICE' : 'INVOICE';
  const font = (size, bold = false, color = brand.navy) => {pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); pdf.setTextColor(...color);};
  const continuationHeader = () => {
    font(10, true); pdf.text(company.legalName || 'Ocharge LLC', margin, 14);
    font(9); pdf.text(`${label} #${invoice.invoiceNumber}`, right, 14, {align: 'right'});
    pdf.setDrawColor(...brand.lilac); pdf.line(margin, 19, right, 19);
  };
  font(16, true, brand.lavender); pdf.text(label, margin, 21);
  font(10, true); pdf.text(company.legalName || 'Ocharge LLC', margin, 29);
  font(9.5); pdf.text(Array.isArray(profile.address) ? profile.address : String(profile.address || '').split('\n'), margin, 35, {lineHeightFactor: 1.35});
  pdf.text([profile.email, profile.phone, profile.website].filter(Boolean), 76, 29, {lineHeightFactor: 1.35});
  pdf.addImage(invoiceLogo, 'PNG', right - 62, 17, 62, 62 * 150 / 590);

  let addressSize = 9.5;
  const billing = [invoice.customerName, invoice.customerEmail, invoice.billingAddress].filter(Boolean).join('\n');
  const shipping = String(invoice.shippingAddress || '').trim();
  const wrapAddresses = () => {font(addressSize); return [pdf.splitTextToSize(billing, 88), shipping ? pdf.splitTextToSize(shipping, 70) : []];};
  let [billLines, shipLines] = wrapAddresses();
  if (Math.max(billLines.length, shipLines.length) > 18) {addressSize = 8.5; [billLines, shipLines] = wrapAddresses();}
  const lineHeight = addressSize * 0.3528 * 1.3;
  const detailStart = Math.max(101, 76 + Math.max(billLines.length, shipLines.length) * lineHeight + 10);
  const details = [`${kind} no.: ${invoice.invoiceNumber}`, `Terms: ${invoice.paymentTerms || (invoice.issueDate === invoice.dueDate ? 'Due on receipt' : 'See due date')}`, `${kind} date: ${displayDate(invoice.issueDate)}`, `${isQuote ? 'Valid until' : 'Due date'}: ${displayDate(invoice.dueDate)}`];
  if (!isQuote && invoice.sourceQuoteNumber) details.push(`From quote: ${invoice.sourceQuoteNumber}`);
  if (invoice.purchaseOrder) details.push(`PO / reference: ${invoice.purchaseOrder}`);
  font(9.5);
  const detailLines = details.flatMap((value) => pdf.splitTextToSize(value, width - margin * 2));
  const panelBottom = detailStart + 10 + detailLines.length * 4.5;
  const tint = brand.lilac.map((value) => Math.round(value * 0.25 + 255 * 0.75));
  pdf.setFillColor(...tint); pdf.rect(0, 60, width, panelBottom - 60, 'F');
  font(9.5, true); pdf.text(isQuote ? 'Prepared for' : 'Bill to', margin, 71);
  if (shipping) pdf.text('Ship to', 130, 71);
  font(addressSize); pdf.text(billLines, margin, 77, {lineHeightFactor: 1.3});
  if (shipping) pdf.text(shipLines, 130, 77, {lineHeightFactor: 1.3});
  pdf.setDrawColor(...brand.lilac); pdf.setLineDashPattern([1, 1], 0); pdf.line(margin, detailStart - 5, right, detailStart - 5); pdf.setLineDashPattern([], 0);
  font(10, true); pdf.text(`${kind} details`, margin, detailStart + 2);
  font(9.5); pdf.text(detailLines, margin, detailStart + 9, {lineHeightFactor: 1.35});

  autoTable(pdf, {
    startY: panelBottom + 9, margin: {left: margin, right: margin, top: 26, bottom: 18}, theme: 'plain',
    head: [['#', 'Product or service', 'Description', 'Qty', 'Rate', 'Amount']],
    body: invoice.lineItems.map((item, index) => [String(index + 1), [item.productName || 'Custom item', item.sku || ''].filter(Boolean).join('\n'), item.description, String(item.quantityMillis / 1000), money(item.unitPriceCents), money(item.lineTotalCents)]),
    styles: {fontSize: 9, cellPadding: {top: 3.5, bottom: 3.5, left: 1.5, right: 1.5}, textColor: brand.navy, lineWidth: {bottom: 0.2}, lineColor: [220, 223, 230], overflow: 'linebreak'},
    headStyles: {fontStyle: 'bold', fontSize: 9, textColor: brand.navy, fillColor: [255, 255, 255], lineColor: brand.lavender, lineWidth: {bottom: 0.45}},
    columnStyles: {0: {cellWidth: 7}, 1: {cellWidth: 41, fontStyle: 'bold'}, 2: {cellWidth: 63}, 3: {cellWidth: 12, halign: 'right'}, 4: {cellWidth: 28, halign: 'right'}, 5: {cellWidth: width - margin * 2 - 151, halign: 'right'}},
    didDrawPage: ({pageNumber}) => {if (pageNumber > 1) continuationHeader();},
  });
  const totals = [['Subtotal', invoice.subtotalCents]];
  if (invoice.taxEnabled) totals.push([`Sales tax (${Number((invoice.taxRateMilliPercent ?? Number(invoice.taxRateBps || 0) * 10) / 1000)}%)`, invoice.taxCents]);
  totals.push(['Total', invoice.totalCents]);
  if (!isQuote && invoice.paidCents) totals.push(['Paid', invoice.paidCents]);
  if (!isQuote) totals.push(['Balance due', invoice.balanceDueCents]);
  const noteText = ['Thank you for your business!', invoice.notes || (isQuote ? `Pricing valid through ${displayDate(invoice.dueDate)}.` : 'Please reference the invoice number with your payment.')].join('\n');
  font(9.5);
  const noteLines = pdf.splitTextToSize(noteText, 96);
  let y = pdf.lastAutoTable.finalY + 10;
  const summaryHeight = totals.length * 7 + 5;
  if (noteLines.length > 14) {
    autoTable(pdf, {startY: y, margin: {left: margin, right: margin, top: 26, bottom: 18}, theme: 'plain', body: [[noteText]], styles: {fontSize: 9.5, textColor: brand.navy, cellPadding: 0}, didDrawPage: ({pageNumber}) => {if (pageNumber > 1) continuationHeader();}});
    y = pdf.lastAutoTable.finalY + 10;
  }
  const blockHeight = Math.max(summaryHeight, noteLines.length <= 14 ? noteLines.length * 4.3 : 0);
  if (y + blockHeight > height - 19) {pdf.addPage(); continuationHeader(); y = 30;}
  if (noteLines.length <= 14) {font(9.5); pdf.text(noteLines, margin, y + 3, {lineHeightFactor: 1.3});}
  totals.forEach(([name, value], index) => {
    const strong = name === 'Total' || name === 'Balance due';
    font(strong ? 10.5 : 9.5, strong);
    pdf.text(name, 126, y + 3); pdf.text(money(value), right, y + 3, {align: 'right'});
    if (name === 'Total' || index === totals.length - 1) {pdf.setDrawColor(...brand.lilac); pdf.line(126, y + 6, right, y + 6);}
    y += 7;
  });
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page); font(8, false, [100, 110, 125]);
    pdf.text(`${company.legalName || 'Ocharge LLC'} · ${kind} #${invoice.invoiceNumber}`, margin, height - 9);
    pdf.text(`${currency} · ${page} / ${pages}`, right, height - 9, {align: 'right'});
  }
  return pdf;
}

export function createAccountingQuotePdf(quote, company = {}) {
  return createAccountingInvoicePdf({...quote, invoiceNumber: quote.quoteNumber, issueDate: quote.quoteDate, dueDate: quote.validUntil}, company, 'quote');
}
