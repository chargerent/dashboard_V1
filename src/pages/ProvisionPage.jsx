// src/pages/ProvisionPage.jsx

import { useState, useCallback, useMemo, useEffect } from 'react';
import {
    FormInput,
    FormToggle,
    FormMultiSwitch,
    FormSlider,
    FormSelect,
    FormColorPicker
} from '../components/forms/FormFields.jsx';
import ConfirmationModal from '../components/UI/ConfirmationModal';
import CommandStatusToast from '../components/UI/CommandStatusToast';
import DashboardPageActions from '../components/UI/DashboardPageActions.jsx';
import { callFunctionWithAuth } from '../utils/callableRequest';
import {
    buildProvisionPayload,
    isAiBoothProvision,
    normalizeProvisionCountry,
    normalizeProvisionFieldValue,
    provisionCurrencyForCountry,
    V2_KIOSK_TYPES,
} from '../utils/provisioning';
import { toGatewayOption, toStoredKioskGateway } from '../utils/kioskGateway';
import { STATION_BRANDS, stationBrand } from '../utils/stationBrand.js';
import { hasStationScreen } from '../../functions/uiProfileSections.mjs';

const initialFormData = {
    provisionid: '',
    stationBrand: 'chargerent',
    hardware: { type: 'CT10', modversion: '2.0', mode: 'LIVE', modules: 1, hrate: '20', cpu: 'C4', gateway: 'PAYTERP68', screen: 'no screen', quarantine: { time: 0, unit: 'min' }, audio: 'on', power: '90', gatewayoptions: 'INITIALPRICE', port: '1884', server: 'chargerent.io' },
    info: { country: 'US', autoGeocode: true, account: 'OCHARGELLC', group: 'OCHARGELLC', rep: 'OCHARGELLC' },
    ui: { colors: { bcolor1: '#0000FF', bcolor2: '#008000' }, idletime: 20, defaultlanguage: 'ENGLISH', mode: 'MEDIA', reminder: {}, receipt: {}, coupons: {}, map: { active: false }, terms: { active: true }, languages: { active: true }, information: { active: true }, screensaver: { active: true } },
    pricing: { currency: 'US', symbol: '$', kioskmode: 'LEASE', text: 'LEASE - SIMPLE DAILY', webapp: true, mobileapp: true, online: true, touch: true, startpage: { active: true }, taxrate: 0 }
};

const GATEWAYS = ['P68', 'SWIPE', 'SCAN', 'RFID', 'STRIPE', 'APO', 'TOUCH'];
const V1_GATEWAY_OPTIONS = ['INITIAL', 'FULL', 'OPEN', 'CLOSED', 'RES', 'UID'];
const V2_GATEWAY_OPTIONS = V1_GATEWAY_OPTIONS.filter((option) => option !== 'UID');

const formatWaitTime = (startTime) => {
    if (!startTime) return 'unknown';
    const start = new Date(startTime.endsWith('Z') ? startTime : startTime + 'Z');
    const now = new Date();
    const diffSeconds = Math.floor((now - start) / 1000);

    const minutes = Math.floor(diffSeconds / 60);
    const seconds = diffSeconds % 60;

    const formattedTime = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    
    // Add an asterisk if it's been longer than a minute
    return diffSeconds > 60 ? `${formattedTime} *` : formattedTime;
};

const formatPendingStationOption = (station) => {
    const prefix = isAiBoothProvision(station) ? 'AI Booth - ' : '';
    return `${station.provisionid} (${prefix}${formatWaitTime(station.lastUpdated)})`;
};

const COUNTRY_OPTIONS = ['US', 'Canada', 'France'];

const normalizeCountryOption = normalizeProvisionCountry;

const formatCountryOption = (value) => {
    const country = normalizeCountryOption(value);
    if (country === 'CA') return 'Canada';
    if (country === 'FR') return 'France';
    return 'US';
};

const HQ_INFO_BY_COUNTRY = {
    US: {
        location: 'HQ',
        place: 'OFFICE',
        locationtype: 'HQ',
        stationaddress: '4514 Conchita Way',
        city: 'Tarzana',
        state: 'CA',
        zip: '91356-4904',
        client: 'BESITER',
        account: 'OCHARGELLC',
        group: 'OCHARGELLC',
        rep: 'OCHARGELLC',
    },
    CA: {
        location: 'CANADA HQ',
        place: 'OFFICE 2',
        locationtype: 'OFFICE',
        stationaddress: '700 THIRD LINE',
        city: 'OAKVILLE',
        state: 'ON',
        zip: 'L6L 4B1.',
        client: 'BESITER',
        account: 'OCHARGELLC',
        group: 'OCHARGELLC',
        rep: 'WADE',
    },
    FR: {
        location: 'PARIS HQ',
        place: 'OFFICE',
        locationtype: 'HQ',
        stationaddress: '212 RUE DE RIVOLI',
        city: 'PARIS',
        state: 'FR',
        zip: '75001',
        client: 'BESITER',
        account: 'OCHARGELLC',
        group: 'OCHARGELLC',
        rep: 'OCHARGELLC',
    },
};

const HQ_DEFAULT_FIELDS = [
    'location',
    'place',
    'locationtype',
    'stationaddress',
    'city',
    'state',
    'zip',
    'client',
    'account',
    'group',
    'rep',
];

