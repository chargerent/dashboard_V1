'use strict';
const {createHash, randomUUID} = require('node:crypto');
const clone = value => JSON.parse(JSON.stringify(value));
const V2 = new Set(['CT3', 'CT4', 'CT8', 'CT12', 'CK24', 'CK48']);
function isV1(kiosk) {
  return !V2.has(String(kiosk?.hardware?.type || '').toUpperCase()) && kiosk?.hardware?.checkoutExecution !== 'local' && !String(kiosk?.hardware?.type || '').toUpperCase().includes('AI');
}
function validateLanguages(languages) {
  if (languages?.schemaVersion !== 2 || !languages.locales || typeof languages.locales !== 'object') throw Error('Client screen profile requires schema-v2 language data');
  const locales = Object.keys(languages.locales);
  const defaultLocale = String(languages.defaultLocale || 'en');
  if (!locales.length || !languages.locales[defaultLocale]?.screens?.start) throw Error('Client screen profile is missing its default start-screen language');
  for (const code of locales) if (!languages.locales[code]?.screens?.start) throw Error(`Client screen profile is missing the ${code} start-screen language`);
  return {locales, defaultLocale};
}
function profileSnapshot(profile, kiosk, attemptId = randomUUID()) {
  if (!isV1(kiosk)) throw Error('Automatic V1 screen setup is only available for V1 kiosks');
  const clientId = String(kiosk.info?.client || '').trim().toUpperCase();
  if (!clientId || String(profile?.clientId || '').trim().toUpperCase() !== clientId) throw Error('Client screen profile does not match the selected client');
  if (!profile.id || !Number.isInteger(Number(profile.version)) || Number(profile.version) < 1) throw Error('Client screen profile has no valid version');
  const languages = clone(profile.languages || {});
  const {locales, defaultLocale} = validateLanguages(languages);
  const ui = clone(profile.ui || {}), colors = ui.colors || {}, theme = ui.theme || {};
  const primary = theme.primary || colors.bcolor1 || '#078B8C', secondary = theme.secondary || colors.bcolor2 || '#131E3A';
  Object.assign(ui, {profileId: profile.id, profileName: String(profile.name || ''), profileVersion: Number(profile.version),
    colors: {...colors, bcolor1: primary, bcolor2: secondary}, theme: {...theme, primary, secondary}, languages: {...languages, active: ui.languages?.active !== false}});
  for (const key of ['mode', 'version', 'created']) if (kiosk.ui?.[key] !== undefined) ui[key] = clone(kiosk.ui[key]);
  const profileHash = createHash('sha256').update(JSON.stringify({profileId: ui.profileId, profileVersion: ui.profileVersion, languages: ui.languages, ui})).digest('hex');
  ui.profileBootstrap = {attemptId, clientId, profileId: ui.profileId, profileVersion: ui.profileVersion, profileHash, schemaVersion: 2, locales, defaultLocale};
  return ui;
}
function acknowledgementMatches(job, ack, topicStation) {
  const expected = job.expected || {};
  return job.status !== 'ready' && String(topicStation) === job.stationid && ack?.stationid === job.stationid &&
    ack.provisionid === job.provisionid && ack.attemptId === job.attemptId && ack.clientId === job.clientId &&
    ack.profileId === expected.profileId && Number(ack.profileVersion) === expected.profileVersion && ack.profileHash === expected.profileHash &&
    ack.status === 'ready' && ack.languagesLoaded === true && ack.screenInitialized === true && ack.schemaVersion === 2 &&
    ack.defaultLocale === expected.defaultLocale && Array.isArray(ack.locales) && expected.locales.every(code => ack.locales.includes(code));
}
function publicJob(job) {
  return {attemptId: job.attemptId, provisionid: job.provisionid, stationid: job.stationid || '', status: job.status,
    message: job.message || '', expected: job.expected, acknowledgedAt: job.acknowledgedAt || null, error: job.error || null};
}
module.exports = {isV1, validateLanguages, profileSnapshot, acknowledgementMatches, publicJob};
