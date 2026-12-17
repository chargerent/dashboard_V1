export function getFirestoreKioskStationId(docSnap) {
  // Reading one field avoids decoding every module, UI profile and rental on
  // every fleet heartbeat. Decode full documents only when they have changed.
  const embeddedStationId = docSnap.get('stationid');
  return String(embeddedStationId || docSnap.id || '').trim();
}
