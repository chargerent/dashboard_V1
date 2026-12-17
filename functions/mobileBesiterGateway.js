/* eslint-env node */
'use strict';
const {EventEmitter} = require('node:events');

// Besiter MQTT A8 reports are different from the UART CRC16 protocol.
// Evidence: Chargerent Media app/docs/VENDOR_MQTT_CONTRACT.md.
function decodeReport(raw, expectedSlots, expectedBoards) {
  const b = Buffer.from(raw);
  if (b.length < 5 || b[0] !== 0xa8 || b.readUInt16BE(1) !== b.length ||
      b.reduce((sum, byte) => (sum + byte) & 255, 0) !== 0) throw new Error('invalid-besiter-frame');
  if (b[3] === 0x31) {
    if (b.length !== 12) throw new Error('invalid-besiter-eject');
    return {type: 'eject', board: b[4], chargerId: String(b.readUInt32BE(5)), status: b[9]};
  }
  if (b[3] === 0x40) {
    if (b.length !== 15) throw new Error('invalid-besiter-return');
    return {type: 'return', board: b[4], slot: b[5], chargerId: String(b.readUInt32BE(7)), status: b[11], battery: b[13]};
  }
  if (b[3] !== 0x10) return {type: 'other'};
  if (!Number.isInteger(expectedSlots) || expectedSlots < 1 || expectedSlots > 48) throw new Error('unconfigured-besiter-topology');
  const slots = [], boards = new Set();
  let offset = 4;
  while (offset < b.length - 1) {
    if (offset + 6 > b.length - 1) throw new Error('partial-besiter-inventory');
    const board = b[offset], count = b[offset + 1];
    if (board !== (expectedBoards ? expectedBoards[boards.size] : boards.size + 1) || boards.has(board) || count < 1 || count > 48 ||
        offset + 6 + count * 15 > b.length - 1) throw new Error('unsupported-besiter-inventory');
    boards.add(board); offset += 6;
    for (let i = 0; i < count; i++, offset += 15) {
      const position = b[offset], status = b[offset + 1], sn = b.readUInt32BE(offset + 5);
      if (position !== slots.length + 1) throw new Error('unordered-besiter-inventory');
      slots.push({board, slot: position, chargerId: String(sn), present: status === 1 && sn > 0,
        status, batteryLevel: b[offset + 9], fault: ![0, 1].includes(status) || sn === 0xffffffff || b[offset + 9] > 100});
    }
  }
  if (offset !== b.length - 1 || slots.length !== expectedSlots || expectedBoards && boards.size !== expectedBoards.length) throw new Error('incomplete-besiter-inventory');
  const presentIds = slots.filter(s => s.present).map(s => s.chargerId);
  if (new Set(presentIds).size !== presentIds.length) throw new Error('duplicate-besiter-serial');
  return {type: 'inventory', slots};
}

function moduleBindings(kiosk) {
  const configured = kiosk.mobileCheckout?.mqttModules;
  if (!Array.isArray(configured) || !configured.length) throw new Error('mqtt-binding-not-verified');
  return configured.map(binding => {
    // Topic identity is provisioned identity, not inferred from the CD label.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(binding.productKey || '') || !/^[A-Za-z0-9_-]{1,100}$/.test(binding.clientId || '') ||
        !['user', 'legacy'].includes(binding.topicVersion) || !Number.isInteger(binding.slotCount) ||
        binding.boardIds !== undefined && (!Array.isArray(binding.boardIds) || !binding.boardIds.length ||
          binding.boardIds.length > binding.slotCount || new Set(binding.boardIds).size !== binding.boardIds.length ||
          binding.boardIds.some(id => !Number.isInteger(id) || id < 1 || id > 254))) throw new Error('invalid-mqtt-binding');
    const module = (kiosk.modules || []).find(m => String(m.id || m.moduleid) === binding.moduleId);
    if (!module || module.slots?.length !== binding.slotCount) throw new Error('mqtt-topology-mismatch');
    return {...binding, root: `/${binding.productKey}/${binding.clientId}${binding.topicVersion === 'user' ? '/user' : ''}`};
  });
}

