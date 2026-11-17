/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {createGmailSupportInbox} = require("./gmailSupportInbox");

function message(id, to = "support@charge.rent") {
  return {
    id, threadId: `thread-${id}`, labelIds: ["INBOX"],
    payload: {
      mimeType: "text/plain",
      headers: [
        {name: "From", value: "Customer <customer@example.com>"},
        {name: "To", value: to},
        {name: "Subject", value: "Private customer subject"},
      ],
      body: {data: Buffer.from("Private customer body").toString("base64url")},
    },
  };
}

function harness({
  state: initial = {historyId: "100"},
  profile = "200",
  history = () => ({historyId: "200", history: [{id: "180", messagesAdded: [{message: {id: "good"}}]}]}),
  getMessage = (id) => message(id),
  sales = false,
  leaseOnRetry,
} = {}) {
  let state = {...initial};
  let concurrentLease = leaseOnRetry;
  const calls = [];
  const imported = new Set();
  const logs = [];
  const snapshot = () => ({exists: true, data: () => ({...state})});
  const ref = {get: async () => snapshot()};
  const db = {
    collection: () => ({doc: () => ref}),
    runTransaction: async (action) => {
      let changes = {};
      const transaction = {
        get: async () => snapshot(),
        set: (_ref, values) => Object.assign(changes, values),
      };
      let result = await action(transaction);
      if (concurrentLease) {
        // Discard the first attempt and retry against the winning worker's state.
        state = {...state, ...concurrentLease};
        concurrentLease = null;
        changes = {};
        result = await action(transaction);
      }
      state = {...state, ...changes};
      return result;
    },
  };
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u);
    let body;
    if (u.hostname === "iamcredentials.googleapis.com") body = {signedJwt: "fake-jwt"};
    else if (u.hostname === "oauth2.googleapis.com") body = {access_token: "fake-token", expires_in: 3600};
    else if (u.pathname.endsWith("/profile")) body = {historyId: profile};
    else if (u.pathname.endsWith("/history")) body = await history(u.searchParams);
    else if (u.pathname.includes("/messages/")) {
      body = await getMessage(u.pathname.split("/").at(-1), u.searchParams.get("format"));
    } else if (u.pathname.endsWith("/messages")) body = {messages: [{id: "good"}]};
    else throw new Error("Unexpected request");
    const status = body?.httpStatus || 200;
    return {ok: status === 200, status, json: async () => body};
  };
  const inbox = createGmailSupportInbox({
    admin: {
      app: () => ({options: {projectId: "test-project", credential: {
        getAccessToken: async () => ({access_token: "fake-cloud-token"}),
      }}}),
      firestore: {FieldValue: {serverTimestamp: () => "timestamp"}},
    },
    db, fetchImpl, clock: () => Date.parse("2026-10-27T07:00:00Z"),
    logger: Object.fromEntries(["info", "warn", "error"].map((level) => [level, (line) => logs.push({level, data: JSON.parse(line)})])),
    ticketService: {importInboundEmail: async (parsed) => {
      const duplicate = imported.has(parsed.messageId);
      imported.add(parsed.messageId);
      return {ok: true, duplicate, created: !duplicate};
    }},
    ...(sales ? {mailboxAddress: "solutions@charge.rent", recipientFilter: "sales@charge.rent", syncDocument: "sales-at-charge-rent"} : {}),
  });
  return {inbox, calls, imported, logs, state: () => state};
}

test("a missing message no longer blocks later inbox messages or cursor advancement", async () => {
  const h = harness({
    history: () => ({historyId: "200", history: [{id: "180", messagesAdded: [
      {message: {id: "deleted"}}, {message: {id: "good"}}, {message: {id: "good"}},
    ]}]}),
    getMessage: (id) => id === "deleted" ? {httpStatus: 404} : message(id),
  });
  const result = await h.inbox.syncMailbox();
  assert.equal(h.state().historyId, "200");
  assert.equal(h.state().lastMissingCount, 1);
  assert.equal(h.state().lastProcessedCount, 1);
  assert.equal(h.imported.size, 1);
  assert.equal(result.results.find((x) => x.reason === "message-not-found").skipped, true);
});

for (const missingAt of ["metadata", "full"]) {
  test(`Sales skips a missing ${missingAt} response without reading unrelated message bodies`, async () => {
    const h = harness({sales: true,
      history: () => ({historyId: "200", history: [{id: "180", messagesAdded: [
        {message: {id: "deleted"}}, {message: {id: "unrelated"}}, {message: {id: "good"}},
      ]}]}),
      getMessage: (id, format) => id === "deleted" && format === missingAt ?
        {httpStatus: 404} : message(id, id === "unrelated" ? "other@example.com" : "sales@charge.rent"),
    });
    await h.inbox.syncMailbox();
    assert.equal(h.state().historyId, "200");
    assert.equal(h.state().lastMissingCount, 1);
    assert.equal(h.imported.size, 1);
    assert.equal(h.calls.some((u) => u.pathname.endsWith("/unrelated") && u.searchParams.get("format") === "full"), false);
  });
}

