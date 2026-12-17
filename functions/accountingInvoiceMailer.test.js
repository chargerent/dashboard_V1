/* eslint-env node */
const assert = require("node:assert/strict");
const test = require("node:test");
const {createInvoiceMailer, FROM_EMAIL} = require("./accountingInvoiceMailer");
const invoice = {id: "recurring_sample_202701", invoiceNumber: "1000", customerName: "Venue <script>", customerEmail: "billing@example.com", billingRecipients: {to: ["billing@example.com", "manager@example.com"], cc: ["accounts@example.com"]}, totalCents: 40000, dueDate: "2027-01-01", leasePeriodStart: "2027-01-01", leasePeriodEnd: "2027-01-31", notes: "Thank you <&>"};
test("billing mail uses the existing sender, To/CC list, stable message ID and PDF attachment", async () => {
  const sends = []; let verifies = 0;
  const mailer = createInvoiceMailer({getPassword: () => "test-only-password", createTransport: (options) => {assert.equal(options.auth.user, FROM_EMAIL); return {verify: async () => {verifies++;}, sendMail: async (message) => {sends.push(message); return {accepted: [...invoice.billingRecipients.to, ...invoice.billingRecipients.cc], messageId: message.messageId};}};}, createPdf: async () => Buffer.from("%PDF-" + "x".repeat(200))});
  const first = await mailer.prepare(invoice), second = await mailer.prepare(invoice);
  assert.equal(first.messageId, second.messageId); assert.equal(sends.length, 0); assert.equal(verifies, 2);
  await first.send(); const message = sends[0];
  assert.equal(message.from.address, "solutions@charge.rent"); assert.equal(message.replyTo, "info@charge.rent");
  assert.deepEqual(message.to.map((entry) => entry.address), invoice.billingRecipients.to);
  assert.deepEqual(message.cc.map((entry) => entry.address), invoice.billingRecipients.cc);
  assert.equal(message.attachments[0].filename, "Chargerent-Invoice-1000.pdf");
  assert.ok(message.html.includes("Venue &lt;script&gt;")); assert.ok(!message.html.includes("Venue <script>"));
});
test("partial delivery is not treated as safely retryable, and invalid PDFs never send", async () => {
  const mailer = createInvoiceMailer({getPassword: () => "test-only-password", createTransport: () => ({verify: async () => {}, sendMail: async () => ({accepted: ["billing@example.com"], rejected: ["manager@example.com", "accounts@example.com"]})}), createPdf: async () => Buffer.from("%PDF-" + "x".repeat(200))});
  const prepared = await mailer.prepare(invoice);
  await assert.rejects(prepared.send(), (error) => error.definitelyNotSent === false);
  const invalid = createInvoiceMailer({getPassword: () => "test", createTransport: () => {throw new Error("must not send");}, createPdf: async () => Buffer.from("not a pdf")});
  await assert.rejects(invalid.prepare(invoice), /invalid-invoice-pdf/);
});
