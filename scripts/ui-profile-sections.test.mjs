import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSectionUiSnapshot, getChargerentAppProfile, getProfileDeviceTypes, getTerminalProfileCopy, isProfileSectionTarget, mergeProfileSection, readP68Locales, setTerminalProfileCopy, writeP68Locales} from '../functions/uiProfileSections.mjs';
import {createDefaultKioskUiProfile} from '../src/utils/kioskUiProfiles.js';
import {normalizeKioskData} from '../src/utils/helpers.js';
import {isProfileDeviceSectionAvailable, profileDeviceStatus, resolveProfileKiosks} from '../src/utils/profileDevices.js';
import {createProfilePreviewApi} from '../src/utils/profilePreview.js';

const profile = () => ({...createDefaultKioskUiProfile('CLIENT'), terminalProfiles: {apollo: {translations: {en: {startpage: {title: 'Welcome'}}}}}});
const kiosk = () => ({stationid: 'K1', hardware: {screen: '7in', gateway: 'PAYTERP68'}, ui: {
  mode: 'PAYTER', version: '43', created: 'installation-date', colors: {bcolor1: 'red'},
  languages: {en: {startpage: {startbutton: 'Existing kiosk'}, payter: {start: 'Existing P68'}}},
}, admin: {userpassword: '12345'}});

test('device types enforce Apollo, P68 and Kiosk access eligibility', () => {
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'APOLLO', screen: 'no screen'}}), ['apollo']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'APO', screen: 'no screen'}}), []);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'PAYTERAPOLLO', screen: 'no screen'}}), []);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'PAYTERP68', screen: 'NO'}, screen: {mode: 'picture'}}), ['p68']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'P68', screen: 'NO'}, screen: {mode: 'picture'}}), []);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'PAYTERP68', screen: '7in'}, screen: {mode: 'UI'}}), ['kiosk']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'PAYTERP68', screen: 'no screen'}, screen: {mode: 'ui'}}), []);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'PAYTERP68', screen: '7in'}, screen: {mode: 'picture'}, ui: {mode: 'UI'}}), ['kiosk', 'p68']);
  const [normalizedP68Ui] = normalizeKioskData([{stationid: 'P68-UI', hardware: {gateway: 'PAYTERP68', screen: 'no screen'}, screen: {mode: 'UI'}}]);
  assert.equal(normalizedP68Ui.screen.mode, 'UI');
  assert.deepEqual(getProfileDeviceTypes(normalizedP68Ui), []);
  assert.deepEqual(getProfileDeviceTypes(kiosk()), ['kiosk', 'p68']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {gateway: 'APOLLO', screen: 'E32in'}}), ['kiosk', 'apollo']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {screen: '49'}}), ['kiosk']);
  assert.deepEqual(getProfileDeviceTypes({profileCapabilities: {chargerentApp: true}}), ['chargerentApp']);
  assert.deepEqual(getProfileDeviceTypes({hardware: {}, ui: {mode: 'UI'}}), []);
  assert.equal(isProfileSectionTarget(kiosk(), 'apollo'), false);
  assert.equal(isProfileSectionTarget(kiosk(), 'admin'), false);
  assert.equal(isProfileSectionTarget({ui: {mode: 'UI'}}, 'admin'), true);
  assert.equal(isProfileSectionTarget({ui: {mode: 'ui'}}, 'admin'), true);
  assert.equal(isProfileSectionTarget({ui: {mode: 'media'}}, 'admin'), false);
  assert.equal(isProfileSectionTarget({}, 'admin'), false);
});

test('Chargerent app profile is client-wide and saves independently from kiosk and terminal UI', () => {
  const original = profile();
  const source = structuredClone(original);
  source.applicationProfiles.chargerentMedia.checkout.height = .41;
  source.applicationProfiles.chargerentMedia.stripeUi.theme.primary = '#123456';
  source.applicationProfiles.chargerentMedia.stripeUi.cardOpacityPercent = 65;
  source.ui.mode = 'wrong';
  source.languages.locales.en.screens.start.startButton = 'wrong';
  const result = mergeProfileSection(original, source, 'chargerentApp');
  assert.equal(getChargerentAppProfile(result).checkout.height, .41);
  assert.equal(getChargerentAppProfile(result).stripeUi.theme.primary, '#123456');
  assert.equal(getChargerentAppProfile(result).stripeUi.cardOpacityPercent, 65);
  assert.deepEqual(result.ui, original.ui);
  assert.deepEqual(result.languages, original.languages);
  assert.throws(() => mergeProfileSection(original, source, 'chargerentApp', 'FR8011'), /client-wide/);
  assert.throws(() => buildSectionUiSnapshot({profileCapabilities: {chargerentApp: true}}, result, 'chargerentApp', {}, 'now'), /integrated media service/);
});

