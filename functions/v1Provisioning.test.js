const {test} = require('node:test');
const assert = require('node:assert/strict');
const {profileSnapshot, acknowledgementMatches} = require('./v1Provisioning');
const kiosk = {provisionid: 'id-test', info: {client: 'DISNEYPARIS', country: 'FR'}, hardware: {type: 'CK30'}, ui: {mode: 'UI', version: '43'}};
const profile = {id: 'disneyparis', clientId: 'DISNEYPARIS', version: 27, ui: {mode: 'MEDIA'}, languages: {schemaVersion: 2, defaultLocale: 'en', locales: {en: {screens: {start: {title: 'Start'}}}, fr: {screens: {start: {title: 'Commencer'}}}}}};
test('client snapshot includes languages, pins version and preserves kiosk mode', () => {
 const ui = profileSnapshot(profile, kiosk, 'fresh-attempt');
 assert.equal(ui.mode, 'UI'); assert.equal(ui.version, '43'); assert.deepEqual(ui.languages.locales, profile.languages.locales);
 assert.equal(ui.profileBootstrap.attemptId, 'fresh-attempt'); assert.equal(ui.profileVersion, 27);
 assert.equal(kiosk.info.country, 'FR'); assert.equal(profile.ui.mode, 'MEDIA');
});
test('missing client profile, invalid language schema and missing start locale fail before provisioning', () => {
 assert.throws(() => profileSnapshot({...profile, clientId: 'OTHER'}, kiosk));
 assert.throws(() => profileSnapshot({...profile, languages: {}}, kiosk));
 assert.throws(() => profileSnapshot({...profile, languages: {...profile.languages, defaultLocale: 'es'}}, kiosk));
});
test('Ready requires the current attempt, actual languages and initialized screen from the matching device', () => {
 const expected = profileSnapshot(profile, kiosk, 'fresh-attempt').profileBootstrap;
 const job = {attemptId: expected.attemptId, provisionid: kiosk.provisionid, stationid: 'FR1011', clientId: 'DISNEYPARIS', status: 'loading_profile', expected};
 const ack = {...expected, stationid: job.stationid, provisionid: job.provisionid, status: 'ready', languagesLoaded: true, screenInitialized: true};
 assert(acknowledgementMatches(job, ack, 'FR1011'));
 for (const patch of [{attemptId: 'old'}, {profileVersion: 26}, {profileHash: 'stale'}, {stationid: 'US0943'}, {clientId: 'OTHER'}, {provisionid: 'wrong'}, {languagesLoaded: false}, {screenInitialized: false}, {schemaVersion: 1}, {locales: ['en']}, {status: 'applied'}]) assert.equal(acknowledgementMatches(job, {...ack, ...patch}, 'FR1011'), false, JSON.stringify(patch));
 assert.equal(acknowledgementMatches(job, ack, 'OTHER'), false);
});
