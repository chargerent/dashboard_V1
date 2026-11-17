/* eslint-env node */

const assert = require("node:assert/strict");
const test = require("node:test");
const {notifySalesBySms} = require("./supportSalesSms");

const STAFF_A = "+18185550101";
const STAFF_B = "+18185550102";
const SUPPORT_LINE = "+18185550103";
const SALES_CASE = {
  category: "sales",
  status: "new",
  source: "website",
  displayTicketNumber: "SL-ABC123",
  subject: "Private customer subject",
  customer: {phone: "+18185550104"},
};

function fixture(ticket = SALES_CASE) {
  let stored;
  const attempted = [];
  const errors = [];
  const receipt = {
    async create(value) {
      if (stored) throw Object.assign(new Error("Existing document"), {code: 6});
      stored = value;
    },
    async update(value) {
      Object.assign(stored, value);
    },
  };
  const options = {
    snapshot: {id: "case-1", data: () => ticket, ref: {collection: () => ({doc: () => receipt})}},
    sender: () => SUPPORT_LINE,
    recipients: () => `${STAFF_A}, ${STAFF_B}, ${STAFF_A}`,
    async sendMessage(message) {
      attempted.push(message);
      return {sid: `SM${attempted.length}`, status: "queued"};
    },
    timestamp: () => "server timestamp",
    logger: {error: (...args) => errors.push(args)},
  };
  return {options, attempted, errors, saved: () => stored};
}

test("a repeated create event sends one private alert per staff recipient", async () => {
  const {options, attempted, saved} = fixture();
  await Promise.all([notifySalesBySms(options), notifySalesBySms(options)]);
  assert.deepEqual(attempted.map(({to}) => to), [STAFF_A, STAFF_B]);
  assert.ok(attempted.every(({from, body}) =>
    from === SUPPORT_LINE && body.includes("SL-ABC123") &&
    !body.includes(SALES_CASE.subject) && !body.includes(SALES_CASE.customer.phone)));
  const link = new URL(attempted[0].body.split("\n")[1]);
  assert.equal(link.origin + link.pathname, "https://chargerentstations.com/portal/sales-lead.html");
  assert.equal(link.searchParams.get("ticket"), "case-1");
  assert.equal(saved().state, "submitted");
});

test("new inbound Sales email and chat cases are eligible; replies and other cases are quiet", async () => {
  for (const source of ["email", "chatbot"]) {
    const {options, attempted} = fixture({...SALES_CASE, source});
    await notifySalesBySms(options);
    assert.equal(attempted.length, 2);
    assert.match(attempted[0].body, new RegExp(source));
  }
  for (const changes of [
    {source: "email", emailMatchStatus: "unmatched_reply"},
    {source: "email", needsCaseMatch: true},
    {source: "manual"},
    {source: "phone"},
    {source: "sms"},
    {category: "customer_support"},
    {category: "partnership"},
    {status: "resolved"},
  ]) {
    const {options, attempted, saved} = fixture({...SALES_CASE, ...changes});
    await notifySalesBySms(options);
    assert.equal(attempted.length, 0);
    assert.equal(saved(), undefined);
  }
});

test("one provider rejection does not prevent the second notification or cause a repeat", async () => {
  const {options, attempted, errors, saved} = fixture();
  const send = options.sendMessage;
  options.sendMessage = async (message) => {
    if (message.to === STAFF_A) throw Object.assign(new Error("Provider error with PII"), {code: 21610});
    return send(message);
  };
  await notifySalesBySms(options);
  await notifySalesBySms(options);
  assert.deepEqual(attempted.map(({to}) => to), [STAFF_B]);
  assert.equal(saved().state, "needs_review");
  assert.equal(saved().results[0].code, 21610);
  assert.equal(saved().results[1].status, "queued");
  assert.equal(errors.length, 1);
  assert.ok(!JSON.stringify(errors).includes("with PII"));
});

test("invalid recipient configuration fails before sending any text", async () => {
  const {options, attempted, errors, saved} = fixture();
  options.recipients = () => `${STAFF_A}, ${SUPPORT_LINE}`;
  await notifySalesBySms(options);
  assert.equal(attempted.length, 0);
  assert.equal(saved(), undefined);
  assert.equal(errors.length, 1);
});
