/* eslint-env node */
const {OWNER, localHardware, localTopology} = require('./localStationBackend');
const {tokenHash, KioskTerminalError} = require('./kioskTerminal');
const {millis} = require('./ctf7Rental');
const fail = message => { throw new KioskTerminalError(409, 'local-command', message); };
function operatorAllowed(auth, kiosk, action) {
  if (auth?.isAdmin === true) return true;
  const client = String(auth?.profile?.clientId || '').trim().toUpperCase();
  const scoped = client && [kiosk.info?.client, kiosk.info?.clientId, kiosk.info?.rep]
    .some(value => String(value || '').trim().toUpperCase() === client);
  if (action === 'rent') return Boolean(scoped && auth?.profile?.features?.rentals === true);
  const permissions = auth?.profile?.commands || auth?.profile?.Commands || {};
  const permission = ['enable', 'disable'].includes(action) ? permissions.disable :
    ['reload ui', 'recover reader', 'exit app'].includes(action) ? permissions.reload : action === 'check' ? (permissions.update || permissions.check) :
    permissions[action === 'eject count' ? 'eject_multiple' : 'eject'];
  return Boolean(scoped && permission === true);
}
function rentalAvailability(kiosk) {
  return {enabled: kiosk.enabled !== false && kiosk.disabled !== true, active: kiosk.active !== false};
}
function createLocalStationCommands({db, now = Date.now}) {
  const commands = db.collection('localStationCommands');
  async function saveRentalAvailability(input, provisionId, requestedBy, authorize) {
    return db.runTransaction(async tx => {
      const kioskRef = db.collection('kiosks').doc(provisionId), ref = commands.doc(input.requestId);
      const current = await tx.get(kioskRef), previous = await tx.get(ref);
      const kiosk = current.data();
      if (!current.exists || kiosk.stationid !== input.stationid) fail('Station assignment changed. Reload before changing rentals.');
      if (!authorize(kiosk)) throw new KioskTerminalError(403, 'command-access', 'Not allowed to control this station.');
      localHardware(kiosk);
      const fingerprint = JSON.stringify({stationId: kiosk.stationid, provisionId, action: input.action});
      const existing = previous.data();
      if (existing) {
        if (existing.fingerprint !== fingerprint) fail('Command identity was reused.');
        // A delayed retry must not undo a newer Enable/Disable request.
        return {...existing, kiosk: {stationid: kiosk.stationid, enabled: kiosk.enabled !== false, disabled: Boolean(kiosk.disabled)},
          rentalAvailability: rentalAvailability(kiosk)};
      }
      const enabled = input.action === 'enable', patch = {enabled, disabled: !enabled};
      const timestamp = new Date(now()).toISOString();
      const result = {id: input.requestId, stationId: kiosk.stationid, provisionId, action: input.action,
        targets: [], state: 'completed', fingerprint, requestedBy,
        createdAt: timestamp, completedAt: timestamp,
        message: `Rental setting saved for ${kiosk.stationid}. The station applies it at its next online sync (normally within 30 seconds).`};
      // Keep inventory, installation authority, payments and return reporting intact.
      tx.update(kioskRef, patch);
      tx.create(ref, result);
      return {...result, kiosk: {stationid: kiosk.stationid, ...patch},
        rentalAvailability: rentalAvailability({...kiosk, ...patch})};
    });
  }
  async function setInstallationRentalAvailability(installation, input) {
    if (!/^[A-Za-z0-9_-]{8,120}$/.test(input.requestId || '') || typeof input.enabled !== 'boolean')
      throw new KioskTerminalError(400, 'rental-availability', 'Provide an explicit rental setting and request ID.');
    const action = input.enabled ? 'enable' : 'disable';
    return saveRentalAvailability({requestId: input.requestId, stationid: installation.stationId, action},
        installation.provisionId, `station:${installation.stationId}`,
        kiosk => installation.billingOwner === OWNER && installation.checkoutExecution === 'local' &&
          kiosk.hardware?.vendor === installation.hardwareVendor);
  }
  async function queue(input, auth) {
    if (!/^[A-Za-z0-9_-]{8,120}$/.test(input.requestId || '')) fail('Invalid command identity.');
    const snapshot = await db.collection('kiosks').where('stationid', '==', input.stationid).limit(2).get();
    if (snapshot.size !== 1) fail('Station is not uniquely assigned.');
    const kiosk = snapshot.docs[0].data(), provisionId = snapshot.docs[0].id;
    // This is a persisted rental setting, not a command for the Android app to execute.
    // Save it even when the controller is offline or finishing a checkout.
    if (['enable', 'disable'].includes(input.action))
      return saveRentalAvailability(input, provisionId, auth?.uid || null, current => operatorAllowed(auth, current, input.action));
    const hardware = localHardware(kiosk), topology = localTopology(kiosk, {moduleId: kiosk.modules?.[0]?.id});
    if (kiosk.hardware.billingOwner !== OWNER || !kiosk.online || now() - millis(kiosk.localHeartbeatAt) > 45000) fail('Local controller heartbeat is stale.');
    // Queueing is only admission. The app must stop idle collection, confirm the
    // unused payment cancellation, and recheck the durable reservation before a motor command.
    const action = input.action;
    if (action === 'exit app' && kiosk.localController?.appExit !== true) fail('Install the updated kiosk app and open it before using Exit app.');
    if (action === 'exit app' && input.confirmed !== true) fail('Confirm exiting the kiosk app.');
    if (action === 'recover reader' && kiosk.localController?.readerRecovery !== true) fail('Install the updated kiosk app before recovering the card reader.');
    if (action === 'recover reader' && input.confirmed !== true) fail('Confirm card reader recovery.');
    if (action === 'reload ui' && kiosk.localController?.transactionFlowReset !== true) {
      fail('Install the updated kiosk app before reloading the transaction flow.');
    }
    if (action !== 'reload ui' && kiosk.localController?.pending && !(kiosk.localController.maintenanceHandoff === true &&
        kiosk.localController.idleCardCollection === true)) fail('The local controller is reserved by a checkout.');
    if (!operatorAllowed(auth, kiosk, action)) throw new KioskTerminalError(403, 'command-access', 'Not allowed to control this station.');
    if (!['rent', 'recover reader', 'reload ui', 'exit app', 'check', 'eject', 'eject slot', 'eject specific', 'eject all', 'eject module', 'eject full', 'eject empty', 'eject count', 'eject locked manual', 'eject locked auto'].includes(action)) {
      fail('This operation is not supported by local control.');
    }
    const count = Number(input.slotid);
    const supportsSelection = kiosk.localController?.staffEjectSelection === true;
    if (action === 'rent' && !supportsSelection) fail('Install the updated kiosk app before using Rent.');
    if (action === 'rent' && (input.moduleid || input.slotid)) fail('Rent selects a charger across the whole station.');
    const selection = supportsSelection && !input.moduleid ? ({
      'rent': 'RENT',
      'eject all': 'ALL',
      'eject count': ({5: 'FIVE', 10: 'TEN'})[count],
    })[action] : undefined;
    let targets = [];
    // Supported stations select from live inventory with the same policy used by kiosk Admin.
    if (!selection) (kiosk.modules || []).forEach((module, index) => (module.slots || []).forEach(slot => {
      const sn = String(slot.chargerId || slot.sn || '');
      if (!sn || !/^[A-Za-z0-9_-]{1,80}$/.test(sn) || slot.present === false) return;
      if (input.moduleid && String(module.id || module.moduleid) !== String(input.moduleid)) return;
      const position = Number(slot.position);
      if (['eject', 'eject slot', 'eject specific'].includes(action) && position !== Number(input.slotid)) return;
      if (action === 'eject full' && Number(slot.batteryLevel ?? slot.power) < 80) return;
      if (action === 'eject empty' && Number(slot.batteryLevel ?? slot.power) >= 80) return;
      if (action === 'eject locked manual' && !slot.locked && !slot.lock) return;
      if (action === 'eject locked auto' && !slot.abnormal && !slot.quarantined) return;
      targets.push({board: topology.aggregate ? Math.floor((position - 1) / hardware.slotsPerBoard) + 1 : index + 1, slot: topology.aggregate ? (position - 1) % hardware.slotsPerBoard + 1 : position, chargerId: sn, moduleId: String(module.id || module.moduleid)});
    }));
    if (selection || ['check', 'reload ui', 'recover reader', 'exit app'].includes(action)) targets = [];
    else if (!targets.length) fail('No matching charger is present.');
    if (action === 'eject count') targets = targets.slice(0, Math.min(100, Math.max(1, Number(input.slotid) || 1)));
    const command = {id: input.requestId, stationId: kiosk.stationid, provisionId, action, targets, ...(selection ? {selection} : {}), state: 'queued',
      expiresAt: new Date(now() + 120000).toISOString(), createdAt: new Date(now()).toISOString()};
    const fingerprint = JSON.stringify({stationId: kiosk.stationid, action, moduleid: input.moduleid || null, slotid: input.slotid || null});
    return db.runTransaction(async tx => {
      const ref = commands.doc(input.requestId), existing = (await tx.get(ref)).data();
      if (existing) { if (existing.fingerprint !== fingerprint) fail('Command identity was reused.'); return existing; }
      tx.create(ref, {...command, fingerprint});
      tx.create(db.collection(`localStationCommandQueues/${provisionId}/commands`).doc(input.requestId), {state: 'queued'}); return command;
    });
  }
  async function claim(installation) {
    const queue = db.collection(`localStationCommandQueues/${installation.provisionId}/commands`);
    const docs = (await queue.where('state', '==', 'queued').get()).docs;
    for (const doc of docs) {
      const result = await db.runTransaction(async tx => {
        const ref = commands.doc(doc.id), current = (await tx.get(ref)).data();
        tx.delete(queue.doc(doc.id));
        if (!current || current.state !== 'queued') return null;
        if (current.stationId !== installation.stationId || current.provisionId !== installation.provisionId || millis(current.expiresAt) < now()) {
          tx.set(ref, {...current, state: 'expired'}); return null;
        }
        tx.set(ref, {...current, state: 'running', installationId: installation.id, claimedAt: new Date(now()).toISOString()});
        return current;
      });
      if (result) return result;
    }
    return null;
  }
  async function complete(installation, requestId, result) {
    if (!['completed', 'failed', 'verification_pending'].includes(result.state)) fail('Invalid command result.');
    const ref = commands.doc(requestId);
    return db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (!current || current.installationId !== installation.id) fail('Command belongs to another station.');
      const fingerprint = tokenHash(JSON.stringify(result));
      if (current.resultFingerprint) { if (current.resultFingerprint !== fingerprint) fail('Result identity was reused.'); return {ack: requestId}; }
      tx.set(ref, {...current, state: result.state, results: result.results || [], message: String(result.message || '').slice(0, 200), resultFingerprint: fingerprint, completedAt: new Date(now()).toISOString()});
      return {ack: requestId};
    });
  }
  async function status(requestId, auth) {
    const value = (await commands.doc(requestId).get()).data();
    if (!value) fail('Command not found.');
    const kiosk = (await db.collection('kiosks').doc(value.provisionId).get()).data();
    if (!operatorAllowed(auth, kiosk || {}, value.action)) throw new KioskTerminalError(403, 'command-access', 'Not allowed to view this station command.');
    return value.state === 'running' && now() - millis(value.claimedAt) > (value.selection ? 15 * 60 * 1000 : 180000) ?
      {...value, state: 'verification_pending', message: 'Station result needs verification; the command will not be repeated.'} : value;
  }
  return {queue, claim, complete, status, setInstallationRentalAvailability};
}
module.exports = {createLocalStationCommands, rentalAvailability};
