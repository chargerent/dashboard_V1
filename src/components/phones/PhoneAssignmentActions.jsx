import {useRef, useState} from 'react';
import ConfirmationModal from '../UI/ConfirmationModal.jsx';
import {callFunctionWithAuth} from '../../utils/callableRequest.js';

export default function PhoneAssignmentActions({device, isAdmin, onChanged, onStatus}) {
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  if (!isAdmin || !device?.id) return null;
  const transitionPending = Boolean(device.assignmentTransition || device.assignmentTransitionOutcome);
  const request = (action) => setConfirmation({action, deviceId: device.id,
    stationId: device.stationId || '', label: device.stationId || device.displayName || 'this phone'});
  const confirm = async () => {
    if (!confirmation || inFlight.current) return;
    const target = confirmation;
    inFlight.current = true;
    setBusy(true);
    setConfirmation(null);
    const deleting = target.action === 'delete';
    onStatus({state: 'sending', message: deleting ? 'Deleting phone…' : 'Unassigning phone…'});
    try {
      const result = await callFunctionWithAuth(deleting ? 'phoneControl_deleteDevice' : 'phoneControl_unassignDevice', {
        deviceId: target.deviceId, expectedStationId: target.stationId, confirmed: true,
      });
      await onChanged(false);
      onStatus({state: 'success', message: result.message});
    } catch (error) {
      onStatus({state: 'error', message: error?.message || 'Could not remove this phone.'});
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return <div className="mt-3 border-t border-slate-200 pt-3">
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => request('unassign')} disabled={busy || transitionPending || !device.stationId}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40">Unassign</button>
      <button type="button" onClick={() => request('delete')} disabled={busy || transitionPending}
        className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40">Delete phone</button>
    </div>
    <p className="mt-2 text-[10px] leading-4 text-slate-500">Unassign keeps the phone in inventory. Delete removes it from device management.</p>
    <ConfirmationModal isOpen={Boolean(confirmation)} onClose={() => setConfirmation(null)} onConfirm={confirm}
      t={(key) => ({cancel: 'Cancel', confirm: 'Confirm'}[key] || key)}
      details={{title: confirmation?.action === 'delete' ? 'Delete phone?' : 'Unassign phone?',
        confirmationText: confirmation?.action === 'delete'
          ? `Delete ${confirmation.label} from Mobile Device Management and remove its kiosk assignment? Remote access will stop. Enroll the phone again to manage it. This does not factory-reset or uninstall apps from the phone.`
          : `Unassign the phone from ${confirmation?.label}? It will stay enrolled in Unassigned inventory and can be assigned to another kiosk.`}} />
  </div>;
}
