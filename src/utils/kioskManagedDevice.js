// Assignment records and status responses share this classification. Missing
// metadata must never turn a generic Android controller into a phone.
export function managedDeviceKind(device) {
  const kinds = [device?.deviceKind, device?.inventory?.deviceKind]
    .map(value => String(value || '').trim().toLowerCase());
  if (kinds.some(kind => kind === 'integrated_kiosk' || kind === 'media_kiosk')) {
    return 'integrated_kiosk';
  }
  return kinds.includes('managed_phone') ? 'managed_phone' : 'unknown';
}

export function resolveKioskManagedDevice(assignment, status) {
  if (!assignment && !status) return null;
  const assignedId = String(assignment?.deviceId || assignment?.id || '');
  const statusId = String(status?.deviceId || status?.id || '');
  // A new assignment can arrive before its status. Do not display the previous
  // device's type or battery against the newly assigned controller.
  const matchingStatus = assignedId && statusId && assignedId !== statusId ? null : status;
  const statusKind = managedDeviceKind(matchingStatus);
  return {
    ...assignment,
    ...matchingStatus,
    deviceKind: statusKind === 'unknown' ? managedDeviceKind(assignment) : statusKind,
  };
}

export function deviceManagementTab(deviceKind, stationId = '') {
  if (deviceKind === 'integrated_kiosk') return 'apps';
  if (deviceKind === 'managed_phone') return 'phones';
  return stationId ? 'phones' : 'apps';
}
