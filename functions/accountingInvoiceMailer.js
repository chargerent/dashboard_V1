/* eslint-env node */
const {createHash} = require("node:crypto");
const {recipientList} = require("./accountingRecurringSchedule");
const FROM_EMAIL = "solutions@charge.rent";
const REPLY_TO = "info@charge.rent";
const escape = (value) => String(value || "").replace(/[&<>"']/g, (character) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[character]));
function createInvoiceMailer({getPassword, createTransport, createPdf, company = {id: "chargerent", legalName: "Ocharge LLC", baseCurrency: "USD"}}) {
  let transport;
  function smtp() {
    if (!transport) {
      const password = getPassword();
      if (!password) throw new Error("email-not-configured");
      transport = createTransport({host: "smtp.gmail.com", port: 465, secure: true, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000, auth: {user: FROM_EMAIL, pass: password}});
    }
    return transport;
  }
  async function verify() {
    await smtp().verify();
    return {ready: true, from: FROM_EMAIL, replyTo: REPLY_TO};
  }
  async function prepare(invoice) {
    const to = recipientList(invoice.deliveryToEmails || invoice.billingRecipients?.to || invoice.customerEmail);
    const cc = recipientList(invoice.deliveryCCEmails || invoice.billingRecipients?.cc, false).filter((email) => !to.includes(email));
    const pdf = await createPdf(invoice);
    const buffer = Buffer.isBuffer(pdf) ? pdf : Buffer.from(pdf);
    if (buffer.length < 100 || buffer.subarray(0, 5).toString() !== "%PDF-") throw new Error("invalid-invoice-pdf");
    await verify(); // Preparation failures occur before the outbox is marked as sending.
    const amount = new Intl.NumberFormat("en-US", {style: "currency", currency: invoice.currency || company.baseCurrency}).format(invoice.totalCents / 100);
    const subject = `Chargerent monthly lease invoice #${invoice.invoiceNumber}`;
    const period = `${invoice.leasePeriodStart} to ${invoice.leasePeriodEnd}`;
    const text = [`Hello ${invoice.customerName},`, "", `Your monthly lease invoice #${invoice.invoiceNumber} from ${company.legalName} / Chargerent is attached.`, `Lease period: ${period}`, `Total: ${amount} ${invoice.currency || company.baseCurrency}`, `Due date: ${invoice.dueDate}`, "", invoice.notes || "Please reference the invoice number with your payment.", "", "Thank you,", "Chargerent Billing", REPLY_TO, "+1 (844) 624-2743"].join("\n");
    const html = `<div style="font-family:Arial,sans-serif;color:#0E1D34;max-width:640px;margin:auto;border:1px solid #E9D5FF"><div style="background:#0E1D34;color:#fff;padding:22px;font-size:20px">Chargerent Billing</div><div style="padding:24px;border-top:5px solid #A16FB0"><p>Hello ${escape(invoice.customerName)},</p><p>Your monthly lease invoice <strong>#${escape(invoice.invoiceNumber)}</strong> from ${escape(company.legalName)} / Chargerent is attached.</p><p>Lease period: ${escape(period)}<br>Total: <strong>${escape(amount)} ${escape(invoice.currency || company.baseCurrency)}</strong><br>Due date: ${escape(invoice.dueDate)}</p><p>${escape(invoice.notes || "Please reference the invoice number with your payment.").replace(/\n/g, "<br>")}</p><p>Thank you,<br>Chargerent Billing<br><a href="mailto:${REPLY_TO}" style="color:#A16FB0">${REPLY_TO}</a><br>+1 (844) 624-2743</p></div></div>`;
    const messageId = `<invoice-${createHash("sha256").update(company.id === "chargerent" ? invoice.id : `${company.id}:${invoice.id}`).digest("hex").slice(0, 40)}@charge.rent>`;
    return {messageId, async send() {
      const result = await smtp().sendMail({from: {name: "Chargerent Billing", address: FROM_EMAIL}, replyTo: REPLY_TO, to: to.map((address) => ({address})), cc: cc.map((address) => ({address})), subject, text, html, messageId, attachments: [{filename: `Chargerent-Invoice-${invoice.invoiceNumber}.pdf`, content: buffer, contentType: "application/pdf"}]});
      const expected = [...to, ...cc];
      const accepted = (result?.accepted || []).map((address) => String(address?.address || address).toLowerCase());
      const rejected = (result?.rejected || []).map((address) => String(address?.address || address).toLowerCase());
      if (!expected.every((address) => accepted.includes(address))) {
        const error = new Error("recipient-not-accepted"); error.definitelyNotSent = accepted.length === 0 && expected.every((address) => rejected.includes(address)); throw error;
      }
      return {messageId: result.messageId || messageId};
    }};
  }
  return {verify, prepare};
}
module.exports = {createInvoiceMailer, FROM_EMAIL, REPLY_TO};
