/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  eligibleNotificationRecipients,
  hashedDocumentId,
  normalizeDestination,
  normalizeNotificationType,
  normalizePushToken,
  createSupportNotificationService,
} = require("./supportNotifications");

test("notification input is constrained to app destinations", () => {
  assert.equal(normalizeNotificationType("MISSED_CALL"), "missed_call");
  assert.equal(normalizeDestination("", "missed_call"), "missed_calls");
  assert.equal(normalizeDestination("messages", "text"), "messages");
  assert.throws(() => normalizeNotificationType("marketing"), /type is invalid/);
  assert.throws(() => normalizeDestination("browser", "case"), /destination is invalid/);
});

function serviceFixture() {
  const {NotificationFakeDb} = require("./testsupport/supportNotificationFakeDb");
  const db = new NotificationFakeDb();
  const pushes = [];
  const admin = {firestore: {FieldValue: {serverTimestamp: () => "stamp"}},
    messaging: () => ({sendEachForMulticast: async payload => {
      pushes.push(payload);
      return {successCount: payload.tokens.length, failureCount: 0,
        responses: payload.tokens.map(() => ({success: true}))};
    }})};
  const staff = [{userUid: "staff", name: "Staff", enabled: true, supportNumbers: ["+19179939355"]}];
  db.rows.set("supportMobileDevices/device", {userUid: "staff", enabled: true, token: "fake-token"});
  db.rows.set("supportTickets/example", {source: "chat", status: "in_progress", assignedTo: "",
    unread: true, supportLine: "+19179939355"});
  const service = createSupportNotificationService({db, admin, listRoutingStaff: async () => staff,
    sendEscalation: async () => {}});
  return {db, service, pushes};
}

test("push alerts include the exact case, assignment category, durable badge and Time Sensitive level", async () => {
  const f = serviceFixture();
  const event = {type: "text", ticketId: "example", resourceId: "example", supportNumber: "+19179939355"};
  await Promise.all([f.service.notify(event), f.service.notify(event)]);
  assert.equal(f.pushes.length, 1);
  const message = f.pushes[0];
  assert.equal(message.data.ticketId, "example");
  assert.equal(message.apns.payload.aps.badge, 1);
  assert.equal(message.apns.payload.aps.category, "SUPPORT_ATTENTION");
  assert.equal(message.apns.payload.aps["interruption-level"], "time-sensitive");
});

test("reading an unassigned case retains attention; assigning it clears ownership reminders", async () => {
  const f = serviceFixture();
  await f.service.synchronizeCase("example");
  await f.service.acknowledge({type: "text", resourceId: "example"}, {uid: "staff"});
  assert.equal((await f.service.acknowledge({action: "status"}, {uid: "staff"})).counts.total, 1);
  assert.equal(f.db.rows.get("supportCaseAttention/example").pending, true);
  const claimed = await f.service.acknowledge({action: "claim", ticketId: "example"}, {uid: "staff"});
  assert.equal(claimed.counts.total, 0);
  assert.equal(f.db.rows.get("supportCaseAttention/example").pending, false);
  assert.equal((await f.service.acknowledge({action: "case", ticketId: "example"}, {uid: "staff"})).ticket.assignedTo, "Staff");
  Object.assign(f.db.rows.get("supportTickets/example"), {unread: true});
  await f.service.synchronizeCase("example");
  assert.equal(f.pushes.filter(row => row.notification).length, 2, "new customer activity alerts the owner again");
});

test("reading another support line's case cannot acknowledge its customer activity", async () => {
  const f = serviceFixture();
  f.db.rows.set("supportTickets/foreign", {source: "chat", status: "in_progress", unread: true,
    assignedTo: "Staff", supportLine: "+13655443855"});
  await assert.rejects(f.service.acknowledge({type: "text", resourceId: "foreign"}, {uid: "staff"}), /support numbers/);
  assert.equal(f.db.rows.get("supportTickets/foreign").unread, true);
  assert.equal(f.db.rows.has("supportCaseAttention/foreign"), false);
});

test("push tokens are validated without logging their contents", () => {
  const token = "valid-firebase-registration-token-123456";
  assert.equal(normalizePushToken(token), token);
  assert.throws(() => normalizePushToken("short"), /token is invalid/);
  assert.throws(() => normalizePushToken("invalid token with spaces"), /token is invalid/);
  assert.equal(hashedDocumentId("staff", token), hashedDocumentId("staff", token));
  assert.notEqual(hashedDocumentId("staff", token), hashedDocumentId("other", token));
});

test("notifications follow the staff support-number scope", () => {
  const staff = [
    {id: "admin", userUid: "admin-uid", enabled: true, allSupportNumbers: true},
    {id: "us", userUid: "us-uid", enabled: true, supportNumbers: ["+19179939355"]},
    {id: "fr", userUid: "fr-uid", enabled: true, supportNumbers: ["+33123456789"]},
    {id: "off", userUid: "off-uid", enabled: false, supportNumbers: ["+19179939355"]},
  ];
  assert.deepEqual(
      eligibleNotificationRecipients(staff, "+19179939355").map((member) => member.id),
      ["admin", "us"],
  );
  assert.deepEqual(
      eligibleNotificationRecipients(staff, "+33123456789").map((member) => member.id),
      ["admin", "fr"],
  );
  assert.deepEqual(
      eligibleNotificationRecipients(staff, "").map((member) => member.id),
      ["admin"],
  );
});