for (const status of [400, 401, 403, 429, 500, 503]) {
  test(`Gmail ${status} still fails and leaves the cursor available for retry`, async () => {
    const h = harness({getMessage: () => ({httpStatus: status})});
    await assert.rejects(h.inbox.syncMailbox(), (error) => error.status === status);
    assert.equal(h.state().historyId, "100");
    assert.equal(h.state().leaseUntilMs, 0);
    assert.equal(h.state().lastErrorStatus, status);
    assert.equal(h.state().lastErrorStage, "message");
    assert.equal(JSON.stringify(h.logs).includes("Private customer"), false);
    assert.equal(JSON.stringify(h.logs).includes("fake-token"), false);
  });
}

test("partial history checkpoints the processed page, then catches up without a cursor reset", async () => {
  const h = harness({
    profile: "999",
    state: {historyId: "100", lastSyncedAtIso: "2026-09-30T00:00:00Z"},
    history: (q) => q.get("startHistoryId") === "100" ?
      {historyId: "999", nextPageToken: "next", history: [{id: "150", messagesAdded: [{message: {id: "first"}}]}]} :
      {historyId: "999", history: [{id: "900", messagesAdded: [{message: {id: "second"}}]}]},
  });
  assert.equal((await h.inbox.syncMailbox()).backlogPending, true);
  assert.equal(h.state().historyId, "150");
  assert.equal(h.state().lastCompletedSyncAtIso, undefined);
  assert.equal(h.logs.at(-1).level, "warn");
  assert.equal(h.calls.filter((u) => u.pathname.endsWith("/history")).length, 1);
  assert.equal((await h.inbox.syncMailbox()).backlogPending, false);
  assert.equal(h.state().historyId, "999");
  assert.equal(h.state().backlogSinceIso, "");
  assert.ok(h.state().lastCompletedSyncAtIso);
  assert.equal(h.imported.size, 2);
  await h.inbox.syncMailbox();
  assert.equal(h.imported.size, 2);
});

for (const target of ["90", "100"]) {
  test(`delayed notification ${target} cannot regress or clear a pending cursor`, async () => {
    const h = harness({state: {historyId: "100", backlogPending: true}});
    const result = await h.inbox.syncMailbox({targetHistoryId: target});
    assert.equal(result.reason, "stale-notification");
    assert.equal(h.state().historyId, "100");
    assert.equal(h.state().backlogPending, true);
    assert.equal(h.calls.length, 0);
  });
}

test("history IDs larger than Number precision are compared exactly", async () => {
  const h = harness({state: {historyId: "9007199254740993"}});
  const result = await h.inbox.syncMailbox({targetHistoryId: "9007199254740992"});
  assert.equal(result.reason, "stale-notification");
  assert.equal(h.state().historyId, "9007199254740993");
});

test("a partial page without a safe advancing checkpoint cannot skip unprocessed mail", async () => {
  for (const history of [[], [{id: "100"}]]) {
    const h = harness({history: () => ({historyId: "999", nextPageToken: "next", history})});
    await assert.rejects(h.inbox.syncMailbox());
    assert.equal(h.state().historyId, "100");
  }
});

test("an expired history cursor still uses the existing recent-message recovery path", async () => {
  const h = harness({history: () => ({httpStatus: 404})});
  await h.inbox.syncMailbox();
  assert.equal(h.state().historyId, "200");
  assert.equal(h.imported.size, 1);
});

test("moving Sales to the original mailbox bootstraps without using George's history cursor", async () => {
  const h = harness({
    sales: true,
    state: {mailbox: "george@charge.rent", historyId: "900000"},
    profile: "200",
    history: () => { throw new Error("Old mailbox history must not be read"); },
    getMessage: (id) => message(id, "sales@charge.rent"),
  });
  await h.inbox.syncMailbox();
  assert.equal(h.state().mailbox, "solutions@charge.rent");
  assert.equal(h.state().historyId, "200");
  assert.equal(h.imported.size, 1);
  assert.equal(h.calls.some((u) => u.pathname.endsWith("/history")), false);
  assert.equal(h.calls.some((u) => u.pathname.endsWith("/messages") &&
    u.pathname.includes("solutions%40charge.rent")), true);
});

test("the sync lease covers the function deadline and excludes concurrent workers", async () => {
  const h = harness({state: {historyId: "100", leaseUntilMs: Date.parse("2026-10-27T07:01:00Z")}});
  assert.equal((await h.inbox.syncMailbox()).reason, "sync-in-progress");
  assert.equal(h.calls.length, 0);
});

test("a retried lease acquisition skips sync when another worker acquired the lease", async () => {
  const winningLease = {leaseOwner: "other-worker", leaseUntilMs: Date.parse("2026-10-27T07:01:00Z")};
  const h = harness({leaseOnRetry: winningLease});

  assert.deepEqual(await h.inbox.syncMailbox(), {ok: true, skipped: true, reason: "sync-in-progress"});
  assert.deepEqual(h.state(), {historyId: "100", ...winningLease});
  assert.equal(h.calls.length, 0);
  assert.equal(h.logs.length, 0);
});
