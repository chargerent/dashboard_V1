/* eslint-env node */
const crypto = require("node:crypto");
const {createUsPartnerOnboarding} = require("./usPartnerOnboarding");
const RAW = "b".repeat(64);
const PDF = Buffer.from("%PDF-1.7\nexecuted agreement test fixture\n%%EOF");
const HASH = crypto.createHash("sha256").update(PDF).digest("hex");
const ADMIN = {uid: "admin-1", isAdmin: true};
const INPUT = {countryCode: "US", contactName: "Dr. Cynamon Murphy-Bosley", contactEmail: "support@example.com", username: "cynvoe", clientId: "CYNVOE", territory: "US and international opportunities", commissionPercent: 20,
  agreement: {storagePath: `regional-partners/executed/${HASH}.pdf`, sha256: HASH, legalName: "CynVoe Enterprises, LLC", companySigned: true, partnerSigned: true}};
const PROFILE = {legalName: "CynVoe Enterprises, LLC", businessAddress: "221 E. Indianola Ave.", city: "Phoenix", state: "AZ", postalCode: "85012", telephone: "602-388-9760", signerName: "Cynamon Murphy-Bosley", signerTitle: "Founder and CEO"};
const copy = (value) => structuredClone(value);
function setup(options = {}) {
  const records = new Map([["systemConfig/usRegionalPartnerPayouts", {connectOnboardingEnabled: true, businessRiskApproved: true}]]);
  const files = new Map([[INPUT.agreement.storagePath, PDF]]);
  const mails = [], authUsers = new Map(), stripeCalls = [], accounts = new Map();
  let clock = new Date("2026-12-04T12:00:00Z"), sequence = 0, queue = Promise.resolve(), overrideAccount;
  const merge = (left, right) => Object.fromEntries([...new Set([...Object.keys(left || {}), ...Object.keys(right)])].map((key) => [key, right[key] === undefined ? left[key] : right[key] && typeof right[key] === "object" && !(right[key] instanceof Date) && !Array.isArray(right[key]) ? merge(left?.[key], right[key]) : copy(right[key])]));
  const ref = (path) => ({id: path.split("/").at(-1), path,
    get: async () => {const value = copy(records.get(path)); return {exists: records.has(path), data: () => copy(value)};},
    set: async (value, options) => records.set(path, options?.merge ? merge(records.get(path), value) : copy(value))});
  const field = (value, name) => name.split('.').reduce((current, key) => current?.[key], value);
  const query = (path, filters = []) => ({doc: (id) => ref(`${path}/${id}`), where: (name, _op, value) => query(path, [...filters, [name, value]]), limit() {return this;},
    get: async () => ({docs: [...records].filter(([key, value]) => key.startsWith(`${path}/`) && filters.every(([name, expected]) => field(value, name) === expected)).map(([key, value]) => ({id: key.split("/").at(-1), data: () => copy(value)}))})});
  const db = {collection: query, batch: () => {const writes = []; return {set: (...args) => writes.push(args), commit: async () => {for (const [r, ...args] of writes) await r.set(...args);}};},
    runTransaction(operation) {const task = queue.then(async () => {const writes = []; const result = await operation({get: (r) => r.get(), set: (...args) => writes.push(args)}); for (const [r, ...args] of writes) await r.set(...args); return result;}); queue = task.catch(() => {}); return task;}};
  const admin = {firestore: {FieldValue: {serverTimestamp: () => new Date(clock)}}, auth: () => ({
    createUser: async (input) => {if (authUsers.has(input.uid)) throw Object.assign(new Error('Already exists'), {code: 'auth/uid-already-exists'}); authUsers.set(input.uid, copy(input)); return {uid: input.uid};},
    setCustomUserClaims: async (uid, claims) => {authUsers.get(uid).customClaims = copy(claims);},
    getUser: async (uid) => {if (!authUsers.has(uid)) throw Object.assign(new Error('Missing user'), {code: 'auth/user-not-found'}); return {uid, ...copy(authUsers.get(uid))};},
    deleteUser: async (uid) => authUsers.delete(uid), updateUser: async (uid, input) => authUsers.set(uid, {...authUsers.get(uid), ...copy(input)}),
    generatePasswordResetLink: async () => "https://auth.example/password-setup?oobCode=test-reset-code",
  })};
  const template = {object: "v2.core.account", livemode: true, applied_configurations: [], identity: {country: "US"}, requirements: {entries: []}, configuration: {recipient: {capabilities: {stripe_balance: {stripe_transfers: {status: "pending"}, payouts: {status: "pending"}}}}}};
  const stripe = {accounts: {retrieve: async () => ({id: "acct_platform", country: "US", capabilities: {transfers: "active"}})}, v2: {core: {accounts: {
    create: async (params, options) => {stripeCalls.push({method: "create", args: [params, options]}); const id = params.metadata.chargerent_client_id === 'CYNVOE' ? 'acct_partner123' : 'acct_' + params.metadata.chargerent_client_id; if (!accounts.has(id)) accounts.set(id, {...copy(template), id, metadata: copy(params.metadata)}); return copy(accounts.get(id));},
    retrieve: async (id) => {stripeCalls.push({method: 'retrieve', id}); return copy(overrideAccount || accounts.get(id));},
  }, accountLinks: {create: async (input) => {stripeCalls.push({method: "link", input}); return {url: "https://connect.stripe.com/setup/example"};}}}}};
  const service = createUsPartnerOnboarding({db: options.db || db, admin, bucket: {file: (path) => ({download: async () => [files.get(path)], save: async (buffer) => files.set(path, buffer), getSignedUrl: async () => ["https://storage.example/executed.pdf"]})},
    sendEmail: async (mail) => {mails.push(mail); return options.sendEmail ? options.sendEmail(mail) : {accepted: [mail.to], messageId: 'test-message'};},
    getStripeClient: options.getStripeClient || (() => ({stripe, mode: "live"})), expectedPlatformAccountId: options.expectedPlatformAccountId || "acct_platform",
    getOtpSecret: () => "unit-test-secret-only-".repeat(3), generateCode: options.generateCode || (() => "654321"),
    generateToken: options.generateToken || (() => ++sequence === 1 ? RAW : sequence.toString(16).padStart(64, 'c')), now: options.now || (() => new Date(clock)), logger: {error: () => {}}});
  return {service, db, records, files, mails, authUsers, stripeCalls, stripe, admin, setNow: (date) => {clock = new Date(date);}, setAccount: (value) => {overrideAccount = value;},
    ready: () => {for (const account of accounts.values()) {account.applied_configurations = ["recipient"]; account.configuration.recipient.capabilities.stripe_balance = {stripe_transfers: {status: "active"}, payouts: {status: "active"}};}}};
}
module.exports = {setup, RAW, PDF, HASH, ADMIN, INPUT, PROFILE};