test('Chargerent app editor is isolated to integrated kiosk client profiles', () => {
  const capabilities = {chargerentAppProfiles: 1};
  const integratedKiosk = {stationid: 'FR8011', profileCapabilities: {chargerentApp: true}};
  const legacyKiosk = {stationid: 'CA0014', hardware: {screen: '7in'}};
  const appProfile = profile();
  const legacyProfile = structuredClone(appProfile);
  delete legacyProfile.applicationProfiles;

  assert.equal(isProfileDeviceSectionAvailable('chargerentApp', capabilities, [integratedKiosk], appProfile), true);
  assert.equal(isProfileDeviceSectionAvailable('chargerentApp', capabilities, [], appProfile), false);
  assert.equal(isProfileDeviceSectionAvailable('chargerentApp', capabilities, [legacyKiosk], legacyProfile), false);
  assert.equal(isProfileDeviceSectionAvailable('chargerentApp', {}, [integratedKiosk], appProfile), false);
  assert.equal(isProfileDeviceSectionAvailable('kiosk', capabilities, [legacyKiosk], legacyProfile), true);
});

test('saving P68 text preserves touchscreen, Apollo, PINs and other overrides', () => {
  const original = profile();
  const originalJson = JSON.stringify(original);
  let source = structuredClone(original);
  source.languages.locales.en.terminals.PAYTERP68.start = 'New P68';
  source.ui.mode = 'wrong';
  source.languages.locales.en.screens.start.startButton = 'Wrong screen';
  source.admin.userpassword = '55555';
  source.terminalProfiles.apollo.translations.en.startpage.title = 'Wrong Apollo';
  const result = mergeProfileSection(original, source, 'p68');
  assert.equal(readP68Locales(result.languages).en.start, 'New P68');
  assert.deepEqual(result.ui, original.ui);
  assert.deepEqual(result.admin, original.admin);
  assert.deepEqual(result.terminalProfiles, original.terminalProfiles);
  assert.deepEqual(result.languages.locales.en.screens, original.languages.locales.en.screens);
  assert.equal(JSON.stringify(original), originalJson);
});

test('saving touchscreen copy preserves P68 text and terminal overrides', () => {
  const original = profile();
  const source = structuredClone(original);
  source.languages.locales.en.screens.start.startButton = 'New kiosk';
  source.languages.locales.en.terminals.PAYTERP68.start = 'Wrong P68';
  const result = mergeProfileSection(original, source, 'kiosk');
  assert.equal(result.languages.locales.en.screens.start.startButton, 'New kiosk');
  assert.deepEqual(readP68Locales(result.languages), readP68Locales(original.languages));
  assert.deepEqual(result.terminalProfiles, original.terminalProfiles);
});

test('Apollo flows are client-wide and kiosk overrides are rejected', () => {
  const original = profile();
  const custom = {translations: {en: {startpage: {title: 'K1 only'}}}};
  assert.throws(() => setTerminalProfileCopy(original, 'apollo', 'K1', custom), /client-wide/);
  assert.throws(() => mergeProfileSection(original, original, 'apollo', 'K1'), /client-wide/);
  const legacy = structuredClone(original);
  legacy.terminalProfiles.apollo.overrides = {K1: custom};
  const result = mergeProfileSection(legacy, original, 'apollo');
  assert.equal(result.terminalProfiles.apollo.overrides, undefined);
  assert.deepEqual(getTerminalProfileCopy(legacy, 'apollo', 'K1'), getTerminalProfileCopy(original, 'apollo'));
});

test('P68 profiles are client-wide and legacy kiosk overrides are removed', () => {
  const original = profile();
  const custom = getTerminalProfileCopy(original, 'p68');
  custom.locales.en.start = 'Custom K1';
  assert.throws(() => setTerminalProfileCopy(original, 'p68', 'K1', custom), /client-wide/);
  assert.throws(() => mergeProfileSection(original, original, 'p68', 'K1'), /client-wide/);
  const existing = structuredClone(original);
  existing.terminalProfiles.p68 = {overrides: {K1: custom}};
  const source = structuredClone(original);
  source.languages.locales.en.terminals.PAYTERP68.start = 'New default';
  const result = mergeProfileSection(existing, source, 'p68');
  assert.equal(result.terminalProfiles.p68.overrides, undefined);
  assert.equal(getTerminalProfileCopy(result, 'p68', 'K1').locales.en.start, 'New default');
  assert.equal(getTerminalProfileCopy(result, 'p68', 'K2').locales.en.start, 'New default');
});

