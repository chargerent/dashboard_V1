import { useCallback, useEffect, useRef, useState } from 'react';
import { getKioskPowerThreshold, isV2Kiosk } from '../utils/helpers';
import { logKioskInteraction } from '../utils/kioskInteractionDebug';
import { commandChargerId } from '../utils/ctf7';

const summarizeCommandDetails = (details) => {
  if (!details) return null;

  return {
    stationid: details.stationid,
    moduleid: details.moduleid,
    slotid: details.slotid,
    action: details.action,
    provisionid: details.provisionid,
    uiVersion: details.uiVersion,
    chargerid: details.chargerid,
    volume: details.volume,
    muted: details.muted,
    hasKioskPayload: Boolean(details.kiosk),
    hasCheckbox: Boolean(details.checkbox),
    hasLockReason: Boolean(details.lockReason),
    confirmationText: details.confirmationText,
  };
};

export default function useKioskCommandFlow({
  allStationsData,
  setEjectingSlots,
  manageIgnoredKiosk,
  onCommand,
  onFirmwareUpdateRequest,
  t,
}) {
  const [commandDetails, setCommandDetails] = useState(null);
  const [commandModalOpen, setCommandModalOpen] = useState(false);
  const stationsRef = useRef(allStationsData);

  useEffect(() => {
    stationsRef.current = allStationsData;
  }, [allStationsData]);

  useEffect(() => {
    logKioskInteraction('command-modal-state', {
      isOpen: commandModalOpen,
      details: summarizeCommandDetails(commandDetails),
    });
  }, [commandDetails, commandModalOpen]);

  const handleSlotClick = useCallback((stationid, moduleid, slotid) => {
    const confirmationText = `${t('eject_confirmation')} ${slotid}?`;
    const targetKiosk = stationsRef.current.find((kiosk) => kiosk.stationid === stationid);
    const targetModule = targetKiosk?.modules?.find((module) => module.id === moduleid);
    const targetSlot = targetModule?.slots?.find((slot) => slot.position === slotid);
    const chargerid = commandChargerId(targetSlot?.sn, targetKiosk);

    logKioskInteraction('slot-eject-handler-received', {
      stationid,
      moduleid,
      slotid,
      foundKiosk: Boolean(targetKiosk),
      foundModule: Boolean(targetModule),
      foundSlot: Boolean(targetSlot),
      chargerid: chargerid || null,
      confirmationText,
    });

    setCommandDetails({
      stationid,
      moduleid,
      slotid,
      action: 'eject specific',
      chargerid,
      confirmationText,
    });
    setCommandModalOpen(true);
  }, [t]);

  const handleLockSlotClick = useCallback((stationid, moduleid, slotid, isCurrentlyLocked) => {
    const action = isCurrentlyLocked ? 'unlock slot' : 'lock slot';
    const confirmationText = `${isCurrentlyLocked ? t('unlock_confirmation') : t('lock_confirmation')} ${slotid}?`;
    const targetKiosk = stationsRef.current.find((kiosk) => kiosk.stationid === stationid);

    let lockReason = '';
    if (isCurrentlyLocked) {
      const targetModule = targetKiosk?.modules.find((module) => module.id === moduleid);
      const targetSlot = targetModule?.slots.find((slot) => slot.position === slotid);
      if (targetSlot?.lockReason) {
        lockReason = targetSlot.lockReason;
      }
    }

    logKioskInteraction('slot-lock-handler-received', {
      stationid,
      moduleid,
      slotid,
      action,
      isCurrentlyLocked,
      foundKiosk: Boolean(targetKiosk),
      lockReason,
      confirmationText,
    });

    setCommandDetails({ stationid, moduleid, slotid, action, confirmationText, lockReason });
    setCommandModalOpen(true);
  }, [t]);

  const handleSendCommand = useCallback((confirmationResult = null) => {
    logKioskInteraction('command-modal-confirmed', {
      details: summarizeCommandDetails(commandDetails),
      confirmationResultType: typeof confirmationResult,
      confirmationResult: typeof confirmationResult === 'string' ? confirmationResult : confirmationResult || null,
    });

    setCommandModalOpen(false);

    if (!commandDetails) {
      return;
    }
    const { stationid, moduleid, slotid, action } = commandDetails;

    if (action.includes('change')) {
      manageIgnoredKiosk(stationid, false);
    }

    const regionalController = stationsRef.current.find(kiosk => kiosk.stationid === stationid)?.canadaControllerActive;
    if (!regionalController && (action.startsWith('eject') || action === 'rent' || action === 'vend')) {
      const targetKiosk = stationsRef.current.find((kiosk) => kiosk.stationid === stationid);
      if (!targetKiosk) {
        return;
      }

      const slotsToEject = [];
      const ejectStartedAt = Date.now();
      const powerThreshold = getKioskPowerThreshold(targetKiosk);
      const trackSlotForEject = (trackedModuleId, trackedSlotId, trackedChargerId = null) => {
        const normalizedSlotId = Number(trackedSlotId);
        if (!Number.isFinite(normalizedSlotId)) {
          return;
        }

        const normalizedChargerId = commandChargerId(trackedChargerId, targetKiosk);
        slotsToEject.push({
          stationid,
          moduleid: trackedModuleId,
          slotid: normalizedSlotId,
          startedAt: ejectStartedAt,
          ...(normalizedChargerId
            ? { chargerid: normalizedChargerId }
            : {}),
        });
      };

      switch (action) {
        case 'eject specific':
        case 'rent':
        case 'vend':
          trackSlotForEject(moduleid, slotid, commandDetails.chargerid);
          break;
        case 'eject module': {
          const targetModule = targetKiosk.modules.find((module) => module.id === moduleid);
          if (targetModule) {
            targetModule.slots.forEach((slot) => {
              if (slot.sn && slot.sn !== 0) {
                trackSlotForEject(targetModule.id, slot.position, slot.sn);
              }
            });
          }
          break;
        }
        case 'eject all':
          targetKiosk.modules.forEach((module) => {
            module.slots.forEach((slot) => {
              if (slot.sn && slot.sn !== 0) {
                trackSlotForEject(module.id, slot.position, slot.sn);
              }
            });
          });
          break;
        case 'eject full':
          targetKiosk.modules.forEach((module) => {
            module.slots.forEach((slot) => {
              if (slot.sn && slot.sn !== 0 && slot.batteryLevel >= powerThreshold && !slot.isLocked) {
                trackSlotForEject(module.id, slot.position, slot.sn);
              }
            });
          });
          break;
        case 'eject empty':
          targetKiosk.modules.forEach((module) => {
            module.slots.forEach((slot) => {
              if (slot.sn && slot.sn !== 0 && typeof slot.batteryLevel === 'number' && slot.batteryLevel < powerThreshold && !slot.isLocked) {
                trackSlotForEject(module.id, slot.position, slot.sn);
              }
            });
          });
          break;
        case 'eject locked':
          targetKiosk.modules.forEach((module) => {
            module.slots.forEach((slot) => {
              if (slot.isLocked) {
                trackSlotForEject(module.id, slot.position, slot.sn);
              }
            });
          });
          break;
        case 'eject locked manual':
        case 'eject locked auto':
          (Array.isArray(commandDetails.targets) ? commandDetails.targets : []).forEach((target) => {
            trackSlotForEject(target.moduleid, target.slotid, target.chargerid);
          });
          break;
        case 'eject 0e':
          targetKiosk.modules.forEach((module) => {
            module.slots.forEach((slot) => {
              if (String(slot?.sstat || '').trim().toUpperCase() === '0E') {
                trackSlotForEject(module.id, slot.position, slot.sn);
              }
            });
          });
          break;
        default:
          break;
      }

      if (slotsToEject.length > 0) {
        setEjectingSlots((prev) => {
          const nextBySlot = new Map(prev.map((slot) => [`${slot.stationid}-${slot.moduleid}-${slot.slotid}`, slot]));
          slotsToEject.forEach((slot) => {
            nextBySlot.set(`${slot.stationid}-${slot.moduleid}-${slot.slotid}`, slot);
          });
          return Array.from(nextBySlot.values());
        });
      }
    }

    const confirmationPayload = confirmationResult && typeof confirmationResult === 'object'
      ? confirmationResult
      : null;
    const lockReason = typeof confirmationResult === 'string' ? confirmationResult : null;
    const shouldChangeStatusToProvisioned = confirmationPayload?.changeStatusToProvisioned === true;
    const extraConfirmationDetails = confirmationPayload ? { ...confirmationPayload } : {};
    delete extraConfirmationDetails.changeStatusToProvisioned;
    const kioskPayload = commandDetails.action.includes('change') && shouldChangeStatusToProvisioned
      ? { ...commandDetails.kiosk, status: 'provisioned' }
      : commandDetails.kiosk;

    const details = {
      ...(commandDetails.action.includes('change') && { kiosk: kioskPayload, autoGeocode: commandDetails.autoGeocode }),
      ...((commandDetails.action === 'lock slot' || commandDetails.action === 'unlock slot' || commandDetails.action === 'eject specific' || commandDetails.action === 'rent' || commandDetails.action === 'vend') && { slotid: commandDetails.slotid, info: lockReason }),
      ...((commandDetails.action === 'eject specific' || commandDetails.action === 'vend') && commandDetails.chargerid ? { chargerid: commandDetails.chargerid } : {}),
      ...((commandDetails.action === 'eject count' || commandDetails.action === 'reboot module') && { slotid: commandDetails.slotid }),
      ...(commandDetails.action === 'eject 0e' && { targets: commandDetails.targets }),
      ...((commandDetails.action === 'eject locked manual' || commandDetails.action === 'eject locked auto') && { targets: commandDetails.targets }),
      ...(commandDetails.action === 'set volume' && { volume: commandDetails.volume, muted: commandDetails.muted === true }),
      ...extraConfirmationDetails,
    };

    onCommand(commandDetails.stationid, commandDetails.action, commandDetails.moduleid, commandDetails.provisionid, commandDetails.uiVersion, details);
  }, [commandDetails, manageIgnoredKiosk, onCommand, setEjectingSlots]);

  const handleKioskSave = useCallback((stationid, section, data, autoGeocode) => {
    const targetKiosk = stationsRef.current.find((kiosk) => kiosk.stationid === stationid);
    const normalizedStatus = String(targetKiosk?.status || '').trim().toLowerCase();
    const showProvisionStatusCheckbox = isV2Kiosk(targetKiosk) && (
      normalizedStatus === 'pending' || normalizedStatus === 'provisioned'
    );
    let action;
    if (section === 'formoptions') {
      action = 'formoptionschange';
    } else if (section === 'wifi') {
      action = isV2Kiosk(targetKiosk) ? 'wifichange' : 'infochange';
    } else if (section === 'marketingoptions') {
      action = 'marketingoptionschange';
    } else if (section === 'analyticsoptions') {
      action = 'analyticsoptionschange';
    } else if (section === 'pricing') {
      action = 'pricechange';
    } else if (section === 'hardware') {
      action = 'hardwarechange';
    } else if (section === 'ui') {
      action = 'uichange';
    } else {
      action = 'infochange';
    }

    setCommandDetails({
      stationid,
      action,
      kiosk: data,
      autoGeocode,
      confirmationText: t('save_info_confirmation'),
      checkbox: showProvisionStatusCheckbox ? {
        name: 'changeStatusToProvisioned',
        label: t('change_status_to_provisioned'),
        checked: normalizedStatus === 'provisioned',
        disabled: normalizedStatus === 'provisioned',
        helperText: normalizedStatus === 'provisioned' ? t('station_already_provisioned') : '',
      } : null,
    });
    setCommandModalOpen(true);
  }, [t]);

  const handleGeneralCommand = useCallback((stationid, action, moduleid = null, provisionid = null, uiVersion = null, details = null) => {
    let confirmationText = `Are you sure you want to ${action}?`;
    const targetKiosk = stationsRef.current.find((kiosk) => kiosk.stationid === stationid);
    const commandDetailsPayload = { stationid, action, moduleid, provisionid, uiVersion, ...details };

    logKioskInteraction('general-command-handler-received', {
      stationid,
      action,
      moduleid,
      provisionid,
      uiVersion,
      foundKiosk: Boolean(targetKiosk),
      details,
    });

    if (action === 'disable' && targetKiosk?.disabled) {
      action = 'enable';
    }

    if (action === 'activechange') {
      if (!details?.confirmationText) {
        onCommand(stationid, action, moduleid, provisionid, uiVersion, details);
        return;
      }
      confirmationText = details.confirmationText;
    }

    if (action === 'reboot') {
      confirmationText = t('reboot_confirmation');
    } else if (action === 'reload ui' && targetKiosk?.hardware?.checkoutExecution === 'local') {
      confirmationText = targetKiosk.localController?.readerRecovery === true
        ? 'Reload the screen and reconnect the card reader? Any unused card session will be cancelled first. An unresolved payment or charger release will keep the reset blocked.'
        : 'Reload the transaction flow? Reader restart requires the updated kiosk app. An unresolved payment or charger release will keep the reset blocked.';
    } else if (action === 'recover reader') {
      confirmationText = 'Reconnect the card reader? Pending payments and dispenser commands must be resolved first.';
    } else if (action === 'exit app') {
      confirmationText = 'Exit the kiosk app to Android Home or Settings? An unused card session will be cancelled safely first. Rentals will stop until the app is reopened. Active payments and unresolved charger releases will block exit.';
    } else if (action === 'ngrok connect') {
      confirmationText = t('ngrok_connect_confirmation');
    } else if (action === 'ngrok disconnect') {
      confirmationText = t('ngrok_disconnect_confirmation');
    } else if (action === 'ssh connect') {
      confirmationText = t('ssh_connect_confirmation');
    } else if (action === 'ssh disconnect') {
      confirmationText = t('ssh_disconnect_confirmation');
    } else if (action === 'enable') {
      confirmationText = t(targetKiosk?.hardware?.checkoutExecution === 'local' ? 'enable_rentals_confirmation' : 'enable_confirmation');
    } else if (action === 'disable') {
      confirmationText = t(targetKiosk?.hardware?.checkoutExecution === 'local' || targetKiosk?.canadaControllerActive ?
        'disable_rentals_confirmation' : 'disable_confirmation');
    } else if (action === 'eject module') {
      confirmationText = `${t('eject_module_confirmation')}?`;
      commandDetailsPayload.slotid = moduleid;
    } else if (action === 'eject 0e') {
      confirmationText = t('eject_0e_confirmation');
    } else if (action === 'eject locked manual') {
      confirmationText = t('eject_locked_manual_confirmation');
    } else if (action === 'eject locked auto') {
      confirmationText = t('eject_locked_auto_confirmation');
    } else if (action === 'reboot module') {
      confirmationText = `${t('reboot_module_confirmation')} ${moduleid}?`;
      commandDetailsPayload.slotid = moduleid;
    } else if (action === 'start charge module') {
      confirmationText = `${t('start_charge_module_confirmation')} ${moduleid}?`;
    } else if (action === 'stop charge module') {
      confirmationText = `${t('stop_charge_module_confirmation')} ${moduleid}?`;
    } else if (action === 'disable module') {
      confirmationText = `Turn ${moduleid} OFF? Chargers in this module will not be rented.`;
    } else if (action === 'enable module') {
      confirmationText = `Turn ${moduleid} ON?`;
    } else if (action === 'update flow' && uiVersion) {
      confirmationText = t('update_flow_confirmation').replace('{version}', uiVersion);
    } else if (action === 'update ui' && uiVersion) {
      confirmationText = t('update_ui_confirmation').replace('{version}', uiVersion);
    } else if (action === 'update module') {
      if (typeof onFirmwareUpdateRequest === 'function' && isV2Kiosk(targetKiosk)) {
        onFirmwareUpdateRequest({
          stationid,
          moduleid,
          action,
          kiosk: targetKiosk,
        });
        return;
      }
      confirmationText = `${t('update_module_confirmation')} ${moduleid}?`;
    } else if (action === 'lock module') {
      confirmationText = `${t('lock_module_confirmation')}?`;
      commandDetailsPayload.slotid = moduleid;
    } else if (action === 'refund') {
      onCommand(stationid, 'refund', null, null, null, details);
      return;
    } else if (action === 'set volume') {
      confirmationText = `${t('set_volume_confirmation')} ${details?.volume ?? 0}%?`;
    } else if (action === 'rent') {
      confirmationText = t('rent_confirmation');
    } else if (action === 'eject count') {
      confirmationText = `${t('eject_count_confirmation')} ${details.slotid} ${t('chargers')}?`;
    } else if (action === 'moduleorderchange') {
      confirmationText = details?.confirmationText || 'Move this module to the new physical position?';
    }

    commandDetailsPayload.action = action;
    commandDetailsPayload.confirmationText = confirmationText;
    setCommandDetails(commandDetailsPayload);
    setCommandModalOpen(true);
  }, [onCommand, onFirmwareUpdateRequest, t]);

  return {
    commandDetails,
    commandModalOpen,
    setCommandModalOpen,
    handleGeneralCommand,
    handleKioskSave,
    handleLockSlotClick,
    handleSendCommand,
    handleSlotClick,
  };
}
