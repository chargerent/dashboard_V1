import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as sectionHelpers from '../functions/uiProfileSections.mjs';
import * as assignmentHelpers from '../functions/profileDeviceAssignments.mjs';
import * as clientStationSettings from '../functions/clientStationSettings.mjs';
import snapshotHelpers from '../functions/uiProfileSnapshot.js';
import {createDefaultKioskUiProfile} from '../src/utils/kioskUiProfiles.js';
import {createApolloScreen, emptyApolloScreenFlow} from '../functions/apolloScreens.mjs';

// Exercise the actual handlers with an isolated transactional document store.
// No Firebase initialization, credentials, network access, or device commands.
const code = readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
const handlerSource = code.slice(code.indexOf('async function uiProfileUpsertSectionImpl('), code.indexOf('async function uiProfileUpsertImpl('))
  .replaceAll("await import('./uiProfileSections.mjs')", 'sectionHelpers')
  .replaceAll("await import('./clientStationSettings.mjs')", 'clientStationSettings')
  .replaceAll("await import('./profileDeviceAssignments.mjs')", 'assignmentHelpers');
const listSource = code.slice(code.indexOf('async function uiProfileListImpl('), code.indexOf('async function uiProfileUpsertSectionImpl('))
  .replaceAll("await import('./profileDeviceAssignments.mjs')", 'assignmentHelpers');
const adminAuth = {isAdmin: true, uid: 'test', profile: {username: 'test-admin'}};
const clientAuth = {isAdmin: false, profile: {username: 'client', clientId: 'CLIENT'}};
const clone = (value) => structuredClone(value);
const get = (value, path) => path.split('.').reduce((parent, key) => parent?.[key], value);
const merge = (existing, incoming) => {
  const next = clone(existing);
  for (const [key, value] of Object.entries(incoming)) {
    next[key] = value && typeof value === 'object' && !Array.isArray(value) && next[key] && typeof next[key] === 'object'
      ? merge(next[key], value) : clone(value);
  }
  return next;
};