const REQUIRED_FIELD_LABELS = {
    provisionid: 'Provision ID',
    stationid: 'Assigned Station ID',
    'info.location': 'Location',
    'info.place': 'Place',
    'info.stationaddress': 'Address',
    'info.city': 'City',
    'info.state': 'State',
    'info.zip': 'Zip Code',
    'info.locationtype': 'Location Type',
    'info.client': 'Client',
    'info.account': 'Account Name',
    'info.group': 'Group',
    'info.rep': 'Rep',
    'hardware.sn': 'SN',
    'pricing.authamount': 'Auth Amount',
    'pricing.dailyprice': 'Daily Price',
    'pricing.buyprice': 'Buy Price',
    'pricing.initialperiod': 'Initial Period',
    'pricing.overdue': 'Overdue',
    'pricing.profile': 'Profile',
    'ui.colors.bcolor1': 'Background Color 1',
    'ui.colors.bcolor2': 'Background Color 2',
    'ui.idletime': 'Idle Time',
};

const formatMissingField = (field) => REQUIRED_FIELD_LABELS[field] || field;

const isKnownHqDefault = (field, value) => (
    Object.values(HQ_INFO_BY_COUNTRY).some((defaults) => defaults[field] === value) ||
    (field === 'locationtype' && String(value || '').trim().toUpperCase() === 'EVENT')
);

const normalizeStationId = (value) => String(value || '').trim().toUpperCase();

const getCountryPrefix = (country) => {
    return normalizeCountryOption(country);
};

const getStationSequenceRange = (isAiBooth) => ({
    start: isAiBooth ? 9000 : 8000,
    end: isAiBooth ? 9999 : 8999,
});

const buildAvailableStationIds = (allStationsData, country, isAiBooth) => {
    const prefix = getCountryPrefix(country);
    const { start, end } = getStationSequenceRange(isAiBooth);
    const occupiedStationIds = new Set(
        (allStationsData || [])
            .map((station) => normalizeStationId(station?.stationid))
            .filter((stationid) => new RegExp(`^${prefix}\\d{4}$`).test(stationid))
    );
    const available = [];

    for (let stationNumber = start; stationNumber <= end; stationNumber += 1) {
        const stationid = `${prefix}${stationNumber}`;
        if (!occupiedStationIds.has(stationid)) {
            available.push(stationid);
        }
    }

    return available;
};

const applyAiBoothHardwareDefaults = (data) => {
    data.hardware = {
        ...(data.hardware || {}),
        type: 'CA36',
        mode: 'AI',
        modules: 12,
        screen: '49',
    };
    delete data.hardware.modversion;
    return data;
};

const withCountryDefaults = (data, countryValue) => {
    const country = normalizeCountryOption(countryValue);
    const nextData = JSON.parse(JSON.stringify(data));
    const defaults = HQ_INFO_BY_COUNTRY[country] || HQ_INFO_BY_COUNTRY.US;
    nextData.info = {
        ...(nextData.info || {}),
        country,
    };

    HQ_DEFAULT_FIELDS.forEach((field) => {
        if (
            !nextData.info[field] ||
            isKnownHqDefault(field, nextData.info[field])
        ) {
            nextData.info[field] = defaults[field];
        }
    });

    return nextData;
};

const createInitialFormData = () => withCountryDefaults(initialFormData, initialFormData.info.country);

