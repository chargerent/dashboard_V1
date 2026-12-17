/* eslint-env node */

const assert = require("node:assert/strict");
const test = require("node:test");
const {notifyNewTicketByEmail} = require("./supportTicketEmailAlert");

function fixture(ticket = {status: "new", source: "website", category: "sales", displayTicketNumber: "SL-ABC123"}) {
  let stored;
  const attempted = [];
  const errors = [];
  const receipt = {
    async create(value) {
      if (stored) throw Object.assign(new Error("Already exists"), {code: 6});
      stored = value;
    },
    async update(value) {
      Object.assign(stored, value);
    },
  };
  const options = {
    snapshot: {id: "ticket-1", data: () => ticket, ref: {collection: () => ({doc: () => receipt})}},
    recipients: () => "george@example.com, arthur@example.com, george@example.com",
    async sendMessage(message) {
      attempted.push(message);
      return {messageId: `gmail-${attempted.length}`};
    },
    timestamp: () => "server timestamp",
    logger: {error: (...args) => errors.push(args)},
  };
  return {options, attempted, errors, saved: () => stored};
}

test("a saved new ticket alerts each recipient once without customer details", async () => {
  const ticket = {
    status: "new", source: "website", category: "sales", displayTicketNumber: "SL-ABC123",
    customer: {email: "private@example.com"}, message: "Private inquiry",
  };
  const {options, attempted, saved} = fixture(ticket);
  await Promise.all([notifyNewTicketByEmail(options), notifyNewTicketByEmail(options)]);
  assert.deepEqual(attempted.map(({to}) => to), ["george@example.com", "arthur@example.com"]);
  assert.equal(saved().state, "sent");
  assert.ok(saved().results.every((result) => result.messageId));
  assert.ok(attempted.every(({textBody, fromEmail}) =>
    fromEmail === "support@charge.rent" &&
    textBody.includes("SL-ABC123") &&
    textBody.includes("/sales-lead.html?ticket=ticket-1") &&
    !textBody.includes("private@example.com") &&
    !textBody.includes("Private inquiry")));
});

test("only new tickets are emailed and intake addresses are rejected", async () => {
  const old = fixture({status: "resolved"});
  await notifyNewTicketByEmail(old.options);
  assert.equal(old.attempted.length, 0);
  const loop = fixture();
  loop.options.recipients = () => "sales@charge.rent";
  await notifyNewTicketByEmail(loop.options);
  assert.equal(loop.attempted.length, 0);
  assert.equal(loop.saved(), undefined);
  assert.equal(loop.errors.length, 1);
});

test("an ambiguous Gmail failure is held for review and never automatically resent", async () => {
  const sample = fixture();
  sample.options.sendMessage = async (message) => {
    if (message.to === "george@example.com") throw new Error("Potential private provider detail");
    sample.attempted.push(message);
    return {messageId: "gmail-success"};
  };
  await notifyNewTicketByEmail(sample.options);
  await notifyNewTicketByEmail(sample.options);
  assert.equal(sample.attempted.length, 1);
  assert.equal(sample.saved().state, "needs_review");
  assert.equal(sample.saved().results[0].status, "needs_review");
  assert.equal(sample.saved().results[1].status, "sent");
  assert.ok(!JSON.stringify(sample.errors).includes("Potential private provider detail"));
});
