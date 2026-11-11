/* eslint-env node */
const crypto = require('node:crypto');
const {KioskTerminalError} = require('./kioskTerminal');
const fail = (status, code, message) => { throw new KioskTerminalError(status, code, message); };
const key = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clientKey = value => {
  if (typeof value !== 'string' || !/^[A-Z0-9_-]{1,100}$/.test(value)) fail(400, 'library-client', 'A valid library client is required.');
  return value;
};
const chargerKey = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) fail(400, 'library-charger', 'A valid factory charger ID is required.');
  return key(value);
};
const validBarcode = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value);
const itemKey = (clientId, barcode) => key([clientKey(clientId), barcode]);
const MAX_AVAILABLE = 5000;
const MAX_BATCH = 200;
function checkedPool(value) {
  if (!Array.isArray(value.availableBarcodes) || value.availableBarcodes.length > MAX_AVAILABLE ||
      value.availableBarcodes.some(code => !validBarcode(code)) || new Set(value.availableBarcodes).size !== value.availableBarcodes.length ||
      !Number.isSafeInteger(value.assignedCount) || value.assignedCount < 0 ||
      value.importedCount !== value.assignedCount + value.availableBarcodes.length)
    fail(409, 'library-pool-invalid', 'The library barcode pool needs review.');
  return value;
}
const summary = pool => ({availableCount: pool.availableBarcodes.length, assignedCount: pool.assignedCount, importedCount: pool.importedCount});
function createLibraryItemBarcodes({db, now = Date.now}) {
  const pools = db.collection('libraryBarcodePools');
  const items = db.collection('libraryItemBarcodes');
  // Factory IDs are global: a charger appearing at another client must not be silently reassigned.
  const chargers = db.collection('libraryChargerItems');
  const timestamp = () => new Date(now()).toISOString();
  async function importPool({clientId, barcodes, catalogState = 'test', actorId}) {
    clientKey(clientId);
    if (!Array.isArray(barcodes) || !barcodes.length || barcodes.length > MAX_BATCH || barcodes.some(code => !validBarcode(code)) ||
        new Set(barcodes).size !== barcodes.length || !['test', 'ready'].includes(catalogState) ||
        typeof actorId !== 'string' || !actorId.trim() || actorId.length > 120)
      fail(400, 'library-pool-import', 'Import up to 200 distinct library-issued barcode strings with an operator identity.');
    return db.runTransaction(async tx => {
      const ref = pools.doc(clientId), old = (await tx.get(ref)).data();
      const pool = old ? checkedPool(old) : {enabled: false, stationIds: [], availableBarcodes: [], assignedCount: 0, importedCount: 0};
      const existing = await Promise.all(barcodes.map(code => tx.get(items.doc(itemKey(clientId, code)))));
      const added = barcodes.filter((_, index) => !existing[index].exists);
      if (pool.availableBarcodes.length + added.length > MAX_AVAILABLE) fail(409, 'library-pool-full', 'Import after the available pool falls below 5,000 barcodes.');
      // Reimporting cannot release an assigned barcode. A library-confirmed catalog record can promote test entries.
      for (let index = 0; index < barcodes.length; index++) {
        const previous = existing[index].data(), barcode = barcodes[index];
        if (previous && (previous.clientId !== clientId || previous.itemBarcode !== barcode || !['available', 'assigned'].includes(previous.state)))
          fail(409, 'library-pool-invalid', 'A barcode registration needs review.');
      }
      const at = timestamp();
      for (let index = 0; index < barcodes.length; index++) {
        const previous = existing[index].data(), ref = items.doc(itemKey(clientId, barcodes[index]));
        if (!previous) tx.create(ref, {clientId, itemBarcode: barcodes[index], state: 'available', catalogState, importedAt: at, importedBy: actorId});
        else if (catalogState === 'ready' && previous.catalogState !== 'ready') tx.set(ref, {...previous, catalogState: 'ready', catalogConfirmedAt: at, catalogConfirmedBy: actorId});
      }
      const next = {...pool, clientId, availableBarcodes: [...pool.availableBarcodes, ...added], importedCount: pool.importedCount + added.length,
        updatedAt: at, updatedBy: actorId};
      tx.set(ref, next);
      return {...summary(next), addedCount: added.length};
    });
  }
  async function configurePool({clientId, enabled, stationIds, actorId}) {
    clientKey(clientId);
    if (typeof enabled !== 'boolean' || !Array.isArray(stationIds) || !stationIds.length || stationIds.length > 2000 ||
        stationIds.some(id => typeof id !== 'string' || !/^[A-Z0-9_-]{1,100}$/.test(id)) ||
        typeof actorId !== 'string' || !actorId.trim() || actorId.length > 120)
      fail(400, 'library-pool-config', 'Specify the enabled state, station allowlist, and operator identity.');
    return db.runTransaction(async tx => {
      const ref = pools.doc(clientId), pool = (await tx.get(ref)).data();
      if (!pool) fail(409, 'library-pool-missing', 'Import library barcodes before enabling allocation.');
      checkedPool(pool);
      tx.set(ref, {...pool, enabled, stationIds: [...new Set(stationIds)], updatedAt: timestamp(), updatedBy: actorId});
      return {clientId, enabled, stationIds: [...new Set(stationIds)], ...summary(pool)};
    });
  }
  function checkedAssignment(assignment, entry, clientId, chargerId) {
    if (!assignment || assignment.clientId !== clientId || assignment.chargerId !== chargerId || !validBarcode(assignment.itemBarcode) ||
        !entry || entry.clientId !== clientId || entry.itemBarcode !== assignment.itemBarcode || entry.state !== 'assigned' || entry.chargerId !== chargerId)
      fail(409, 'library-item-unassigned', 'This charger has no confirmed library item barcode.');
    return entry;
  }
  async function requireAssignment(tx, clientId, chargerId, {allowTest = false} = {}) {
    clientKey(clientId);
    const assignment = (await tx.get(chargers.doc(chargerKey(chargerId)))).data();
    if (!assignment || assignment.clientId !== clientId || !validBarcode(assignment.itemBarcode))
      fail(409, 'library-item-unassigned', 'This charger has no library item barcode for this client.');
    const entry = (await tx.get(items.doc(itemKey(clientId, assignment.itemBarcode)))).data();
    checkedAssignment(assignment, entry, clientId, chargerId);
    if (entry.catalogState !== 'ready' && !(allowTest && entry.catalogState === 'test'))
      fail(409, 'library-item-catalog', 'The library must confirm this item record before live checkout.');
    return assignment.itemBarcode;
  }
  // The caller has already authenticated the installation and validated a complete inventory.
  // Return a write closure so its telemetry transaction can finish all reads before writing.
  async function prepareInventory(tx, installation, kiosk, event) {
    const none = {byCharger: new Map(), status: null, apply: () => {}};
    const clientId = String(kiosk.info?.client || kiosk.info?.clientId || '').trim().toUpperCase();
    if (kiosk.pricing?.barcodeCheckout !== true || kiosk.enabled === false || kiosk.disabled === true || kiosk.active === false ||
        !/^[A-Z0-9_-]{1,100}$/.test(clientId)) return none;
    const config = (await tx.get(db.collection('clientBarcodeIntegrations').doc(clientId))).data();
    if (config?.kind !== 'library_sierra' || config.selected === false) return none;
    const ref = pools.doc(clientId), loaded = (await tx.get(ref)).data();
    const pool = loaded ? checkedPool(loaded) : {enabled: false, stationIds: [], availableBarcodes: [], assignedCount: 0, importedCount: 0};
    const online = event.online === true && now() - Date.parse(event.occurredAt) <= 120000 && Date.parse(event.occurredAt) <= now() + 120000;
    const ids = [...new Set((online ? event.modules : []).filter(m => m.online !== false).flatMap(m => m.slots)
      .filter(s => s.present === true).map(s => s.chargerId))];
    const previous = await Promise.all(ids.map(id => tx.get(chargers.doc(chargerKey(id)))));
    const enabled = pool.enabled === true && Array.isArray(pool.stationIds) && pool.stationIds.includes(installation.stationId);
    const missing = ids.filter((_, index) => !previous[index].exists);
    const allocated = enabled ? missing.slice(0, Math.min(pool.availableBarcodes.length, MAX_BATCH)) : [];
    const chosen = pool.availableBarcodes.slice(0, allocated.length);
    const required = [...new Set([...chosen, ...previous.map(s => s.data()).filter(a => a?.clientId === clientId).map(a => a.itemBarcode)])];
    if (required.some(code => !validBarcode(code))) fail(409, 'library-pool-invalid', 'A charger barcode registration needs review.');
    const records = await Promise.all(required.map(code => tx.get(items.doc(itemKey(clientId, code)))));
    const entries = new Map(required.map((code, index) => [code, records[index].data()]));
    const byCharger = new Map(), at = timestamp(), assignments = [];
    let cursor = 0;
    for (let index = 0; index < ids.length; index++) {
      const chargerId = ids[index], old = previous[index].data();
      if (old) {
        if (old.chargerId !== chargerId) fail(409, 'library-pool-invalid', 'A charger barcode registration needs review.');
        if (old.clientId !== clientId) { byCharger.set(chargerId, {state: 'other_library'}); continue; }
        checkedAssignment(old, entries.get(old.itemBarcode), clientId, chargerId);
        byCharger.set(chargerId, {state: 'assigned', itemBarcode: old.itemBarcode});
      } else if (cursor < chosen.length) {
        const itemBarcode = chosen[cursor++], entry = entries.get(itemBarcode);
        if (!entry || entry.state !== 'available' || entry.clientId !== clientId || entry.itemBarcode !== itemBarcode || entry.chargerId)
          fail(409, 'library-pool-invalid', 'An available library barcode needs review.');
        const assignment = {clientId, chargerId, itemBarcode, assignedAt: at, firstStationId: installation.stationId,
          firstProvisionId: installation.provisionId, firstInstallationId: installation.id};
        assignments.push(assignment);
        byCharger.set(chargerId, {state: 'assigned', itemBarcode});
      } else byCharger.set(chargerId, {state: enabled ? 'awaiting_barcode' : 'allocation_disabled'});
    }
    const next = {...pool, availableBarcodes: pool.availableBarcodes.slice(chosen.length), assignedCount: pool.assignedCount + chosen.length};
    const states = [...byCharger.values()];
    return {byCharger, status: {clientId, enabled, ...summary(next), observedAt: event.occurredAt,
      poolEmpty: next.availableBarcodes.length === 0, lowPool: next.availableBarcodes.length < 20,
      assignedChargers: states.filter(s => s.state === 'assigned').length,
      awaitingBarcode: states.filter(s => ['awaiting_barcode', 'allocation_disabled'].includes(s.state)).length,
      ownershipConflicts: states.filter(s => s.state === 'other_library').length},
    apply() {
      if (!assignments.length) return;
      for (const assignment of assignments) {
        tx.create(chargers.doc(chargerKey(assignment.chargerId)), assignment);
        tx.set(items.doc(itemKey(clientId, assignment.itemBarcode)), {...entries.get(assignment.itemBarcode), state: 'assigned',
          chargerId: assignment.chargerId, assignedAt: at, firstStationId: installation.stationId});
      }
      tx.set(ref, {...next, updatedAt: at});
    }};
  }
  return {importPool, configurePool, prepareInventory, requireAssignment};
}
module.exports = {createLibraryItemBarcodes, chargerKey, itemKey, validBarcode, MAX_AVAILABLE, MAX_BATCH};
