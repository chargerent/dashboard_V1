import {collection, doc, onSnapshot, query, where} from 'firebase/firestore';
import {applyPartnerAccess} from '../../functions/locationPartnerShares.mjs';

// Partner membership comes from the durable access projection. Device
// heartbeats can replace kiosk documents without removing location assignments.
export function subscribeKiosksWithPartnerAccess(db, scopeQuery, user, next, error) {
  const partner = !user.isAdmin && (user.partner === true || user.role === 'partner');
  const raw = new Map(), access = new Map(), listeners = new Map();
  let previous = new Map(), stopped = false, accessReady = false, baseReady = partner;
  const emit = () => {
    if (stopped || !accessReady || !baseReady) return;
    const current = new Map(), changes = [];
    for (const [id, source] of [...raw].sort(([a], [b]) => a.localeCompare(b))) {
      const allocation = access.get(String(source.data().stationid || id).toUpperCase());
      const prior = previous.get(id);
      if (prior?.source === source && prior?.allocation === allocation) {current.set(id, prior); continue;}
      let value = applyPartnerAccess(source.data(), allocation);
      if (allocation?.commissionPolicyVersion || allocation?.partnerRentalSince) {
        const info = {...value.info};
        for (const field of ['previousPartnerShares', 'commissionEffectiveAt', 'commissionPolicyVersion', 'commissionVenuePercent', 'partnerRentalSince']) {
          if (allocation[field] !== undefined) info[field] = allocation[field];
        }
        value = {...value, info};
      }
      const wrapped = {id, ref: source.ref, data: () => value, get: path => path.split('.').reduce((v, key) => v?.[key], value)};
      current.set(id, {source, allocation, wrapped}); changes.push({type: prior ? 'modified' : 'added', doc: wrapped});
    }
    for (const [id, item] of previous) if (!current.has(id)) changes.push({type: 'removed', doc: item.wrapped});
    previous = current;
    next({docs: [...current.values()].map(item => item.wrapped), docChanges: () => changes});
  };
  const onError = value => {if (!stopped) error(value);};
  const accessQuery = partner ? scopeQuery : user.isAdmin ? collection(db, 'kioskAccess')
    : query(collection(db, 'kioskAccess'), where('clientId', '==', String(user.clientId || '').trim().toUpperCase()));
  const stopAccess = onSnapshot(accessQuery, snapshot => {
    access.clear(); snapshot.docs.forEach(item => access.set(item.id, item.data())); accessReady = true;
    if (partner) {
      const allowed = new Set(snapshot.docs.map(item => item.data().kioskDocId).filter(Boolean));
      for (const [id, stop] of listeners) if (!allowed.has(id)) {stop(); listeners.delete(id); raw.delete(id);}
      for (const id of allowed) if (!listeners.has(id)) listeners.set(id, onSnapshot(doc(db, 'kiosks', id), item => {
        if (stopped || !listeners.has(id)) return;
        if (item.exists()) raw.set(id, item); else raw.delete(id); emit();
      }, value => {
        if (stopped || !listeners.has(id)) return;
        if (value.code === 'permission-denied') {raw.delete(id); emit();} else onError(value);
      }));
    }
    emit();
  }, onError);
  const stopBase = partner ? () => {} : onSnapshot(scopeQuery, snapshot => {
    snapshot.docChanges().forEach(change => {if (change.type === 'removed') raw.delete(change.doc.id); else raw.set(change.doc.id, change.doc);});
    baseReady = true; emit();
  }, onError);
  return () => {stopped = true; stopAccess(); stopBase(); for (const stop of listeners.values()) stop();};
}
