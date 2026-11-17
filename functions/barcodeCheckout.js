/* eslint-env node */
const crypto = require('node:crypto');
const {KioskTerminalError} = require('./kioskTerminal');
const {createLibraryItemBarcodes} = require('./libraryItemBarcodes');
const fail = (status, code, message) => { throw new KioskTerminalError(status, code, message); };
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identity = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,120}$/.test(value)) fail(400, 'barcode-identity', 'Invalid barcode request identity.');
  return value;
};
const clientId = kiosk => {
  const value = String(kiosk.info?.client || kiosk.info?.clientId || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,100}$/.test(value)) fail(409, 'barcode-client', 'Assign this station to a client before enabling barcode checkout.');
  return value;
};
function endpoint(config) {
  try {
    const url = new URL(config.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /(^|\.)(localhost|internal)$/i.test(url.hostname)) throw new Error();
    return url.toString();
  } catch (_) { fail(503, 'barcode-integration', 'Barcode checkout is awaiting the client server integration.'); }
}
function isLibrarySweepReturn(rental) {
  if (rental?.billingOwner !== 'local_station_v1' || rental.barcodeProvider !== 'library_sierra' ||
    !rental.barcodeAuthorizationId || rental.status !== 'returned' || rental.returnType !== 'sweep-return' ||
    rental.autoClose !== true || rental.returnTimeEstimated !== true ||
    !rental.returnStationid || !rental.returnModuleid || !rental.returnSlotid ||
    !(Date.parse(rental.returnTime) >= Date.parse(rental.rentalTime))) return false;
  return Array.isArray(rental.processLog) && rental.processLog.some(entry =>
    entry?.reason === 'heartbeat_return_detected_no_act' && entry.status === 'success' &&
    entry.chargerid === rental.chargerid && entry.stationid === rental.returnStationid &&
    entry.moduleid === rental.returnModuleid && entry.slotid === rental.returnSlotid &&
    entry.timestamp === rental.returnTime);
}
/** Each client connector implements this contract; Sierra credentials never reach a station. */
async function invokeConnector(config, body) {
  const url = endpoint(config);
  const {GoogleAuth} = require('google-auth-library');
  const auth = await new GoogleAuth().getIdTokenClient(config.audience || new URL(url).origin);
  const result = await auth.request({url, method: 'POST', data: body, timeout: 20000,
    retry: false, maxRedirects: 0, maxContentLength: 32768});
  return result.data;
}
function createBarcodeCheckout({db, now = Date.now, invoke = invokeConnector}) {
  const libraryItems = createLibraryItemBarcodes({db, now});
  const requests = db.collection('barcodeCheckoutRequests');
  const outbox = db.collection('barcodeCheckoutOutbox');
  const locks = db.collection('barcodeCheckoutStationLocks');
  const requestRef = (installation, transactionId) => requests.doc(hash([installation.id, transactionId]));
  async function policy(kiosk) {
    const client = clientId(kiosk);
    const config = (await db.collection('clientBarcodeIntegrations').doc(client).get()).data() || {};
    const ready = config.enabled === true && config.selected !== false && ['library_sierra', 'webhook'].includes(config.kind) &&
      (!config.stationIds || config.stationIds.includes(kiosk.stationid)) && (() => { try { endpoint(config); return true; } catch (_) { return false; } })();
    return {clientId: client, config, ready, title: config.kind === 'library_sierra' ? 'Library card' : 'Barcode',
      prompt: config.kind === 'library_sierra' ? 'Scan your library card. The library must approve this charger loan before it is released.' : 'Scan your barcode to request a charger. Please wait for server approval.'};
  }
  function enabled(kiosk) {
    if (kiosk.pricing?.barcodeCheckout !== true || kiosk.enabled === false || kiosk.disabled === true || kiosk.active === false)
      fail(409, 'barcode-disabled', 'Barcode checkout is not enabled at this station.');
  }
  async function authorize(installation, kiosk, input) {
    enabled(kiosk);
    const transactionId = identity(input.transactionId), pricingVersion = identity(input.pricingVersion);
    const barcode = input.barcode;
    if (typeof barcode !== 'string' || barcode.length < 1 || barcode.length > 256 || /[^\x20-\x7e]/.test(barcode))
      fail(400, 'barcode-format', 'Scan a complete barcode.');
    const snapshot = (await db.collection('localStationPricing').doc(pricingVersion).get()).data();
    if (snapshot?.installationId !== installation.id || snapshot.pricing?.barcodeApprovalRequired !== true)
      fail(409, 'barcode-pricing', 'Refresh the barcode checkout offer.');
    const hardware = kiosk.hardware || {};
    if (!Number.isInteger(input.board) || input.board < 1 || input.board > hardware.boardCount ||
      !Number.isInteger(input.slot) || input.slot < 1 || input.slot > hardware.slotsPerBoard ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(input.chargerId || '')) fail(400, 'barcode-reservation', 'Reserve a valid charger before requesting approval.');
    const selected = await policy(kiosk);
    if (!selected.ready) fail(503, 'barcode-integration', 'Barcode checkout is awaiting the client server integration.');
    const ref = requestRef(installation, transactionId);
    const lockRef = locks.doc(installation.id);
    const binding = {transactionId, installationId: installation.id, stationId: installation.stationId,
      provisionId: installation.provisionId, clientId: selected.clientId, pricingVersion,
      board: input.board, slot: input.slot, chargerId: input.chargerId};
    const fingerprint = hash({binding, barcode}); // Raw patron/badge codes are never stored or logged.
    const lease = crypto.randomUUID();
    const started = await db.runTransaction(async tx => {
      const old = (await tx.get(ref)).data();
      const lock = (await tx.get(lockRef)).data();
      if (old) { if (old.fingerprint !== fingerprint) fail(409, 'barcode-reused', 'This transaction belongs to a different scan or charger.'); return {previous: old}; }
      if (lock?.requestId) fail(409, 'barcode-outstanding', 'The previous barcode request needs confirmation. Please ask staff for help.');
      const currentConfig = (await tx.get(db.collection('clientBarcodeIntegrations').doc(selected.clientId))).data() || {};
      if (hash(currentConfig) !== hash(selected.config)) fail(409, 'barcode-config-changed', 'Barcode integration settings changed. Refresh the checkout offer.');
      const itemBarcode = selected.config.kind === 'library_sierra' ? await libraryItems.requireAssignment(tx, selected.clientId, input.chargerId,
        {allowTest: selected.config.mode === 'mock'}) : null;
      const frozenBinding = {...binding, ...(itemBarcode ? {itemBarcode} : {})};
      tx.set(lockRef, {requestId: ref.id});
      tx.create(ref, {binding: frozenBinding, fingerprint, lease, state: 'processing', provider: selected.config.kind,
        providerMode: selected.config.mode === 'mock' ? 'mock' : 'live',
        requestedAt: new Date(now()).toISOString()});
      return {binding: frozenBinding};
    });
    if (started.previous) return present(started.previous, ref.id);
    let result;
    try {
      result = await invoke(selected.config, {schemaVersion: 1, operation: 'authorize', requestId: ref.id,
        ...started.binding, barcode});
      if (!result || result.requestId !== ref.id || !['approved', 'declined'].includes(result.decision) ||
        result.decision === 'approved' && (typeof result.authorizationId !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(result.authorizationId))) throw new Error('Invalid connector response');
    } catch (_) {
      await db.runTransaction(async tx => { const current = (await tx.get(ref)).data();
        if (current.lease === lease) tx.set(ref, {...current, state: 'uncertain'}); });
      fail(503, 'barcode-uncertain', 'Approval could not be confirmed. No charger was released. Please ask staff to check the request.');
    }
    const approved = result.decision === 'approved';
    const stored = await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (current.lease !== lease) fail(409, 'barcode-request', 'This request needs review.');
      const next = {...current, state: approved ? 'approved' : 'declined', decidedAt: new Date(now()).toISOString(),
        ...(approved ? {providerAuthorizationId: result.authorizationId, expiresAt: now() + 30000} : {})};
      if (!approved) tx.delete(lockRef);
      tx.set(ref, next); return next;
    });
    return present(stored, ref.id);
  }
  function present(request, authorizationId) {
    if (request.state === 'declined') return request.provider === 'library_sierra'
      ? {decision: 'declined', reason: 'library_ineligible', message: 'Client is not eligible. Please speak to a librarian.'}
      : {decision: 'declined', message: 'This barcode was not approved. Please ask staff for help.'};
    if (request.state !== 'approved') fail(503, 'barcode-pending', 'This approval needs server review. No charger will be released.');
    if (request.expiresAt <= now()) fail(409, 'barcode-expired', 'This approval expired. Ask staff to check the loan before trying again.');
    return {decision: 'approved', command: {action: 'vend', authorizationId, ...request.binding, expiresAt: request.expiresAt}};
  }
  async function prepareOutcome(tx, installation, event, pricing) {
    if (!pricing?.barcodeApprovalRequired) return {apply: () => {}, rentalFields: {}};
    const ref = requestRef(installation, event.transactionId), request = (await tx.get(ref)).data();
    if (request && (request.binding.pricingVersion !== event.pricingVersion || request.binding.chargerId !== event.chargerId ||
      request.binding.board !== event.board || request.binding.slot !== event.slot)) fail(409, 'barcode-mismatch', 'The barcode approval belongs to another charger.');
    if (event.type === 'rental' && (!request || request.state !== 'approved' || event.barcodeAuthorizationId !== ref.id))
      fail(403, 'barcode-approval', 'A matching server approval is required for this rental.');
    return {rentalFields: request?.provider === 'library_sierra' && request.binding.itemBarcode ? {
      barcodeProvider: 'library_sierra', libraryItemBarcode: request.binding.itemBarcode,
      barcodeMode: request.providerMode || 'live',
    } : {}, apply: () => {
      if (!request) return;
      tx.set(ref, {...request, outcome: event.type, outcomeAt: event.occurredAt});
      enqueue(tx, ref.id, request.binding.clientId, {installationId: installation.id, eventId: event.eventId, operation: 'outcome',
        transactionId: event.transactionId, stationId: event.stationId, chargerId: event.chargerId,
        ...(request.binding.itemBarcode ? {itemBarcode: request.binding.itemBarcode} : {}),
        outcome: event.type, occurredAt: event.occurredAt, dispatchStartedAt: event.dispatchStartedAt || null,
        attempts: event.attempts || [], providerAuthorizationId: request.providerAuthorizationId || null});
    }};
  }
  function enqueue(tx, authorizationId, client, event) {
    const eventKey = hash([authorizationId, event.eventId]);
    tx.set(outbox.doc(eventKey), {authorizationId, clientId: client, event, state: 'pending', dueAt: new Date(now())});
  }
  function returned(tx, rental, event) {
    if (!rental.barcodeAuthorizationId) return;
    enqueue(tx, rental.barcodeAuthorizationId, rental.barcodeClientId, {eventId: event.eventId, operation: 'return',
      transactionId: rental.localTransactionId, chargerId: event.chargerId, stationId: event.stationId, occurredAt: event.occurredAt});
  }
  async function queueLibrarySweepReturn(rentalId) {
    return db.runTransaction(async tx => {
      const rental = (await tx.get(db.collection('rentals').doc(rentalId))).data();
      if (!isLibrarySweepReturn(rental)) return false;
      const request = (await tx.get(requests.doc(rental.barcodeAuthorizationId))).data();
      const binding = request?.binding;
      if (request?.state !== 'approved' || request.outcome !== 'rental' || request.provider !== 'library_sierra' ||
        request.providerMode !== rental.barcodeMode || !binding?.itemBarcode ||
        binding.itemBarcode !== rental.libraryItemBarcode || binding.chargerId !== rental.chargerid ||
        binding.clientId !== rental.barcodeClientId || binding.transactionId !== rental.localTransactionId ||
        binding.installationId !== rental.installationId || binding.stationId !== rental.rentalStationid) return false;
      const jobs = await tx.get(outbox.where('authorizationId', '==', rental.barcodeAuthorizationId));
      if (jobs.docs.some(job => job.data().event?.operation === 'return')) return false;
      returned(tx, rental, {eventId: 'inventory-sweep-return', chargerId: rental.chargerid,
        stationId: rental.returnStationid, occurredAt: rental.returnTime});
      return true;
    });
  }
  async function drain() {
    const pending = (await outbox.where('dueAt', '<=', new Date(now())).limit(3).get()).docs;
    for (const doc of pending) {
      const job = doc.data();
      if (job.state !== 'pending') continue;
      try {
        const config = (await db.collection('clientBarcodeIntegrations').doc(job.clientId).get()).data();
        if (config?.enabled !== true) continue;
        const request = config.kind === 'library_sierra' ? (await requests.doc(job.authorizationId).get()).data() : null;
        if (config.kind === 'library_sierra' && (!request?.binding.itemBarcode || request.binding.chargerId !== job.event.chargerId ||
            request.binding.clientId !== job.clientId || request.providerMode !== (config.mode === 'mock' ? 'mock' : 'live')))
          throw new Error('No matching library item barcode and environment');
        const result = await invoke(config, {schemaVersion: 1, requestId: doc.id, authorizationId: job.authorizationId, ...job.event,
          ...(request ? {itemBarcode: request.binding.itemBarcode} : {})});
        if (result?.ack !== doc.id || job.event.operation === 'outcome' && ['rental', 'failed'].includes(job.event.outcome) && result.resolved !== true) throw new Error('No resolved acknowledgment');
        const {dueAt: _dueAt, ...completed} = job;
        await db.runTransaction(async tx => {
          const lockRef = job.event.installationId ? locks.doc(job.event.installationId) : null;
          const lock = lockRef ? (await tx.get(lockRef)).data() : null;
          if (lock?.requestId === job.authorizationId && job.event.operation === 'outcome' &&
            ['rental', 'failed'].includes(job.event.outcome) && result.resolved === true) tx.delete(lockRef);
          tx.set(outbox.doc(doc.id), {...completed, state: 'completed', completedAt: new Date(now()).toISOString()});
        });
      } catch (_) {
        await db.runTransaction(async tx => { tx.set(outbox.doc(doc.id), {...job, dueAt: new Date(now() + 60000), attempts: (job.attempts || 0) + 1}); });
      }
    }
  }
  return {policy, authorize, prepareOutcome, returned, queueLibrarySweepReturn, drain};
}
module.exports = {createBarcodeCheckout, invokeConnector, isLibrarySweepReturn};
