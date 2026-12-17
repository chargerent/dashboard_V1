/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createSupportCaseAttention, needsAttention} = require("./supportCaseAttention");
const {eligibleNotificationRecipients} = require("./supportNotifications");
const {NotificationFakeDb} = require("./testsupport/supportNotificationFakeDb");
const {fakeAdmin} = require("./testsupport/chatFakeDb");

function fixture() {
  const db = new NotificationFakeDb();
  let now = Date.parse("2026-12-07T12:00:00Z");
  const primary = {userUid: "primary", name: "Primary", enabled: true, routingGroup: "primary", supportNumbers: ["+19179939355"]};
  const backup = {userUid: "backup", name: "Backup", enabled: true, routingGroup: "backup", supportNumbers: ["+19179939355"]};
  const foreign = {userUid: "foreign", name: "Other", enabled: true, supportNumbers: ["+13655443855"]};
  const pushes = [], emails = [];
  const staff = [primary, backup, foreign];
  let failed = false;
  const service = createSupportCaseAttention({db, admin: fakeAdmin, clock: () => new Date(now),
    listRoutingStaff: async () => staff, eligibleRecipients: eligibleNotificationRecipients,
    sendBadge: async () => {},
    sendAlert: async (event, recipients) => {
      pushes.push({event, recipients: recipients.map(row => row.userUid)});
      return {sent: failed ? 0 : recipients.length, failed: failed ? recipients.length : 0};
    },
    sendEscalation: async message => { emails.push(message); },
  });
  const ticket = {status: "in_progress", assignedTo: "", unread: true, source: "chat", supportLine: "+19179939355"};
  db.rows.set("supportTickets/example", ticket);
  return {db, service, pushes, emails, primary, backup, ticket,
    time: minutes => { now = Date.parse("2026-12-07T12:00:00Z") + minutes * 60000; },
    fail: value => { failed = value; }};
}

test("viewing an unassigned case does not remove its badge or reminders", async () => {
  const f = fixture();
  f.ticket.unread = false;
  assert.equal(needsAttention(f.ticket), true);
  assert.equal((await f.service.counts(f.primary)).total, 1);
  await f.service.sync("example");
  assert.equal(f.db.rows.get("supportCaseAttention/example").pending, true);
});

test("reminders go to primary at two minutes and escalate to info and backup at five", async () => {
  const f = fixture();
  await f.service.sync("example");
  f.time(1.99); assert.equal((await f.service.processReminders()).processed, 0);
  f.time(2); await f.service.processReminders();
  assert.deepEqual(f.pushes[0].recipients, ["primary"]);
  assert.equal(f.emails.length, 0);
  f.time(4.99); assert.equal((await f.service.processReminders()).processed, 0);
  f.time(5); await Promise.all([f.service.processReminders(), f.service.processReminders()]);
  assert.deepEqual(f.pushes[1].recipients, ["primary", "backup"]);
  assert.equal(f.emails.length, 1);
  assert.equal(f.emails[0].to, "info@charge.rent");
  f.time(10); await f.service.processReminders();
  assert.equal(f.pushes.length, 3);
  assert.equal(f.emails.length, 1, "one escalation email per attention period");
});

test("claiming is atomic and another agent cannot steal ownership", async () => {
  const f = fixture(); await f.service.sync("example");
  const results = await Promise.allSettled([
    f.service.claim("example", {uid: "primary"}), f.service.claim("example", {uid: "backup"}),
  ]);
  assert.equal(results.filter(row => row.status === "fulfilled").length, 1);
  assert.match(results.find(row => row.status === "rejected").reason.message, /already owns/);
  assert.equal(f.db.rows.get("supportTickets/example").assignedToUid, "primary");
  assert.equal((await f.service.counts(f.primary)).total, 0);
  f.time(5); await f.service.processReminders();
  assert.equal(f.pushes.length, 0); assert.equal(f.emails.length, 0);
});

test("claimed, pending, deleted and resolved cases cancel even already-due reminders", async () => {
  for (const change of [{assignedTo: "Primary", unread: false}, {status: "waiting_customer"}, {status: "resolved"}, null]) {
    const f = fixture(); await f.service.sync("example"); f.time(5);
    if (change) f.db.rows.set("supportTickets/example", {...f.ticket, ...change});
    else f.db.rows.delete("supportTickets/example");
    await f.service.processReminders();
    assert.equal(f.pushes.length, 0); assert.equal(f.emails.length, 0);
  }
});

test("claim and direct case access enforce support line scope", async () => {
  const f = fixture();
  await assert.rejects(f.service.claim("example", {uid: "foreign"}), /support numbers/);
  await assert.rejects(f.service.caseDetails("example", {uid: "foreign"}), /support numbers/);
  await assert.rejects(f.service.claim("example", {uid: "unknown"}), /assigned to support/);
  assert.equal((await f.service.caseDetails("example", {uid: "primary"})).ticket.id, "example");
  assert.equal((await f.service.status({uid: "foreign"})).counts.total, 0);
});

test("an owner's new unread activity only badges and reminds that owner", async () => {
  const f = fixture(); Object.assign(f.ticket, {assignedTo: "Primary", assignedToUid: "primary"});
  assert.equal((await f.service.counts(f.primary)).total, 1);
  assert.equal((await f.service.counts(f.backup)).total, 0);
  await f.service.sync("example"); f.time(2); await f.service.processReminders();
  assert.deepEqual(f.pushes[0].recipients, ["primary"]);
});

test("push delivery failures retry without delaying five-minute email escalation", async () => {
  const f = fixture(); f.fail(true); await f.service.sync("example");
  f.time(2); await f.service.processReminders();
  f.time(3); assert.equal((await f.service.processReminders()).processed, 1);
  f.time(4.9); await f.service.processReminders();
  assert.equal(f.db.rows.get("supportCaseAttention/example").nextAttemptAtIso, "2026-12-07T12:05:00.000Z",
      "a failed push near the deadline cannot postpone email escalation");
  f.time(5); await f.service.processReminders();
  assert.equal(f.emails.length, 1);
  f.fail(false); f.time(6); assert.ok((await f.service.processReminders()).sent > 0);
});

test("reopened cases get a fresh reminder period", async () => {
  const f = fixture(); await f.service.sync("example"); f.time(5); await f.service.processReminders();
  f.db.rows.set("supportTickets/example", {...f.ticket, status: "resolved"}); await f.service.sync("example");
  f.time(10); f.db.rows.set("supportTickets/example", {...f.ticket}); await f.service.sync("example");
  f.time(14.9); await f.service.processReminders(); assert.equal(f.emails.length, 1);
  f.time(15); await f.service.processReminders(); assert.equal(f.emails.length, 2);
});