function harness() {
  const saved = {...createDefaultKioskUiProfile('CLIENT'), version: 3};
  const records = new Map([
    ['uiProfiles/client', clone(saved)],
    ['kiosks/k1', {stationid: 'K1', info: {client: 'CLIENT'}, hardware: {gateway: 'PAYTERP68', screen: '7in'}, ui: {mode: 'PAYTER', version: '43', created: 'keep', languages: clone(saved.languages)}, admin: {userpassword: '12345'}}],
    ['kiosks/k2', {stationid: 'K2', info: {client: 'OTHER'}, hardware: {gateway: 'PAYTERP68', screen: '7in'}, ui: {mode: 'UI'}}],
    ['kiosks/k3', {stationid: 'K3', info: {client: 'CLIENT'}, hardware: {gateway: 'PAYTERP68', screen: 'no screen'}, screen: {mode: 'UI'}, ui: {mode: 'media'}}],
    ['kiosks/a1', {stationid: 'A1', info: {client: 'CLIENT'}, hardware: {gateway: 'APOLLO', screen: 'no screen'}}],
    ['kiosks/u1', {stationid: 'U1', info: {client: 'CLIENT'}, hardware: {gateway: 'OTHER', screen: '7in'}, ui: {mode: 'UI'}, admin: {userpassword: '12345', adminpassword: '23451'}}],
    ['kiosks/fr8012', {stationid: 'FR8012', info: {client: 'CLIENT'}, hardware: {gateway: 'APOLLO', screen: '32in'}, ui: {mode: 'media'}}],
    ['phoneKioskAssignments/FR8012', {stationId: 'FR8012', deviceId: 'integrated-device'}],
    ['phoneDevices/integrated-device', {stationId: 'FR8012', deviceKind: 'integrated_kiosk'}],
  ]);
  const ref = (path) => ({path, id: path.split('/').at(-1), get: async () => ({id: path.split('/').at(-1), ref: ref(path), exists: records.has(path), data: () => clone(records.get(path))})});
  const collection = (name, filters = []) => ({
    doc: (id) => ref(`${name}/${id}`), select: () => collection(name, filters),
    where: (field, op, value) => collection(name, [...filters, {field, op, value}]),
    get: async () => {
      const docs = [];
      for (const [path, value] of records) {
        if (!path.startsWith(`${name}/`)) continue;
        if (filters.every((filter) => filter.op === 'in' ? filter.value.includes(get(value, filter.field)) : get(value, filter.field) === filter.value)) docs.push(await ref(path).get());
      }
      return {docs, size: docs.length};
    },
  });
  const db = {collection, runTransaction: async (callback) => {
    const pending = [];
    const result = await callback({get: (target) => target.get(), set: (target, value, options) => pending.push({target, value, mergeExisting: options?.merge === true}), update: (target, value) => pending.push({target, value, update: true})});
    for (const {target, value, update, mergeExisting} of pending) {
      if (mergeExisting) {
        records.set(target.path, merge(records.get(target.path) || {}, value));
        continue;
      }
      const next = update ? clone(records.get(target.path)) : {};
      for (const [path, child] of Object.entries(value)) {
        const keys = path.split('.'); let parent = next;
        for (const key of keys.slice(0, -1)) {parent[key] ||= {}; parent = parent[key];}
        parent[keys.at(-1)] = clone(child);
      }
      records.set(target.path, next);
    }
    return result;
  }};
  class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
  const deps = {
    sectionHelpers, assignmentHelpers, clientStationSettings, db, functions: {https: {HttpsError}},
    clonePlain: (value) => value == null ? {} : clone(value),
    normalizeStationId: (value) => String(value || '').trim().toUpperCase(),
    normalizeUsername: (value) => String(value || '').trim().toLowerCase(),
    normalizeUiProfileId: (value) => String(value || '').trim().toLowerCase(),
    normalizeUiProfileStatus: (value) => String(value || 'draft').trim().toLowerCase(),
    cleanUiProfileName: (value) => String(value || '').trim(),
    normalizeUiProfilePin: (value) => String(value || ''),
    canManageUiProfileClient: (auth, client) => auth.isAdmin || auth.profile.clientId === client,
    canManageUiProfileForKiosk: (auth, kiosk) => auth.isAdmin || auth.profile.clientId === kiosk.info.client,
    canEditKiosk: (auth, kiosk) => auth.isAdmin || auth.profile.clientId === kiosk.info.client,
    getAuthClientId: auth => auth.profile.clientId,
    UI_PROFILES_COLLECTION: 'uiProfiles',
    selectCanonicalUiProfileDoc: (docs) => docs[0],
    serializeUiProfileDoc: (doc) => ({...doc.data(), id: doc.id}),
    admin: {firestore: {FieldValue: {serverTimestamp: () => 'now'}}},
    chunkArray: (values, size) => Array.from({length: Math.ceil(values.length / size)}, (_, i) => values.slice(i * size, (i + 1) * size)),
    preserveProvisionedUiMode: snapshotHelpers.preserveProvisionedUiMode,
    buildUiProfileSnapshot: (profile) => ({...profile.ui, languages: profile.languages}),
  };
  const handlers = new Function(...Object.keys(deps), `${handlerSource}; ${listSource}; return {save: uiProfileUpsertSectionImpl, apply: uiProfileApplySectionImpl, list: uiProfileListImpl, createClient: uiProfileCreateClientImpl};`)(...Object.values(deps));
  return {records, ...handlers, saved};
}

test('administrators create a unique client profile from TEST without publishing or assigning a kiosk', async () => {
  const {records, createClient} = harness();
  const template = createDefaultKioskUiProfile('TEST');
  template.status = 'published';
  template.ui.colors.bcolor1 = '#123456';
  template.languages.locales.en.screens.start.startButton = 'TEST START';
  template.applicationProfiles.chargerentMedia.checkout.enabled = false;
  template.terminalProfiles = {apollo: {translations: {title: 'Do not copy'}}};
  template.publishedSections = {kiosk: {profileVersion: 9}};
  records.set('uiProfiles/test', template);
  const kiosksBefore = [...records].filter(([path]) => path.startsWith('kiosks/')).map(([path, value]) => [path, clone(value)]);

  const result = await createClient({clientId: ' New Venue '}, adminAuth);
  assert.equal(result.profile.clientId, 'NEW VENUE');
  assert.equal(result.profile.name, 'NEW VENUE Kiosk UI');
  assert.equal(result.profile.version, 1);
  assert.equal(result.profile.status, 'published');
  assert.equal(result.profile.ui.colors.bcolor1, '#123456');
  assert.equal(result.profile.languages.locales.en.screens.start.startButton, 'TEST START');
  assert.equal(result.profile.applicationProfiles.chargerentMedia.checkout.enabled, false);
  assert.deepEqual(result.profile.terminalProfiles, {});
  assert.deepEqual(result.profile.publishedSections, {});
  assert.deepEqual([...records].filter(([path]) => path.startsWith('kiosks/')), kiosksBefore);
  await assert.rejects(createClient({clientId: 'NEW VENUE'}, adminAuth), {code: 'already-exists'});
  await assert.rejects(createClient({clientId: 'SECOND NEW'}, clientAuth), {code: 'permission-denied'});
});