test('P68 publication preserves installed UI and legacy language representation', () => {
  const target = kiosk();
  const original = structuredClone(target);
  const result = buildSectionUiSnapshot(target, profile(), 'p68', {mode: 'wrong', colors: {}}, 'now');
  assert.equal(result.mode, 'PAYTER');
  assert.equal(result.version, '43');
  assert.equal(result.created, 'installation-date');
  assert.deepEqual(result.colors, target.ui.colors);
  assert.deepEqual(result.languages.en.startpage, target.ui.languages.en.startpage);
  assert.equal(result.languages.en.payter.start, readP68Locales(profile().languages).en.start);
  assert.equal('locales' in result.languages, false);
  assert.equal(result.profileSections.p68.profileId, 'client');
  assert.deepEqual(target, original);
});

test('P68 publication ignores legacy kiosk overrides and uses the client profile', () => {
  const original = profile();
  const copy = getTerminalProfileCopy(original, 'p68');
  copy.locales.en.start = 'K1 custom';
  original.terminalProfiles.p68 = {overrides: {K1: copy}};
  const result = buildSectionUiSnapshot(kiosk(), original, 'p68', {}, 'now');
  assert.equal(result.languages.en.payter.start, readP68Locales(original.languages).en.start);
  assert.equal(result.profileSections.p68.source, 'client');
});

test('RFID opt-in survives saving the app profile, and legacy profiles stay off', async () => {
  const {normalizeChargerentAppProfile} = await import('../src/utils/chargerentAppProfile.js');
  const original = profile();
  assert.equal(getChargerentAppProfile(original).checkout.rfidEnabled, undefined);
  for (const rfidEnabled of [true, false]) {
    const source = profile();
    const checkout = source.applicationProfiles.chargerentMedia.checkout;
    checkout.rfidEnabled = rfidEnabled;
    const normalized = normalizeChargerentAppProfile(source.applicationProfiles.chargerentMedia);
    assert.equal(normalized.checkout.rfidEnabled, rfidEnabled);
    assert.equal(getChargerentAppProfile(mergeProfileSection(original, source, 'chargerentApp')).checkout.rfidEnabled, rfidEnabled);
  }
  const invalid = profile();
  invalid.applicationProfiles.chargerentMedia.checkout.rfidEnabled = 'true';
  assert.throws(() => mergeProfileSection(original, invalid, 'chargerentApp'));
});

test('touchscreen publication retains previously applied P68 text and section metadata', () => {
  const target = kiosk();
  target.ui.profileSections = {p68: {profileId: 'old', profileVersion: 7}};
  const snapshot = {mode: target.ui.mode, languages: profile().languages};
  const result = buildSectionUiSnapshot(target, profile(), 'kiosk', snapshot, 'now');
  assert.equal(result.languages.locales.en.terminals.PAYTERP68.start, 'Existing P68');
  assert.deepEqual(result.profileSections.p68, target.ui.profileSections.p68);
});

test('Apollo cannot be published through kiosk commands and incompatible hardware fails closed', () => {
  const apollo = {hardware: {gateway: 'APOLLO', screen: 'no screen'}};
  assert.throws(() => buildSectionUiSnapshot(apollo, profile(), 'apollo', {}, 'now'), /not enabled/);
  assert.throws(() => buildSectionUiSnapshot(apollo, profile(), 'p68', {}, 'now'), /does not support/);
  assert.throws(() => buildSectionUiSnapshot(apollo, profile(), 'kiosk', {}, 'now'), /does not support/);
});

test('Kiosk access publishing is limited to UI-mode kiosks', () => {
  const uiKiosk = kiosk();
  uiKiosk.ui.mode = 'UI';
  const result = buildSectionUiSnapshot(uiKiosk, profile(), 'admin', {}, 'now');
  assert.equal(result.mode, 'UI');
  assert.equal(result.profileSections.admin.profileId, 'client');
  assert.throws(() => buildSectionUiSnapshot(kiosk(), profile(), 'admin', {}, 'now'), /does not support/);
});

