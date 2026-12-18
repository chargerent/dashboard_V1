'use strict';
const ORIGIN = 'https://pay.chargerent.ca';
const OWNER = 'canada_checkout_v1';
const PERMISSIONS = {
  'eject count': 'eject_multiple',
  'eject all': 'eject',
  'eject full': 'eject',
  'eject empty': 'eject',
  'eject locked manual': 'eject',
  'eject locked auto': 'eject',
  'eject module': 'eject',
  'eject specific': 'eject',
  'rent': 'rent',
  'check': 'update',
  'enable': 'disable',
  'disable': 'disable',
  'reload ui': 'reload',
  'set volume': 'audio',
  'screenshot': 'screenshot',
};
const DEVICE_OPERATIONS = {
  'reload ui': 'MEDIA_RELOAD',
  'set volume': 'MEDIA_SET_VOLUME',
  'screenshot': 'MEDIA_CAPTURE_KIOSK',
};

function createCanadaStationOperator({db, HttpsError, sendCommand, request}) {
  let client;
  request ||= async options => {
    client ||= new (require('google-auth-library').GoogleAuth)().getIdTokenClient(ORIGIN);
    return (await client).request(options);
  };
  const fail = (code, message) => {throw new HttpsError(code, message);};

  async function run(data, auth) {
    const {stationid, requestId, action, status} = data || {};
    if (!/^CA8\d{3}$/.test(stationid || '') || !/^[A-Za-z0-9_-]{8,120}$/.test(requestId || '') ||
        typeof action !== 'string' || !Object.hasOwn(PERMISSIONS, action)) {
      fail('invalid-argument', 'Choose a supported Canadian kiosk command.');
    }
    const rows = await db.collection('kiosks').where('stationid', '==', stationid).limit(2).get();
    if (rows.size !== 1) fail('not-found', 'The Canadian kiosk could not be found.');
    const kiosk = rows.docs[0].data();
    if (kiosk.regionalBackend !== 'canada' || kiosk.mobileCheckout?.controlOwner !== OWNER ||
        kiosk.info?.country !== 'CA' || kiosk.hardware?.type !== 'CK48') {
      fail('failed-precondition', 'This kiosk has no assigned Canadian controller.');
    }
    const profile = auth?.profile, clientId = String(profile?.clientId || '').trim().toUpperCase();
    const permissions = profile?.commands || profile?.Commands || {};
    const allowed = action === 'rent' ? profile?.features?.rentals === true :
      permissions[PERMISSIONS[action]] === true || (action === 'check' && permissions.check === true);
    const scoped = clientId && [kiosk.info?.client, kiosk.info?.clientId, kiosk.info?.rep]
      .some(value => String(value || '').trim().toUpperCase() === clientId);
    if (!auth?.uid || (auth.isAdmin !== true && !(scoped && allowed))) {
      fail('permission-denied', 'You do not have permission to run this command on this kiosk.');
    }
    if (action === 'enable' || action === 'disable') {
      if (status === true) fail('invalid-argument', 'Rental availability is saved directly.');
      const enabled = action === 'enable';
      const stationRef = rows.docs[0].ref, ref = db.collection('canadaStationAvailabilityRequests').doc(requestId);
      return db.runTransaction(async tx => {
        const [currentSnapshot, prior] = await Promise.all([tx.get(stationRef), tx.get(ref)]);
        const current = currentSnapshot.data(), previous = prior.data();
        if (current?.stationid !== stationid || current.regionalBackend !== 'canada' ||
            current.mobileCheckout?.controlOwner !== OWNER) fail('failed-precondition', 'The kiosk assignment changed.');
        if ([kiosk.info?.client, kiosk.info?.clientId, kiosk.info?.rep].some((value, index) =>
          value !== [current.info?.client, current.info?.clientId, current.info?.rep][index])) {
          fail('failed-precondition', 'The kiosk operator changed.');
        }
        if (previous && (previous.stationid !== stationid || previous.enabled !== enabled || previous.uid !== auth.uid)) {
          fail('already-exists', 'This command ID belongs to another request.');
        }
        if (enabled && (current.active !== true || current.mobileCheckout?.enabled !== true)) {
          fail('failed-precondition', 'This kiosk is configured for returns only.');
        }
        const actuallyEnabled = previous ? current.enabled !== false && current.disabled !== true : enabled;
        if (!previous) {
          tx.update(stationRef, {enabled, disabled: !enabled});
          tx.create(ref, {stationid, enabled, uid: auth.uid, requestedAt: new Date()});
        }
        return {id: requestId, stationId: stationid, state: 'completed',
          kiosk: {enabled: actuallyEnabled, disabled: !actuallyEnabled},
          message: `Rental availability saved for ${stationid}. The Canadian backend applies it on its next sync.`};
      });
    }
    if (DEVICE_OPERATIONS[action]) {
      const operation = DEVICE_OPERATIONS[action];
      const assignment = (await db.collection('phoneKioskAssignments').doc(stationid).get()).data();
      if (!assignment?.deviceId || assignment.stationId !== stationid || assignment.pendingDeviceId) {
        fail('failed-precondition', 'The kiosk has no active Android screen assignment.');
      }
      if (status === true) {
        const command = (await db.collection('phoneDeviceCommands').doc(requestId).get()).data();
        if (command?.stationId !== stationid || command.deviceId !== assignment.deviceId ||
            command.operation !== operation || command.createdBy !== auth.uid) {
          fail('not-found', 'The Android command was not found.');
        }
        const expired = ['queued', 'delivered', 'running'].includes(command.status) && Date.now() > command.expiresAt;
        const message = command.error || (command.result?.deferredUntilCheckoutCompletes ?
          'The kiosk will reload its media when the current checkout finishes.' : expired ?
          'The kiosk did not confirm the Android command before it expired.' : '');
        return {id: requestId, stationId: stationid, state: expired ? 'expired' : command.status,
          message, ...(command.status === 'completed' ? {result: command.result || {}} : {})};
      }
      if (action === 'set volume' && (!Number.isInteger(data.volume) || data.volume < 0 || data.volume > 100)) {
        fail('invalid-argument', 'Choose a volume from 0 through 100.');
      }
      const result = await sendCommand({requestId, deviceId: assignment.deviceId, operation,
        arguments: action === 'set volume' ? {volume: data.volume} : {}}, auth, stationid, rows.docs[0].id);
      return {id: result.commandId, stationId: stationid, state: result.status, message: result.message};
    }
    const command = {stationid, requestId, action: status === true ? 'status' : action};
    if (status !== true) {
      for (const key of ['moduleid', 'slotid', 'chargerid']) if (data[key] != null) command[key] = data[key];
    }
    let response;
    try {
      response = await request({url: ORIGIN + '/v1/dashboard/eject', method: 'POST', timeout: 12000,
        validateStatus: () => true, data: {data: command, auth: {uid: auth.uid, isAdmin: auth.isAdmin === true,
          profile: {clientId, commands: Object.fromEntries(
            ['eject', 'eject_multiple', 'update', 'check'].map(key => [key, permissions[key] === true])),
          features: {rentals: profile?.features?.rentals === true}}}}});
    } catch {
      fail('unavailable', 'The Canadian controller service did not respond. Check the kiosk before retrying.');
    }
    const result = response.data?.result, error = response.data?.error;
    if (response.status === 200 && result?.id === requestId && result.stationId === stationid && result.action === action) {
      return result;
    }
    if (['permission-denied', 'invalid-argument', 'not-found', 'failed-precondition', 'already-exists'].includes(error?.code)) {
      fail(error.code, String(error.message).slice(0, 300));
    }
    fail('unavailable', 'The Canadian controller command could not be verified.');
  }
  return run;
}

module.exports = {createCanadaStationOperator};