test('boot Wi-Fi setup saves in the client app draft and rejects non-boolean values', async () => {
  const {records, save, saved} = harness();
  saved.applicationProfiles.chargerentMedia.stripeUi.bootWifiSetup = true;
  const {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  assert.equal(profile.applicationProfiles.chargerentMedia.stripeUi.bootWifiSetup, true);
  assert.equal(records.get('uiProfiles/client').publishedSections?.chargerentApp, undefined);
  for (const invalid of ['true', 1, null]) {
    const fixture = harness();
    fixture.saved.applicationProfiles.chargerentMedia.stripeUi.bootWifiSetup = invalid;
    await assert.rejects(fixture.save({profile: fixture.saved, section: 'chargerentApp'}, clientAuth), /Boot Wi-Fi setup/);
  }
});

test('app timeout remains a draft until Publish and is retained when the published profile is read again', async () => {
  const {records, save, apply, saved} = harness();
  saved.applicationProfiles.chargerentMedia.stripeUi.screenTimeoutSeconds = 85;
  const beforeKiosk = clone(records.get('kiosks/fr8012'));
  const {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  assert.equal(profile.applicationProfiles.chargerentMedia.stripeUi.screenTimeoutSeconds, 85);
  assert.equal(records.get('uiProfiles/client').publishedSections?.chargerentApp, undefined);
  assert.deepEqual(records.get('kiosks/fr8012'), beforeKiosk);
  await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  const published = records.get('uiProfiles/client');
  assert.equal(published.applicationProfiles.chargerentMedia.stripeUi.screenTimeoutSeconds, 85);
  const release = records.get(`uiProfileAppReleases/${records.get('kiosks/fr8012').ui.profileSections.chargerentApp.releaseId}`);
  assert.equal(release.value.stripeUi.screenTimeoutSeconds, 85);
  assert.equal(release.profileVersion, profile.sectionVersions.chargerentApp);
  assert.equal(published.publishedSections?.chargerentApp, undefined);
  assert.deepEqual(published.ui, saved.ui);
  assert.deepEqual(published.languages, saved.languages);
  assert.deepEqual(published.admin, saved.admin);
});

test('invalid app timeouts are rejected before saving any profile or kiosk changes', async () => {
  const {records, save, saved} = harness();
  const before = clone(records);
  for (const timeout of [null, '30', false, 9, 121, 30.5]) {
    saved.applicationProfiles.chargerentMedia.stripeUi.screenTimeoutSeconds = timeout;
    await assert.rejects(save({profile: saved, section: 'chargerentApp'}, clientAuth), {code: 'invalid-argument'});
    assert.deepEqual(records, before);
  }
});

test('receipt page copy and logo stay in the client draft until its app profile is published',async()=>{
  const {defaultReceiptPage}=await import('../functions/receiptPageProfile.mjs');
  const {records,save,apply,saved}=harness();
  const receiptPage=defaultReceiptPage();
  receiptPage.locales.en.returnedTitle='Thank you, Client';
  receiptPage.logo={url:'https://example.com/client.png',contentType:'image/png'};
  saved.applicationProfiles.chargerentMedia.receiptPage=receiptPage;
  const {profile}=await save({profile:saved,section:'chargerentApp'},clientAuth);
  assert.deepEqual(profile.applicationProfiles.chargerentMedia.receiptPage,receiptPage);
  assert.equal(records.get('uiProfiles/client').publishedSections?.chargerentApp,undefined);
  await apply({profileId:'client',expectedVersion:profile.version,section:'chargerentApp',stationids:['FR8012']},clientAuth);
  assert.deepEqual(records.get(`uiProfileAppReleases/${records.get('kiosks/fr8012').ui.profileSections.chargerentApp.releaseId}`).value.receiptPage,receiptPage);
  assert.deepEqual(records.get('uiProfiles/client').admin,saved.admin);
});

test('individual app publication pins only selected kiosks and preserves the legacy client publication', async () => {
  const {records, save, apply, saved} = harness();
  const legacy = {profileVersion: 3, value: clone(saved.applicationProfiles.chargerentMedia)};
  records.get('uiProfiles/client').publishedSections = {chargerentApp: legacy};
  const second = {...clone(records.get('kiosks/fr8012')), stationid: 'FR8013', pricing: {touch: true}};
  records.set('kiosks/fr8013', second);
  records.set('phoneKioskAssignments/FR8013', {stationId: 'FR8013', deviceId: 'second-device'});
  records.set('phoneDevices/second-device', {stationId: 'FR8013', deviceKind: 'integrated_kiosk'});
  saved.applicationProfiles.chargerentMedia.checkout = {enabled: false, height: .27, touch: false};
  let {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  assert.deepEqual(records.get('kiosks/fr8013'), second, 'saving cannot change devices');
  const result = await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  assert.deepEqual(result.kiosks.map(kiosk => kiosk.stationid), ['FR8012']);
  assert.equal(records.get('kiosks/fr8012').pricing.touch, false);
  assert.deepEqual(records.get('kiosks/fr8013'), second);
  assert.deepEqual(records.get('uiProfiles/client').publishedSections.chargerentApp, legacy);
  const firstRelease = records.get('kiosks/fr8012').ui.profileSections.chargerentApp.releaseId;
  const stored = records.get(`uiProfileAppReleases/${firstRelease}`);
  stored.value = Object.fromEntries(Object.entries(stored.value).reverse());
  await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  profile.applicationProfiles.chargerentMedia.checkout.enabled = true;
  ({profile} = await save({profile, section: 'chargerentApp'}, clientAuth));
  await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8013']}, clientAuth);
  assert.equal(records.get('kiosks/fr8012').ui.profileSections.chargerentApp.releaseId, firstRelease);
  assert.equal(records.get(`uiProfileAppReleases/${firstRelease}`).value.checkout.enabled, false);
  const secondRelease = records.get('kiosks/fr8013').ui.profileSections.chargerentApp.releaseId;
  assert.notEqual(secondRelease, firstRelease);
  assert.equal(records.get(`uiProfileAppReleases/${secondRelease}`).value.checkout.enabled, true);
});

test('publishing client app settings applies saved kiosk pricing and terminal overrides last', async () => {
  const {records, save, apply, saved} = harness();
  const kiosk = records.get('kiosks/fr8012');
  kiosk.pricing = {dailyprice: 5, touch: false};
  kiosk.hardware = {...kiosk.hardware, gateway: 'STRIPE', sn: 'KEEP-TERMINAL-SERIAL'};
  kiosk.paymentTerminal = {accountId: 'KEEP-PAYMENT-ACCOUNT', readerType: 'stripe_m2'};
  kiosk.clientSettingsOverrides = {pricing: {dailyprice: 19, touch: true, cardTerminal: 'apollo'}};
  const second = {...clone(kiosk), stationid: 'FR8013', clientSettingsOverrides: {}};
  records.set('kiosks/fr8013', second);
  records.set('phoneKioskAssignments/FR8013', {stationId: 'FR8013', deviceId: 'second-device'});
  records.set('phoneDevices/second-device', {stationId: 'FR8013', deviceKind: 'integrated_kiosk'});
  saved.applicationProfiles.chargerentMedia.checkout.touch = false;
  const {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  for (let repeat = 0; repeat < 2; repeat++) await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012', 'FR8013']}, clientAuth);
  const published = records.get('kiosks/fr8012');
  assert.equal(published.pricing.dailyprice, 19); assert.equal(published.pricing.touch, true); assert.equal(published.pricing.cardTerminal, 'apollo');
  assert.equal(published.hardware.gateway, 'APOLLO'); assert.equal(published.hardware.sn, 'KEEP-TERMINAL-SERIAL');
  assert.deepEqual(published.paymentTerminal, kiosk.paymentTerminal);
  assert.equal(records.get('kiosks/fr8013').pricing.touch, false);
  assert.deepEqual(published.clientSettingsOverrides, kiosk.clientSettingsOverrides);
});

test('app mode publication rejects no-touch no-card rentals atomically and keeps station pricing otherwise', async () => {
  const {records, save, apply, saved} = harness();
  const kiosk = records.get('kiosks/fr8012');
  kiosk.pricing = {offline: true, touch: true, authamount: 5};
  saved.applicationProfiles.chargerentMedia.checkout.touch = false;
  let {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  for (const mode of [{offline: true}, {barcodeCheckout: true}, {phoneCheckout: true}]) {
    kiosk.pricing = {...mode, touch: true, authamount: 5};
    const before = clone(records);
    await assert.rejects(apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth), /requires Touch/);
    assert.deepEqual(records, before);
  }
  delete profile.applicationProfiles.chargerentMedia.checkout.touch;
  ({profile} = await save({profile, section: 'chargerentApp'}, clientAuth));
  await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  assert.deepEqual(records.get('kiosks/fr8012').pricing, kiosk.pricing);
});

test('terminal Pricing Touch survives an older app profile in both directions without requiring a kiosk override', async () => {
  for (const touch of [false, true]) {
    const {records, save, apply, saved} = harness();
    const kiosk = records.get('kiosks/fr8012');
    kiosk.pricing = {cardTerminal: 'stripe_m2', touch, stripeOfflinePayments: true, dailyprice: 9};
    const original = clone(kiosk.pricing);
    saved.applicationProfiles.chargerentMedia.checkout.touch = !touch;
    const {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
    await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
    assert.deepEqual(records.get('kiosks/fr8012').pricing, original);
  }
});

test('an older app no-touch draft cannot block a pricing-managed Touch station with barcode checkout', async () => {
  const {records, save, apply, saved} = harness();
  records.get('kiosks/fr8012').pricing = {cardTerminal: 'bbpos_wisepad3', touch: true, barcodeCheckout: true};
  saved.applicationProfiles.chargerentMedia.checkout.touch = false;
  const {profile} = await save({profile: saved, section: 'chargerentApp'}, clientAuth);
  await apply({profileId: 'client', expectedVersion: profile.version, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  assert.equal(records.get('kiosks/fr8012').pricing.touch, true);
});

test('scoped save rejects a stale version without changing the profile', async () => {
  const {records, save, saved} = harness();
  await assert.rejects(save({profile: {...saved, version: 2}, section: 'p68'}, adminAuth), {code: 'aborted'});
  assert.equal(records.get('uiProfiles/client').version, 3);
});

test('client and Apollo permissions are enforced on the server', async () => {
  const {save, saved} = harness();
  await assert.rejects(save({profile: {...saved, clientId: 'OTHER'}, section: 'p68'}, clientAuth), {code: 'permission-denied'});
  await assert.rejects(save({profile: saved, section: 'apollo'}, clientAuth), {code: 'permission-denied'});
});

test('Apollo screen drafts are validated and saved without writing to terminals', async () => {
  const {save, saved, records} = harness();
  const before = clone(records.get('kiosks/a1'));
  const screenFlow = {...emptyApolloScreenFlow(), entryScreenId: 'custom_1', screens: [createApolloScreen([])]};
  saved.terminalProfiles = {apollo: {translations: {}, screenFlow}};
  screenFlow.screens[0].buttons[0].next = 'paymentpage';
  await assert.rejects(save({profile: saved, section: 'apollo'}, adminAuth), {code: 'invalid-argument'});
  assert.equal(records.get('uiProfiles/client').version, 3);
  screenFlow.screens[0].buttons[0].next = '$continue';
  const {profile} = await save({profile: saved, section: 'apollo'}, adminAuth);
  assert.deepEqual(profile.terminalProfiles.apollo.screenFlow, screenFlow);
  assert.equal(profile.sectionVersions.apollo, 1);
  assert.deepEqual(records.get('kiosks/a1'), before);
  assert.deepEqual(profile.languages, saved.languages);
});

test('Apollo station-level overrides are rejected because the flow is client-wide', async () => {
  const {save, saved, records} = harness();
  await assert.rejects(save({profile: saved, section: 'apollo', stationid: 'A1'}, adminAuth), {code: 'invalid-argument'});
  assert.equal(records.get('uiProfiles/client').version, 3);
});

test('P68 station overrides reject all kiosk targets because the profile is client-wide', async () => {
  const {save, saved, records} = harness();
  for (const stationid of ['K2', 'K3', 'A1', 'MISSING']) {
    await assert.rejects(save({profile: saved, section: 'p68', stationid}, adminAuth), {code: 'invalid-argument'});
  }
  assert.equal(records.get('uiProfiles/client').version, 3);
});

test('a canonical identifier collision cannot replace another client profile', async () => {
  const {save, saved, records} = harness();
  records.set('uiProfiles/client', {...saved, clientId: 'OTHER'});
  await assert.rejects(save({profile: saved, section: 'p68'}, clientAuth), {code: 'permission-denied'});
  assert.equal(records.get('uiProfiles/client').clientId, 'OTHER');
});

test('P68 draft saving writes only the selected profile section, never a kiosk', async () => {
  const {save, saved, records} = harness();
  const kioskBefore = clone(records.get('kiosks/k1'));
  saved.languages.locales.en.terminals.PAYTERP68.start = 'Saved message';
  saved.ui.mode = 'wrong';
  const {profile} = await save({profile: saved, section: 'p68'}, clientAuth);
  assert.equal(profile.version, 4);
  assert.equal(profile.sectionVersions.p68, 1);
  assert.equal(profile.ui.mode, 'UI');
  assert.equal(profile.languages.locales.en.terminals.PAYTERP68.start, 'Saved message');
  assert.deepEqual(records.get('kiosks/k1'), kioskBefore);
});

test('mixed-client or mixed-terminal publication is rejected atomically', async () => {
  const {apply, records} = harness();
  const before = clone(records);
  for (const stationids of [['K1', 'K2'], ['K1', 'K3'], ['K1', 'A1'], ['K1', 'MISSING']]) {
    await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section: 'p68', stationids}, adminAuth), {code: 'failed-precondition'});
    assert.deepEqual(records, before);
  }
});

test('publication requires the reviewed version and keeps Apollo disabled server-side', async () => {
  const {apply} = harness();
  await assert.rejects(apply({profileId: 'client', expectedVersion: 2, section: 'p68', stationids: ['K1']}, adminAuth), {code: 'aborted'});
  await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section: 'apollo', stationids: ['A1']}, adminAuth), {code: 'failed-precondition'});
});

test('P68 publication preserves kiosk identity, hardware, installed UI and PINs', async () => {
  const {apply, records} = harness();
  const before = clone(records.get('kiosks/k1'));
  const result = await apply({profileId: 'client', expectedVersion: 3, section: 'p68', stationids: ['K1']}, adminAuth);
  assert.equal(result.updatedCount, 1);
  const after = records.get('kiosks/k1');
  for (const key of ['stationid', 'hardware', 'admin', 'info']) assert.deepEqual(after[key], before[key]);
  for (const key of ['mode', 'version', 'created']) assert.equal(after.ui[key], before.ui[key]);
  assert.equal(after.ui.profileSections.p68.profileId, 'client');
  assert.equal(result.kiosks[0].ui.profileSections.p68.profileId, 'client');
});

test('publishing one shared layout preserves each station brand and never copies a profile brand', async () => {
  const {apply, records} = harness();
  records.get('kiosks/k1').stationBrand = 'chargedrops';
  records.get('kiosks/u1').stationBrand = 'eventcharging';
  records.get('uiProfiles/client').stationBrand = 'chargerent';
  const result = await apply({profileId: 'client', expectedVersion: 3, section: 'kiosk', stationids: ['K1', 'U1']}, clientAuth);
  assert.equal(records.get('kiosks/k1').stationBrand, 'chargedrops');
  assert.equal(records.get('kiosks/u1').stationBrand, 'eventcharging');
  assert.deepEqual(result.kiosks.map((kiosk) => kiosk.stationBrand).sort(), ['chargedrops', 'eventcharging']);
});

test('Kiosk access publication targets only UI-mode kiosks', async () => {
  const {apply, records} = harness();
  records.get('uiProfiles/client').admin = {userpassword: '54321', adminpassword: '43521'};
  for (const stationid of ['K1', 'K3', 'A1']) {
    await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section: 'admin', stationids: [stationid]}, adminAuth), {code: 'failed-precondition'});
  }
  const result = await apply({profileId: 'client', expectedVersion: 3, section: 'admin', stationids: ['U1']}, adminAuth);
  assert.equal(result.updatedCount, 1);
  assert.equal(records.get('kiosks/u1').admin.userpassword, '54321');
  assert.equal(records.get('kiosks/u1').admin.adminpassword, '43521');
  assert.equal(records.get('kiosks/u1').ui.profileSections.admin.profileId, 'client');
});