test('section validation rejects invalid text and unknown sections', () => {
  const source = profile();
  source.terminalProfiles.apollo.translations.en.startpage.title = {bad: {deeper: 'bad'}};
  assert.throws(() => mergeProfileSection(profile(), source, 'apollo'), /Invalid terminal/);
  assert.throws(() => mergeProfileSection(profile(), profile(), 'unknown'), /Unknown profile section/);
  source.languages.locales.en.terminals.PAYTERP68.start = 42;
  assert.throws(() => mergeProfileSection(profile(), source, 'p68'), /Invalid terminal text/);
});

test('P68 modern language updates preserve unrelated terminal and kiosk content', () => {
  const languages = profile().languages;
  languages.locales.en.terminals.OTHER = {message: 'keep'};
  const result = writeP68Locales(languages, readP68Locales(languages));
  assert.deepEqual(result, languages);
});

test('membership or publish acknowledgement alone is never confirmed device adoption', () => {
  const target = kiosk();
  assert.match(profileDeviceStatus(target, 'p68', profile()), /not published/);
  target.ui.profileSections = {p68: {profileId: 'client', profileVersion: 2}};
  assert.match(profileDeviceStatus(target, 'p68', profile()), /awaiting confirmation/);
  target.reportedUiProfile = {sections: {p68: {status: 'applied', profileId: 'client', profileVersion: 1}}};
  assert.match(profileDeviceStatus(target, 'p68', profile()), /awaiting confirmation/);
  target.reportedUiProfile.sections.p68.profileVersion = 2;
  assert.equal(profileDeviceStatus(target, 'p68', profile()), 'Confirmed loaded');
});

test('the local preview saves only the selected section and cannot publish', async () => {
  const request = createProfilePreviewApi();
  const {profiles} = await request('uiProfile_list', {});
  const source = profiles[1];
  source.languages.locales.en.terminals.PAYTERP68.start = 'Preview only';
  source.ui.mode = 'do not save';
  const saved = await request('uiProfile_upsert', {profile: source, section: 'p68'});
  assert.equal(saved.profile.ui.mode, 'UI');
  assert.equal(saved.profile.languages.locales.en.terminals.PAYTERP68.start, 'Preview only');
  await assert.rejects(request('uiProfile_apply', {}), /disabled/);
});


test('Chargerent app opacity rejects invalid saved values',()=>{
 for(const value of [-1,101,50.5,'92',null,true]){
  const source=profile();source.applicationProfiles.chargerentMedia.stripeUi.cardOpacityPercent=value;
  assert.throws(()=>mergeProfileSection(profile(),source,'chargerentApp'),/Card opacity/);
 }
});

test('client app save preserves rate variants without changing other profile sections',()=>{
  const original=profile(),source=structuredClone(original);
  const variants={EVENT_SIMPLE:{noTouch:{en:{touchBorrowTitle:'Event desk'}}},PURCHASE_SIMPLE_DAILY:{touch:{fr:{rent:'Emprunter ici'}}}};
  source.applicationProfiles.chargerentMedia.stripeUi.rentReturn=variants;
  const saved=mergeProfileSection(original,source,'chargerentApp');
  assert.deepEqual(saved.applicationProfiles.chargerentMedia.stripeUi.rentReturn,variants);
  assert.deepEqual(saved.languages,original.languages);
  for(const invalid of [null,[],{UNKNOWN:{}},{EVENT_SIMPLE:{touch:{en:{amountCents:100}}}},{EVENT_SIMPLE:{noTouch:{en:{rent:42}}}}]){
    source.applicationProfiles.chargerentMedia.stripeUi.rentReturn=invalid;
    assert.throws(()=>mergeProfileSection(original,source,'chargerentApp'),/Rent \/ Return/);
  }
});

test('app interaction preserves legacy station settings unless an explicit boolean is saved', async () => {
  const {defaultChargerentAppProfile, normalizeChargerentAppProfile, chargerentAppProfileForService} = await import('../src/utils/chargerentAppProfile.js');
  const value = defaultChargerentAppProfile();
  assert.equal(Object.hasOwn(normalizeChargerentAppProfile(value).checkout, 'touch'), false);
  for (const touch of [true, false]) {
    value.checkout.touch = touch;
    assert.equal(normalizeChargerentAppProfile(value).checkout.touch, touch);
    assert.throws(() => chargerentAppProfileForService(value, null, {receiptPages: 1}), /updated app profile service/);
    assert.equal(chargerentAppProfileForService(value, null, {receiptPages: 1, chargerentAppKioskPublishing: 1}).checkout.touch, touch);
  }
  for (const touch of ['false', 0, null]) {
    value.checkout.touch = touch;
    assert.throws(() => normalizeChargerentAppProfile(value), /Touch or No touch/);
    const original = profile(), source = structuredClone(original);
    source.applicationProfiles.chargerentMedia.checkout.touch = touch;
    assert.throws(() => mergeProfileSection(original, source, 'chargerentApp'));
  }
});

