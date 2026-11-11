/* eslint-env node */
const {createHash} = require('node:crypto');
const {createLibraryItemBarcodes} = require('./libraryItemBarcodes');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const selected = config => config.kind === 'library_sierra' && config.selected !== false;
const SIP_FIELDS = ['host', 'port', 'tls', 'serverName', 'institutionId', 'location', 'loginUserId', 'credentialsSecret', 'caSecret'];
const connection = config => ({enabled: config.enabled === true, endpoint: config.endpoint || '', audience: config.audience || '',
  mode: config.mode === 'mock' ? 'mock' : 'live', stationIds: config.stationIds || [],
  sip2: Object.fromEntries(SIP_FIELDS.filter(key => config.sip2?.[key] !== undefined).map(key => [key, config.sip2[key]]))});
const configVersion = config => hash([config.kind || '', config.selected !== false, connection(config)]);
const poolVersion = pool => hash([pool.enabled === true, pool.stationIds || []]);
const routing = config => [config.endpoint || '', config.audience || '', config.mode || 'live',
  config.sip2?.host || '', config.sip2?.port || null, config.sip2?.institutionId || '', config.sip2?.loginUserId || '', config.sip2?.credentialsSecret || ''];

function createLibrarySierraSettings({db, HttpsError, canManage, now = Date.now}) {
  const fail = (code, message) => {throw new HttpsError(code, message);};
  const items = createLibraryItemBarcodes({db, now});
  const text = (value, label, max = 200) => {
    if (typeof value !== 'string' || value.length > max || [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 || character === '|')) fail('invalid-argument', `${label} is invalid.`);
    return value.trim();
  };
  const httpsUrl = (value, label) => {
    const raw = text(value, label, 1000);
    if (!raw) return '';
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /(^|\.)(localhost|internal)$/i.test(url.hostname)) throw new Error();
      return raw;
    } catch (_) {fail('invalid-argument', `${label} must be an HTTPS URL without credentials, query parameters or fragments.`);}
  };
  const secret = (value, label) => {
    const result = text(value, label, 300);
    if (result && !/^projects\/[a-zA-Z0-9_-]+\/secrets\/[a-zA-Z0-9_-]+\/versions\/([0-9]+|latest)$/.test(result))
      fail('invalid-argument', `${label} must be a Secret Manager version reference.`);
    return result;
  };
  function normalize(input) {
    if (!input || typeof input.enabled !== 'boolean' || !['live', 'mock'].includes(input.mode)) fail('invalid-argument', 'Choose the connector state and environment.');
    const sip = input.sip2 || {};
    const host = text(sip.host || '', 'Sierra host', 253);
    if (host && !/^[a-zA-Z0-9.-]+$/.test(host)) fail('invalid-argument', 'Enter a Sierra hostname or IPv4 address without a scheme or port.');
    const port = sip.port === '' || sip.port == null ? null : Number(sip.port);
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) fail('invalid-argument', 'Sierra port must be between 1 and 65535.');
    if (sip.tls !== undefined && typeof sip.tls !== 'boolean') fail('invalid-argument', 'Choose the TLS setting.');
    const next = {enabled: input.enabled, mode: input.mode, endpoint: httpsUrl(input.endpoint || '', 'Connector endpoint'),
      audience: httpsUrl(input.audience || '', 'Connector audience'), stationIds: input.stationIds,
      sip2: {host, port, tls: sip.tls !== false, serverName: text(sip.serverName || '', 'TLS server name', 253),
        institutionId: text(sip.institutionId || '', 'Institution ID', 100), location: text(sip.location || '', 'Current location', 100),
        loginUserId: text(sip.loginUserId || '', 'SIP2 login', 100), credentialsSecret: secret(sip.credentialsSecret || '', 'Login secret'),
        caSecret: secret(sip.caSecret || '', 'CA certificate secret')}};
    if (next.enabled && !next.endpoint) fail('invalid-argument', 'Add the authenticated connector endpoint before enabling it.');
    if (next.enabled && next.mode === 'live' && (!host || !port || !next.sip2.institutionId || !next.sip2.loginUserId || !next.sip2.credentialsSecret))
      fail('invalid-argument', 'Complete the Sierra host, port, institution, login and login secret before enabling live checkout.');
    return next;
  }
  async function execute(data, auth) {
    const clientId = String(data.clientId || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,100}$/.test(clientId)) fail('invalid-argument', 'Choose a valid library client.');
    if (!canManage(auth, clientId)) fail('permission-denied', 'Not allowed to manage this client’s library integration.');
    const actorId = auth.uid || auth.profile?.username || '';
    const admin = auth.isAdmin === true || auth.profile?.username === 'chargerent';
    const action = data.action || 'read';
    if (!['read', 'select', 'save', 'import', 'pool'].includes(action)) fail('invalid-argument', 'Unknown library settings action.');
    if (['select', 'save', 'pool'].includes(action) && !admin) fail('permission-denied', 'An administrator must configure the connection and station access.');
    if (action === 'import') {
      if (!['test', 'ready'].includes(data.catalogState)) fail('invalid-argument', 'Choose the catalog status for these barcodes.');
      const config = (await db.collection('clientBarcodeIntegrations').doc(clientId).get()).data() || {};
      if (!selected(config)) fail('failed-precondition', 'Select Sierra SIP2 integration before importing barcodes.');
      try {await items.importPool({clientId, barcodes: data.barcodes, catalogState: data.catalogState, actorId});}
      catch (error) {
        if (error.status === 400 || error.status === 409) fail(error.status === 400 ? 'invalid-argument' : 'failed-precondition', error.message);
        throw error;
      }
    }
    return db.runTransaction(async tx => {
      const ref = db.collection('clientBarcodeIntegrations').doc(clientId), poolRef = db.collection('libraryBarcodePools').doc(clientId);
      let config = (await tx.get(ref)).data() || {}, pool = (await tx.get(poolRef)).data() || {};
      const stations = [...(await tx.get(db.collection('kiosks').where('info.client', '==', clientId))).docs,
        ...(await tx.get(db.collection('kiosks').where('info.clientId', '==', clientId))).docs];
      const stationIds = [...new Set(stations.filter(doc => String(doc.data().info?.client || doc.data().info?.clientId || '').trim().toUpperCase() === clientId)
        .map(doc => doc.data().stationid).filter(Boolean))].sort();
      const checkStations = ids => {
        if (!Array.isArray(ids) || ids.length > 2000 || new Set(ids).size !== ids.length || ids.some(id => !stationIds.includes(id)))
          fail('invalid-argument', 'Choose stations currently assigned to this client.');
        return [...ids].sort();
      };
      const at = new Date(now()).toISOString();
      if (action === 'select' || action === 'save') {
        if (data.expectedVersion !== configVersion(config)) fail('aborted', 'Library settings changed. Reload before saving; your draft has been kept.');
        if (config.kind && config.kind !== 'library_sierra') fail('failed-precondition', 'This client already uses another barcode connector.');
        if (action === 'select') {
          if (typeof data.selected !== 'boolean') fail('invalid-argument', 'Choose whether to add Sierra SIP2 integration.');
          config = {...config, clientId, kind: 'library_sierra', selected: data.selected, updatedAt: at, updatedBy: actorId};
        } else {
          if (!selected(config)) fail('failed-precondition', 'Select Sierra SIP2 integration first.');
          const next = normalize(data.settings);
          next.stationIds = checkStations(next.stationIds);
          if (next.enabled && !next.stationIds.length) fail('invalid-argument', 'Choose at least one station before enabling the connector.');
          // Preserve callback routing for loans already created by this connector.
          if ((config.endpoint || config.mode || config.sip2?.host) && hash(routing(next)) !== hash(routing(config))) {
            const requests = await tx.get(db.collection('barcodeCheckoutRequests').where('binding.clientId', '==', clientId).limit(501));
            const jobs = await tx.get(db.collection('barcodeCheckoutOutbox').where('clientId', '==', clientId).limit(1001));
            const closed = new Set(jobs.docs.filter(doc => {
              const job = doc.data();
              return job.state === 'completed' && (job.event?.operation === 'return' || job.event?.operation === 'outcome' && job.event.outcome === 'failed');
            }).map(doc => doc.data().authorizationId));
            if (requests.docs.length > 500 || jobs.docs.length > 1000 || jobs.docs.some(doc => doc.data().state === 'pending') ||
                requests.docs.some(doc => doc.data().state !== 'declined' && !closed.has(doc.id)))
              fail('failed-precondition', 'Reconcile outstanding loans and return deliveries before changing the connector routing, Sierra server or login. A large history requires an operator-managed connector migration.');
          }
          config = {...config, ...next, clientId, updatedAt: at, updatedBy: actorId};
        }
        tx.set(ref, config);
      }
      if (action === 'pool') {
        if (!selected(config)) fail('failed-precondition', 'Select Sierra SIP2 integration first.');
        if (data.expectedPoolVersion !== poolVersion(pool)) fail('aborted', 'Barcode allocation settings changed. Reload before saving.');
        if (typeof data.enabled !== 'boolean') fail('invalid-argument', 'Choose the allocation state.');
        const ids = checkStations(data.stationIds);
        if (data.enabled && !ids.length) fail('invalid-argument', 'Choose at least one station for barcode allocation.');
        if (Object.keys(pool).length && (!Array.isArray(pool.availableBarcodes) || !Number.isSafeInteger(pool.assignedCount) || pool.assignedCount < 0 ||
            pool.importedCount !== pool.availableBarcodes.length + pool.assignedCount)) fail('failed-precondition', 'The existing barcode pool needs review before changing allocation.');
        pool = {...pool, clientId, enabled: data.enabled, stationIds: ids, availableBarcodes: pool.availableBarcodes || [],
          importedCount: pool.importedCount || 0, assignedCount: pool.assignedCount || 0, updatedAt: at, updatedBy: actorId};
        tx.set(poolRef, pool);
      }
      return {clientId, selected: selected(config), version: configVersion(config), settings: connection(config), canConfigure: admin, stationIds,
        pool: {version: poolVersion(pool), enabled: pool.enabled === true, stationIds: pool.stationIds || [],
          availableCount: pool.availableBarcodes?.length || 0, assignedCount: pool.assignedCount || 0, importedCount: pool.importedCount || 0}};
    });
  }
  return {execute};
}
module.exports = {createLibrarySierraSettings};
