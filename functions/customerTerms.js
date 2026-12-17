/* eslint-env node */
const {normalizeSupportClientId} = require('./supportClientId');
const DEFAULT_TERMS = Object.freeze(Object.fromEntries(Object.entries({en:'english',fr:'french',es:'spanish'})
    .map(([language,name]) => [language,`https://chargerentstations.com/terms/event-simple/terms-${name}-EVENT-SIMPLE.pdf`])));
function publishedTermsUrl(value) {
  if (typeof value !== 'string' || value.length > 1000 || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password ||
        url.origin === 'https://chargerentstations.com' && url.pathname === '/help/terms' ||
        url.pathname.endsWith('/customerHelpApi') && url.searchParams.get('operation') === 'terms') return null;
    return url.href;
  } catch { return null; }
}
async function resolveCustomerTerms({db,clientId='',stationId='',language='en'}) {
  const client = normalizeSupportClientId(clientId);
  if (client === null || !Object.hasOwn(DEFAULT_TERMS,language)) throw Object.assign(new Error('Invalid terms link.'),{status:400});
  const fallback = {url:DEFAULT_TERMS[language],source:'default'};
  if (!client) return fallback;
  let desired;
  if (stationId) {
    const stations = await db.collection('kiosks').where('stationid','==',stationId)
        .select('info.client','info.clientId','ui.profileSections.chargerentApp','clientAssignment.assignedAt').limit(2).get();
    if (stations.docs.length === 1) {
      const station = stations.docs[0].data();
      if (normalizeSupportClientId(station.info?.client || station.info?.clientId) === client) {
        desired = station.ui?.profileSections?.chargerentApp;
        if (station.clientAssignment?.assignedAt && (!desired?.releaseId || String(desired.appliedAt || '') < station.clientAssignment.assignedAt)) return fallback;
      }
    }
  }
  if (desired?.releaseId !== undefined) {
    if (typeof desired.releaseId !== 'string' || !/^[a-z0-9._-]{1,150}$/.test(desired.releaseId)) return fallback;
    const release = await db.collection('uiProfileAppReleases').doc(desired.releaseId).get(), data = release.data();
    if (!release.exists || data?.clientId !== client || data.profileId !== desired.profileId || Number(data.profileVersion) !== Number(desired.profileVersion)) return fallback;
    const url = publishedTermsUrl(data.value?.stripeUi?.links?.terms);
    return url ? {url,source:'client'} : fallback;
  }
  const profiles = await db.collection('uiProfiles').where('clientId','==',client)
      .select('publishedSections.chargerentApp.value.stripeUi.links.terms').limit(11).get();
  if (profiles.docs.length >= 11) return fallback;
  const selected = desired?.profileId ? profiles.docs.filter(doc => doc.id === desired.profileId) : profiles.docs;
  const urls = [...new Set(selected.map(doc => publishedTermsUrl(doc.data()?.publishedSections?.chargerentApp?.value?.stripeUi?.links?.terms)).filter(Boolean))];
  // A generic client QR cannot choose between conflicting published profiles.
  if (urls.length > 1) throw Object.assign(new Error('Choose a station to read its published terms.'),{status:409});
  return urls.length === 1 ? {url:urls[0],source:'client'} : fallback;
}
module.exports = {DEFAULT_TERMS, publishedTermsUrl, resolveCustomerTerms};