function createDirectBesiterGateway({client, timeoutMs = 12000, now = Date.now}) {
  const events = new EventEmitter(), bindings = new Map(), moduleRequests = new Map();
  let returnHandler = async () => {}, inventoryHandler = async () => {};
  function healthy() { if (!client.connected) throw new Error('mqtt-offline'); }
  async function configure(kiosks) {
    const next = new Map();
    for (const kiosk of kiosks) for (const b of moduleBindings(kiosk)) {
      if (next.has(b.root)) throw new Error('mqtt-binding-reused');
      next.set(b.root, {...b, stationId: kiosk.stationid, provisionId: kiosk.provisionid});
    }
    const removed = [...bindings.keys()].filter(key => !next.has(key));
    if (client.connected) for (const root of removed) await client.unsubscribeAsync([`${root}/update`, `${root}/heart`]);
    bindings.clear(); for (const [key, b] of next) bindings.set(key, b);
    if (client.connected && bindings.size) await client.subscribeAsync([...bindings.keys()].flatMap(root => [`${root}/update`, `${root}/heart`]), {qos: 1});
  }
  client.on('message', (topic, raw, packet = {}) => {
    if (packet.retain) return;
    const root = topic.replace(/\/(update|heart)$/, ''), binding = bindings.get(root);
    if (!binding) return;
    if (topic.endsWith('/heart')) return; // A heartbeat is never stock evidence.
    let report;
    try { report = decodeReport(raw, binding.slotCount, binding.boardIds); } catch { return; }
    const received = {...report, stationId: binding.stationId, provisionId: binding.provisionId,
      moduleId: binding.moduleId, root, receivedAt: new Date(now()).toISOString(), receivedAtEstimated: packet.dup === true};
    // handleMessage runs after 'message' and before the broker PUBACK.
    if (report.type === 'return' && report.status === 1) packet.mobileReturnObservation = received;
    events.emit(root, received);
    if (report.type === 'return' && report.status === 1) Promise.resolve(returnHandler(received)).catch(() => {});
    if (report.type === 'inventory') Promise.resolve(inventoryHandler(received)).catch(() => {});
  });
  function waitReport(binding, accept, request) {
    healthy();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('station-response-timeout')), timeoutMs);
      const listener = report => { if (accept(report)) finish(null, report); };
      function finish(error, report) { clearTimeout(timer); events.removeListener(binding.root, listener); error ? reject(error) : resolve(report); }
      events.on(binding.root, listener);
      Promise.resolve().then(request).catch(finish);
    });
  }
  async function inventory(binding) {
    return waitReport(binding, report => report.type === 'inventory',
      () => client.publishAsync(`${binding.root}/get`, JSON.stringify({cmd: 'check_all'}), {qos: 1, retain: false}));
  }
  // A8 has no request IDs: never overlap commands on one module, including checks.
  async function serialize(binding, operation) {
    const previous = moduleRequests.get(binding.root) || Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    moduleRequests.set(binding.root, pending);
    try { return await pending; } finally { if (moduleRequests.get(binding.root) === pending) moduleRequests.delete(binding.root); }
  }
  async function availability(kiosk) {
    healthy(); const candidates = []; let availableModules = 0, emptySlotCount = 0;
    for (const binding of moduleBindings(kiosk)) {
      if (!bindings.has(binding.root)) continue;
      const configuredModule = kiosk.modules.find(m => String(m.id || m.moduleid) === binding.moduleId);
      if (configuredModule?.operationalEnabled === false || configuredModule?.operationalState?.enabled === false || configuredModule?.controlEnabled === false ||
          configuredModule?.enabled === false || configuredModule?.disabled === true) continue;
      try {
        const response = await serialize(binding, () => inventory(binding)); availableModules++;
        const module = kiosk.modules.find(m => String(m.id || m.moduleid) === binding.moduleId);
        for (const slot of response.slots) {
          const configured = module.slots.find(s => Number(s.position) === slot.slot);
          if (slot.status === 0 && !slot.present && slot.chargerId !== '4294967295' && configured &&
              !configured.lock && !configured.locked && !configured.isLocked && !configured.abnormal && !configured.quarantined) emptySlotCount++;
          if (slot.present && !slot.fault && slot.batteryLevel >= Number(kiosk.hardware?.power ?? 80) &&
              configured && !configured.lock && !configured.locked && !configured.isLocked && !configured.abnormal && !configured.quarantined &&
              configured.rented !== true && Number(configured.rentedUntilMs || 0) <= now()) candidates.push({...slot, moduleId: binding.moduleId});
        }
      } catch { /* A module without a complete reply contributes no inventory. */ }
    }
    return {state: candidates.length ? 'available' : availableModules ? 'sold_out' : 'offline',
      candidates: candidates.sort((a, b) => b.batteryLevel - a.batteryLevel), emptySlotCount};
  }
  async function vend(kiosk, candidate, markDispatched) {
    const binding = moduleBindings(kiosk).find(b => b.moduleId === candidate.moduleId);
    if (!binding || !bindings.has(binding.root)) throw new Error('mqtt-binding-changed');
    return serialize(binding, async () => {
      const before = await inventory(binding), slot = before.slots.find(s => s.slot === candidate.slot);
      if (!slot?.present || slot.chargerId !== candidate.chargerId || slot.batteryLevel < Number(kiosk.hardware?.power ?? 80))
        return {state: 'failed', reason: 'reserved-charger-changed'};
      // Commit the irreversible dispatch boundary BEFORE publishing. A crash
      // after this callback must reconcile, never publish a second popup_sn.
      await markDispatched();
      let ack;
      try {
        ack = await waitReport(binding, r => r.type === 'eject' && r.chargerId === candidate.chargerId && r.board === candidate.board,
          // The vendor command has no idempotency key. QoS 0 avoids automatic
          // broker redelivery of an irreversible motor command after an ACK loss.
          () => client.publishAsync(`${binding.root}/get`, JSON.stringify({cmd: 'popup_sn', data: candidate.chargerId}), {qos: 0, retain: false}));
      } catch { return {state: 'verification_pending', reason: 'dispense-result-unconfirmed'}; }
      if (ack.status !== 1) return {state: ack.status === 255 ? 'verification_pending' : 'failed', reason: 'dispenser-did-not-confirm'};
      // Acknowledgement plus a subsequent complete inventory absence is required.
      try {
        const after = await inventory(binding);
        if (after.slots.some(s => s.present && s.chargerId === candidate.chargerId)) return {state: 'verification_pending', reason: 'charger-removal-unconfirmed'};
        return {state: 'dispensed', confirmationSource: 'mobile_popup_ack_and_absence', confirmedAt: after.receivedAt,
          board: candidate.board, slot: candidate.slot, chargerId: candidate.chargerId, moduleId: candidate.moduleId};
      } catch { return {state: 'verification_pending', reason: 'charger-removal-unconfirmed'}; }
    });
  }
  async function verifyReturn(kiosk, report) {
    const binding = moduleBindings(kiosk).find(b => b.moduleId === report.moduleId);
    if (!binding || report.root !== binding.root) return false;
    const inventoryReport = await serialize(binding, () => inventory(binding));
    return inventoryReport.slots.some(s => s.present && s.chargerId === report.chargerId && s.slot === report.slot);
  }
  async function stock(kiosk) {
    const result = [];
    for (const binding of moduleBindings(kiosk)) {
      if (!bindings.has(binding.root)) throw new Error('mqtt-binding-not-active');
      const report = await serialize(binding, () => inventory(binding));
      result.push({...report, moduleId: binding.moduleId});
    }
    return result;
  }
  return {configure, availability, vend, verifyReturn, stock, onReturn(handler) {returnHandler = handler;},
    onInventory(handler) {inventoryHandler = handler;}, connected: () => client.connected};
}
module.exports = {decodeReport, moduleBindings, createDirectBesiterGateway};