test('client app saves accept 10% to 50% and reopen the exact saved height', async()=>{
  const {defaultChargerentAppProfile,normalizeChargerentAppProfile,readChargerentAppProfile}=await import('../src/utils/chargerentAppProfile.js');
  for(const height of [.10,.149,.15,.16,.20,.50]){
    const original=profile(), source=structuredClone(original);
    source.applicationProfiles.chargerentMedia.checkout.height=height;
    assert.equal(getChargerentAppProfile(mergeProfileSection(original,source,'chargerentApp')).checkout.height,height);
    assert.equal(normalizeChargerentAppProfile({...defaultChargerentAppProfile(),checkout:{enabled:true,height}}).checkout.height,height);
  }
  for(const height of [.099,.501]){
    const original=profile(), source=structuredClone(original);
    source.applicationProfiles.chargerentMedia.checkout.height=height;
    assert.throws(()=>mergeProfileSection(original,source,'chargerentApp'),/10% to 50%/);
    assert.throws(()=>normalizeChargerentAppProfile({...defaultChargerentAppProfile(),checkout:{enabled:true,height}}),/10% to 50%/);
  }
  const legacy=profile();legacy.applicationProfiles.chargerentMedia.checkout.height=.10;
  assert.equal(readChargerentAppProfile(legacy).checkout.height,.10);
  assert.equal(legacy.applicationProfiles.chargerentMedia.checkout.height,.10);
});

test('V2 screen software and the integrated app have separate profile targets', () => {
  const legacy = {stationid: 'US8011', hardware: {type: 'CK48', screen: '32in'}, ui: {mode: 'UI'}};
  const app = {...structuredClone(legacy), stationid: 'US8012', profileCapabilities: {chargerentApp: true}};
  assert.deepEqual(getProfileDeviceTypes(legacy), ['kiosk']);
  assert.deepEqual(getProfileDeviceTypes(app), ['chargerentApp']);
  for (const target of ['kiosk', 'admin']) {
    assert.equal(isProfileSectionTarget(legacy, target), true);
    assert.equal(isProfileSectionTarget(app, target), false);
    assert.throws(() => buildSectionUiSnapshot(app, profile(), target, {}, 'now'), /does not support/);
  }
  assert.equal(isProfileSectionTarget(legacy, 'chargerentApp'), false);
  assert.equal(isProfileSectionTarget(app, 'chargerentApp'), true);
  assert.deepEqual(getProfileDeviceTypes({...app, hardware: {gateway: 'PAYTERP68', screen: '32in'}}), ['chargerentApp', 'p68'], 'a separate payment terminal retains its own editor');
});

test('only assigned station types expose tabs, including clients with saved drafts but no stations', () => {
  const legacy = {stationid: 'US8011', hardware: {type: 'CK48', screen: '32in'}};
  const app = {stationid: 'US8012', hardware: {screen: '32in'}, profileCapabilities: {chargerentApp: true}};
  const capabilities = {chargerentAppProfiles: 1}, saved = profile();
  for (const [stations, expected] of [[[legacy], [true, false]], [[app], [false, true]], [[legacy, app], [true, true]], [[], [false, false]], [[{hardware: {screen: 'no screen'}}], [false, false]]]) {
    assert.deepEqual(['kiosk', 'chargerentApp'].map(section => isProfileDeviceSectionAvailable(section, capabilities, stations, saved)), expected);
  }
});

test('the current assignment index replaces stale flags without changing station records', () => {
  const kiosks = [{stationid: 'US8011', hardware: {screen: '32in'}, profileCapabilities: {chargerentApp: true}}, {stationid: 'US8012', hardware: {screen: '32in'}}];
  const before = structuredClone(kiosks);
  const result = resolveProfileKiosks(kiosks, {integratedKioskStationIds: ['us8012']});
  assert.deepEqual(result.map(getProfileDeviceTypes), [['kiosk'], ['chargerentApp']]);
  assert.deepEqual(resolveProfileKiosks(kiosks, {integratedKioskStationIds: []}).map(getProfileDeviceTypes), [['kiosk'], ['kiosk']]);
  assert.deepEqual(kiosks, before);
  assert.equal(resolveProfileKiosks(kiosks, {}), kiosks, 'older responses retain explicit supplied capability data');
});
