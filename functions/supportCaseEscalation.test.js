/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createSupportCaseEscalation} = require("./supportCaseEscalation");
const {buildRawMessage} = require("./gmailApiSender");
const {parseGmailMessage} = require("./gmailSupportInbox");

test("five-minute escalation goes only to info and cannot become a new customer email case", async () => {
  const messages = [];
  const send = createSupportCaseEscalation({sender: {sendMessage: async row => messages.push(row)}});
  await send({ticketId: "WEB-example", ticket: {displayTicketNumber: "CS-EXAMPLE",
    message: "Private customer body", customer: {email: "private@example.com"}}, to: "info@charge.rent"});
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, "info@charge.rent");
  assert.match(messages[0].textBody, /sales-lead.html\?ticket=WEB-example/);
  assert.doesNotMatch(messages[0].textBody, /Private customer|private@example/);
  const raw = buildRawMessage(messages[0]);
  assert.match(raw, /Auto-Submitted: auto-generated/);
  const headers = raw.split("\r\n\r\n")[0].split("\r\n").map(row => {
    const colon = row.indexOf(":"); return {name: row.slice(0, colon), value: row.slice(colon + 1).trim()};
  });
  assert.equal(parseGmailMessage({payload: {headers}}).automated, true);
  await assert.rejects(send({ticketId: "example", ticket: {}, to: "other@example.com"}), /Invalid/);
});
