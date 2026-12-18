import {hasPartner} from '../../functions/locationPartnerShares.mjs';
// src/utils/helpers.js

import { isCtf7Module } from './ctf7.js';
import { stationBrand } from './stationBrand.js';

const NEW_KIOSK_TYPES = new Set(['CT3', 'CT4', 'CT8', 'CT12', 'CTS12', 'CK24', 'CK48', 'CTF7']);
const ONLINE_WINDOW_MS = 10 * 60 * 1000;
const LEGACY_TIMESTAMP_PATTERN = /(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/;
const HAS_TIMEZONE_PATTERN = /(Z|[+-]\d{2}:?\d{2})$/i;
const DEFAULT_WIFI = { name: 'chargerent', password: 'Charger33' };
const V2_DEFAULT_WIFI = { name: 'powerbank', password: '123456789' };
const DEFAULT_FORM_OPTIONS = { active: false };
const DEFAULT_MARKETING_OPTIONS = {
    active: true,
    title: {
        english: 'Get the Rogers app',
        french: "Obtenez l'application Rogers",
        spanish: 'Obtén la aplicación Rogers',
        german: 'Holen Sie sich die Rogers App',
        italian: "Scarica l'app Rogers",
        portuguese: 'Baixe o aplicativo Rogers',
    },
    offerText: {
        english: 'Manage your account, pay your bill and get exclusive offers all in one place.',
        french: "Gérez votre compte, payez votre facture et profitez d'offres exclusives en un seul endroit.",
        spanish: 'Administra tu cuenta, paga tu factura y obtén ofertas exclusivas en un solo lugar.',
        german: 'Verwalten Sie Ihr Konto, bezahlen Sie Ihre Rechnung und erhalten Sie exklusive Angebote an einem Ort.',
        italian: 'Gestisci il tuo account, paga la bolletta e accedi a offerte esclusive in un unico posto.',
        portuguese: 'Gerencie sua conta, pague sua fatura e acesse ofertas exclusivas em um só lugar.',
    },
    buttonText: {
        english: 'Download now',
        french: 'Télécharger maintenant',
        spanish: 'Descargar ahora',
        german: 'Jetzt herunterladen',
        italian: 'Scarica ora',
        portuguese: 'Baixar agora',
    },
    buttonUrl: 'https://www.rogers.com/support/apps',
};
const DEFAULT_ANALYTICS_OPTIONS = { active: false };
const DEFAULT_MEDIA_OPTIONS = {
    active: false,
    assetIds: [],
    playlist: [],
};
const PENDING_STATION_STATUSES = new Set(['pending', 'pending-provision', 'pending_provision']);
export const DEFAULT_KIOSK_POWER_THRESHOLD = 80;
const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const mergeLocalizedMarketingValue = (value, defaults) => {
    if (typeof value === 'string') {
        return { ...defaults, english: value };
    }

    if (isPlainObject(value)) {
        return { ...defaults, ...value };
    }

    return { ...defaults };
};
const normalizeMarketingOptions = (marketingoptions) => {
    const source = isPlainObject(marketingoptions) ? marketingoptions : {};

    return {
        active: source.active == null ? DEFAULT_MARKETING_OPTIONS.active : source.active === true,
        title: mergeLocalizedMarketingValue(source.title, DEFAULT_MARKETING_OPTIONS.title),
        offerText: mergeLocalizedMarketingValue(source.offerText, DEFAULT_MARKETING_OPTIONS.offerText),
        buttonText: mergeLocalizedMarketingValue(source.buttonText, DEFAULT_MARKETING_OPTIONS.buttonText),
        buttonUrl: source.buttonUrl ?? DEFAULT_MARKETING_OPTIONS.buttonUrl,
    };
};
const normalizeMediaOptions = (media) => {
    const source = isPlainObject(media) ? media : {};
    const playlist = Array.isArray(source.playlist) ? source.playlist.filter(isPlainObject) : [];
    const assetIds = Array.isArray(source.assetIds) ?
        source.assetIds.filter((value) => typeof value === 'string' && value.trim()) :
        playlist.map((item) => String(item.assetId || '').trim()).filter(Boolean);

    return {
        ...DEFAULT_MEDIA_OPTIONS,
        ...source,
        active: source.active === true && playlist.length > 0,
        assetIds,
        playlist,
    };
};

const parseDashboardTimestamp = (value) => {
    if (!value) return null;

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }

    if (typeof value !== 'string') return null;

    const normalizedValue = HAS_TIMEZONE_PATTERN.test(value) ? value : `${value}Z`;
    let parsed = new Date(normalizedValue);

    if (Number.isNaN(parsed.getTime())) {
        const parts = value.match(LEGACY_TIMESTAMP_PATTERN);
        if (parts) {
            parsed = new Date(parts[3], parts[2] - 1, parts[1], parts[4], parts[5], parts[6]);
        }
    }

    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getMostRecentTimestamp = (timestamps) => {
    const parsedDates = timestamps
        .map(parseDashboardTimestamp)
        .filter(Boolean);

    if (parsedDates.length === 0) return null;

    return new Date(Math.max(...parsedDates.map(date => date.getTime())));
};

const hasRecentTimestamp = (timestamp, referenceTime, windowMs) => {
    const parsedTimestamp = parseDashboardTimestamp(timestamp);
    const parsedReference = parseDashboardTimestamp(referenceTime);

    if (!parsedTimestamp || !parsedReference) return false;

    return parsedTimestamp.getTime() >= (parsedReference.getTime() - windowMs);
};

const inferNewSchemaHardwareType = (modules = []) => {
    const normalizedModules = Array.isArray(modules) ? modules : [];
    const moduleCount = normalizedModules.length;
    const totalSlots = normalizedModules.reduce((sum, module) => (
        sum + (Array.isArray(module?.slots) ? module.slots.length : 0)
    ), 0);

    if (totalSlots === 48) return 'CK48';
    if (totalSlots === 12) return 'CT12';
    if (totalSlots === 8) return 'CT8';
    if (totalSlots === 4) return 'CT4';
    if (totalSlots === 3) return 'CT3';
    if (totalSlots === 24) return 'CK24';

    // Tolerate stale mixed layouts left behind by the old CT parser, e.g. 12+4+4.
    if (moduleCount === 3 && totalSlots >= 12 && totalSlots <= 20) return 'CT12';
    if (moduleCount === 2 && totalSlots >= 8 && totalSlots <= 12) return 'CT8';
    if (moduleCount === 1 && totalSlots >= 20 && totalSlots < 48) return 'CK24';
    if (moduleCount === 1 && totalSlots >= 48) return 'CK48';

    return totalSlots >= 20 && totalSlots < 48 ? 'CK24' : totalSlots >= 48 ? 'CK48' : 'CT3';
};

const getStationModel = (hardware, moduleIds, modules) => {
    const cabinetModel = hardware.model || hardware.type || '';
    const family = /^(CT|CTS|CTF|CK)(\d+)$/i.exec(String(cabinetModel).trim());
    if (!family || !Array.isArray(moduleIds)) return cabinetModel;

    // The binding list counts physical modules, while hardware.modules can count controller boards.
    const boundIds = new Set(moduleIds);
    if (boundIds.size < 2) return cabinetModel;
    const modulesById = new Map(modules.map(module => [module.id, module]));
    let capacity = 0;
    for (const id of boundIds) {
        const module = modulesById.get(id);
        const configuredCapacity = module?.capacity;
        const reportedSlots = Array.isArray(module?.slots) ? module.slots.length : 0;
        const slots = Number.isSafeInteger(configuredCapacity) && configuredCapacity > 0
            ? configuredCapacity
            : reportedSlots;
        if (!slots) return cabinetModel;
        capacity += slots;
    }

    return capacity > Number(family[2]) ? `${family[1].toUpperCase()}${capacity}` : cabinetModel;
};

export const isNewSchemaKiosk = (kiosk) => {
    if (!kiosk) return false;
    if (kiosk.isNewSchema === true) return true;
    return NEW_KIOSK_TYPES.has(String(kiosk.hardware?.type || '').toUpperCase());
};

export const isNewBoundKioskStation = (stationid) => (
    /^((CA|FR|US)8\d{3}|(CAB|FRB|USB)\d{4})$/.test(String(stationid || '').trim().toUpperCase())
);

export const isV2Kiosk = (kiosk) => (
    isNewSchemaKiosk(kiosk) || isNewBoundKioskStation(kiosk?.stationid)
);

export const getKioskPowerThreshold = (kiosk) => {
    const configuredPower = Number(kiosk?.hardware?.power);
    return Number.isFinite(configuredPower) ? configuredPower : DEFAULT_KIOSK_POWER_THRESHOLD;
};

export const getKioskInfoAddress = (info) => (
    String(info?.address ?? info?.stationaddress ?? '')
);

export const CHARGING_CURRENT_THRESHOLD_MA = 50;

export const hasNonZeroChargerId = (value) => {
    const normalizedValue = String(value ?? '').trim();
    return !!normalizedValue && !/^0+$/.test(normalizedValue);
};

const legacySlotReadChargerId = (slotData) => {
    const readsId = slotData?.readsId;
    if (readsId === false) return false;
    if (typeof readsId === 'string' && readsId.trim().toLowerCase() === 'false') return false;
    return true;
};

export const getChargingCurrentMa = (slot) => {
    const rawValue = slot?.chargingCurrent ?? slot?.chargeCurrent ?? slot?.cstate ?? 0;

    if (typeof rawValue === 'number') {
        return Number.isFinite(rawValue) ? rawValue : 0;
    }

    const match = String(rawValue || '0').match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : 0;
};

export const getChargeStatusFlag = (slot) => {
    const rawFlag = String(slot?.cmos ?? '').trim();
    if (!rawFlag || !/^[0-9a-f]+$/i.test(rawFlag)) return null;

    const parsedFlag = parseInt(rawFlag, 16);
    return Number.isFinite(parsedFlag) ? parsedFlag : null;
};

export const isSlotActivelyCharging = (slot) => {
    if (!slot || slot.sstat === '0C' || !hasNonZeroChargerId(slot.sn)) {
        return false;
    }

    const currentMa = getChargingCurrentMa(slot);
    const rawFlag = String(slot?.cmos ?? '').trim();

    if (!rawFlag) {
        return currentMa > 0;
    }

    const statusFlag = getChargeStatusFlag(slot);
    if (statusFlag === null || currentMa < CHARGING_CURRENT_THRESHOLD_MA) {
        return false;
    }

    const chargingEnabled = (statusFlag & 0x08) !== 0;
    const mosOpen = (statusFlag & 0x02) !== 0;
    return chargingEnabled && mosOpen;
};

export const isChargeStatusError = (slot) => {
    const rawFlag = String(slot?.cmos ?? '').trim();
    if (!rawFlag) return false;
    if (!/^[0-9a-f]+$/i.test(rawFlag)) return true;
    if (slot?.sstat === '0E') return true;

    const statusFlag = getChargeStatusFlag(slot);
    const currentMa = getChargingCurrentMa(slot);
    if (statusFlag === null || currentMa < CHARGING_CURRENT_THRESHOLD_MA) {
        return false;
    }

    const chargingEnabled = (statusFlag & 0x08) !== 0;
    const mosOpen = (statusFlag & 0x02) !== 0;
    return !chargingEnabled || !mosOpen;
};

export const normalizeKioskInfoForSchema = (info, isNewSchema = false) => {
    const normalizedInfo = JSON.parse(JSON.stringify(info || {}));
    const address = getKioskInfoAddress(normalizedInfo);

    if (isNewSchema) {
        delete normalizedInfo.stationaddress;
        normalizedInfo.address = address;
        return normalizedInfo;
    }

    delete normalizedInfo.address;
    normalizedInfo.stationaddress = address;
    return normalizedInfo;
};

export const isStationProvisioned = (station) => {
    const stationid = String(station?.stationid || '').trim();
    const provisionid = String(station?.provisionid || '').trim();
    const status = String(station?.status || '').trim().toLowerCase();

    if (!stationid) return false;
    if (status.includes('pending') || PENDING_STATION_STATUSES.has(status)) return false;
    if (provisionid && stationid.toLowerCase() === provisionid.toLowerCase()) return false;

    return true;
};

export const filterProvisionedStations = (stations) => (
    (Array.isArray(stations) ? stations : []).filter(isStationProvisioned)
);

export const isModuleOnline = (module, referenceTime) => (
    module?.online === false ? false : isCtf7Module(module)
        ? module.connected === true && hasRecentTimestamp(module.lastSeen || module.lastUpdated, referenceTime || Date.now(), 180000)
        : hasRecentTimestamp(module?.lastUpdated, referenceTime, ONLINE_WINDOW_MS)
);

const normalizeWifiModuleId = (value) => (
    String(value || '').trim().replace(/^1000/, '')
);

export const resolveModuleWifiStatus = (kiosk, moduleId, controllerWifi) => {
    const observedByModule = isPlainObject(kiosk?.observedWifiByModule)
        ? kiosk.observedWifiByModule
        : {};
    const requestedModuleId = String(moduleId || '').trim();
    const normalizedRequestedModuleId = normalizeWifiModuleId(requestedModuleId);
    const observedEntry = observedByModule[requestedModuleId] || Object.entries(observedByModule)
        .find(([observedModuleId]) => (
            normalizeWifiModuleId(observedModuleId) === normalizedRequestedModuleId
        ))?.[1];
    const reportedSsid = String(observedEntry?.ssid || '').trim();
    if (!reportedSsid && controllerWifi) return controllerWifi;

    const configuredSsid = String(kiosk?.wifi?.name || kiosk?.wifi?.ssid || '').trim();
    const rawSignalDbm = observedEntry?.signalDbm;
    const signalDbm = rawSignalDbm == null || rawSignalDbm === ''
        ? Number.NaN
        : Number(rawSignalDbm);

    return {
        ssid: reportedSsid || configuredSsid,
        source: reportedSsid ? 'reported' : configuredSsid ? 'configured' : 'unavailable',
        signalDbm: Number.isFinite(signalDbm) ? signalDbm : null,
        reportedAt: observedEntry?.reportedAt || null,
        matchesConfiguredSsid: typeof observedEntry?.matchesConfiguredSsid === 'boolean'
            ? observedEntry.matchesConfiguredSsid
            : reportedSsid && configuredSsid
                ? reportedSsid === configuredSsid
                : null,
    };
};

/**
 * Normalizes the raw kiosk data from the API into a more consistent and usable format.
 * @param {Array} kiosks - The array of kiosk objects from the API.
 * @returns {Array} - The normalized array of kiosk objects.
 */
export const normalizeKioskData = (kiosks) => {
    if (!Array.isArray(kiosks)) return [];

    return kiosks.map(kiosk => {
        const modulesSource = Object.values(kiosk.modules || {})
            .filter(module => module.id && !module.id.startsWith('disabled'));

        // Detect schema: new kiosks (CT3/CK48) have a `slots` array directly on the module.
        // Old kiosks use a `heartbeat` object with raw slot data.
        const isNewSchema = modulesSource.length > 0 && Array.isArray(modulesSource[0].slots);

        const normalizedModules = modulesSource.map(module => {
            const fanModule = isCtf7Module(module, kiosk);
            const stringSerial = fanModule || kiosk.hardware?.vendor === 'lita' || kiosk.hardware?.checkoutExecution === 'local';
            let slots = [];
            const rawModuleFw = String(module?.FW ?? '').trim();
            const parsedModuleFw = Number(rawModuleFw);
            const moduleFw = parsedModuleFw === 1 || parsedModuleFw === 2 ? parsedModuleFw : null;
            const moduleSoftwareVersion = Number(module?.softwareVersion ?? 0);
            const moduleHardwareVersion = Number(module?.hardwareVersion ?? 0);
            const rawModuleTemperature = Number(module?.temperature ?? module?.temp);
            const moduleTemperature = Number.isFinite(rawModuleTemperature) ? rawModuleTemperature : null;
            const moduleFirmwareVersion = String(
                module?.firmwareVersion ||
                module?.fotaVersion ||
                module?.mcuVersion ||
                module?.lastSeenHardware ||
                ''
            ).trim();

            if (isNewSchema) {
                // New schema: slots array with status/sn/lock/holeDetection fields
                slots = (module.slots || []).map(slotData => {
                    const status = Number(slotData.status ?? 0);
                    const sn = stringSerial ? String(slotData.sn ?? '') : Number(slotData.sn ?? 0);
                    const chargingCurrent = Number(slotData.chargingCurrent ?? slotData.chargeCurrent ?? 0);
                    const chargingVoltage = Number(slotData.chargingVoltage ?? slotData.chargeVoltage ?? 0);
                    const chargeVoltage = Number(slotData.chargeVoltage ?? slotData.chargingVoltage ?? 0);
                    const areaCode = Number(slotData.areaCode ?? 0);
                    const holeDetection = Number(slotData.holeDetection ?? 0);
                    const softwareVersion = fanModule ? String(slotData.softwareVersion ?? '') : Number(slotData.softwareVersion ?? 0);
                    const hasCharger = status === 1 && hasNonZeroChargerId(sn);
                    const isSstatError = holeDetection === 192;
                    return {
                        position: slotData.position,
                        sn: hasCharger ? sn : stringSerial ? '' : 0,
                        observed: slotData.observed,
                        observedAt: slotData.observedAt,
                        cabin: slotData.cabin,
                        channel: slotData.channel,
                        abnormal: slotData.abnormal,
                        mode: slotData.mode,
                        functionModel: slotData.functionModel,
                        hardwareVersion: slotData.hardwareVersion,
                        batteryLevel: hasCharger ? slotData.batteryLevel : null,
                        rented: slotData.rented === true,
                        chargingCurrent,
                        isLocked: !!slotData.lock,
                        lockReason: slotData.lockReason || '',
                        cmos: null,
                        sstat: hasCharger ? '0F' : '0C', // map to old convention for UI compatibility
                        // Legacy kiosks used cmos === 'BF' to mark broken chargers.
                        // New-schema kiosks do not expose an equivalent cmos flag in the slot payload,
                        // so do not infer a failure from "full and not charging" alone.
                        isFullNotCharging: false,
                        isSstatError,
                        // Extra new-schema fields preserved for display
                        status,
                        areaCode,
                        holeDetection,
                        chargingVoltage,
                        chargeVoltage,
                        chargeCurrent: chargingCurrent,
                        softwareVersion,
                        temperature: slotData.temperature,
                        cellVoltage: slotData.cellVoltage,
                        cycle: slotData.cycle,
                    };
                });
            } else {
                // Old schema: heartbeat object with cid/sstat/cmos/cstate fields
                const slotSource = module.heartbeat && typeof module.heartbeat === 'object'
                    ? Object.entries(module.heartbeat)
                    : [];

                slots = slotSource.map(([key, slotData]) => {
                    const position = parseInt(key.replace('slot', ''), 10);
                    const readsChargerId = legacySlotReadChargerId(slotData);
                    const hasCharger = slotData && readsChargerId && hasNonZeroChargerId(slotData.cid);
                    const isSstatError = slotData?.sstat === '0F' && (!readsChargerId || !hasNonZeroChargerId(slotData.cid));
                    const cmos = hasCharger ? slotData.cmos : null;
                    const chargingCurrent = hasCharger ? parseInt(slotData.cstate, 10) : 0;
                    return {
                        position: position,
                        sn: hasCharger ? slotData.cid : 0,
                        batteryLevel: hasCharger ? slotData.batlvl : null,
                        chargingCurrent: chargingCurrent,
                        isLocked: !!(module.lock && module.lock[`slot${position}`]),
                        lockReason: (module.lock && module.lock[`info${position}`]) || '',
                        cmos: cmos,
                        sstat: slotData.sstat,
                        isFullNotCharging: cmos === 'BF' && chargingCurrent === 0,
                        isSstatError: isSstatError,
                    };
                });
            }

            const lastUpdated = module.lastUpdated || kiosk.timestamp;
            return {
                id: module.id,
                online: module.online,
                model: module.model,
                protocol: module.protocol,
                manufacturerSerial: module.manufacturerSerial,
                machineSN: module.machineSN,
                capacity: module.capacity,
                topologyVerified: module.topologyVerified,
                inventoryVerified: module.inventoryVerified,
                controlEnabled: module.controlEnabled === true,
                connected: module.connected === true,
                lastInventoryAt: module.lastInventoryAt,
                lastSeen: module.lastSeen,
                reportedInfo: module.reportedInfo,
                modtype: module?.modtype ?? module?.modType ?? null,
                lastUpdated,
                slots,
                output: module.output,
                heartbeatOutput: module.heartbeatOutput,
                heartbeat: module.heartbeat,
                chargeControl: module.chargeControl || null,
                operationalEnabled: module.operationalEnabled !== false,
                operationalState: module.operationalState || null,
                chargeMetrics: module.chargeMetrics || null,
                FW: moduleFw,
                softwareVersion: fanModule ? String(module.softwareVersion || module.reportedInfo?.softwareVersion || '') : Number.isFinite(moduleSoftwareVersion) ? moduleSoftwareVersion : 0,
                hardwareVersion: fanModule ? String(module.hardwareVersion || module.reportedInfo?.hardwareVersion || '') : Number.isFinite(moduleHardwareVersion) ? moduleHardwareVersion : 0,
                firmwareVersion: moduleFirmwareVersion,
                fotaVersion: String(module?.fotaVersion || moduleFirmwareVersion).trim(),
                firmwareVersionNumber: module?.firmwareVersionNumber ?? null,
                firmwareVersionUpdatedAt: module?.firmwareVersionUpdatedAt || module?.lastSeenHardwareAt || null,
                firmwareVersionSource: module?.firmwareVersionSource || '',
                temperature: moduleTemperature,
                isNewSchema,
            };
        });

        const lastUpdated = getMostRecentTimestamp([
            kiosk.timestamp,
            ...normalizedModules.map(module => module.lastUpdated),
        ])?.toISOString() || kiosk.timestamp || modulesSource[0]?.lastUpdated || null;

        // Infer hardware.type for new-schema kiosks that don't have it set (e.g. migrated V2 kiosks)
        let hardware = kiosk.hardware || {};
        if (isNewSchema && !hardware.type) {
            hardware = { ...hardware, type: inferNewSchemaHardwareType(normalizedModules) };
        }

        const normalizedKiosk = { ...kiosk, hardware };
        const defaultWifi = isV2Kiosk(normalizedKiosk) ? V2_DEFAULT_WIFI : DEFAULT_WIFI;
        const fullThreshold = getKioskPowerThreshold({ hardware });
        const derivedCount = normalizedModules.reduce((sum, module) => (
            sum + (module.operationalEnabled === false || (hardware.checkoutExecution === 'local' && module.online === false) ? 0 : module.slots.filter(slot => (
                slot.sn &&
                slot.sn !== 0 &&
                !slot.isLocked &&
                typeof slot.batteryLevel === 'number' &&
                slot.batteryLevel >= fullThreshold
            )).length)
        ), 0);
        const kioskCount = Number(kiosk.count);
        const hasOperationallyDisabledModule = hardware.checkoutExecution === 'local' || normalizedModules.some(module => module.operationalEnabled === false);

        const normalizedAddress = getKioskInfoAddress(kiosk.info);

        return {
            stationid: kiosk.stationid,
            stationBrand: stationBrand(kiosk.stationBrand).value,
            clientAssignment: kiosk.clientAssignment || null,
            clientSettingsOverrides: kiosk.clientSettingsOverrides || {},
            profileCapabilities: kiosk.profileCapabilities || {},
            provisionid: kiosk.provisionid,
            hardware,
            stationModel: getStationModel(hardware, kiosk.moduleIds, modulesSource),
            info: {
                location: kiosk.info?.location || '',
                place: kiosk.info?.place || '',
                address: normalizedAddress,
                stationaddress: normalizedAddress,
                city: kiosk.info?.city || '',
                state: kiosk.info?.state || '',
                zip: kiosk.info?.zip || '',
                country: kiosk.info?.country || '',
                client: kiosk.info?.client || kiosk.info?.clientId || '',
                group: kiosk.info?.group || '',
                locationtype: kiosk.info?.locationtype || '',
                lat: kiosk.info?.lat || null,
                lon: kiosk.info?.lon || null,
                account: kiosk.info?.account || '',
                accountpercent: kiosk.info?.accountpercent || 0,
                rep: kiosk.info?.rep || '',
                reppercent: kiosk.info?.reppercent || 0,
                previousPartnerShares: kiosk.info?.previousPartnerShares,
                commissionEffectiveAt: kiosk.info?.commissionEffectiveAt,
                commissionPolicyVersion: kiosk.info?.commissionPolicyVersion,
                commissionVenuePercent: kiosk.info?.commissionVenuePercent,
                partnerRentalSince: kiosk.info?.partnerRentalSince,
                ...(Array.isArray(kiosk.info?.partnerShares) ? {partnerShares: kiosk.info.partnerShares, partnerIds: kiosk.info.partnerIds} : {})
            },
            wifi: {
                name: kiosk.wifi?.name || defaultWifi.name,
                password: kiosk.wifi?.password ?? defaultWifi.password,
            },
            observedWifiByModule: isPlainObject(kiosk.observedWifiByModule)
                ? { ...kiosk.observedWifiByModule }
                : {},
            formoptions: {
                active: kiosk.formoptions?.active === true || DEFAULT_FORM_OPTIONS.active,
            },
            marketingoptions: normalizeMarketingOptions(kiosk.marketingoptions),
            analyticsoptions: {
                active: kiosk.analyticsoptions?.active === true || DEFAULT_ANALYTICS_OPTIONS.active,
            },
            media: normalizeMediaOptions(kiosk.media),
            pricing: kiosk.pricing || {},
            screen: isPlainObject(kiosk.screen) ? { ...kiosk.screen } : {},
            ui: kiosk.ui || {},
            uiProfileId: kiosk.uiProfileId || kiosk.ui?.profileId || '',
            reportedUiProfile: kiosk.reportedUiProfile || null,
            uiProfileReportedAt: kiosk.uiProfileReportedAt || null,
            reportedMedia: kiosk.reportedMedia && typeof kiosk.reportedMedia === 'object'
                ? { ...kiosk.reportedMedia }
                : null,
            mediaReportedAt: kiosk.mediaReportedAt || null,
            aiBoothRuntime: kiosk.aiBoothRuntime || null,
            registration: kiosk.registration || null,
            moduleDisplayOrder: Array.isArray(kiosk.hardware?.moduleOrder) ? kiosk.hardware.moduleOrder : [],
            modules: normalizedModules.sort((a, b) => a.id.localeCompare(b.id)),
            uistate: kiosk.uistate,
            terminalState: kiosk.terminalState || kiosk.terminalstate || null,
            terminalStateOccurredAt: kiosk.terminalStateOccurredAt || kiosk.terminalstateoccurredat || null,
            activity: kiosk.activity || null,
            localCheckout: kiosk.localCheckout || null,
            localController: kiosk.localController || null,
            localHeartbeatAt: kiosk.localHeartbeatAt || null,
            canadaControllerActive: kiosk.regionalBackend === 'canada' &&
                kiosk.mobileCheckout?.controlOwner === 'canada_checkout_v1',
            lastUpdated,
            lastSeen: kiosk.lastSeen || null,
            active: kiosk.active !== false,
            enabled: kiosk.enabled !== false,
            rentalsValidated: kiosk.rentalsValidated === true,
            count: hardware.checkoutExecution === 'local' && (kiosk.enabled === false || kiosk.disabled) ? 0 : hardware.type === 'CTF7' ? (kiosk.rentalsValidated === true && kiosk.active === true && kiosk.enabled !== false && !kiosk.disabled ? Number(kiosk.count || 0) : 0) : hasOperationallyDisabledModule
                ? derivedCount
                : Number.isFinite(kioskCount) ? kioskCount : derivedCount,
            ngrok: !!kiosk.ngrok,
            ssh: !!kiosk.ssh,
            fversion: kiosk.fversion,
            uiVersion: kiosk.ui?.version || kiosk.uiVersion || kiosk.uiversion,
            disabled: hardware.checkoutExecution === 'local' && kiosk.enabled === false ? true : kiosk.disabled,
            status: kiosk.status,
            isNewSchema,
        };
    });
};

export const filterStationsForClient = (stations, clientInfo) => {
    const stationList = Array.isArray(stations) ? stations : [];

    if (!clientInfo) {
        return [];
    }

    if (clientInfo.isAdmin) {
        return stationList;
    }

    const clientId = String(clientInfo.clientId || '').trim().toLowerCase();
    const isPartner = clientInfo.partner === true || String(clientInfo.role || '').toLowerCase() === 'partner';

    if (!clientId) {
        return [];
    }

    if (isPartner) {
        const partnerId = clientInfo.clientId?.toLowerCase();
        return stationList.filter((station) => hasPartner(station.info, partnerId));
    }

    return stationList.filter((station) => String(station.info.client || '').trim().toLowerCase() === clientId);
};

/**
 * Checks if a kiosk is considered online based on its last update time.
 * @param {Object} kiosk - The kiosk object.
 * @param {string} referenceTime - The reference time (ISO string) to compare against.
 * @returns {boolean} - True if the kiosk is online, false otherwise.
 */
export const isKioskOnline = (kiosk, referenceTime) => {
    if (!referenceTime) return false;

    if (isNewSchemaKiosk(kiosk)) {
        const modules = Array.isArray(kiosk?.modules) ? kiosk.modules : [];
        if (modules.length === 0) return false;
        return modules.some(module => isModuleOnline(module, referenceTime));
    }

    return hasRecentTimestamp(kiosk?.lastUpdated, referenceTime, ONLINE_WINDOW_MS);
};

/**
 * Checks whether a kiosk is administratively enabled and has reported within 10 days.
 * Missing active flags remain enabled for backward compatibility with legacy records.
 * @param {Object} kiosk - The kiosk object.
 * @param {string} referenceTime - The reference time (ISO string) to compare against.
 * @returns {boolean} - True if the kiosk is active, false otherwise.
 */
export const isKioskActive = (kiosk, referenceTime) => {
    return kiosk?.active !== false &&
        hasRecentTimestamp(kiosk?.lastUpdated, referenceTime, 10 * 24 * 60 * 60 * 1000);
};