test('profile discovery advertises only reciprocal integrated kiosk assignments visible to the client', async () => {
  const {records, list} = harness();
  records.set('phoneDevices/orphan', {stationId: 'K1', deviceKind: 'integrated_kiosk'});
  records.set('phoneKioskAssignments/K3', {stationId: 'K3', deviceId: 'missing'});
  records.set('phoneKioskAssignments/U1', {stationId: 'U1', deviceId: 'managed'});
  records.set('phoneDevices/managed', {stationId: 'U1', deviceKind: 'managed_phone'});
  records.set('phoneKioskAssignments/K2', {stationId: 'K2', deviceId: 'other'});
  records.set('phoneDevices/other', {stationId: 'K2', inventory: {deviceKind: 'media_kiosk'}});
  const before = clone(records);
  assert.deepEqual((await list(clientAuth)).capabilities.integratedKioskStationIds, ['FR8012']);
  assert.deepEqual((await list(adminAuth)).capabilities.integratedKioskStationIds, ['FR8012', 'K2']);
  assert.deepEqual(records, before, 'discovery is read-only');
});

test('screen and app publications reject each other’s station types before any writes', async () => {
  const {records, apply} = harness();
  const before = clone(records);
  for (const [section, stationids] of [['kiosk', ['K1', 'FR8012']], ['chargerentApp', ['FR8012', 'U1']], ['admin', ['U1', 'FR8012']]]) {
    await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section, stationids}, adminAuth), {code: 'failed-precondition'});
    assert.deepEqual(records, before);
  }
  const legacy = await apply({profileId: 'client', expectedVersion: 3, section: 'kiosk', stationids: ['K1', 'U1']}, clientAuth);
  assert.deepEqual(legacy.kiosks.map(kiosk => kiosk.stationid), ['K1', 'U1']);
  assert.deepEqual(records.get('kiosks/fr8012'), before.get('kiosks/fr8012'));
  const screenState = clone(records.get('kiosks/k1'));
  const app = await apply({profileId: 'client', expectedVersion: 3, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth);
  assert.deepEqual(app.kiosks.map(kiosk => kiosk.stationid), ['FR8012']);
  assert.deepEqual(records.get('kiosks/k1'), screenState);
});

