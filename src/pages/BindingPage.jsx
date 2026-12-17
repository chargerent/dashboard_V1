import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase-config';
import CommandStatusToast from '../components/UI/CommandStatusToast.jsx';
import DashboardPageActions from '../components/UI/DashboardPageActions.jsx';
import { callFunctionWithAuth } from '../utils/callableRequest.js';
import { buildStationQrUrl, normalizeStationId, parseStationQrInput } from '../utils/stationQr.js';
import { parseCtf7ModuleId } from '../utils/ctf7.js';

const COUNTRY_OPTIONS = [
  { code: 'CA', label: 'Canada' },
  { code: 'FR', label: 'France' },
  { code: 'US', label: 'United States' },
];

const KIOSK_TYPE_OPTIONS = ['CT3', 'CT4', 'CT8', 'CT12', 'CK24', 'CK40', 'CK48', 'CTF7'];
const DEFAULT_KIOSK_TYPE = 'CT8';

function normalizeModuleId(moduleId) {
  return String(moduleId || '').trim();
}

function extractDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function safeDecodeValue(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeMacHex(value) {
  const normalized = String(value || '').trim().replace(/[:-]/g, '').toUpperCase();
  return /^[0-9A-F]{12}$/.test(normalized) ? normalized : '';
}

function convertMacToModuleId(value) {
  const normalizedMac = normalizeMacHex(value);
  return normalizedMac ? `1000${BigInt(`0x${normalizedMac}`).toString(10)}` : '';
}

function findUuidParam(value) {
  const match = String(value || '').match(/(?:^|[?&])uuid=([^&#\s]+)/i);
  return match ? safeDecodeValue(match[1]) : '';
}

function findStandalone15Digit(value) {
  const match = String(value || '').match(/(?:^|[^0-9])([0-9]{15})(?![0-9])/);
  return match ? match[1] : '';
}

function isNewKioskStation(stationid) {
  return /^(CA|FR|US)[89]\d{3}$/.test(normalizeStationId(stationid));
}

function isBindingStationId(stationid) {
  return /^(CA|FR|US)\d{4}$/.test(normalizeStationId(stationid));
}

function getCountryFromStationId(stationid) {
  const normalized = normalizeStationId(stationid);

  if (normalized.startsWith('CA')) return 'CA';
  if (normalized.startsWith('FR')) return 'FR';
  if (normalized.startsWith('US')) return 'US';
  return '';
}

function normalizeKioskType(value) {
  const normalizedType = String(value || '').trim().toUpperCase();
  return KIOSK_TYPE_OPTIONS.includes(normalizedType) ? normalizedType : DEFAULT_KIOSK_TYPE;
}

function parseModuleScanInput(value) {
  const rawValue = String(value || '').trim();

  if (!rawValue) {
    return { mode: 'empty', moduleId: '' };
  }

  const decodedValue = safeDecodeValue(rawValue);
  const compactValue = decodedValue.replace(/\s+/g, '');
  const uuidParam = findUuidParam(compactValue);

  if (uuidParam) {
    const parsedUuid = parseModuleScanInput(uuidParam);
    if (parsedUuid.moduleId) {
      return parsedUuid;
    }
  }

  const colonMacMatch = compactValue.match(/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/);
  if (colonMacMatch) {
    const macModuleId = convertMacToModuleId(colonMacMatch[0]);
    if (macModuleId) {
      return { mode: 'mac', moduleId: macModuleId };
    }
  }

  const semicolonFields = compactValue.split(';').map((part) => part.trim()).filter(Boolean);
  if (semicolonFields.length > 1) {
    const firstField = semicolonFields[0];
    const firstFieldImei = findStandalone15Digit(firstField);
    if (firstFieldImei) {
      return { mode: 'imei', moduleId: firstFieldImei };
    }

    const firstFieldDigits = extractDigits(firstField);
    if (firstFieldDigits.length >= 15) {
      return { mode: 'imei', moduleId: firstFieldDigits.slice(0, 15) };
    }

    const hexField = semicolonFields.find((part) => /^[0-9A-Fa-f]{12}$/.test(part));
    if (hexField) {
      const macModuleId = convertMacToModuleId(hexField);
      if (macModuleId) {
        return { mode: 'mac', moduleId: macModuleId };
      }
    }
  }

  const imeiValue = findStandalone15Digit(compactValue);
  if (imeiValue) {
    return { mode: 'imei', moduleId: imeiValue };
  }

  const compactDigits = extractDigits(compactValue);
  if (/[^0-9]/.test(compactValue) && compactDigits.length >= 15) {
    return { mode: 'imei', moduleId: compactDigits.slice(-15) };
  }

  const bareHexMatch = compactValue.match(/\b[0-9A-Fa-f]{12}\b/);
  if (bareHexMatch) {
    const macModuleId = convertMacToModuleId(bareHexMatch[0]);
    if (macModuleId) {
      return { mode: 'mac', moduleId: macModuleId };
    }
  }

  if (/^[0-9A-Za-z_-]+$/.test(compactValue)) {
    return { mode: 'literal', moduleId: normalizeModuleId(rawValue) };
  }

  return { mode: 'invalid', moduleId: '' };
}

function moduleIdsEquivalent(left, right) {
  const leftValue = normalizeModuleId(left);
  const rightValue = normalizeModuleId(right);

  if (!leftValue || !rightValue) {
    return false;
  }

  if (leftValue === rightValue) {
    return true;
  }

  const leftParsed = parseModuleScanInput(leftValue);
  const rightParsed = parseModuleScanInput(rightValue);
  const leftCanonical = normalizeModuleId(leftParsed.moduleId || leftValue);
  const rightCanonical = normalizeModuleId(rightParsed.moduleId || rightValue);

  if (!leftCanonical || !rightCanonical) {
    return false;
  }

  if (leftCanonical === rightCanonical) {
    return true;
  }

  if (/^1000\d+$/.test(leftCanonical) && leftCanonical.slice(4) === rightCanonical) {
    return true;
  }

  if (/^1000\d+$/.test(rightCanonical) && rightCanonical.slice(4) === leftCanonical) {
    return true;
  }

  return false;
}

function findBoundModuleById(kiosks, moduleId) {
  const kioskList = Array.isArray(kiosks) ? kiosks : [];

  for (const kiosk of kioskList) {
    const modules = Array.isArray(kiosk?.modules) ? kiosk.modules : [];
    const matchedModule = modules.find((module) => moduleIdsEquivalent(module?.id, moduleId));
    if (matchedModule) {
      return { kiosk, module: matchedModule };
    }
  }

  return null;
}

function findKioskByStationId(kiosks, stationid) {
  const normalizedStationid = normalizeStationId(stationid);
  if (!normalizedStationid) {
    return null;
  }

  const kioskList = Array.isArray(kiosks) ? kiosks : [];
  return kioskList.find((kiosk) => normalizeStationId(kiosk?.stationid) === normalizedStationid) || null;
}

export default function BindingPage({
  t,
  onLogout,
  onNavigateToDashboard,
  onNavigateToAdmin,
  currentUser,
  allStationsData,
}) {
  const canManageBindings = currentUser?.username === 'chargerent' ||
    currentUser?.features?.binding === true ||
    currentUser?.commands?.binding === true;

  const stationQrInputRef = useRef(null);
  const moduleIdInputRef = useRef(null);
  const [stationQrInput, setStationQrInput] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [kioskType, setKioskType] = useState(DEFAULT_KIOSK_TYPE);
  const [ctf7MachineSN, setCtf7MachineSN] = useState('');
  const [stationInfo, setStationInfo] = useState({ stationid: '', qrUrl: '' });
  const [pageError, setPageError] = useState('');
  const [moveError, setMoveError] = useState('');
  const [status, setStatus] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(auth.currentUser || null);
  const [moveSourceCountry, setMoveSourceCountry] = useState('');
  const [moveSourceStationId, setMoveSourceStationId] = useState('');
  const [moveModuleId, setMoveModuleId] = useState('');
  const [moveDestinationMode, setMoveDestinationMode] = useState('existing');
  const [moveDestinationStationId, setMoveDestinationStationId] = useState('');
  const [moveDestinationCountry, setMoveDestinationCountry] = useState('');
  const [moveDestinationKioskType, setMoveDestinationKioskType] = useState(DEFAULT_KIOSK_TYPE);
  const [moveNewStationId, setMoveNewStationId] = useState('');
  const [loadingMoveNextStation, setLoadingMoveNextStation] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user || null);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    stationQrInputRef.current?.focus();
  }, []);

  const ensureSignedIn = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Not signed in');
    }

    await auth.currentUser.getIdToken(true);
    return auth.currentUser;
  }, []);

  const syncStationInfo = useCallback((nextStationid) => {
    const normalizedStationid = normalizeStationId(nextStationid);
    setStationInfo({
      stationid: normalizedStationid,
      qrUrl: buildStationQrUrl(normalizedStationid),
    });
    setStationQrInput(normalizedStationid);
  }, []);

  const syncMoveDestinationInfo = useCallback((payload) => {
    const nextStationid = String(payload?.nextStationid || payload?.stationid || '').trim().toUpperCase();
    setMoveNewStationId(nextStationid);
  }, []);

  const loadMoveNextStation = useCallback(async (selectedCountry, selectedKioskType = moveDestinationKioskType) => {
    if (!canManageBindings || !selectedCountry) {
      setMoveNewStationId('');
      return;
    }

    if (!firebaseUser) {
      setMoveError('Not signed in');
      setMoveNewStationId('');
      return;
    }

    setLoadingMoveNextStation(true);
    setMoveError('');

    try {
      await ensureSignedIn();
      const response = await callFunctionWithAuth('stationBinding_getNextStation', {
        country: selectedCountry,
        kioskType: normalizeKioskType(selectedKioskType),
      });
      syncMoveDestinationInfo(response || {});
    } catch (error) {
      console.error(error);
      setMoveNewStationId('');
      setMoveError(error?.message || t('fetch_next_station_failed'));
    } finally {
      setLoadingMoveNextStation(false);
    }
  }, [canManageBindings, ensureSignedIn, firebaseUser, moveDestinationKioskType, syncMoveDestinationInfo, t]);

  useEffect(() => {
    if (!moveSourceStationId) {
      setMoveModuleId('');
      return;
    }

    const sourceStillExists = (allStationsData || []).some(
      (kiosk) =>
        isNewKioskStation(kiosk?.stationid) &&
        normalizeStationId(kiosk?.stationid) === moveSourceStationId,
    );

    if (!sourceStillExists) {
      setMoveSourceStationId('');
      setMoveModuleId('');
    }
  }, [allStationsData, moveSourceStationId]);

  useEffect(() => {
    if (moveDestinationMode !== 'new') {
      setMoveNewStationId('');
      return;
    }

    if (!moveDestinationCountry) {
      setMoveNewStationId('');
      return;
    }

    loadMoveNextStation(moveDestinationCountry, moveDestinationKioskType);
  }, [loadMoveNextStation, moveDestinationCountry, moveDestinationKioskType, moveDestinationMode]);

  const newKioskStations = (allStationsData || [])
    .filter((kiosk) => isNewKioskStation(kiosk?.stationid))
    .sort((left, right) => normalizeStationId(left?.stationid).localeCompare(normalizeStationId(right?.stationid)));
  const filteredSourceStations = moveSourceCountry ? newKioskStations.filter(
    (kiosk) => getCountryFromStationId(kiosk?.stationid) === moveSourceCountry,
  ) : [];
  const selectedSourceKiosk = newKioskStations.find(
    (kiosk) => normalizeStationId(kiosk?.stationid) === moveSourceStationId,
  ) || null;
  const selectedSourceModules = Array.isArray(selectedSourceKiosk?.modules) ? selectedSourceKiosk.modules : [];
  const selectedSourceModule = selectedSourceModules.find(
    (module) => normalizeModuleId(module?.id) === moveModuleId,
  ) || null;
  const availableDestinationStations = moveDestinationCountry ? newKioskStations.filter(
    (kiosk) =>
      normalizeStationId(kiosk?.stationid) !== moveSourceStationId &&
      getCountryFromStationId(kiosk?.stationid) === moveDestinationCountry,
  ) : [];
  const normalizedMoveNewStationId = normalizeStationId(moveNewStationId);
  const moveNewStationIdIsValid = isBindingStationId(normalizedMoveNewStationId) &&
    getCountryFromStationId(normalizedMoveNewStationId) === moveDestinationCountry;
  const moveNewStationIdExists = newKioskStations.some(
    (kiosk) => normalizeStationId(kiosk?.stationid) === normalizedMoveNewStationId,
  );
  const moveNewStationIdError = normalizedMoveNewStationId && !moveNewStationIdIsValid ?
    t('new_station_id_invalid') :
    (moveNewStationIdExists ? t('new_station_id_exists') : '');

  useEffect(() => {
    if (!selectedSourceKiosk) {
      setMoveModuleId('');
      return;
    }

    const nextModules = Array.isArray(selectedSourceKiosk.modules) ? selectedSourceKiosk.modules : [];
    const hasSelectedModule = nextModules.some(
      (module) => normalizeModuleId(module?.id) === moveModuleId,
    );

    if (!hasSelectedModule) {
      setMoveModuleId(normalizeModuleId(nextModules[0]?.id || ''));
    }

    if (!moveDestinationCountry) {
      setMoveDestinationCountry(getCountryFromStationId(selectedSourceKiosk.stationid));
    }

    setMoveDestinationKioskType(normalizeKioskType(selectedSourceKiosk.hardware?.type));
  }, [moveDestinationCountry, moveModuleId, selectedSourceKiosk]);

  useEffect(() => {
    if (
      moveDestinationStationId &&
      (
        moveDestinationStationId === moveSourceStationId ||
        getCountryFromStationId(moveDestinationStationId) !== moveDestinationCountry
      )
    ) {
      setMoveDestinationStationId('');
    }
  }, [moveDestinationCountry, moveDestinationStationId, moveSourceStationId]);

  const focusStationQrInput = useCallback(() => {
    setTimeout(() => {
      stationQrInputRef.current?.focus();
    }, 0);
  }, []);

  const focusModuleInput = useCallback(() => {
    setTimeout(() => {
      moduleIdInputRef.current?.focus();
    }, 0);
  }, []);

  const resetBindingForm = useCallback(() => {
    setCtf7MachineSN('');
    setStationQrInput('');
    setModuleId('');
    setStationInfo({ stationid: '', qrUrl: '' });
    setPageError('');
    focusStationQrInput();
  }, [focusStationQrInput]);

  const commitStationQrInput = useCallback((rawValue, shouldFocusModule = false) => {
    const parsedValue = parseStationQrInput(rawValue);

    if (!isBindingStationId(parsedValue.stationid)) {
      setStationInfo({ stationid: '', qrUrl: '' });
      setPageError(t('station_qr_invalid'));
      return false;
    }

    syncStationInfo(parsedValue.stationid);
    setPageError('');

    if (shouldFocusModule) {
      focusModuleInput();
    }

    return true;
  }, [focusModuleInput, syncStationInfo, t]);

  useEffect(() => {
    const trimmedStationQrInput = stationQrInput.trim();

    if (!trimmedStationQrInput) {
      setStationInfo({ stationid: '', qrUrl: '' });
      setPageError('');
      return;
    }

    const parsedValue = parseStationQrInput(trimmedStationQrInput);

    if (parsedValue.mode === 'manual') {
      setStationInfo({
        stationid: parsedValue.stationid,
        qrUrl: isBindingStationId(parsedValue.stationid) ? buildStationQrUrl(parsedValue.stationid) : '',
      });
      setPageError('');
      return;
    }

    const timeoutId = setTimeout(() => {
      if (parsedValue.mode === 'qr') {
        commitStationQrInput(trimmedStationQrInput, true);
        return;
      }

      setStationInfo({ stationid: '', qrUrl: '' });
      setPageError(t('station_qr_invalid'));
    }, 120);

    return () => clearTimeout(timeoutId);
  }, [commitStationQrInput, stationQrInput, t]);

  const handleStationQrInputChange = useCallback((event) => {
    setStationQrInput(event.target.value);
  }, []);

  const handleStationQrInputKeyDown = useCallback((event) => {
    if (event.key !== 'Enter' && event.key !== 'Tab') {
      return;
    }

    if (commitStationQrInput(event.currentTarget.value, true)) {
      event.preventDefault();
    }
  }, [commitStationQrInput]);

  const commitModuleInput = useCallback((rawValue) => {
    if (kioskType === 'CTF7') return false;
    const parsedValue = parseModuleScanInput(rawValue);

    if (!parsedValue.moduleId || parsedValue.mode === 'literal' || parsedValue.mode === 'invalid') {
      return false;
    }

    if (normalizeModuleId(rawValue) !== parsedValue.moduleId) {
      setModuleId(parsedValue.moduleId);
    }

    return true;
  }, [kioskType]);

  useEffect(() => {
    const trimmedModuleId = moduleId.trim();

    if (!trimmedModuleId) {
      return;
    }

    const timeoutId = setTimeout(() => {
      commitModuleInput(trimmedModuleId);
    }, 120);

    return () => clearTimeout(timeoutId);
  }, [commitModuleInput, moduleId]);

  const handleModuleInputChange = useCallback((event) => {
    setModuleId(event.target.value);
  }, []);

  const handleModuleInputKeyDown = useCallback((event) => {
    if (event.key !== 'Enter' && event.key !== 'Tab') {
      return;
    }

    if (commitModuleInput(event.currentTarget.value)) {
      event.preventDefault();
    }
  }, [commitModuleInput]);

  const showBindingError = useCallback((message, target = 'module') => {
    setStatus({ state: 'error', message });

    if (target === 'station') {
      focusStationQrInput();
      return;
    }

    moduleIdInputRef.current?.focus();
  }, [focusStationQrInput]);

  const resolveModuleRequest = useCallback(() => {
    const rawModuleValue = normalizeModuleId(moduleId);

    if (!rawModuleValue) {
      return { error: t('module_id_required') };
    }

    const parsedValue = kioskType === 'CTF7' ? {
      mode: 'literal', moduleId: parseCtf7ModuleId(rawModuleValue),
    } : parseModuleScanInput(rawModuleValue);

    if (parsedValue.mode === 'invalid' || !parsedValue.moduleId) {
      return { error: t('module_scan_invalid') };
    }

    const resolvedModuleId = normalizeModuleId(parsedValue.moduleId || rawModuleValue);
    const matchedBinding = findBoundModuleById(allStationsData, resolvedModuleId) ||
      (resolvedModuleId !== rawModuleValue ? findBoundModuleById(allStationsData, rawModuleValue) : null);

    return {
      matchedBinding,
      parsedValue,
      resolvedModuleId,
    };
  }, [allStationsData, kioskType, moduleId, t]);

  const resolveUnbindRequest = useCallback(() => {
    const requestedStationid = normalizeStationId(stationInfo.stationid);
    const rawModuleValue = normalizeModuleId(moduleId);

    if (!requestedStationid && !rawModuleValue) {
      return { error: t('unbind_identifier_required'), target: 'station' };
    }

    const matchedStation = requestedStationid ?
      findKioskByStationId(allStationsData, requestedStationid) :
      null;

    let moduleResolution = null;
    if (rawModuleValue) {
      moduleResolution = resolveModuleRequest();
      if (moduleResolution.error) {
        return { error: moduleResolution.error, target: 'module' };
      }
    }

    const matchedModuleStationid = normalizeStationId(
      moduleResolution?.matchedBinding?.kiosk?.stationid,
    );

    if (
      requestedStationid &&
      matchedModuleStationid &&
      matchedModuleStationid !== requestedStationid
    ) {
      return { error: t('unbind_identifier_mismatch'), target: 'module' };
    }

    if (moduleResolution) {
      return {
        requestModuleId: moduleResolution.matchedBinding?.module?.id || moduleResolution.resolvedModuleId,
        requestStationid: requestedStationid || matchedModuleStationid,
        requestCountry: getCountryFromStationId(requestedStationid || matchedModuleStationid),
      };
    }

    if (!matchedStation) {
      return {
        error: `${t('binding_station_not_found')}: ${requestedStationid}`,
        target: 'station',
      };
    }

    const stationModules = Array.isArray(matchedStation.modules) ?
      matchedStation.modules.filter((module) => normalizeModuleId(module?.id)) :
      [];

    if (stationModules.length === 0) {
      return {
        error: `${t('binding_station_not_found')}: ${requestedStationid}`,
        target: 'station',
      };
    }

    if (stationModules.length > 1) {
      return { error: t('unbind_station_multiple_modules'), target: 'module' };
    }

    return {
      requestModuleId: normalizeModuleId(stationModules[0]?.id),
      requestStationid: requestedStationid,
      requestCountry: getCountryFromStationId(requestedStationid),
    };
  }, [allStationsData, moduleId, resolveModuleRequest, stationInfo.stationid, t]);

  const normalizedStationId = normalizeStationId(stationInfo.stationid);
  const normalizedModuleId = normalizeModuleId(moduleId);
  const bindingCountry = isBindingStationId(normalizedStationId) ?
    getCountryFromStationId(normalizedStationId) :
    '';
  const isFormActive = Boolean(bindingCountry);
  const canUnbind = Boolean(normalizedStationId || normalizedModuleId);
  const moveFormReady = Boolean(moveSourceStationId && moveModuleId);

  const handleBind = useCallback(async () => {
    if (!normalizedStationId) {
      setPageError(t('station_qr_required'));
      setStatus({ state: 'error', message: t('station_qr_required') });
      focusStationQrInput();
      return;
    }

    if (!bindingCountry) {
      setPageError(t('station_qr_invalid'));
      setStatus({ state: 'error', message: t('station_qr_invalid') });
      focusStationQrInput();
      return;
    }

    const existingStation = (allStationsData || []).find(
      (kiosk) => normalizeStationId(kiosk?.stationid) === normalizedStationId,
    );

    const addingCtf7 = kioskType === 'CTF7' && existingStation?.hardware?.type === 'CTF7';
    if (existingStation && !addingCtf7) {
      setPageError('');
      showBindingError(`${t('binding_station_exists')}: ${normalizedStationId}`, 'station');
      return;
    }

    const moduleResolution = resolveModuleRequest();
    if (moduleResolution.error) {
      setPageError('');
      showBindingError(moduleResolution.error, 'module');
      return;
    }

    if (moduleResolution.matchedBinding) {
      const existingStationId = normalizeStationId(moduleResolution.matchedBinding.kiosk?.stationid);
      setPageError('');
      showBindingError(`${t('binding_module_exists')}: ${existingStationId}`, 'module');
      return;
    }

    if (!moduleResolution.resolvedModuleId) {
      setPageError('');
      showBindingError(t('module_scan_invalid'), 'module');
      return;
    }

    if (moduleResolution.resolvedModuleId !== moduleId) {
      setModuleId(moduleResolution.resolvedModuleId);
    }

    setPageError('');
    setStatus({ state: 'sending', message: `${t('bind_module')}...` });

    try {
      await ensureSignedIn();
      const payload = await callFunctionWithAuth('stationBinding_bindModule', {
        country: bindingCountry,
        stationid: normalizedStationId,
        moduleId: moduleResolution.resolvedModuleId,
        kioskType,
        ...(kioskType === 'CTF7' ? {machineSN: ctf7MachineSN.trim()} : {}),
        ...(addingCtf7 ? {addToStation: true} : {}),
      });

      resetBindingForm();
      setStatus({ state: 'success', message: payload?.message || t('command_success') });
    } catch (error) {
      console.error(error);
      setStatus({ state: 'error', message: error?.message || t('command_failed') });
    }
  }, [
    allStationsData,
    bindingCountry,
    ensureSignedIn,
    focusStationQrInput,
    kioskType,
    ctf7MachineSN,
    moduleId,
    normalizedStationId,
    resetBindingForm,
    resolveModuleRequest,
    showBindingError,
    t,
  ]);

  const handleUnbind = useCallback(async () => {
    if (stationQrInput.trim() && !normalizedStationId) {
      setPageError(t('station_qr_invalid'));
      setStatus({ state: 'error', message: t('station_qr_invalid') });
      focusStationQrInput();
      return;
    }

    const unbindRequest = resolveUnbindRequest();
    if (unbindRequest.error) {
      setPageError('');
      showBindingError(unbindRequest.error, unbindRequest.target || 'module');
      return;
    }

    const requestModuleId = normalizeModuleId(unbindRequest.requestModuleId);
    const requestStationid = normalizeStationId(unbindRequest.requestStationid);
    const requestCountry = String(unbindRequest.requestCountry || '').trim().toUpperCase();

    if (!requestModuleId) {
      setPageError('');
      showBindingError(t('module_scan_invalid'), 'module');
      return;
    }

    if (requestModuleId !== moduleId) {
      setModuleId(requestModuleId);
    }

    setPageError('');
    setStatus({ state: 'sending', message: `${t('unbind_module')}...` });

    try {
      await ensureSignedIn();
      const payload = await callFunctionWithAuth('stationBinding_unbindModule', {
        country: requestCountry,
        stationid: requestStationid,
        moduleId: requestModuleId,
      });

      resetBindingForm();
      setStatus({ state: 'success', message: payload?.message || t('command_success') });
    } catch (error) {
      console.error(error);
      setStatus({ state: 'error', message: error?.message || t('command_failed') });
    }
  }, [
    ensureSignedIn,
    focusStationQrInput,
    moduleId,
    normalizedStationId,
    resetBindingForm,
    resolveUnbindRequest,
    stationQrInput,
    showBindingError,
    t,
  ]);

  const handleMoveModule = useCallback(async () => {
    if (!moveSourceStationId) {
      setStatus({ state: 'error', message: t('select_source_station') });
      return;
    }

    if (!moveModuleId) {
      setStatus({ state: 'error', message: t('select_source_module') });
      return;
    }

    if (moveDestinationMode === 'existing' && !moveDestinationStationId) {
      setStatus({ state: 'error', message: t('select_destination_station') });
      return;
    }

    if (moveDestinationMode === 'new' && (!moveNewStationIdIsValid || moveNewStationIdExists)) {
      const message = moveNewStationIdError || t('new_station_id_invalid');
      setMoveError(message);
      setStatus({ state: 'error', message });
      return;
    }

    setStatus({ state: 'sending', message: `${t('move_module_button')}...` });
    setMoveError('');

    try {
      await ensureSignedIn();
      const payload = await callFunctionWithAuth('stationBinding_moveModule', {
        sourceStationid: moveSourceStationId,
        moduleId: moveModuleId,
        createNewStation: moveDestinationMode === 'new',
        destinationStationid: moveDestinationMode === 'new' ?
          normalizedMoveNewStationId :
          moveDestinationStationId,
        destinationCountry: moveDestinationMode === 'new' ? moveDestinationCountry : '',
        kioskType: moveDestinationMode === 'new' ? moveDestinationKioskType : '',
      });

      setMoveSourceStationId('');
      setMoveModuleId('');
      if (moveDestinationMode === 'new') {
        syncMoveDestinationInfo(payload || {});
        if (!payload?.nextStationid) {
          await loadMoveNextStation(moveDestinationCountry, moveDestinationKioskType);
        }
      }
      setStatus({ state: 'success', message: payload?.message || t('command_success') });
    } catch (error) {
      console.error(error);
      setMoveError(error?.message || t('command_failed'));
      setStatus({ state: 'error', message: error?.message || t('command_failed') });
    }
  }, [
    ensureSignedIn,
    loadMoveNextStation,
    moveDestinationCountry,
    moveDestinationKioskType,
    moveDestinationMode,
    moveDestinationStationId,
    moveModuleId,
    moveNewStationIdError,
    moveNewStationIdExists,
    moveNewStationIdIsValid,
    moveSourceStationId,
    normalizedMoveNewStationId,
    syncMoveDestinationInfo,
    t,
  ]);

  if (!canManageBindings) {
    return (
      <div className="min-h-screen bg-gray-100 px-4 py-10">
        <div className="mx-auto max-w-3xl rounded-lg bg-white p-8 shadow-md">
          <h1 className="text-2xl font-bold text-gray-900">{t('module_binding')}</h1>
          <p className="mt-3 text-sm text-gray-600">{t('no_binding_access')}</p>
          <DashboardPageActions
            className="mt-6 justify-start"
            onNavigateToDashboard={onNavigateToDashboard}
            onNavigateToAdmin={onNavigateToAdmin}
            onLogout={onLogout}
            t={t}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100">
      <CommandStatusToast status={status} onDismiss={() => setStatus(null)} />

      <header className="bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <h1 className="text-xl font-bold text-gray-900">{t('module_binding')}</h1>
          <DashboardPageActions
            onNavigateToDashboard={onNavigateToDashboard}
            onNavigateToAdmin={onNavigateToAdmin}
            onLogout={onLogout}
            t={t}
          />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <section className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
          <div className="space-y-6">
            <div className="rounded-lg bg-white shadow-md">
              <div className="border-b border-gray-200 px-6 py-6">
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-600">{t('module_binding')}</p>
              </div>

              <div className="space-y-8 px-6 py-6">
                <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-4 text-sm text-blue-800">
                  {t('station_qr_hint')}
                </div>

                <div className="grid gap-5">
                  <label className="block">
                    <span className="mb-2 block text-sm font-semibold text-gray-700">{t('station_qr_scan')}</span>
                    <input
                      ref={stationQrInputRef}
                      type="text"
                      value={stationQrInput}
                      onChange={handleStationQrInputChange}
                      onKeyDown={handleStationQrInputKeyDown}
                      placeholder="https://chargerent.online/stations/qr?id=US8001"
                      className="w-full rounded-md border border-gray-300 bg-white px-4 py-3 font-mono text-sm text-gray-700 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                    />
                  </label>

                  <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.22em] text-blue-700">{t('station_id')}</p>
                    <p className="mt-1 text-2xl font-bold tracking-[0.08em] text-gray-900">
                      {normalizedStationId || '--'}
                    </p>
                  </div>

                  <div>
                    <p className="mb-3 text-xs font-semibold uppercase tracking-[0.24em] text-gray-500">{t('kiosk_type')}</p>
                    <div className="flex flex-wrap gap-2 rounded-lg border border-gray-200 bg-gray-100 p-1">
                      {KIOSK_TYPE_OPTIONS.map((option) => {
                        const active = kioskType === option;
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => setKioskType(option)}
                            className={`rounded-md px-4 py-2 text-sm font-bold transition ${
                              active
                                ? 'bg-blue-600 text-white shadow-sm'
                                : 'text-gray-600 hover:bg-white hover:text-gray-900'
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="block">
                    <span className="mb-2 block text-sm font-semibold text-gray-700">{t('manufacturer_module_id')}</span>
                    <input
                      ref={moduleIdInputRef}
                      type="text"
                      value={moduleId}
                      onChange={handleModuleInputChange}
                      onKeyDown={handleModuleInputKeyDown}
                      placeholder={kioskType === 'CTF7' ? 'ZDHW0726090' : '867652077228617'}
                      className="w-full rounded-md border border-gray-300 bg-white px-4 py-3 text-sm font-medium text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
                    />
                  </label>
                  {kioskType === 'CTF7' && (
                    <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-gray-700">
                      <p>One CTF7 unit is one module with seven slots. Enter its label serial above. The module keeps this identity when assigned to another station.</p>
                      <label className="block">
                        <span className="mb-2 block font-semibold">Reported machine serial (optional)</span>
                        <input type="text" value={ctf7MachineSN} onChange={(event) => setCtf7MachineSN(event.target.value)}
                          maxLength={10} placeholder="10 characters from the unit login"
                          className="w-full rounded-md border border-gray-300 bg-white px-4 py-3 font-mono" />
                      </label>
                      <p>Leave this blank until the unit connects. Rentals stay disabled until its seven physical slots are verified.</p>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <button
                    type="button"
                    onClick={handleBind}
                    disabled={!isFormActive || !normalizedModuleId || !stationInfo.stationid}
                    className="inline-flex flex-1 items-center justify-center rounded-md bg-green-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-green-300"
                  >
                    {t('bind_module')}
                  </button>
                  <button
                    type="button"
                    onClick={handleUnbind}
                    disabled={!canUnbind}
                    className="inline-flex flex-1 items-center justify-center rounded-md bg-red-500 px-5 py-3 text-sm font-bold text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:bg-red-300"
                  >
                    {t('unbind_module')}
                  </button>
                </div>

                {pageError && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {pageError}
                  </div>
                )}
              </div>
            </div>

            {canManageBindings && (
              <div className="rounded-lg bg-white shadow-md">
                <div className="border-b border-gray-200 px-6 py-6">
                  <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-600">{t('move_module_title')}</p>
                  <h3 className="mt-2 text-2xl font-bold text-gray-900">{t('move_module_heading')}</h3>
                  <p className="mt-3 max-w-3xl text-sm leading-6 text-gray-600">{t('move_module_subtitle')}</p>
                </div>

                <div className="space-y-6 px-6 py-6">
                  <div className="space-y-3">
                    <div>
                      <p className="mb-2 text-sm font-semibold text-gray-700">{t('source_country')}</p>
                      <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-1">
                        {COUNTRY_OPTIONS.map((option) => {
                          const active = moveSourceCountry === option.code;
                          return (
                            <button
                              key={option.code}
                              type="button"
                              onClick={() => {
                                setMoveSourceCountry(option.code);
                                setMoveSourceStationId('');
                                setMoveModuleId('');
                              }}
                              className={`rounded-md px-4 py-2 text-sm font-bold transition ${
                                active
                                  ? 'bg-blue-600 text-white shadow-sm'
                                  : 'text-gray-600 hover:bg-white hover:text-gray-900'
                              }`}
                            >
                              {option.code}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-gray-700">{t('source_station')}</span>
                        <select
                          value={moveSourceStationId}
                          onChange={(event) => setMoveSourceStationId(normalizeStationId(event.target.value))}
                          disabled={!moveSourceCountry}
                          className="w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 py-2 text-xs font-medium text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 sm:px-3 sm:text-sm"
                        >
                          <option value="">{moveSourceCountry ? t('select_source_station') : t('select_country_first')}</option>
                          {filteredSourceStations.map((kiosk) => (
                            <option key={kiosk.stationid} value={kiosk.stationid}>
                              {kiosk.stationid}{kiosk.stationModel && ` · ${kiosk.stationModel}`} ({Array.isArray(kiosk.modules) ? kiosk.modules.length : 0} modules)
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-gray-700">{t('source_module')}</span>
                        <select
                          value={moveModuleId}
                          onChange={(event) => setMoveModuleId(normalizeModuleId(event.target.value))}
                          disabled={!moveSourceStationId}
                          className="w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 py-2 text-xs font-medium text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 sm:px-3 sm:text-sm"
                        >
                          <option value="">{t('select_source_module')}</option>
                          {selectedSourceModules.map((module) => (
                            <option key={module.id} value={module.id}>
                              {module.id} ({Array.isArray(module.slots) ? module.slots.length : 0} slots)
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>

                  <div>
                    <p className="mb-3 text-xs font-semibold uppercase tracking-[0.24em] text-gray-500">{t('destination_mode')}</p>
                    <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-1">
                      <button
                        type="button"
                        onClick={() => setMoveDestinationMode('existing')}
                        className={`rounded-md px-5 py-2 text-sm font-bold transition ${
                          moveDestinationMode === 'existing'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 hover:bg-white hover:text-gray-900'
                        }`}
                      >
                        {t('move_to_existing')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMoveDestinationMode('new')}
                        className={`rounded-md px-5 py-2 text-sm font-bold transition ${
                          moveDestinationMode === 'new'
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-gray-600 hover:bg-white hover:text-gray-900'
                        }`}
                      >
                        {t('move_to_new_station')}
                      </button>
                    </div>
                  </div>

                  {moveDestinationMode === 'existing' ? (
                    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3">
                      <div>
                        <p className="mb-1 text-xs font-semibold text-gray-700">{t('destination_country')}</p>
                        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-1">
                          {COUNTRY_OPTIONS.map((option) => {
                            const active = moveDestinationCountry === option.code;
                            return (
                              <button
                                key={option.code}
                                type="button"
                                onClick={() => {
                                  setMoveDestinationCountry(option.code);
                                  setMoveDestinationStationId('');
                                }}
                                disabled={!moveFormReady}
                                className={`rounded-md px-3 py-1.5 text-xs font-bold transition sm:text-sm ${
                                  active
                                    ? 'bg-blue-600 text-white shadow-sm'
                                    : 'text-gray-600 hover:bg-white hover:text-gray-900'
                                } disabled:cursor-not-allowed disabled:text-gray-400`}
                              >
                                {option.code}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="block">
                        <span className="mb-1 block text-xs font-semibold text-gray-700">{t('destination_station')}</span>
                        <select
                          value={moveDestinationStationId}
                          onChange={(event) => setMoveDestinationStationId(normalizeStationId(event.target.value))}
                          disabled={!moveFormReady || !moveDestinationCountry}
                          className="w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 py-2 text-xs font-medium text-gray-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 sm:px-3 sm:text-sm"
                        >
                          <option value="">{moveDestinationCountry ? t('select_destination_station') : t('select_country_first')}</option>
                          {availableDestinationStations.map((kiosk) => (
                            <option key={kiosk.stationid} value={kiosk.stationid}>
                              {kiosk.stationid}{kiosk.stationModel && ` · ${kiosk.stationModel}`} ({Array.isArray(kiosk.modules) ? kiosk.modules.length : 0} modules)
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  ) : (
                    <div className="grid gap-5">
                      <div>
                        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.24em] text-gray-500">{t('destination_country')}</p>
                        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-1">
                          {COUNTRY_OPTIONS.map((option) => {
                            const active = moveDestinationCountry === option.code;
                            return (
                              <button
                                key={option.code}
                                type="button"
                                onClick={() => setMoveDestinationCountry(option.code)}
                                disabled={!moveFormReady}
                                className={`rounded-md px-5 py-2 text-sm font-bold transition ${
                                  active
                                    ? 'bg-blue-600 text-white shadow-sm'
                                    : 'text-gray-600 hover:bg-white hover:text-gray-900'
                                } disabled:cursor-not-allowed disabled:text-gray-400`}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.24em] text-gray-500">{t('kiosk_type')}</p>
                        <div className="flex flex-wrap gap-2 rounded-lg border border-gray-200 bg-gray-100 p-1">
                          {KIOSK_TYPE_OPTIONS.map((option) => {
                            const active = moveDestinationKioskType === option;
                            return (
                              <button
                                key={option}
                                type="button"
                                onClick={() => setMoveDestinationKioskType(option)}
                                disabled={!moveFormReady}
                                className={`rounded-md px-4 py-2 text-sm font-bold transition ${
                                  active
                                    ? 'bg-blue-600 text-white shadow-sm'
                                    : 'text-gray-600 hover:bg-white hover:text-gray-900'
                                } disabled:cursor-not-allowed disabled:text-gray-400`}
                              >
                                {option}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="block">
                        <span className="mb-2 block text-sm font-semibold text-gray-700">{t('new_station_id')}</span>
                        <input
                          type="text"
                          value={moveDestinationCountry ? (loadingMoveNextStation ? '' : moveNewStationId) : ''}
                          onChange={(event) => setMoveNewStationId(normalizeStationId(event.target.value))}
                          placeholder={t('select_country_first')}
                          disabled={!moveDestinationCountry || !moveFormReady || loadingMoveNextStation}
                          className={`w-full rounded-md border bg-white px-4 py-3 font-mono text-sm text-gray-700 outline-none transition disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 ${
                            moveNewStationIdError
                              ? 'border-red-400 focus:border-red-500 focus:ring-2 focus:ring-red-100'
                              : 'border-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200'
                          }`}
                        />
                        <span className={`mt-2 block text-xs ${moveNewStationIdError ? 'text-red-600' : 'text-gray-500'}`}>
                          {moveNewStationIdError || t('new_station_id_hint')}
                        </span>
                      </label>

                      <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-4">
                        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-blue-700">{t('next_station_qr')}</p>
                        <p className="mt-1 break-all font-mono text-sm font-semibold text-gray-900">
                          {!moveDestinationCountry ? '--' : (loadingMoveNextStation ? '...' : (moveNewStationIdIsValid ? buildStationQrUrl(normalizedMoveNewStationId) : '--'))}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    {selectedSourceModule ? t('move_last_module_hint') : t('move_module_hint')}
                  </div>

                  <button
                    type="button"
                    onClick={handleMoveModule}
                    disabled={
                      !moveFormReady ||
                      (moveDestinationMode === 'existing' && !moveDestinationStationId) ||
                      (moveDestinationMode === 'new' && (!moveDestinationCountry || !moveNewStationIdIsValid || moveNewStationIdExists || loadingMoveNextStation))
                    }
                    className="inline-flex w-full items-center justify-center rounded-md bg-blue-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                  >
                    {t('move_module_button')}
                  </button>

                  {moveError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                      {moveError}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <aside className="space-y-6">
            <div className="rounded-lg bg-white p-6 shadow-md">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-gray-500">{t('module_binding')}</p>
              <dl className="mt-4 space-y-4 text-sm">
                <div>
                  <dt className="text-gray-500">{t('binding_country')}</dt>
                  <dd className="mt-1 font-semibold text-gray-900">{bindingCountry || '--'}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">{t('station_id')}</dt>
                  <dd className="mt-1 font-semibold text-gray-900">{normalizedStationId || '--'}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">{t('station_qr_scan')}</dt>
                  <dd className="mt-1 break-all font-mono text-xs text-gray-700">
                    {stationInfo.qrUrl || '--'}
                  </dd>
                </div>
                <div>
                  <dt className="text-gray-500">{t('manufacturer_module_id')}</dt>
                  <dd className="mt-1 font-semibold text-gray-900">{normalizedModuleId || '--'}</dd>
                </div>
              </dl>
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