const ProvisionPage = ({ onNavigateToDashboard, onNavigateToAdmin, onLogout, t, onCommand, allStationsData, lastProvisionedId, commandStatus, setCommandStatus, provisioningApi = callFunctionWithAuth }) => {
    const [formData, setFormData] = useState(createInitialFormData);
    const [showConfirmation, setShowConfirmation] = useState(false);
    const [confirmationPayload, setConfirmationPayload] = useState(null);
    const [missingFields, setMissingFields] = useState([]);
    const [validationPopupFields, setValidationPopupFields] = useState([]);
    const [stationIdOffset, setStationIdOffset] = useState(0);
    const [profileJob, setProfileJob] = useState(() => {
        try {
            const attemptId = window.sessionStorage.getItem('v1ProvisioningAttempt');
            return attemptId ? {attemptId, status: 'checking', message: 'Checking the kiosk confirmation…'} : null;
        } catch { return null; }
    });
    const [profileBusy, setProfileBusy] = useState(false);
    const [profileError, setProfileError] = useState('');
    useEffect(() => {
        if (!profileJob || profileJob.status === 'prepared') return;
        try { window.sessionStorage.setItem('v1ProvisioningAttempt', profileJob.attemptId); } catch { /* Storage can be disabled. */ }
    }, [profileJob?.attemptId, profileJob?.status]);
    const profileRunning = profileJob && !['prepared', 'ready', 'error', 'expired'].includes(profileJob.status);

    useEffect(() => {
        if (!profileJob?.attemptId || profileJob.status === 'prepared' || profileJob.status === 'ready') return;
        let disposed = false;
        const poll = async () => {
            try {
                const result = await provisioningApi('v1Provisioning_httpStatus', {attemptId: profileJob.attemptId});
                if (!disposed && result) { setProfileJob(result); setProfileError(''); }
            } catch (error) {
                if (!disposed) setProfileError(`Device confirmation unavailable: ${error.message}`);
            }
        };
        poll();
        const timer = setInterval(poll, 3000);
        return () => { disposed = true; clearInterval(timer); };
    }, [profileJob?.attemptId, profileJob?.status]);

    const pendingStations = useMemo(() => {
        return (allStationsData || []).filter(k => k.status === 'pending-provision');
    }, [allStationsData]);

    const selectedPendingStation = useMemo(() => {
        return pendingStations.find((station) => station.provisionid === formData.provisionid) || null;
    }, [pendingStations, formData.provisionid]);

    const selectedIsAiBooth = useMemo(
        () => isAiBoothProvision(selectedPendingStation),
        [selectedPendingStation],
    );
    const selectedIsV2Kiosk = useMemo(() => (
        V2_KIOSK_TYPES.has(String(formData.hardware?.type || '').trim().toUpperCase())
    ), [formData.hardware?.type]);

    const stationIdCandidates = useMemo(() => (
        selectedIsAiBooth
            ? buildAvailableStationIds(allStationsData, formData.info?.country, true)
            : []
    ), [allStationsData, formData.info?.country, selectedIsAiBooth]);

    const boundedStationIdOffset = stationIdCandidates.length > 0
        ? Math.min(stationIdOffset, stationIdCandidates.length - 1)
        : 0;
    const assignedStationId = selectedIsAiBooth && formData.provisionid
        ? (stationIdCandidates[boundedStationIdOffset] || '')
        : '';

    useEffect(() => {
        setStationIdOffset(0);
    }, [formData.provisionid, formData.info?.country, selectedIsAiBooth]);

    useEffect(() => {
        if (stationIdCandidates.length > 0 && stationIdOffset > stationIdCandidates.length - 1) {
            setStationIdOffset(stationIdCandidates.length - 1);
        }
    }, [stationIdCandidates.length, stationIdOffset]);

    useEffect(() => {
        if (!profileJob && lastProvisionedId && lastProvisionedId === formData.provisionid) {
            setFormData(createInitialFormData());
            setStationIdOffset(0);
        }
    }, [lastProvisionedId]);

    useEffect(() => {
        if (
            !profileJob && commandStatus &&
            ['kiosk provisioned on server', 'AI booth provisioned on server'].includes(commandStatus.message)
        ) {
            setFormData(createInitialFormData());
            setStationIdOffset(0);
        }
    }, [commandStatus]);

    const handleProvisionIdChange = (section, name, value) => {
        if (profileRunning) return;
        setProfileJob(null); setProfileError('');
        try { window.sessionStorage.removeItem('v1ProvisioningAttempt'); } catch { /* Storage can be disabled. */ }
        const provisionId = value.split(' ')[0];
        const selectedStation = pendingStations.find(s => s.provisionid === provisionId);
        if (selectedStation) {
            // Create a deep copy to avoid mutation
            const newFormData = createInitialFormData();

            // Deep merge function
            const deepMerge = (target, source) => {
                for (const key in source) {
                    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
                        target[key] = deepMerge(target[key] || {}, source[key]); // Recurse for nested objects
                    } else if (source[key] || source[key] === 0 || source[key] === false) { // Only merge if value is not empty/null/undefined
                        target[key] = source[key];
                    }
                }
                return target;
            };

            // Merge selected station data into the new form data object
            deepMerge(newFormData, selectedStation);
            if (isAiBoothProvision(selectedStation)) {
                applyAiBoothHardwareDefaults(newFormData);
            }
            const pendingCountry = selectedStation.info?.country || /^(US|CA|FR)\d+$/i.exec(selectedStation.stationid || '')?.[1] || newFormData.info?.country;
            const withDefaults = withCountryDefaults(newFormData, pendingCountry);
            withDefaults.ui.mode = normalizeProvisionFieldValue('ui', 'mode', withDefaults.ui.mode);
            withDefaults.hardware.audio = normalizeProvisionFieldValue('hardware', 'audio', withDefaults.hardware.audio);
            withDefaults.hardware.quarantine.unit = normalizeProvisionFieldValue('hardware', 'quarantine.unit', withDefaults.hardware.quarantine.unit);
            if (!selectedStation.pricing?.currency) Object.assign(withDefaults.pricing, provisionCurrencyForCountry(pendingCountry));
            delete withDefaults.stationid;

            setFormData(withDefaults);
            setStationIdOffset(0);
        } else {
            setFormData(createInitialFormData());
            setStationIdOffset(0);
        }
    };

    const handleCountryChange = useCallback((_section, _name, value) => {
        setFormData((previous) => {
            const next = withCountryDefaults(previous, value);
            Object.assign(next.pricing, provisionCurrencyForCountry(value));
            return next;
        });
    }, []);

    const onDataChange = useCallback((section, path, value) => {
        setFormData(prev => {
            const newFormData = JSON.parse(JSON.stringify(prev)); // Deep copy for immutability
            const keys = path.split('.');
            let current = section ? newFormData[section] : newFormData;

            for (let i = 0; i < keys.length - 1; i++) {
                current = current[keys[i]] = current[keys[i]] || {};
            }

            value = normalizeProvisionFieldValue(section, path, value);
            current[keys[keys.length - 1]] = value;

            // Add logic to update modules based on hardware type
            if (section === 'hardware' && path === 'type') {
                const moduleMap = {
                    'CT3': 1,
                    'CT4': 1,
                    'CT8': 2,
                    'CT10': 1,
                    'CT12': 3,
                    'CA36': 12,
                    'CK20': 2,
                    'CK24': 6,
                    'CK30': 3,
                    'CK48': 12,
                    'CK50': 5
                };
                newFormData.hardware.modules = newFormData.hardware.vendor === 'lita' ? 1 : moduleMap[value] || newFormData.hardware.modules;
            }

            return newFormData;
        });
    }, []);

    const _isFormValid = useMemo(() => {
        const { provisionid, info } = formData;
        if (!provisionid) return false;

        const requiredInfoFields = [
            'location', 'place', 'stationaddress', 'city', 'state', 'zip',
            'locationtype', 'client', 'account', 'group', 'rep'
        ];

        for (const field of requiredInfoFields) {
            if (!info[field]) {
                return false;
            }
        }
        return true;
    }, [formData]);

    const handleMultiSwitchChange = (section, name, option, mapping) => {
        const valueToSave = mapping ? mapping[option] || option : option;
        onDataChange(section, name, valueToSave);
    };

    const handleCurrencyChange = (section, name, value) => {
        onDataChange(section, name, value);
        const symbolMap = { 'US': '$', 'CAN': '$', 'EUR': '€' };
        onDataChange(section, 'symbol', symbolMap[value] || '');
    };

    const handleProvision = async () => {
        if (profileBusy || profileRunning) return;
        const { provisionid, info } = formData;
        const missing = [];
        if (!provisionid) {
            missing.push('provisionid');
        }

        if (selectedIsAiBooth && !assignedStationId) {
            missing.push('stationid');
        }

        const requiredInfoFields = [
            'location', 'place', 'stationaddress', 'city', 'state', 'zip',
            'locationtype', 'client', 'account', 'group', 'rep'
        ];

        for (const field of requiredInfoFields) {
            if (!info[field] && info[field] !== 0) {
                missing.push(`info.${field}`);
            }
        }

        const requiredHardwareFields = selectedIsAiBooth ? [] : ['sn'];
        for (const field of requiredHardwareFields) {
            if (!formData.hardware[field]) {
                missing.push(`hardware.${field}`);
            }
        }

        const requiredPricingFields = [
            'authamount', 'dailyprice', 'buyprice', 'initialperiod', 'overdue', 'profile'
        ];
        for (const field of requiredPricingFields) {
            if (!formData.pricing[field] && formData.pricing[field] !== 0) {
                missing.push(`pricing.${field}`);
            }
        }

        const requiredUiFields = ['colors.bcolor1', 'colors.bcolor2', 'idletime'];
        for (const field of requiredUiFields) {
            const keys = field.split('.');
            const value = keys.reduce((obj, key) => (obj && obj[key] !== 'undefined') ? obj[key] : undefined, formData.ui);
            if (!value) {
                missing.push(`ui.${field}`);
            }
        }

        setMissingFields(missing);

        if (missing.length === 0) {
            setValidationPopupFields([]);
            const payload = buildProvisionPayload(formData, selectedPendingStation, assignedStationId);
            setProfileError('');
            if (!selectedIsAiBooth && !selectedIsV2Kiosk && payload.hardware.checkoutExecution !== 'local') {
                setProfileBusy(true);
                try {
                    const result = await provisioningApi('v1Provisioning_httpPrepare', {kiosk: payload});
                    setProfileJob(result);
                    setConfirmationPayload(result.kiosk);
                    setShowConfirmation(true);
                } catch (error) { setProfileError(error.message || 'Client screen profile could not be loaded'); }
                finally { setProfileBusy(false); }
            } else {
                setProfileJob(null);
                setConfirmationPayload(payload);
                setShowConfirmation(true);
            }
        } else {
            setValidationPopupFields(missing);
        }
    };

    const confirmProvision = async () => {
        setShowConfirmation(false);
        const payload = confirmationPayload;
        if (!payload) return;

        if (selectedIsAiBooth) {
            setCommandStatus?.({ state: 'sending', message: t('sending_command') });

            try {
                const result = await callFunctionWithAuth('aiBooths_provisionPendingKiosk', {
                    provisionid: payload.provisionid,
                    stationid: payload.stationid,
                    country: payload.info?.country,
                    kiosk: payload,
                });

                setCommandStatus?.({
                    state: 'success',
                    message: result?.message || 'AI booth provisioned on server',
                });
                setFormData(createInitialFormData());
                setStationIdOffset(0);
            } catch (error) {
                setCommandStatus?.({
                    state: 'error',
                    message: error?.message ? `${t('command_failed')} ${error.message}` : t('command_failed'),
                });
            }
            return;
        }

        if (payload.hardware.checkoutExecution === 'local') {
            setCommandStatus?.({state: 'sending', message: t('sending_command')});
            try {
                const result = await callFunctionWithAuth('kiosk_provisionLocalStation', {provisionid: payload.provisionid, stationid: payload.stationid, kiosk: payload});
                setCommandStatus?.({state: 'success', message: result.message});
                setFormData(createInitialFormData());
                setStationIdOffset(0);
            } catch (error) { setCommandStatus?.({state: 'error', message: error.message || t('command_failed')}); }
            return;
        }
        if (profileJob?.attemptId) {
            try {
                const started = await provisioningApi('v1Provisioning_httpStart', {attemptId: profileJob.attemptId});
                setProfileJob(started);
            } catch (error) { setProfileError(error.message); return; }
        }
        onCommand(null, 'provision', null, payload.provisionid, null, { kiosk: payload });
    };

    const retryProfileSetup = async () => {
        if (profileBusy) return;
        setProfileBusy(true); setProfileError('');
        try { setProfileJob(await provisioningApi('v1Provisioning_httpRetry', {attemptId: profileJob.attemptId})); }
        catch (error) { setProfileError(error.message); }
        finally { setProfileBusy(false); }
    };

    const SectionTitle = ({ title }) => (
        <h3 className="text-lg font-semibold text-gray-700 border-b border-gray-200 pb-2 mb-4 mt-6">
            {title}
        </h3>
    );

    return (
        <div className="min-h-screen bg-gray-100">
            <header className="bg-white shadow-sm">
                <div className="max-w-7xl mx-auto py-4 px-4 sm:px-6 lg:px-8 flex justify-between items-center">
                    <img className="h-12 w-auto" src="/logo.png" alt="Company Logo" onError={(e) => { e.target.onerror = null; e.target.style.display='none' }}/>
                    <DashboardPageActions
                        onNavigateToDashboard={onNavigateToDashboard}
                        onNavigateToAdmin={onNavigateToAdmin}
                        onLogout={onLogout}
                        t={t}
                    />
                </div>
            </header>
            <main className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto">
                <div className="bg-white p-6 rounded-lg shadow-md space-y-6">
                    <div>
                        <SectionTitle title={selectedIsAiBooth ? 'New AI Booth' : 'New Kiosk'} />
                        <FormSelect 
                            label="Provision ID" 
                            name="provisionid" 
                            value={formData.provisionid} 
                            section="" 
                            onDataChange={handleProvisionIdChange} 
                            options={['', ...pendingStations.map(formatPendingStationOption)]} isInvalid={missingFields.includes('provisionid')} />
                        {formData.provisionid && <div className="mt-4">
                            <FormMultiSwitch label="Country" name="country" options={COUNTRY_OPTIONS}
                                value={formatCountryOption(formData.info?.country)} section="info" onDataChange={handleCountryChange} />
                            {!selectedIsAiBooth && <p className="mt-2 text-sm text-gray-600">The server assigns the next available {getCountryPrefix(formData.info?.country)} station ID when provisioning succeeds.</p>}
                        </div>}
                        {selectedIsAiBooth && (
                        <div className={`mt-4 rounded-lg border p-4 ${missingFields.includes('stationid') ? 'border-red-500 bg-red-50' : 'border-gray-200 bg-gray-50'}`}>
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Assigned Station ID</p>
                                    <p className="text-xs text-gray-500">
                                        {selectedIsAiBooth ? 'AI booth sequence' : 'Kiosk sequence'} for {getCountryPrefix(formData.info?.country)}
                                    </p>
                                </div>
                                <span className="rounded-md bg-white px-2 py-1 text-xs font-semibold text-gray-600 shadow-sm">
                                    {stationIdCandidates.length ? boundedStationIdOffset + 1 : 0} / {stationIdCandidates.length || 0}
                                </span>
                            </div>
                            <div className="flex items-stretch gap-3">
                                <button
                                    type="button"
                                    onClick={() => setStationIdOffset((previous) => Math.max(0, previous - 1))}
                                    disabled={!assignedStationId || boundedStationIdOffset <= 0}
                                    className="flex h-12 w-12 items-center justify-center rounded-md bg-white text-gray-700 shadow-sm transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                                    title="Previous available station ID"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                        <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 010 1.06L9.06 10l3.73 3.71a.75.75 0 11-1.06 1.06l-4.25-4.24a.75.75 0 010-1.06l4.25-4.24a.75.75 0 011.06 0z" clipRule="evenodd" />
                                    </svg>
                                </button>
                                <div className="flex min-h-12 flex-1 items-center justify-center rounded-lg bg-white px-4 text-center shadow-sm">
                                    <span className={`font-mono text-2xl font-black tracking-normal ${assignedStationId ? 'text-gray-900' : 'text-gray-400'}`}>
                                        {formData.provisionid ? (assignedStationId || 'No IDs available') : 'Select a provision ID'}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setStationIdOffset((previous) => Math.min(stationIdCandidates.length - 1, previous + 1))}
                                    disabled={!assignedStationId || boundedStationIdOffset >= stationIdCandidates.length - 1}
                                    className="flex h-12 w-12 items-center justify-center rounded-md bg-white text-gray-700 shadow-sm transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
                                    title="Next available station ID"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                        <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 010-1.06L10.94 10 7.21 6.29a.75.75 0 111.06-1.06l4.25 4.24a.75.75 0 010 1.06l-4.25 4.24a.75.75 0 01-1.06 0z" clipRule="evenodd" />
                                    </svg>
                                </button>
                            </div>
                        </div>
                        )}
                    </div>

                    {formData.provisionid && (
                        <>
                            <div className="p-4 rounded-lg bg-gray-50">
                                <SectionTitle title="Info" />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <FormInput label="Location" name="location" value={formData.info.location} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.location')} />
                                    <FormInput label="Place" name="place" value={formData.info.place} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.place')} />
                                    <FormInput label="Address" name="stationaddress" value={formData.info.stationaddress} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.stationaddress')} />
                                    <FormInput label="City" name="city" value={formData.info.city} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.city')} />
                                    <FormInput label="State" name="state" value={formData.info.state} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.state')} />
                                    <FormInput label="Zip Code" name="zip" value={formData.info.zip} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.zip')} />
                                    <FormInput label="Location Type" name="locationtype" value={formData.info.locationtype} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.locationtype')} />
                                    <FormInput label="Client" name="client" value={formData.info.client} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.client')} />
                                    <FormInput label="Account Name" name="account" value={formData.info.account} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.account')} />
                                    <FormInput label="Group" name="group" value={formData.info.group} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.group')} />
                                    <FormInput label="Rep" name="rep" value={formData.info.rep} section="info" onDataChange={onDataChange} isInvalid={missingFields.includes('info.rep')} />
                                    <FormToggle label="Auto-Geocode" name="autoGeocode" checked={formData.info.autoGeocode} section="info" onDataChange={onDataChange} />
                                    {!formData.info.autoGeocode && (
                                        <><FormInput label="Latitude" name="lat" value={formData.info.lat} section="info" onDataChange={onDataChange} /><FormInput label="Longitude" name="lon" value={formData.info.lon} section="info" onDataChange={onDataChange} /></>
                                    )}
                                </div>
                            </div>

                            <div className="p-4 rounded-lg">
                                <SectionTitle title="Hardware" />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {hasStationScreen(formData) && <div>
                                        <label htmlFor="station-brand" className="block text-sm font-medium text-gray-700 mb-1">Station Brand</label>
                                        <select id="station-brand" value={stationBrand(formData.stationBrand).value} onChange={event => onDataChange(null, 'stationBrand', event.target.value)} className="w-full px-3 py-2 border rounded-md">
                                            {STATION_BRANDS.map(brand => <option key={brand.value} value={brand.value}>{brand.label}</option>)}
                                        </select>
                                        <div className="mt-2 bg-white rounded border p-3"><img src={`${import.meta.env.BASE_URL}${stationBrand(formData.stationBrand).logo}`} alt={`${stationBrand(formData.stationBrand).label} logo`} className="h-8 max-w-full object-contain" /></div>
                                    </div>}
                                    <FormMultiSwitch label="Type" name="type" options={['CT3', 'CT4', 'CT8', 'CT10', 'CT12', 'CA36', 'CK20', 'CK24', 'CK30', 'CK48', 'CK50']} value={formData.hardware.type} section="hardware" onDataChange={onDataChange} />
                                    <FormMultiSwitch label="Mode" name="mode" options={['AI', 'LIVE', 'TEST']} value={formData.hardware.mode} section="hardware" onDataChange={onDataChange} />
                                    <FormInput label="Modules" name="modules" type="number" value={formData.hardware.modules} section="hardware" onDataChange={onDataChange} />
                                    <FormInput label="CPU" name="cpu" value={formData.hardware.cpu} section="hardware" onDataChange={onDataChange} />
                                    <FormMultiSwitch label="Heartbeat Rate" name="hrate" options={['20', '40', '60']} value={String(formData.hardware.hrate)} section="hardware" onDataChange={onDataChange} />
                                    <FormInput label="Quarantine Time" name="quarantine.time" type="number" value={formData.hardware.quarantine?.time} section="hardware" onDataChange={onDataChange} />
                                    <FormMultiSwitch label="Quarantine Unit" name="quarantine.unit" options={['min', 'hours', 'days']} value={formData.hardware.quarantine?.unit} section="hardware" onDataChange={onDataChange} />
                                    <FormMultiSwitch label="Audio" name="audio" options={['on', 'off']} value={formData.hardware.audio} section="hardware" onDataChange={onDataChange} />
                                    <FormSlider label="Volume" name="volume" value={formData.hardware.volume} section="hardware" min="0" max="100" onDataChange={onDataChange} />
                                    <FormSlider label="Power Threshold" name="power" value={formData.hardware.power} section="hardware" min="0" max="100" onDataChange={onDataChange} />
                                    <FormMultiSwitch label="Gateway" name="gateway" options={GATEWAYS} value={toGatewayOption(formData.hardware.gateway)} section="hardware" onDataChange={(sec, name, val) => onDataChange(sec, name, toStoredKioskGateway(val))} />
                                    <FormInput label={selectedIsAiBooth ? 'SN (Optional)' : 'SN'} name="sn" value={formData.hardware.sn} section="hardware" onDataChange={onDataChange} isInvalid={missingFields.includes('hardware.sn')} />
                                    <FormMultiSwitch label="Gateway Options" name="gatewayoptions" options={selectedIsV2Kiosk ? V2_GATEWAY_OPTIONS : V1_GATEWAY_OPTIONS} value={{'INITIALPRICE': 'INITIAL', 'FULLPRICE':'FULL', 'OPENMODE':'OPEN', 'CLOSEDLOOP':'CLOSED', 'RESERVATION':'RES'}[formData.hardware.gatewayoptions] || formData.hardware.gatewayoptions} section="hardware" onDataChange={(sec, name, val) => handleMultiSwitchChange(sec, name, val, {'INITIAL': 'INITIALPRICE', 'FULL': 'FULLPRICE', 'OPEN': 'OPENMODE', 'CLOSED': 'CLOSEDLOOP', 'RES': 'RESERVATION'})} />
                                    <FormMultiSwitch label="Screen" name="screen" options={['NO', '7', '10', '16', '21', '32', '49']} value={hasStationScreen(formData) ? String(formData.hardware.screen).toUpperCase().replace('IN', '') : 'NO'} section="hardware" onDataChange={(sec, name, value) => onDataChange(sec, name, value === 'NO' ? 'no screen' : value)} />
                                    <FormMultiSwitch label="Station Vendor" name="vendor" options={['besiter', 'lita']} value={formData.hardware.vendor || 'besiter'} section="hardware" onDataChange={(sec, name, val) => { onDataChange(sec, name, val); onDataChange(sec, 'serialPort', val === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7'); onDataChange(sec, 'slotsPerBoard', val === 'lita' ? 12 : 4); if (val === 'lita') { onDataChange(sec, 'checkoutExecution', 'local'); onDataChange(sec, 'billingOwner', 'local_station_v1'); onDataChange(sec, 'boardCount', 1); } }} />
                                    <FormMultiSwitch label="Rental Controller" name="checkoutExecution" options={['backend', 'local']} value={formData.hardware.checkoutExecution || 'backend'} section="hardware" onDataChange={(sec, name, val) => { onDataChange(sec, name, val); onDataChange(sec, 'billingOwner', val === 'local' ? 'local_station_v1' : ''); }} />
                                    {formData.hardware.checkoutExecution === 'local' && <>
                                        <FormInput label="Serial Port" name="serialPort" value={formData.hardware.serialPort || (formData.hardware.vendor === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7')} section="hardware" onDataChange={onDataChange} />
                                        <FormInput label="Board Count" name="boardCount" type="number" value={formData.hardware.boardCount || 1} section="hardware" onDataChange={onDataChange} />
                                        <FormInput label="Slots per Board" name="slotsPerBoard" type="number" value={formData.hardware.slotsPerBoard || (formData.hardware.vendor === 'lita' ? 12 : 4)} section="hardware" onDataChange={onDataChange} />
                                    </>}
                                    <FormInput label="Port" name="port" value={formData.hardware.port} section="hardware" onDataChange={onDataChange} />
                                    <FormInput label="Server" name="server" value={formData.hardware.server} section="hardware" onDataChange={onDataChange} />
                                </div>
                            </div>

                            <div className="p-4 rounded-lg bg-gray-50">
                                <SectionTitle title="Pricing" />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <FormMultiSwitch label="Currency" name="currency" options={['US', 'CAN', 'EUR']} value={formData.pricing.currency} section="pricing" onDataChange={handleCurrencyChange} />
                                    <FormInput label="Symbol" name="symbol" value={formData.pricing.symbol} section="pricing" onDataChange={onDataChange} disabled />
                                    <FormInput label="Auth Amount" name="authamount" type="number" value={formData.pricing.authamount} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.authamount')} />
                                    <FormInput label="Daily Price" name="dailyprice" type="number" value={formData.pricing.dailyprice} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.dailyprice')} />
                                    <FormInput label="Buy Price" name="buyprice" type="number" value={formData.pricing.buyprice} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.buyprice')} />
                                    <FormInput label={t('lease_amount')} name="leaseamount" type="number" value={formData.pricing.leaseamount} section="pricing" onDataChange={onDataChange} disabled={formData.pricing.kioskmode === 'PURCHASE'} />
                                    <FormInput label="Tax Rate" name="taxrate" type="number" value={formData.pricing.taxrate} section="pricing" onDataChange={onDataChange} />
                                    <FormInput label="Initial Period (hrs)" name="initialperiod" type="number" value={formData.pricing.initialperiod} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.initialperiod')} />
                                    <FormInput label="Overdue (days)" name="overdue" type="number" value={formData.pricing.overdue} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.overdue')} />
                                    <FormInput label="Profile" name="profile" value={formData.pricing.profile} section="pricing" onDataChange={onDataChange} isInvalid={missingFields.includes('pricing.profile')} />
                                    <FormMultiSwitch label="Kiosk Mode" name="kioskmode" options={['PURCHASE', 'LEASE']} value={formData.pricing.kioskmode} section="pricing" onDataChange={onDataChange} />
                                    <FormSelect label="Text" name="text" value={formData.pricing.text} section="pricing" onDataChange={onDataChange} options={['PURCHASE - SIMPLE DAILY', 'PURCHASE - MIXED DAILY', 'PURCHASE SIMPLE 24 HRS', 'PURCHASE - MIXED DAY', 'LEASE - SIMPLE DAILY', 'LEASE - MIXED DAILY', 'EVENT - SIMPLE']} />
                                </div>
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                                    <FormToggle label="Start Page" name="startpage.active" checked={formData.pricing.startpage?.active} section="pricing" onDataChange={onDataChange} />
                                    {formData.hardware.gateway === 'STRIPE' && formData.hardware.checkoutExecution === 'local' && <>
                                        <FormToggle label="Touch" name="touch" checked={formData.pricing.touch !== false} section="pricing" onDataChange={onDataChange} />
                                        <p className="text-sm text-gray-600">On: touchscreen menu. Off: tap a card directly to rent. Card collection stops when sold out.</p>
                                    </>}
                                    <FormToggle label="Web App" name="webapp" checked={formData.pricing.webapp} section="pricing" onDataChange={onDataChange} />
                                    <FormToggle label="Mobile App" name="mobileapp" checked={formData.pricing.mobileapp} section="pricing" onDataChange={onDataChange} />
                                    <FormToggle label="Online" name="online" checked={formData.pricing.online} section="pricing" onDataChange={onDataChange} />
                                </div>
                            </div>

                            <div className="p-4 rounded-lg">
                                <SectionTitle title="UI" />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <FormColorPicker label="Background Color 1" name="colors.bcolor1" value={formData.ui.colors?.bcolor1} section="ui" onDataChange={onDataChange} isInvalid={missingFields.includes('ui.colors.bcolor1')} />
                                    <FormColorPicker label="Background Color 2" name="colors.bcolor2" value={formData.ui.colors?.bcolor2} section="ui" onDataChange={onDataChange} isInvalid={missingFields.includes('ui.colors.bcolor2')} />
                                    <FormInput label="Idle Time (seconds)" name="idletime" type="number" value={formData.ui.idletime} section="ui" onDataChange={onDataChange} isInvalid={missingFields.includes('ui.idletime')} />
                                    <FormMultiSwitch label="Default Language" name="defaultlanguage" options={['EN', 'FR', 'ES']} value={{'ENGLISH': 'EN', 'FRENCH': 'FR', 'SPANISH': 'ES'}[formData.ui.defaultlanguage] || formData.ui.defaultlanguage} section="ui" onDataChange={(sec, name, val) => handleMultiSwitchChange(sec, name, val, {'EN': 'ENGLISH', 'FR': 'FRENCH', 'ES': 'SPANISH'})} />
                                    <FormMultiSwitch label="Mode" name="mode" options={['MEDIA', 'UI']} value={formData.ui.mode} section="ui" onDataChange={onDataChange} />
                                </div>
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mt-4 pt-4 border-t">
                                    <FormToggle label="Screensaver" name="screensaver.active" checked={formData.ui.screensaver?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Show Map" name="map.active" checked={formData.ui.map?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Show Terms" name="terms.active" checked={formData.ui.terms?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Show Languages" name="languages.active" checked={formData.ui.languages?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Show Information" name="information.active" checked={formData.ui.information?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Enable Coupons" name="coupons.active" checked={formData.ui.coupons?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Enable Receipt" name="receipt.active" checked={formData.ui.receipt?.active} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Enable Reminder" name="reminder.active" checked={formData.ui.reminder?.active} section="ui" onDataChange={onDataChange} />
                                    <FormInput label="Reminder Delay (min)" name="reminder.delay" type="number" value={formData.ui.reminder?.delay} section="ui" onDataChange={onDataChange} />
                                    <FormToggle label="Reminder includes Receipt" name="reminder.receipt" checked={formData.ui.reminder?.receipt} section="ui" onDataChange={onDataChange} />
                                </div>
                            </div>

                            <div className="flex justify-end mt-6">
                                <button
                                    onClick={handleProvision}
                                    disabled={profileBusy || profileJob?.status === 'ready' || Boolean(profileRunning) || Boolean(profileJob?.stationid && ['error', 'expired'].includes(profileJob.status))}
                                    className="bg-blue-600 text-white font-bold py-3 px-8 rounded-lg shadow-md hover:bg-blue-700 transition-all duration-200"
                                >
                                    {profileBusy ? 'Loading client profile…' : profileRunning ? 'Waiting for kiosk confirmation…' : 'Provision Kiosk'}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </main>
            <ConfirmationModal
                isOpen={showConfirmation}
                onClose={() => setShowConfirmation(false)}
                onConfirm={confirmProvision}
                details={{
                    title: t('confirm_provisioning'),
                    confirmationText: t('provisioning_confirmation_message'),
                    data: confirmationPayload,
                }}
                t={t}
            />
            {profileJob && profileJob.status !== 'prepared' && (
                <div role="status" aria-live="polite" className="mx-auto max-w-7xl bg-white p-6 rounded-lg shadow-md mb-6">
                    <h3 className="text-lg font-semibold">{profileJob.status === 'ready' ? 'Ready' : ['error', 'expired'].includes(profileJob.status) ? 'Setup incomplete' : 'Setting up kiosk'}</h3>
                    <p>{profileJob.message}</p>
                    <p>{profileJob.stationid || profileJob.provisionid} · {profileJob.expected?.profileId} v{profileJob.expected?.profileVersion}</p>
                    {profileJob.status === 'ready' && <p>Client profile, language data and screen initialization acknowledged by the kiosk.</p>}
                    {profileJob.error && <p className="text-red-600">{profileJob.error}</p>}
                    {['error', 'expired'].includes(profileJob.status) && <button type="button" onClick={retryProfileSetup} disabled={profileBusy} className="mt-4 bg-blue-600 text-white font-bold py-2 px-4 rounded-lg">Retry screen setup</button>}
                </div>
            )}
            {profileError && <div role="alert" className="mx-auto max-w-7xl p-6 text-red-600">{profileError}</div>}
            <CommandStatusToast status={profileJob ? null : commandStatus} onDismiss={() => setCommandStatus && setCommandStatus(null)} />
            {validationPopupFields.length > 0 && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
                    <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
                        <h2 className="mb-3 text-lg font-bold text-gray-900">Missing Required Values</h2>
                        <p className="mb-4 text-sm text-gray-600">
                            Complete these fields before provisioning this {selectedIsAiBooth ? 'AI booth' : 'kiosk'}.
                        </p>
                        <ul className="max-h-64 list-disc space-y-1 overflow-y-auto rounded-md border border-red-100 bg-red-50 p-4 pl-8 text-sm font-semibold text-red-700">
                            {validationPopupFields.map((field) => (
                                <li key={field}>{formatMissingField(field)}</li>
                            ))}
                        </ul>
                        <div className="mt-6 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setValidationPopupFields([])}
                                className="rounded-md bg-blue-600 px-6 py-2 font-semibold text-white transition hover:bg-blue-700"
                            >
                                OK
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ProvisionPage;