test('a kiosk converted to the integrated app after discovery rejects a stale screen publication atomically', async () => {
  const {records, list, apply} = harness();
  assert.deepEqual((await list(clientAuth)).capabilities.integratedKioskStationIds, ['FR8012']);
  records.set('phoneKioskAssignments/U1', {stationId: 'U1', deviceId: 'new-app'});
  records.set('phoneDevices/new-app', {stationId: 'U1', deviceKind: 'integrated_kiosk'});
  const before = clone(records);
  await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section: 'kiosk', stationids: ['K1', 'U1']}, clientAuth), {code: 'failed-precondition'});
  assert.deepEqual(records, before);
});

test('stale, missing, wrong-kind and mismatched app bindings cannot publish', async () => {
  for (const mutate of [
    records => records.delete('phoneKioskAssignments/FR8012'),
    records => records.delete('phoneDevices/integrated-device'),
    records => {records.get('phoneDevices/integrated-device').stationId = 'U1';},
    records => {records.get('phoneDevices/integrated-device').deviceKind = 'managed_phone';},
    records => {Object.assign(records.get('phoneDevices/integrated-device'), {deviceKind: 'managed_phone', inventory: {deviceKind: 'media_kiosk'}});},
    records => {records.get('phoneKioskAssignments/FR8012').stationId = 'U1';},
  ]) {
    const {records, apply, list} = harness(); mutate(records); const before = clone(records);
    assert.deepEqual((await list(clientAuth)).capabilities.integratedKioskStationIds, []);
    await assert.rejects(apply({profileId: 'client', expectedVersion: 3, section: 'chargerentApp', stationids: ['FR8012']}, clientAuth), {code: 'failed-precondition'});
    assert.deepEqual(records, before);
  }
});
