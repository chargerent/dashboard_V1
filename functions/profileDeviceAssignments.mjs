const clean = value => String(value || '').trim().toUpperCase();
const deviceId = value => String(value || '').trim();

// A device's last-reported station alone is not a current app assignment.
// Require the station -> device and device -> station links to agree.
export async function getProfileAppAssignments({db, stationIds, read = ref => ref.get()}) {
  const ids = [...new Set(stationIds.map(clean).filter(Boolean))];
  const assignments = await Promise.all(ids.map(id => read(db.collection('phoneKioskAssignments').doc(id))));
  const boundIds = [...new Set(assignments.filter(assignment => assignment.exists)
    .map(assignment => deviceId(assignment.data()?.deviceId)).filter(id => id && !id.includes('/')))];
  const devices = await Promise.all(boundIds.map(id => read(db.collection('phoneDevices').doc(id))));
  const byId = new Map(devices.map(device => [device.id, device]));
  const result = new Map();
  assignments.forEach((assignment, index) => {
    if (!assignment.exists) return;
    const data = assignment.data() || {}, id = ids[index];
    const assignedDeviceId = deviceId(data.deviceId), device = byId.get(assignedDeviceId);
    if (clean(data.stationId || assignment.id) !== id || !device?.exists) return;
    const details = device.data() || {};
    // The registered kind takes precedence over an older inventory report.
    const kind = clean(details.deviceKind) || clean(details.inventory?.deviceKind);
    const integrated = ['INTEGRATED_KIOSK', 'MEDIA_KIOSK'].includes(kind);
    if (integrated && clean(details.stationId) === id) result.set(id, assignedDeviceId);
  });
  return result;
}
