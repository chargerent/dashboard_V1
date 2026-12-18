// src/App.jsx
import { Suspense, lazy, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useIdleTimer } from './hooks/useIdleTimer';
import { DASHBOARD_SESSION_TIMEOUT_MS, getDashboardSession, resumeDashboardSession } from './utils/dashboardSession';
import InactivityModal from './components/InactivityModal';
import { subscribeUserToPush } from './push';

import { translations } from './utils/translations';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage.jsx';
import { acceptTunnelCheck, tunnelIsUp } from './utils/tunnelVerification.js';
import { isKioskOnline, isNewSchemaKiosk, isV2Kiosk, normalizeKioskData, normalizeKioskInfoForSchema } from './utils/helpers.js';
import { callFunctionWithAuth } from './utils/callableRequest.js';
import { canAccessAccounting } from './utils/accountingAccess.js';
import { CTF7_OPERATOR_ACTIONS, applyCtf7EjectResults } from './utils/ctf7.js';
import { getFirestoreKioskStationId } from './utils/firestoreStationId.js';
import { normalizePhoneDevice } from './utils/phoneControl.js';
import { batchRentalStationIds } from './utils/clientStationWorkspace.js';
import {subscribeKiosksWithPartnerAccess} from './utils/locationPartnerSubscriptions.js';
import {
  applyRefundConfirmationToRental,
  isPendingRefundStatus,
  isRecognizedRefundStatus,
  isSuccessfulRefundStatus,
  rentalMatchesRefundConfirmation,
  resolveRefundConfirmationStatus,
} from './utils/rentals.js';
import {
  getCommandResponseAdminId,
  getCommandResponseRequestIds,
  getMatchingLegacyCommandScope,
  getMatchingOutgoingCommandScope,
  parseKioskSoftwareUpdateResponse,
} from './utils/kioskCommandResponses.js';
import {
  applySshStateOverride,
  rememberSshStateOverride,
} from './utils/kioskSshState.js';
import {
  applyNgrokStateOverride,
  rememberNgrokStateOverride,
} from './utils/kioskNgrokState.js';
import { normalizeKioskScreenshotDataUrl } from './utils/kioskScreenshot.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import KioskScreenshotModal from './components/KioskScreenshotModal.jsx';

// 🔥 firebase-config must export BOTH db and auth
import { db, auth } from './firebase-config';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, documentId, getDocFromServer, collection, onSnapshot, query, where } from 'firebase/firestore';

const DemosPage = lazy(() => import('./pages/DemosPage.jsx'));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));
const KioskEditorPage = lazy(() => import('./pages/KioskEditorPage.jsx'));
const RentalsPage = lazy(() => import('./pages/RentalsPage.jsx'));
const ChargersPage = lazy(() => import('./pages/ChargersPage.jsx'));
const ProvisionPage = lazy(() => import('./pages/ProvisionPage.jsx'));
const ProfessionalAgreementPDF = lazy(() => import('./pages/AgreementPage.jsx'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage.jsx'));
const ReportingPage = lazy(() => import('./pages/ReportingPage.jsx'));
const BindingPage = lazy(() => import('./pages/BindingPage.jsx'));
const TemplatesPage = lazy(() => import('./pages/TemplatesPage.jsx'));
const TestingPage = lazy(() => import('./pages/TestingPage.jsx'));
const ChargerentMediaPage = lazy(() => import('./pages/ChargerentMediaPage.jsx'));
const UiProfilesPage = lazy(() => import('./pages/UiProfilesPage.jsx'));
const AiBoothsPage = lazy(() => import('./pages/AiBoothsPage.jsx'));
const PayoutsPage = lazy(() => import('./pages/PayoutsPage.jsx'));
const AccountingPage = lazy(() => import('./pages/AccountingPage.jsx'));
const ActivityPage = lazy(() => import('./pages/ActivityPage.jsx'));
const PhoneControlPage = lazy(() => import('./pages/PhoneControlPage.jsx'));
const PayterPage = lazy(() => import('./pages/PayterPage.jsx'));
const CustomerSupportPage = lazy(() => import('./pages/CustomerSupportPage.jsx'));
const ChargeDropsClientSetupPage = lazy(() => import('./pages/ChargeDropsClientSetupPage.jsx'));
const ChargeDropsClientPortalPage = lazy(() => import('./pages/ChargeDropsClientPortalPage.jsx'));
const RegionalPartnerOnboardingAdminPage = lazy(() => import('./pages/RegionalPartnerOnboardingAdminPage.jsx'));
const RegionalPartnerOnboardingPage = lazy(() => import('./pages/RegionalPartnerOnboardingPage.jsx'));

function readActivityNavigation() {
  if (typeof window === 'undefined') return { page: 'dashboard', stationId: '', mediaTab: 'legacy', supportTicketId: '' };
  const params = new URLSearchParams(window.location.search);
  const requestedPage = params.get('page');
  const requestedMediaTab = params.get('mediaTab');
  const requestedTicket = params.get('ticket') || '';
  const supportTicketId = window.location.pathname.endsWith('/sales-lead.html') && /^[a-zA-Z0-9_-]{1,120}$/.test(requestedTicket)
    ? requestedTicket : '';
  return {
    page: supportTicketId ? 'support-case'
      : import.meta.env.DEV && ['accounting-preview', 'payter-preview', 'profiles-preview', 'chargedrops-client-setup-preview', 'chargedrops-client-portal-preview', 'regional-partner-onboarding-preview', 'regional-partner-invite-preview'].includes(requestedPage)
      ? requestedPage
      : requestedPage === 'accounting' ? 'accounting' : requestedPage === 'admin' ? 'admin' : requestedPage === 'demos' ? 'demos' : requestedPage === 'activity'
        ? 'activity'
        : ['media', 'chargerent-media'].includes(requestedPage) ? 'media' : 'dashboard',
    stationId: String(params.get('station') || '').trim().toUpperCase(),
    mediaTab: requestedPage === 'chargerent-media' || requestedMediaTab === 'campaign' ? 'campaign' : 'legacy',
    supportTicketId,
  };
}

function activityUrl(stationId = '') {
  const url = new URL(window.location.href);
  url.searchParams.set('page', 'activity');
  if (stationId) url.searchParams.set('station', stationId);
  else url.searchParams.delete('station');
  return `${url.pathname}${url.search}${url.hash}`;
}

function dashboardUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete('page');
  url.searchParams.delete('station');
  url.searchParams.delete('mediaTab');
  return `${url.pathname}${url.search}${url.hash}`;
}

const OBAILIX_CONCIERGE_WORKSPACE_URL = 'https://obailix.com/concierge';
const KIOSK_SCREENSHOT_TIMEOUT_MS = 20000;

function openObailixConciergeWorkspace() {
  if (typeof window === 'undefined') return;
  window.open(OBAILIX_CONCIERGE_WORKSPACE_URL, '_blank', 'noopener,noreferrer');
}

function moduleMatchesResponse(module, moduleRef) {
  const moduleId = String(module?.id || '').trim();
  const responseId = String(moduleRef || '').trim();

  if (!moduleId || !responseId) return false;
  if (moduleId === responseId) return true;

  return moduleId.split('m').pop() === responseId.split('m').pop();
}

function stationMatchesResponse(station, stationRef) {
  const stationId = String(station?.stationid || '').trim().toLowerCase();
  const responseId = String(stationRef || '').trim().toLowerCase();

  return Boolean(stationId && responseId && stationId === responseId);
}

function updateStationsModuleChargeControl(stations, stationRef, moduleRef, enabled) {
  let updated = false;

  const nextStations = stations.map((station) => {
    if (!stationMatchesResponse(station, stationRef) || !Array.isArray(station.modules)) {
      return station;
    }

    let stationUpdated = false;
    const modules = station.modules.map((module) => {
      if (!moduleMatchesResponse(module, moduleRef)) return module;

      stationUpdated = true;
      return {
        ...module,
        chargeControl: {
          ...(module.chargeControl || {}),
          enabled,
        },
      };
    });

    if (!stationUpdated) return station;
    updated = true;
    return { ...station, modules };
  });

  return updated ? nextStations : stations;
}

function updateStationsModuleOperationalState(stations, stationRef, moduleRef, enabled, details = {}) {
  let updated = false;
  const nextStations = stations.map((station) => {
    if (!stationMatchesResponse(station, stationRef) || !Array.isArray(station.modules)) return station;
    let stationUpdated = false;
    const modules = station.modules.map((module) => {
      if (!moduleMatchesResponse(module, moduleRef)) return module;
      stationUpdated = true;
      return {
        ...module,
        operationalEnabled: enabled,
        operationalState: {
          ...(module.operationalState || {}),
          enabled,
          updatedAt: details.updatedAt || Date.now(),
          updatedBy: details.updatedBy || '',
          requestId: details.requestId || '',
        },
      };
    });
    if (!stationUpdated) return station;
    updated = true;
    return { ...station, modules };
  });
  return updated ? nextStations : stations;
}

function updateStationsModuleLocks(stations, stationRef, moduleRef, locked) {
  return stations.map((station) => {
    if (!stationMatchesResponse(station, stationRef) || !Array.isArray(station.modules)) return station;
    return {
      ...station,
      modules: station.modules.map((module) => moduleMatchesResponse(module, moduleRef) ? {
        ...module,
        slots: Array.isArray(module.slots)
          ? module.slots.map((slot) => ({ ...slot, isLocked: locked, lockReason: locked ? 'Module locked manually from dashboard' : '' }))
          : module.slots,
      } : module),
    };
  });
}

function getModuleChargeOverrideKey(stationRef, moduleRef) {
  const stationId = String(stationRef || '').trim().toLowerCase();
  const moduleId = String(moduleRef || '').trim().toLowerCase().split('m').pop();

  return stationId && moduleId ? `${stationId}:${moduleId}` : '';
}

function applyModuleChargeControlOverrides(station, overrides, now = Date.now()) {
  if (!station || !Array.isArray(station.modules) || !(overrides instanceof Map) || overrides.size === 0) {
    return station;
  }

  let updated = false;
  const modules = station.modules.map((module) => {
    const override = [...overrides.values()].find((candidate) => (
      Number(candidate?.expiresAt || 0) > now &&
      stationMatchesResponse(station, candidate.stationid) &&
      moduleMatchesResponse(module, candidate.moduleid)
    ));

    if (!override) return module;

    updated = true;
    return {
      ...module,
      chargeControl: {
        ...(module.chargeControl || {}),
        enabled: override.enabled,
        manualAction: override.action,
        manualRequestId: override.requestId,
      },
    };
  });

  return updated ? { ...station, modules } : station;
}

function findMatchingModule(modules, moduleRef, chargerId) {
  const moduleList = Array.isArray(modules) ? modules : [];
  const numericChargerId = Number(chargerId);

  const directMatch = moduleList.find((module) => moduleMatchesResponse(module, moduleRef));
  if (directMatch) return directMatch;

  if (!Number.isFinite(numericChargerId)) return null;

  return moduleList.find((module) =>
    Array.isArray(module?.slots) &&
    module.slots.some((slot) => Number(slot?.sn) === numericChargerId)
  ) || null;
}

function findMatchingSlot(module, slotRef, chargerId) {
  const slots = Array.isArray(module?.slots) ? module.slots : [];
  const numericSlotId = Number(slotRef);
  const numericChargerId = Number(chargerId);

  if (Number.isFinite(numericSlotId)) {
    const directSlot = slots.find((slot) => Number(slot?.position) === numericSlotId);
    if (directSlot) return directSlot;
  }

  if (!Number.isFinite(numericChargerId)) return null;

  return slots.find((slot) => Number(slot?.sn) === numericChargerId) || null;
}

function slotStateMatchesResponse(slotState, stationId, moduleRef, slotRef, chargerId = null) {
  if (!slotState || slotState.stationid !== stationId) return false;

  const normalizedModuleRef = String(moduleRef || '').trim();
  const numericSlotId = Number(slotRef);
  const numericChargerId = Number(chargerId);
  const hasModuleRef = normalizedModuleRef !== '';
  const hasSlotRef = Number.isFinite(numericSlotId);
  const hasChargerRef = Number.isFinite(numericChargerId) && numericChargerId > 0;

  if (hasModuleRef) {
    if (!moduleMatchesResponse({ id: slotState.moduleid }, normalizedModuleRef)) return false;
    if (hasSlotRef && Number(slotState.slotid) !== numericSlotId) return false;
    if (hasChargerRef) {
      const trackedChargerId = Number(slotState.chargerid);
      if (Number.isFinite(trackedChargerId) && trackedChargerId > 0) {
        return trackedChargerId === numericChargerId;
      }
    }
    return true;
  }

  if (!hasChargerRef) return false;

  const trackedChargerId = Number(slotState.chargerid);
  return Number.isFinite(trackedChargerId) && trackedChargerId > 0 && trackedChargerId === numericChargerId;
}

function getTrackedSlotKey(slotState) {
  return `${slotState.stationid}-${slotState.moduleid}-${Number(slotState.slotid)}`;
}

function slotLooksEmpty(slot) {
  if (!slot) return true;

  const numericSn = Number(slot?.sn ?? 0);
  const numericStatus = Number(slot?.status);
  return !slot.isSstatError && (
    slot.sstat === '0C' ||
    numericSn === 0 ||
    (Number.isFinite(numericStatus) && numericStatus === 0)
  );
}

function getSlotDedupQuality(slot) {
  if (!slot) return 0;

  const chargerSn = String(slot?.sn ?? '').trim();
  if (!chargerSn || /^0+$/.test(chargerSn)) return 0;

  const batteryLevel = Number(slot?.batteryLevel);
  const sstat = String(slot?.sstat || '').trim().toUpperCase();
  let quality = 10;

  if (sstat === '0F') quality += 20;
  if (sstat === '0E') quality -= 10;
  if (slotLooksEmpty(slot)) quality -= 20;
  if (Number.isFinite(batteryLevel) && batteryLevel > 0) quality += 10;
  if (slot?.isSstatError) quality -= 5;

  return quality;
}

function createCommandRequestId(action, stationid, moduleid) {
  const prefix = String(action || 'command').replace(/\s+/g, '-').toLowerCase();
  const targetStation = String(stationid || 'unknown').trim() || 'unknown';
  const targetModule = String(moduleid || 'na').trim() || 'na';
  const randomSegment = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${targetStation}-${targetModule}-${Date.now()}-${randomSegment}`;
}

function getKioskRecencyTimestamp(kiosk) {
  const rawTimestamp = kiosk?.lastUpdated || kiosk?.lastUpdate || kiosk?.timestamp || '';
  if (!rawTimestamp) return 0;

  if (rawTimestamp instanceof Date) {
    return Number.isNaN(rawTimestamp.getTime()) ? 0 : rawTimestamp.getTime();
  }

  const normalizedTimestamp = typeof rawTimestamp === 'string' && !/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTimestamp)
    ? `${rawTimestamp}Z`
    : rawTimestamp;
  const parsedTimestamp = Date.parse(normalizedTimestamp);
  return Number.isFinite(parsedTimestamp) ? parsedTimestamp : 0;
}

function clearDerivedSlot(slot) {
  return {
    ...slot,
    sn: 0,
    batteryLevel: null,
    chargingCurrent: 0,
    chargingVoltage: 0,
    chargeVoltage: 0,
    chargeCurrent: 0,
    sstat: '0C',
    status: 0,
    isLocked: false,
    lockReason: '',
  };
}

function normalizeAudioVolume(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(100, Math.max(0, Math.round(parsed)));
}

function withAudioHardwareState(station, volume) {
  const normalizedVolume = normalizeAudioVolume(volume);

  return {
    ...station,
    hardware: {
      ...(station.hardware || {}),
      volume: normalizedVolume,
      audio: normalizedVolume === 0 ? 'off' : 'on',
    },
  };
}

function normalizeKioskPayloadForSave(action, kioskPayload, usesNewSchemaInfo) {
  if (!kioskPayload || typeof kioskPayload !== 'object') return kioskPayload;
  if (action !== 'infochange' || !kioskPayload.info || typeof kioskPayload.info !== 'object') {
    return kioskPayload;
  }

  return {
    ...kioskPayload,
    info: normalizeKioskInfoForSchema(kioskPayload.info, usesNewSchemaInfo),
  };
}

function normalizeWifiCommandPayload(kioskPayload) {
  const wifi = kioskPayload?.wifi && typeof kioskPayload.wifi === 'object'
    ? kioskPayload.wifi
    : {};
  const ssid = String(wifi.ssid || wifi.name || '').trim();
  const password = String(wifi.password || '');

  return {
    wifi: {
      ...wifi,
      name: ssid,
      password,
    },
    ssid,
    password,
  };
}

const FIREBASE_SAVE_ACTIONS = {
  activechange: 'active',
  infochange: 'info',
  formoptionschange: 'formoptions',
  marketingoptionschange: 'marketingoptions',
  analyticsoptionschange: 'analyticsoptions',
  hardwarechange: 'hardware',
  pricechange: 'pricing',
  uichange: 'ui',
  moduleorderchange: 'hardware',
};
const CANADIAN_CONTROLLER_ACTIONS = new Set([
  'check', 'rent', 'eject specific', 'vend', 'eject module', 'eject count', 'eject all', 'eject full',
  'eject empty', 'eject locked manual', 'eject locked auto', 'enable', 'disable', 'reload ui',
  'set volume', 'screenshot',
]);
const LEGACY_CONTROLLER_ACTIONS = new Set([
  'update module', 'update flow', 'update ui', 'reboot module', 'start charge module', 'stop charge module',
  'enable module', 'disable module', 'lock module', 'unlock module', 'eject 0e',
]);

const COMMAND_SOCKET_OPEN_TIMEOUT_MS = 3000;
const COMMAND_RESPONSE_SCOPE_TTL_MS = 10 * 60 * 1000;
const MODULE_CHARGE_OVERRIDE_TTL_MS = 45 * 1000;
const DEFAULT_EJECT_SLOT_TIMEOUT_MS = 90 * 1000;
const EJECT_SLOT_TIMEOUT_MS_CONFIG = Number(import.meta.env.VITE_EJECT_SLOT_TIMEOUT_MS);
const EJECT_SLOT_TIMEOUT_MS = Number.isFinite(EJECT_SLOT_TIMEOUT_MS_CONFIG) && EJECT_SLOT_TIMEOUT_MS_CONFIG > 0
  ? EJECT_SLOT_TIMEOUT_MS_CONFIG
  : DEFAULT_EJECT_SLOT_TIMEOUT_MS;
const EJECT_TIMEOUT_CHECK_INTERVAL_MS = 1000;
const RAW_RENTAL_PAGES = new Set(['chargers', 'analytics', 'testing']);
const ADMIN_RENTAL_SCOPE = Object.freeze({
  ready: true,
  scopeType: 'all',
  stationIds: [],
});

function arraysEqual(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;

  return left.every((value, index) => value === right[index]);
}

function uniqueSortedValues(values) {
  return [...new Set(
    values
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  )].sort((left, right) => left.localeCompare(right));
}

function getScopeValueVariants(value) {
  const normalizedValue = String(value || '').trim();
  if (!normalizedValue) return [];

  return uniqueSortedValues([
    normalizedValue,
    normalizedValue.toUpperCase(),
    normalizedValue.toLowerCase(),
  ]);
}

function isPartnerClient(clientInfo) {
  return clientInfo?.partner === true || String(clientInfo?.role || '').toLowerCase() === 'partner';
}

function buildScopedKioskQuery(kiosksCollectionRef, clientInfo) {
  if (!clientInfo) {
    return {
      queryRef: null,
      scopeType: 'none',
      scopeField: null,
      scopeValues: [],
    };
  }

  if (clientInfo.isAdmin) {
    return {
      queryRef: kiosksCollectionRef,
      scopeType: 'all',
      scopeField: null,
      scopeValues: [],
    };
  }

  const scopeValues = getScopeValueVariants(clientInfo.clientId);
  if (scopeValues.length === 0) {
    return {
      queryRef: null,
      scopeType: 'empty',
      scopeField: null,
      scopeValues: [],
    };
  }

  const scopeField = isPartnerClient(clientInfo) ? 'repIds' : 'info.client';
  return {
    queryRef: isPartnerClient(clientInfo) ? query(collection(db, 'kioskAccess'), where('repIds', 'array-contains', String(clientInfo.clientId).trim().toUpperCase())) : scopeValues.length === 1
      ? query(kiosksCollectionRef, where(scopeField, '==', scopeValues[0]))
      : query(kiosksCollectionRef, where(scopeField, 'in', scopeValues)),
    scopeType: isPartnerClient(clientInfo) ? 'partner' : 'client',
    scopeField,
    scopeValues,
  };
}

function buildScopedRentalQueries(rentalsCollectionRef, stationIds, dateThreshold, sinceByStationId = {}) {
  const groups = new Map();
  stationIds.forEach(id => {
    const since = sinceByStationId[id] || '';
    const ids = groups.get(since) || []; ids.push(id); groups.set(since, ids);
  });
  return [...groups].flatMap(([since, ids]) => batchRentalStationIds(ids).flatMap(stationIdChunk => {
    const stationScope = stationIdChunk.length === 1
      ? where('rentalStationid', '==', stationIdChunk[0])
      : where('rentalStationid', 'in', stationIdChunk);
    const scopeKey = stationIdChunk.join('|');
    const from = since > dateThreshold ? since : dateThreshold;
    return [
      {key: `rental-time:${scopeKey}:${from}`, stationIds: stationIdChunk,
        queryRef: query(rentalsCollectionRef, stationScope, where('rentalTime', '>=', from))},
      // Transferred client scopes require a canonical rentalTime. Undated
      // legacy failures cannot be attributed to the new client safely.
      ...(!since ? [{key: `vend-failed:${scopeKey}`, stationIds: stationIdChunk,
        queryRef: query(rentalsCollectionRef, stationScope, where('status', '==', 'vend_failed'), where('failedAt', '>=', dateThreshold))}] : []),
    ];
  }));
}

function getRentalWindowTimestampMs(rental) {
  const rawTimestamp = (
    rental?.rentalTime ||
    rental?.failedAt ||
    rental?.lastUpdate ||
    rental?.returnTime ||
    rental?.purchaseTime ||
    rental?.purchasedAt ||
    rental?.refundDate ||
    ''
  );
  const timestampMs = Date.parse(String(rawTimestamp));
  return Number.isFinite(timestampMs) ? timestampMs : null;
}

function rentalIsWithinWindow(rental, dateThresholdMs) {
  const timestampMs = getRentalWindowTimestampMs(rental);
  return timestampMs !== null && timestampMs >= dateThresholdMs;
}

function mapRentalDoc(docSnap) {
  const data = docSnap.data();
  return {
    ...data,
    rawid: data?.rawid || docSnap.id,
    documentId: docSnap.id,
  };
}

function waitForOpenWebSocket(socket, timeoutMs = COMMAND_SOCKET_OPEN_TIMEOUT_MS) {
  if (!socket) return Promise.resolve(null);
  if (socket.readyState === WebSocket.OPEN) return Promise.resolve(socket);
  if (socket.readyState !== WebSocket.CONNECTING) return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const cleanup = () => {
      socket.removeEventListener('open', handleOpen);
      socket.removeEventListener('close', handleClose);
      socket.removeEventListener('error', handleClose);
      if (timer) clearTimeout(timer);
    };

    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const handleOpen = () => finish(socket);
    const handleClose = () => finish(null);

    timer = setTimeout(() => {
      finish(socket.readyState === WebSocket.OPEN ? socket : null);
    }, timeoutMs);

    socket.addEventListener('open', handleOpen);
    socket.addEventListener('close', handleClose);
    socket.addEventListener('error', handleClose);
  });
}

function getVersionText(value) {
  const versionText = String(value ?? '').trim();
  return versionText || '';
}

function getFirstVersionText(source, fieldNames) {
  if (!source || typeof source !== 'object') return '';

  for (const fieldName of fieldNames) {
    const versionText = getVersionText(source[fieldName]);
    if (versionText) return versionText;
  }

  return '';
}

function buildClientInfoFromProfile(profile, uid) {
  if (!profile) return null;

  const username = profile.username || '';
  const clientId = profile.clientId || '';
  const partner = !!profile.partner;
  const role = String(profile.role || (username === 'chargerent' ? 'admin' : 'user')).toLowerCase();
  const isAdmin = role === 'admin' || username === 'chargerent';
  const rawCommission = profile.revShare ?? profile.commission;
  const commission = Number.isFinite(Number(rawCommission)) ? Number(rawCommission) : 0;

  const defaultFeatures = {
    rentals: false,
    details: false,
    stationid: true,
    location: true,
    place: true,
    address: true,
    country: 'all',
    status: false,
    pricing: false,
    reporting: false,
    testing: false,
    media: false,
    campaign_manager: false,
    ui_editor: false,
    phone_control: false,
    demos: false,
  };

  const defaultCommands = {
    edit: false,
    lock: false,
    eject: false,
    eject_0e: false,
    eject_multiple: false,
    binding: false,
    updates: false,
    connectivity: false,
    reboot: false,
    reload: false,
    screenshot: false,
    audio: false,
    disable: false,
    "client edit": false
  };

  let features = { ...defaultFeatures, ...(profile.features || {}) };
  const payloadCommands = profile.commands || profile.Commands;
  let commands = { ...defaultCommands, ...(payloadCommands || {}) };
  const hasBindingAccess = username === 'chargerent' || features.binding === true || commands.binding === true;
  const hasTestingAccess = username === 'chargerent' || features.testing === true;
  const hasMediaAccess = username === 'chargerent' || isAdmin || features.media === true;

  // Admin override
  if (isAdmin) {
    features = {
      ...(profile.features || {}),
      rentals: true,
      details: true,
      stationid: true,
      location: true,
      place: true,
      address: true,
      country: 'all',
      status: true,
      pricing: true,
      reporting: true,
      lease_revenue: true,
      rental_counts: true,
      rental_revenue: true,
      client_commission: true,
      rep_commission: true,
      search: true,
      media: true,
      campaign_manager: true,
      ui_editor: true,
      phone_control: true,
      demos: true,
      binding: false,
      testing: false,
    };
    commands = {
      ...(payloadCommands || {}),
      edit: true,
      lock: true,
      eject: true,
      eject_0e: true,
      eject_multiple: true,
      updates: true,
      connectivity: true,
      reboot: true,
      reload: true,
      screenshot: true,
      audio: true,
      disable: true,
      "client edit": true,
    };
  }

  // Normalize language
  features.country = features.country || features.Country || 'all';
  features.defaultlanguage = (features.defaultlanguage || features.defaultLanguage || 'en').toString().toLowerCase();
  features.binding = hasBindingAccess;
  features.testing = hasTestingAccess;
  features.media = hasMediaAccess;

  return {
    uid,
    username,
    clientId,
    features,
    commands,
    partner,
    commission,
    revShare: commission,
    paymentSchedule: String(profile.paymentSchedule || 'monthly').toLowerCase(),
    product: String(profile.product || '').toLowerCase(),
    products: profile.products || {},
    portalBrand: String(profile.portalBrand || '').toLowerCase(),
    partnerAccessVersion: Number(profile.partnerAccessVersion || 0),
    regionalPartnerId: String(profile.regionalPartnerId || '').trim().toUpperCase(),
    chargedrops: profile.chargedrops || null,
    isAdmin,
    role,
    serverFlowVersion: getFirstVersionText(profile, ['serverFlowVersion', 'serverFversion']),
    serverUiVersion: getFirstVersionText(profile, ['serverUiVersion', 'serverUIVersion'])
  };
}

function decodeTokenPayload(token) {
  if (!token) return null;

  try {
    const encodedPayload = String(token).split('.')[1] || '';
    const normalizedPayload = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
    const paddedPayload = normalizedPayload.padEnd(Math.ceil(normalizedPayload.length / 4) * 4, '=');
    return JSON.parse(atob(paddedPayload));
  } catch {
    return null;
  }
}

function normalizeClaimCommands(commands) {
  if (!commands || typeof commands !== 'object') return {};

  return Object.fromEntries(
    Object.entries(commands).map(([key, value]) => [key, value === true])
  );
}

function tokenClaimsMatchProfile(token, profile) {
  const claims = decodeTokenPayload(token);
  if (!claims || !profile) return false;

  const username = String(profile.username || '').trim().toLowerCase();
  const clientId = String(profile.clientId || '').trim().toUpperCase();
  const role = String(profile.role || (username === 'chargerent' ? 'admin' : 'user')).trim().toLowerCase();
  const profileCommands = normalizeClaimCommands(profile.commands || profile.Commands);
  const claimCommands = normalizeClaimCommands(claims.commands);
  const commandKeys = new Set([...Object.keys(profileCommands), ...Object.keys(claimCommands)]);

  const commandsMatch = [...commandKeys].every((key) => Boolean(profileCommands[key]) === Boolean(claimCommands[key]));

  return (
    String(claims.username || '').trim().toLowerCase() === username &&
    String(claims.clientId || '').trim().toUpperCase() === clientId &&
    String(claims.role || '').trim().toLowerCase() === role &&
    commandsMatch
  );
}

function isTokenExpired(token) {
  const expiresAtMs = getTokenExpiresAtMs(token);
  return !expiresAtMs || Date.now() >= expiresAtMs;
}

function getTokenExpiresAtMs(token) {
  const payload = decodeTokenPayload(token);
  const expiresAtSeconds = Number(payload?.exp);

  return Number.isFinite(expiresAtSeconds) && expiresAtSeconds > 0
    ? expiresAtSeconds * 1000
    : 0;
}

function shouldRefreshAuthToken(token, refreshWindowMs = 5 * 60 * 1000) {
  const expiresAtMs = getTokenExpiresAtMs(token);
  return !expiresAtMs || Date.now() + refreshWindowMs >= expiresAtMs;
}

function isTransientAuthRefreshError(error) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();

  return (
    code.includes('network') ||
    code.includes('timeout') ||
    message.includes('network') ||
    message.includes('timeout') ||
    message.includes('failed to fetch') ||
    message.includes('offline')
  );
}

function RouteLoadingState() {
  return (
    <div className="flex items-center justify-center h-screen bg-gray-100">
      <div className="text-xl font-semibold text-gray-700">Loading page...</div>
    </div>
  );
}

function useDesktopOnlyViewport() {
  const [isDesktop, setIsDesktop] = useState(() => (
    typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches
  ));

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 640px)');
    const handleChange = (event) => setIsDesktop(event.matches);
    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  return isDesktop;
}

function useCustomerSupportDesktopViewport() {
  const [isDesktop, setIsDesktop] = useState(() => (
    typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches
  ));

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleChange = (event) => setIsDesktop(event.matches);
    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  return isDesktop;
}

function normalizeNavigationSearch(value = '') {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function App() {
  // ✅ Gate rendering until Firebase Auth has initialized
  const [authReady, setAuthReady] = useState(false);
  const [loginMfa, setLoginMfa] = useState(null);
  const [loginSessionVersion, setLoginSessionVersion] = useState(0);

  // Firebase ID token
  const [token, setToken] = useState(null);
  const hasAuthToken = Boolean(token);
  const [clientInfo, setClientInfo] = useState(null);
  const [serverFlowVersion, setServerFlowVersion] = useState('');
  const [serverUiVersion, setServerUiVersion] = useState('');
  const [assignedDeviceAssignmentsByStationId, setAssignedDeviceAssignmentsByStationId] = useState(() => new Map());
  const [assignedPhoneDevicesByStationId, setAssignedPhoneDevicesByStationId] = useState(
    () => new Map(),
  );
  const [language, setLanguage] = useState('en');
  const [page, setPage] = useState(() => readActivityNavigation().page); // 'dashboard', 'activity', 'admin', 'payter', 'media', 'binding', 'templates', 'kiosk-editor', 'rentals', 'chargers', 'provision', 'reporting', 'analytics', 'testing'
  const partnerInviteToken = useMemo(() => (
    typeof window === 'undefined' ? '' : String(new URLSearchParams(window.location.search).get('partnerInvite') || '').trim()
  ), []);
  const [mediaInitialTab, setMediaInitialTab] = useState(() => readActivityNavigation().mediaTab);
  const [supportTicketId, setSupportTicketId] = useState(() => readActivityNavigation().supportTicketId);
  const [profileNavigation, setProfileNavigation] = useState({});
  const [activityInitialStation, setActivityInitialStation] = useState(() => readActivityNavigation().stationId);
  const [dashboardSearchTerm, setDashboardSearchTerm] = useState('');
  const [phoneControlInitialSearch, setPhoneControlInitialSearch] = useState('');
  const [phoneControlInitialDeviceKind, setPhoneControlInitialDeviceKind] = useState('');
  const [chargerSearchTerm, setChargerSearchTerm] = useState('');
  const [rentalsInitialPeriod, setRentalsInitialPeriod] = useState('7days');
  const [rentalsInitialStationIds, setRentalsInitialStationIds] = useState([]);
  const [rentalsInitialSearch, setRentalsInitialSearch] = useState('');
  const [rentalsInitialData, setRentalsInitialData] = useState([]);
  const [rentalData, setRentalData] = useState([]);
  const [rawRentalsReady, setRawRentalsReady] = useState(false);
  const [rentalRefundConfirmation, setRentalRefundConfirmation] = useState(null);
  const [rentalDashboardStatsByStationId, setRentalDashboardStatsByStationId] = useState(() => new Map());
  const [rentalDashboardMetaReady, setRentalDashboardMetaReady] = useState(false);
  const [commandStatus, setCommandStatus] = useState(null);
  const [kioskScreenshot, setKioskScreenshot] = useState({
    isOpen: false,
    stationid: '',
    requestId: '',
    state: 'idle',
    imageUrl: '',
    capturedAt: null,
    error: '',
  });
  const [firestoreError, setFirestoreError] = useState(null);
  const [initialStatusCheck, setInitialStatusCheck] = useState(false);

  // Centralized state for optimistic UI
  const [pendingSlots, setPendingSlots] = useState([]);
  const [ejectingSlots, setEjectingSlots] = useState([]);
  const [failedEjectSlots, setFailedEjectSlots] = useState([]);
  const [ngrokModalOpen, setNgrokModalOpen] = useState(false);
  const [lastProvisionedId, setLastProvisionedId] = useState(null);
  const [analyticsInitialData, setAnalyticsInitialData] = useState(null);

  const ws = useRef(null);
  const ignoredKiosksRef = useRef({});
  const failedEjectTimersRef = useRef(new Map());
  const ejectingSlotsRef = useRef([]);
  const outgoingCommandScopesRef = useRef(new Map());
  const moduleChargeControlOverridesRef = useRef(new Map());
  const sshStateOverridesRef = useRef(new Map());
  const tunnelChecks = useRef(new Map());
  const ngrokStateOverridesRef = useRef(new Map());
  const kioskScreenshotTimeoutRef = useRef(null);
  const currentSocketSessionIdRef = useRef('');
  const startupListenerRef = useRef({ kiosksLogged: false, rentalsLogged: false });
  const adminRentalLoadHandleRef = useRef(null);
  const dataOwnerUidRef = useRef('');

  const [lockingSlots, setLockingSlots] = useState([]);
  const [allStationsData, setAllStationsData] = useState([]);
  const allStationsDataRef = useRef(allStationsData);
  const [ngrokInfo, setNgrokInfo] = useState(null);
  const [sshConnectivityByStation, setSshConnectivityByStation] = useState({});
  const [ngrokConnectivityByStation, setNgrokConnectivityByStation] = useState({});
  const [kiosksReady, setKiosksReady] = useState(false);
  const [adminRentalsReady, setAdminRentalsReady] = useState(false);
  const [rentalScope, setRentalScope] = useState({
    ready: false,
    scopeType: 'pending',
    stationIds: [],
  });
  const isDesktopOnlyViewport = useDesktopOnlyViewport();
  const isCustomerSupportDesktopViewport = useCustomerSupportDesktopViewport();
  const canViewRentalDetails = Boolean(
    clientInfo?.isAdmin || clientInfo?.features?.rentals === true
  );
  const canViewRentalSummaries = Boolean(
    canViewRentalDetails ||
    clientInfo?.features?.lease_revenue === true ||
    clientInfo?.features?.rental_counts === true ||
    clientInfo?.features?.rental_revenue === true ||
    clientInfo?.features?.client_commission === true ||
    clientInfo?.features?.rep_commission === true
  );
  const hasTransferredClientStations = !clientInfo?.isAdmin && !isPartnerClient(clientInfo) && Object.keys(rentalScope.sinceByStationId || {}).length > 0;
  const useRentalDashboardSummaries = canViewRentalSummaries && rentalDashboardMetaReady && !hasTransferredClientStations && clientInfo?.partnerAccessVersion !== 1;
  const shouldLoadRawRentals = canViewRentalDetails && RAW_RENTAL_PAGES.has(page) || hasTransferredClientStations && canViewRentalSummaries && ['dashboard', 'reporting'].includes(page);

  useEffect(() => {
    allStationsDataRef.current = allStationsData;
  }, [allStationsData]);

  const clearKioskScreenshotTimeout = useCallback(() => {
    if (kioskScreenshotTimeoutRef.current) {
      clearTimeout(kioskScreenshotTimeoutRef.current);
      kioskScreenshotTimeoutRef.current = null;
    }
  }, []);

  const showKioskScreenshotRequest = useCallback((stationid) => {
    clearKioskScreenshotTimeout();
    setKioskScreenshot({
      isOpen: true,
      stationid,
      requestId: '',
      state: 'requesting',
      imageUrl: '',
      capturedAt: null,
      error: '',
    });
  }, [clearKioskScreenshotTimeout]);

  const armKioskScreenshotTimeout = useCallback((stationid, requestId) => {
    clearKioskScreenshotTimeout();
    setKioskScreenshot((previous) => ({ ...previous, stationid, requestId }));
    kioskScreenshotTimeoutRef.current = setTimeout(() => {
      setKioskScreenshot((previous) => {
        if (!previous.isOpen || previous.requestId !== requestId) return previous;
        return {
          ...previous,
          state: 'error',
          error: 'No screenshot response was received within 20 seconds.',
        };
      });
      kioskScreenshotTimeoutRef.current = null;
    }, KIOSK_SCREENSHOT_TIMEOUT_MS);
  }, [clearKioskScreenshotTimeout]);

  const failKioskScreenshot = useCallback((stationid, error) => {
    clearKioskScreenshotTimeout();
    setKioskScreenshot((previous) => ({
      ...previous,
      isOpen: true,
      stationid: stationid || previous.stationid,
      state: 'error',
      imageUrl: '',
      error,
    }));
  }, [clearKioskScreenshotTimeout]);

  const closeKioskScreenshot = useCallback(() => {
    clearKioskScreenshotTimeout();
    setKioskScreenshot((previous) => ({ ...previous, isOpen: false }));
  }, [clearKioskScreenshotTimeout]);

  useEffect(() => () => clearKioskScreenshotTimeout(), [clearKioskScreenshotTimeout]);

  const pruneModuleChargeControlOverrides = useCallback((now = Date.now()) => {
    for (const [key, override] of moduleChargeControlOverridesRef.current.entries()) {
      if (now >= Number(override?.expiresAt || 0)) {
        moduleChargeControlOverridesRef.current.delete(key);
      }
    }
  }, []);

  const rememberModuleChargeControlOverride = useCallback((stationid, moduleid, enabled, requestId, action) => {
    const key = getModuleChargeOverrideKey(stationid, moduleid);
    if (!key) return;

    const now = Date.now();
    pruneModuleChargeControlOverrides(now);
    moduleChargeControlOverridesRef.current.set(key, {
      stationid,
      moduleid,
      enabled,
      requestId: String(requestId || '').trim(),
      action,
      expiresAt: now + MODULE_CHARGE_OVERRIDE_TTL_MS,
    });
  }, [pruneModuleChargeControlOverrides]);

  const applyModuleChargeOverridesToStations = useCallback((stations) => {
    pruneModuleChargeControlOverrides();
    return stations.map((station) => (
      applyModuleChargeControlOverrides(station, moduleChargeControlOverridesRef.current)
    ));
  }, [pruneModuleChargeControlOverrides]);

  const debugEjectUi = useCallback((message, payload) => {
    if (typeof window === 'undefined') return;

    try {
      if (window.localStorage.getItem('debugEjectSlots') !== '1') {
        return;
      }
    } catch {
      return;
    }

    console.info(`[EjectUI] ${message}`, payload);
  }, []);

  const cancelDeferredAdminRentalLoad = useCallback(() => {
    const handle = adminRentalLoadHandleRef.current;
    if (!handle) return;

    if (
      handle.type === 'idle' &&
      typeof window !== 'undefined' &&
      typeof window.cancelIdleCallback === 'function'
    ) {
      window.cancelIdleCallback(handle.id);
    } else {
      clearTimeout(handle.id);
    }

    adminRentalLoadHandleRef.current = null;
  }, []);

  const scheduleDeferredAdminRentalLoad = useCallback(() => {
    cancelDeferredAdminRentalLoad();

    const run = () => {
      adminRentalLoadHandleRef.current = null;
      setAdminRentalsReady(true);
    };

    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      adminRentalLoadHandleRef.current = {
        type: 'idle',
        id: window.requestIdleCallback(run, { timeout: 1500 }),
      };
      return;
    }

    adminRentalLoadHandleRef.current = {
      type: 'timeout',
      id: setTimeout(run, 250),
    };
  }, [cancelDeferredAdminRentalLoad]);

  const clearFailedEjectSlot = useCallback((slotKey) => {
    const timer = failedEjectTimersRef.current.get(slotKey);
    if (timer) {
      clearTimeout(timer);
      failedEjectTimersRef.current.delete(slotKey);
    }
    setFailedEjectSlots(prev => prev.filter(slot => `${slot.stationid}-${slot.moduleid}-${slot.slotid}` !== slotKey));
  }, []);

  const flashFailedEjectSlot = useCallback((stationid, moduleid, slotid) => {
    if (!stationid || !moduleid || !Number.isFinite(Number(slotid))) return;

    const normalizedSlotId = Number(slotid);
    const slotKey = `${stationid}-${moduleid}-${normalizedSlotId}`;

    setFailedEjectSlots(prev => [
      ...prev.filter(slot => `${slot.stationid}-${slot.moduleid}-${slot.slotid}` !== slotKey),
      { stationid, moduleid, slotid: normalizedSlotId }
    ]);

    const existingTimer = failedEjectTimersRef.current.get(slotKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      clearFailedEjectSlot(slotKey);
    }, 3500);
    failedEjectTimersRef.current.set(slotKey, timer);
  }, [clearFailedEjectSlot]);

  const clearEjectCommandState = useCallback((stationId, moduleRef, slotRef, chargerId = null) => {
    if (!stationId) return;

    setEjectingSlots(prev =>
      prev.filter(slot => !slotStateMatchesResponse(slot, stationId, moduleRef, slotRef, chargerId))
    );
    setPendingSlots(prev =>
      prev.filter(slot => !slotStateMatchesResponse(slot, stationId, moduleRef, slotRef, chargerId))
    );
  }, []);

  const handleLogout = useCallback(async () => {
    cancelDeferredAdminRentalLoad();
    outgoingCommandScopesRef.current.clear();
    currentSocketSessionIdRef.current = '';
    localStorage.removeItem('dashboardToken');
    setToken(null);
    setClientInfo(null);
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    setServerFlowVersion('');
    setServerUiVersion('');
    setAssignedDeviceAssignmentsByStationId(new Map());
    setAssignedPhoneDevicesByStationId(new Map());
    setLanguage('en');
    setPage('dashboard');
    setInitialStatusCheck(false);
    setAdminRentalsReady(false);
    setRawRentalsReady(false);
    setRentalScope({ ready: false, scopeType: 'pending', stationIds: [] });
  }, [cancelDeferredAdminRentalLoad]);

  useEffect(() => {
    const failedEjectTimers = failedEjectTimersRef.current;

    return () => {
      cancelDeferredAdminRentalLoad();
      failedEjectTimers.forEach(timer => clearTimeout(timer));
      failedEjectTimers.clear();
    };
  }, [cancelDeferredAdminRentalLoad]);

  useEffect(() => {
    ejectingSlotsRef.current = ejectingSlots;
  }, [ejectingSlots]);

  const { showWarning, handleStay, countdown: sessionCountdown } = useIdleTimer({
    onLogout: () => {
      if (auth.currentUser?.uid === clientInfo?.uid) handleLogout();
    },
    userId: clientInfo?.uid || '',
    enabled: authReady && Boolean(clientInfo?.uid) && auth.currentUser?.uid === clientInfo.uid,
    idleTimeout: 1000 * 60 * 14, // 14 minutes
    promptTimeout: 1000 * 60 * 1, // 1 minute
  });

  const handleStayLoggedIn = useCallback(() => {
    handleStay();
  }, [handleStay]);

  const onNavigateToAnalytics = useCallback((initialData = null) => {
    if (!isDesktopOnlyViewport) return;
    setAnalyticsInitialData(initialData);
    setPage('analytics');
  }, [isDesktopOnlyViewport]);

  const onNavigateToActivity = useCallback((stationId = '') => {
    const normalized = String(stationId || '').trim().toUpperCase();
    setActivityInitialStation(normalized);
    setPage('activity');
    window.history.pushState({ dashboardActivityNavigation: true }, '', activityUrl(normalized));
  }, []);

  const onNavigateToPhoneControl = useCallback((stationId = '', deviceKind = '') => {
    setPhoneControlInitialSearch(normalizeNavigationSearch(stationId));
    setPhoneControlInitialDeviceKind(typeof deviceKind === 'string' ? deviceKind : '');
    setPage('phone-control');
  }, []);

  const onNavigateFromMedia = useCallback((destination = 'dashboard') => {
    window.history.replaceState({}, '', dashboardUrl());
    setPage(destination === 'admin' ? 'admin' : 'dashboard');
  }, []);

  const onActivityStationChange = useCallback((stationId = '') => {
    const normalized = String(stationId || '').trim().toUpperCase();
    setActivityInitialStation(normalized);
    window.history.replaceState({ dashboardActivityNavigation: true }, '', activityUrl(normalized));
  }, []);

  const onNavigateFromActivityToDashboard = useCallback((stationId = '') => {
    const normalized = String(stationId || '').trim().toUpperCase();
    setDashboardSearchTerm(normalized);
    window.history.replaceState({}, '', dashboardUrl());
    setPage('dashboard');
    setActivityInitialStation('');
  }, []);

  const onNavigateFromPhoneToDashboard = useCallback((stationId = '') => {
    const normalized = String(stationId || '').trim().toUpperCase();
    setDashboardSearchTerm(normalized);
    window.history.replaceState({}, '', dashboardUrl());
    setPage('dashboard');
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const navigation = readActivityNavigation();
      setPage(navigation.page);
      setActivityInitialStation(navigation.stationId);
      setMediaInitialTab(navigation.mediaTab);
      setSupportTicketId(navigation.supportTicketId);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // ✅ Prevent multiple push subscriptions across re-renders
  const subscribedRef = useRef(false);
  useEffect(() => {
    if (clientInfo?.clientId && !subscribedRef.current) {
      console.log('Client info available, attempting to subscribe for push notifications.');
      subscribeUserToPush(clientInfo.clientId);
      subscribedRef.current = true; // mark as subscribed
    }
  }, [clientInfo]);

  const t = useCallback((key) => {
    return translations[language]?.[key] || key;
  }, [language]);

  // ---------------------------------------------
  // ✅ Firebase Auth bootstrap: keep token + profile in sync
  // ---------------------------------------------
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setLoginMfa(null);
        dataOwnerUidRef.current = '';
        outgoingCommandScopesRef.current.clear();
        currentSocketSessionIdRef.current = '';
        localStorage.removeItem('dashboardToken');
        setToken(null);
        setClientInfo(null);
        setServerFlowVersion('');
        setServerUiVersion('');
        setAssignedDeviceAssignmentsByStationId(new Map());
        setAssignedPhoneDevicesByStationId(new Map());
        setLanguage('en');
        setInitialStatusCheck(false);
        setAllStationsData([]);
        setRentalData([]);
        setRentalDashboardStatsByStationId(new Map());
        setRentalDashboardMetaReady(false);
        setKiosksReady(false);
        cancelDeferredAdminRentalLoad();
        setAdminRentalsReady(false);
        setRawRentalsReady(false);
        setRentalScope({ ready: false, scopeType: 'pending', stationIds: [] });
        setAuthReady(true);
        return;
      }

      setAuthReady(false);
      try {
        const identity = await user.getIdTokenResult(false);
        if (auth.currentUser !== user) return;
        if (!resumeDashboardSession(user.uid, Number(identity.claims.auth_time) * 1000)) {
          await handleLogout();
          setAuthReady(true);
          return;
        }
        const idToken = identity.token;
        let tokenToUse = idToken;

        let snap;
        try {
          snap = await getDocFromServer(doc(db, 'users', user.uid));
        } catch (error) {
          if (error.code !== 'permission-denied') throw error;
          const result = await callFunctionWithAuth('auth_httpDashboardMfa', { action: 'status' },
            { timeoutMs: 15000, forceRefreshToken: false });
          if (!result.required || auth.currentUser !== user) throw error;
          localStorage.removeItem('dashboardToken');
          setToken(null);
          setClientInfo(null);
          setLoginMfa(result);
          setAuthReady(true);
          return;
        }
        if (!snap.exists()) {
          await handleLogout();
          setAuthReady(true);
          return;
        }

        const profile = snap.data();
        if (profile?.active === false) {
          await handleLogout();
          setAuthReady(true);
          return;
        }

        const claimsAlreadyCurrent = tokenClaimsMatchProfile(idToken, profile);
        if (!claimsAlreadyCurrent) {
          try {
            await callFunctionWithAuth('auth_syncOwnClaims');
            tokenToUse = await user.getIdToken(true);
          } catch (syncError) {
            console.warn('Unable to sync auth claims during bootstrap:', syncError);
          }
        }

        localStorage.setItem('dashboardToken', tokenToUse);
        setToken(tokenToUse);

        const info = buildClientInfoFromProfile(profile, user.uid);
        setClientInfo(info);
        setLoginMfa(null);
        setLanguage(info?.features?.defaultlanguage || 'en');
        setAuthReady(true);
      } catch (e) {
        console.error('Auth bootstrap failed:', e);
        await handleLogout();
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, [cancelDeferredAdminRentalLoad, handleLogout, loginSessionVersion]);

  const serverVersionListenerUid = clientInfo?.uid;

  useEffect(() => {
    if (!hasAuthToken || !auth.currentUser || !serverVersionListenerUid) return;

    const subscribeServerVersion = ({ docId, fields, setVersion, label }) => (
      onSnapshot(doc(db, 'server', docId), (snapshot) => {
        const nextVersion = getFirstVersionText(snapshot.data(), fields);

        if (!nextVersion) {
          return;
        }

        setVersion((prev) => prev === nextVersion ? prev : nextVersion);
      }, (error) => {
        console.warn(`Unable to subscribe to ${label}:`, error);
      })
    );

    const unsubscribeFlowVersion = subscribeServerVersion({
      docId: 'flow_current',
      fields: ['fversion', 'flowVersion', 'flowversion', 'version'],
      setVersion: setServerFlowVersion,
      label: 'server flow version',
    });
    const unsubscribeUiVersion = subscribeServerVersion({
      docId: 'ui_current',
      fields: ['uiVersion', 'uiversion', 'version'],
      setVersion: setServerUiVersion,
      label: 'server UI version',
    });

    return () => {
      unsubscribeFlowVersion();
      unsubscribeUiVersion();
    };
  }, [hasAuthToken, serverVersionListenerUid]);

  const canUsePhoneControl = clientInfo?.isAdmin === true || clientInfo?.features?.phone_control === true;

  useEffect(() => {
    if (!hasAuthToken || !auth.currentUser || !serverVersionListenerUid || !canUsePhoneControl) {
      setAssignedDeviceAssignmentsByStationId(new Map());
      return undefined;
    }

    return onSnapshot(collection(db, 'phoneKioskAssignments'), (snapshot) => {
      setAssignedDeviceAssignmentsByStationId(new Map(snapshot.docs.flatMap((assignment) => {
        const data = assignment.data() || {};
        const stationId = String(data.stationId || assignment.id || '').trim().toUpperCase();
        return stationId ? [[stationId, {...data, stationId}]] : [];
      })));
    }, (error) => {
      console.warn('Unable to subscribe to managed-phone assignments:', error);
      setAssignedDeviceAssignmentsByStationId(new Map());
    });
  }, [canUsePhoneControl, hasAuthToken, serverVersionListenerUid]);

  useEffect(() => {
    if (!hasAuthToken || !auth.currentUser || !serverVersionListenerUid || !canUsePhoneControl) {
      setAssignedPhoneDevicesByStationId(new Map());
      return undefined;
    }
    if (page !== 'dashboard') return undefined;

    let disposed = false;
    let requestInFlight = false;
    const loadPhoneStatus = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const response = await callFunctionWithAuth('phoneControl_listDevices');
        if (disposed) return;
        const devicesByStationId = new Map();
        (Array.isArray(response?.devices) ? response.devices : []).forEach((rawDevice) => {
          const device = normalizePhoneDevice(
            rawDevice,
            rawDevice?.id || rawDevice?.deviceId,
          );
          if (!device.stationId) return;
          const existing = devicesByStationId.get(device.stationId);
          if (!existing || device.lastSeenAtMs >= existing.lastSeenAtMs) {
            devicesByStationId.set(device.stationId, device);
          }
        });
        setAssignedPhoneDevicesByStationId(devicesByStationId);
      } catch (error) {
        // Preserve the last snapshot. Its heartbeat timestamp will still turn the icon red if
        // the Agent stays unreachable, while a temporary request failure will not hide it.
        console.warn('Unable to refresh managed-phone battery status:', error);
      } finally {
        requestInFlight = false;
      }
    };

    loadPhoneStatus();
    const interval = window.setInterval(loadPhoneStatus, 60_000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [canUsePhoneControl, hasAuthToken, page, serverVersionListenerUid]);

  // Effect to handle token expiration when tab/PWA becomes visible again
  useEffect(() => {
    let refreshInFlight = false;

    const checkTokenOnFocus = async () => {
      const user = auth.currentUser;
      if (!authReady || !user || user.uid !== clientInfo?.uid) return;
      const session = getDashboardSession(user.uid);
      const now = Date.now();
      if (!session || session.lastActivityAt > now ||
        now - session.lastActivityAt >= DASHBOARD_SESSION_TIMEOUT_MS) {
        await handleLogout();
        return;
      }
      const currentToken = localStorage.getItem('dashboardToken');
      if (!currentToken) {
        const currentUser = auth.currentUser;
        if (!currentUser) {
          console.info('Deferring token recovery until Firebase Auth restores the session.');
          return;
        }

        try {
          const recoveredToken = await currentUser.getIdToken(false);
          localStorage.setItem('dashboardToken', recoveredToken);
          setToken(recoveredToken);
        } catch (error) {
          if (isTransientAuthRefreshError(error)) {
            console.warn('Auth token recovery failed, keeping the Firebase session for retry:', error);
            return;
          }

          await handleLogout();
        }
        return;
      }

      if (!shouldRefreshAuthToken(currentToken)) {
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        console.warn('Skipping auth token refresh while offline.');
        return;
      }

      if (refreshInFlight) {
        return;
      }

      refreshInFlight = true;
      try {
        if (!auth.currentUser) {
          console.info('Deferring token refresh until Firebase Auth restores the session.');
          return;
        }

        const refreshed = await auth.currentUser.getIdToken(isTokenExpired(currentToken));
        localStorage.setItem('dashboardToken', refreshed);
        setToken((prevToken) => (prevToken === refreshed ? prevToken : refreshed));
      } catch (error) {
        if (isTransientAuthRefreshError(error)) {
          console.warn('Auth token refresh failed, keeping current session for retry:', error);
          return;
        }

        await handleLogout();
      } finally {
        refreshInFlight = false;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkTokenOnFocus();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', checkTokenOnFocus);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', checkTokenOnFocus);
    };
  }, [handleLogout, authReady, clientInfo?.uid]);

  const listenerHasClientInfo = Boolean(clientInfo);
  const listenerUid = clientInfo?.uid || '';
  const listenerUsername = clientInfo?.username || null;
  const listenerClientId = clientInfo?.clientId || null;
  const listenerRole = clientInfo?.role || null;
  const listenerCountry = clientInfo?.features?.country || null;
  const listenerIsAdmin = Boolean(clientInfo?.isAdmin);
  const listenerIsPartner = Boolean(clientInfo?.partner === true || listenerRole === 'partner');
  const listenerClientInfo = useMemo(() => {
    if (!listenerHasClientInfo) return null;

    return {
      uid: listenerUid,
      username: listenerUsername,
      clientId: listenerClientId,
      role: listenerRole,
      partner: listenerIsPartner,
      isAdmin: listenerIsAdmin,
    };
  }, [
    listenerClientId,
    listenerHasClientInfo,
    listenerIsAdmin,
    listenerIsPartner,
    listenerRole,
    listenerUid,
    listenerUsername,
  ]);
  const effectiveRentalScope = useMemo(() => (
    listenerIsAdmin
      ? { ...ADMIN_RENTAL_SCOPE, ready: adminRentalsReady }
      : rentalScope
  ), [adminRentalsReady, listenerIsAdmin, rentalScope]);
  const effectiveRentalStationIds = effectiveRentalScope.stationIds;
  const effectiveRentalStationIdsKey = effectiveRentalStationIds.join('\u001f');

  // ---------------------------------------------
  // Firestore listeners
  // ---------------------------------------------
  useEffect(() => {
    // ✅ Require actual firebase session too
    if (!hasAuthToken || !auth.currentUser || !listenerClientInfo) return;

    const ownerChanged = Boolean(dataOwnerUidRef.current && dataOwnerUidRef.current !== listenerUid);
    dataOwnerUidRef.current = listenerUid;

    cancelDeferredAdminRentalLoad();
    setAdminRentalsReady(false);
    if (ownerChanged) {
      setAllStationsData([]);
      setRentalData([]);
      setKiosksReady(false);
    }
    setRentalScope({
      ready: false,
      scopeType: listenerIsAdmin ? 'all' : 'pending',
      stationIds: [],
    });
    startupListenerRef.current = { kiosksLogged: false, rentalsLogged: false };
    const kiosksCollectionRef = collection(db, 'kiosks');
    const kioskScope = buildScopedKioskQuery(kiosksCollectionRef, listenerClientInfo);
    const normalizedKiosksById = new Map(
      allStationsDataRef.current.map(station => [station.stationid, station])
    );
    let latestStationIdsInSnapshot = [];
    let kioskPublishTimer = null;

    if (!kioskScope.queryRef) {
      setAllStationsData([]);
      setKiosksReady(true);
      setRentalScope({ ready: true, scopeType: kioskScope.scopeType, stationIds: [] });
      return undefined;
    }

    const publishKioskSnapshot = () => {
      kioskPublishTimer = null;
      setAllStationsData(prevStations => {
        const publishNow = Date.now();
        const snapshotStations = latestStationIdsInSnapshot
          .map(stationid => normalizedKiosksById.get(stationid))
          .map(station => {
            const stationid = String(station?.stationid || '').trim();
            const ignoreUntil = Number(ignoredKiosksRef.current[stationid] || 0);

            if (!stationid || publishNow >= ignoreUntil) {
              return station;
            }

            return allStationsDataRef.current.find(
              localStation => localStation.stationid === stationid
            ) || station;
          })
          .map(station => applySshStateOverride(station, sshStateOverridesRef.current))
          .map(station => applyNgrokStateOverride(station, ngrokStateOverridesRef.current))
          .filter(Boolean);
        const nextStations = applyModuleChargeOverridesToStations(snapshotStations);
        const isUnchanged = (
          nextStations.length === prevStations.length &&
          nextStations.every((station, index) => station === prevStations[index])
        );

        return isUnchanged ? prevStations : nextStations;
      });
      setKiosksReady(true);
    };

    const scheduleKioskPublish = () => {
      if (kioskPublishTimer) return;
      kioskPublishTimer = setTimeout(publishKioskSnapshot, 100);
    };

    // Step 1: Real-time listener for raw Kiosk Data from Firestore
    const unsubscribeKiosks = subscribeKiosksWithPartnerAccess(db, kioskScope.queryRef, listenerClientInfo, (querySnapshot) => {
      const shouldLogFirstKioskSnapshot = !startupListenerRef.current.kiosksLogged;
      const now = Date.now();
      const stationIdsInSnapshot = querySnapshot.docs.map(getFirestoreKioskStationId);
      const changedKioskDocs = querySnapshot.docChanges();
      latestStationIdsInSnapshot = stationIdsInSnapshot;

      setFirestoreError(null); // Clear error on new data
      if (shouldLogFirstKioskSnapshot) {
        startupListenerRef.current.kiosksLogged = true;
      }

      if (listenerIsAdmin && shouldLogFirstKioskSnapshot) {
        scheduleDeferredAdminRentalLoad();
      }

      const nextRentalStationIds = listenerIsAdmin
        ? []
        : uniqueSortedValues(stationIdsInSnapshot);
      setRentalScope((prevScope) => {
        const nextScope = {
          ready: !listenerIsAdmin,
          scopeType: kioskScope.scopeType,
          stationIds: nextRentalStationIds,
          sinceByStationId: listenerIsPartner ? Object.fromEntries(querySnapshot.docs
            .map(doc => [getFirestoreKioskStationId(doc), doc.get('info.partnerRentalSince')?.[String(listenerClientId).toUpperCase()]])
            .filter(([, since]) => since)) : Object.fromEntries(querySnapshot.docs
            .filter(doc => doc.get('clientAssignment.assignedAt'))
            .map(doc => [getFirestoreKioskStationId(doc), doc.get('clientAssignment.assignedAt')])),
        };

        return (
          prevScope.ready === nextScope.ready &&
          prevScope.scopeType === nextScope.scopeType &&
          arraysEqual(prevScope.stationIds, nextScope.stationIds) &&
          JSON.stringify(prevScope.sinceByStationId || {}) === JSON.stringify(nextScope.sinceByStationId)
        ) ? prevScope : nextScope;
      });

      // Normalize only changed documents and preserve object identity for every unchanged kiosk.
      changedKioskDocs.forEach(change => {
        const stationid = getFirestoreKioskStationId(change.doc);
        if (change.type === 'removed') {
          normalizedKiosksById.delete(stationid);
          return;
        }

        const ignoreUntil = ignoredKiosksRef.current[stationid];
        if (ignoreUntil && now < ignoreUntil) {
          const locallyUpdatedStation = allStationsDataRef.current.find(
            station => station.stationid === stationid
          );
          if (locallyUpdatedStation) {
            normalizedKiosksById.set(stationid, locallyUpdatedStation);
          }
          return;
        }

        const rawKiosk = { stationid, ...change.doc.data() };
        normalizedKiosksById.set(stationid, normalizeKioskData([rawKiosk])[0]);
      });
      scheduleKioskPublish();

    }, (error) => {
      setKiosksReady(true);
      setFirestoreError('Failed to connect to kiosk data. The dashboard may be out of date.');
      console.error("Error fetching real-time kiosks: ", error);
    });

    return () => {
      cancelDeferredAdminRentalLoad();
      if (kioskPublishTimer) clearTimeout(kioskPublishTimer);
      unsubscribeKiosks();
    };
  }, [
    cancelDeferredAdminRentalLoad,
    applyModuleChargeOverridesToStations,
    hasAuthToken,
    listenerClientId,
    listenerCountry,
    listenerClientInfo,
    listenerIsAdmin,
    listenerIsPartner,
    listenerRole,
    listenerUid,
    listenerUsername,
    scheduleDeferredAdminRentalLoad,
  ]);

  useEffect(() => {
    if (!canViewRentalSummaries || !hasAuthToken || !auth.currentUser || !listenerClientInfo) {
      setRentalDashboardMetaReady(false);
      setRentalDashboardStatsByStationId(new Map());
      return undefined;
    }

    return onSnapshot(doc(db, 'rentalDashboardMeta', 'current'), (snapshot) => {
      const ready = snapshot.exists() && snapshot.data()?.ready === true;
      setRentalDashboardMetaReady(ready);
      console.info(
        ready
          ? '[RentalDashboard] Compact summary mode is ready.'
          : '[RentalDashboard] Metadata checked; using the bounded raw fallback.'
      );
      if (!ready) setRentalDashboardStatsByStationId(new Map());
    }, (error) => {
      console.warn('Unable to refresh rental dashboard metadata; keeping the last known data path.', error);
    });
  }, [canViewRentalSummaries, hasAuthToken, listenerClientInfo]);

  useEffect(() => {
    if (!canViewRentalSummaries || !useRentalDashboardSummaries || !hasAuthToken || !auth.currentUser || !listenerClientInfo) {
      return undefined;
    }

    const scopeReady = listenerIsAdmin ? kiosksReady : rentalScope.ready;
    if (!scopeReady) return undefined;

    const summaryCollectionRef = collection(db, 'rentalDashboardStats');
    const scopedStationIds = listenerIsAdmin ? [] : rentalScope.stationIds;
    if (!listenerIsAdmin && scopedStationIds.length === 0) {
      setRentalDashboardStatsByStationId(new Map());
      return undefined;
    }

    const summaryQuerySpecs = listenerIsAdmin
      ? [{ key: 'all', queryRef: summaryCollectionRef }]
      : batchRentalStationIds(scopedStationIds).map((stationIdChunk) => ({
          key: stationIdChunk.join('|'),
          queryRef: query(summaryCollectionRef, where(documentId(), 'in', stationIdChunk)),
        }));
    const summariesByQuery = new Map();
    let publishTimer = null;

    const publishSummaries = () => {
      publishTimer = null;
      const combined = new Map();
      summariesByQuery.forEach((summaryMap) => {
        summaryMap.forEach((summary, stationId) => combined.set(stationId, summary));
      });
      setRentalDashboardStatsByStationId(combined);
    };

    const unsubscribeSummaries = summaryQuerySpecs.map(({ key, queryRef }) => (
      onSnapshot(queryRef, (snapshot) => {
        const summaryMap = summariesByQuery.get(key) || new Map();
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'removed') {
            summaryMap.delete(change.doc.id);
          } else {
            summaryMap.set(change.doc.id, {
              stationid: change.doc.id,
              ...change.doc.data(),
            });
          }
        });
        summariesByQuery.set(key, summaryMap);

        if (summariesByQuery.size !== summaryQuerySpecs.length) return;
        if (publishTimer) clearTimeout(publishTimer);
        publishTimer = setTimeout(publishSummaries, 50);
      }, (error) => {
        console.warn('Unable to refresh rental dashboard summaries; keeping the last good summary.', error);
        setFirestoreError('Failed to refresh rental statistics. The dashboard may be out of date.');
      })
    ));

    return () => {
      if (publishTimer) clearTimeout(publishTimer);
      unsubscribeSummaries.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    canViewRentalSummaries,
    hasAuthToken,
    kiosksReady,
    listenerClientInfo,
    listenerIsAdmin,
    rentalScope.ready,
    rentalScope.stationIds,
    useRentalDashboardSummaries,
  ]);

  useEffect(() => {
    if (!hasAuthToken || !auth.currentUser || !listenerClientInfo) return;
    if (!shouldLoadRawRentals) {
      setRentalData([]);
      setRawRentalsReady(false);
      startupListenerRef.current.rentalsLogged = true;
      return undefined;
    }
    if (!effectiveRentalScope.ready) {
      setRawRentalsReady(false);
      return undefined;
    }

    setRawRentalsReady(false);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    thirtyDaysAgo.setMinutes(0, 0, 0);
    const dateThreshold = thirtyDaysAgo.toISOString();
    const dateThresholdMs = Date.parse(dateThreshold);
    const rentalsCollectionRef = collection(db, 'rentals');

    if (!listenerIsAdmin && effectiveRentalStationIds.length === 0) {
      setRentalData([]);
      setRawRentalsReady(true);
      startupListenerRef.current.rentalsLogged = true;
      return undefined;
    }

    const rentalQuerySpecs = listenerIsAdmin
      ? [
          {
            key: 'all',
            stationIds: [],
            queryRef: query(rentalsCollectionRef, where('rentalTime', '>=', dateThreshold)),
          },
          {
            // Keep legacy failures visible without listening to all history.
            key: 'vend_failed_without_rental_time',
            stationIds: [],
            queryRef: query(
              rentalsCollectionRef,
              where('status', '==', 'vend_failed'),
              where('failedAt', '>=', dateThreshold)
            ),
          },
        ]
      : buildScopedRentalQueries(rentalsCollectionRef, effectiveRentalStationIds, dateThreshold, effectiveRentalScope.sinceByStationId);
    const rentalSnapshotsByQuery = new Map();
    let publishTimer = null;

    const publishCombinedRentals = () => {
      publishTimer = null;
      const combinedRentalsById = new Map();

      rentalSnapshotsByQuery.forEach(rentalsById => {
        rentalsById.forEach(rental => {
          combinedRentalsById.set(rental.rawid || rental.orderid, rental);
        });
      });

      const combinedRentals = Array.from(combinedRentalsById.values());
      setRentalData(prevRentals => {
        const isUnchanged = (
          combinedRentals.length === prevRentals.length &&
          combinedRentals.every((rental, index) => rental === prevRentals[index])
        );
        return isUnchanged ? prevRentals : combinedRentals;
      });
      setRawRentalsReady(true);
    };

    const scheduleRentalPublish = () => {
      if (publishTimer) return;
      publishTimer = setTimeout(publishCombinedRentals, 100);
    };

    startupListenerRef.current.rentalsLogged = false;

    const unsubscribeRentals = rentalQuerySpecs.map((querySpec) => (
      onSnapshot(querySpec.queryRef, (querySnapshot) => {
        setFirestoreError(null);

        const rentalsById = rentalSnapshotsByQuery.get(querySpec.key) || new Map();
        querySnapshot.docChanges().forEach(change => {
          const documentId = change.doc.id;
          if (change.type === 'removed') {
            rentalsById.delete(documentId);
            return;
          }

          const rental = mapRentalDoc(change.doc);
          if (rentalIsWithinWindow(rental, dateThresholdMs)) {
            rentalsById.set(documentId, rental);
          } else {
            rentalsById.delete(documentId);
          }
        });
        rentalSnapshotsByQuery.set(querySpec.key, rentalsById);

        const hasAllInitialSnapshots = rentalSnapshotsByQuery.size === rentalQuerySpecs.length;
        if (!hasAllInitialSnapshots && !startupListenerRef.current.rentalsLogged) {
          return;
        }

        scheduleRentalPublish();

        if (!startupListenerRef.current.rentalsLogged) {
          startupListenerRef.current.rentalsLogged = true;
        }
      }, (error) => {
        setFirestoreError('Failed to connect to rental data. The dashboard may be out of date.');
        setRawRentalsReady(true);
        console.error("Error fetching real-time rentals: ", error);
      })
    ));

    return () => {
      if (publishTimer) clearTimeout(publishTimer);
      unsubscribeRentals.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    effectiveRentalScope,
    effectiveRentalStationIds,
    effectiveRentalStationIdsKey,
    hasAuthToken,
    listenerClientInfo,
    listenerIsAdmin,
    shouldLoadRawRentals,
  ]);

  // Failsafe Effect: Cleans up lingering UI effects when Firestore data confirms the state.
  useEffect(() => {
    if (pendingSlots.length === 0) return;

    const slotsToRemoveFromPending = [];
    allStationsData.forEach(kiosk => {
      kiosk.modules.forEach(module => {
        const moduleNumber = module.id.split('m').pop();
        module.slots.forEach(slot => {
          if (slot.isLocked !== undefined) {
            pendingSlots.forEach(p => {
              if (p.stationid === kiosk.stationid && p.moduleid.toString().split('m').pop() == moduleNumber && p.slotid === slot.position) {
                slotsToRemoveFromPending.push(p);
              }
            });
          }
        });
      });
    });

    if (slotsToRemoveFromPending.length > 0) {
      setPendingSlots(prev => prev.filter(p => !slotsToRemoveFromPending.includes(p)));
    }
  }, [allStationsData, pendingSlots]);

  useEffect(() => {
    if (ejectingSlots.length === 0 || allStationsData.length === 0) return;

    const settledSlotKeys = new Set();

    ejectingSlots.forEach((trackedSlot) => {
      const kiosk = allStationsData.find((station) => station.stationid === trackedSlot.stationid);
      if (!kiosk) return;

      const targetModule = findMatchingModule(kiosk.modules, trackedSlot.moduleid, trackedSlot.chargerid);
      const targetSlot = findMatchingSlot(targetModule, trackedSlot.slotid, trackedSlot.chargerid);
      if (!targetModule || !targetSlot) return;

      const currentChargerId = Number(targetSlot?.sn ?? 0);
      const expectedChargerId = Number(trackedSlot?.chargerid);
      const chargerChanged = Number.isFinite(expectedChargerId) &&
        expectedChargerId > 0 &&
        currentChargerId > 0 &&
        currentChargerId !== expectedChargerId;

      if (slotLooksEmpty(targetSlot) || chargerChanged) {
        settledSlotKeys.add(getTrackedSlotKey(trackedSlot));
      }
    });

    if (settledSlotKeys.size === 0) return;

    debugEjectUi(
      'Clearing stale ejecting slots from kiosk snapshot',
      ejectingSlots.filter((slot) => settledSlotKeys.has(getTrackedSlotKey(slot)))
    );
    setEjectingSlots((prev) => prev.filter((slot) => !settledSlotKeys.has(getTrackedSlotKey(slot))));
  }, [allStationsData, debugEjectUi, ejectingSlots]);

  useEffect(() => {
    if (ejectingSlots.length === 0) return;

    const checkTimedOutEjectSlots = () => {
      const activeSlots = ejectingSlotsRef.current;
      if (activeSlots.length === 0) return;

      const now = Date.now();
      const timedOutSlots = activeSlots.filter((slot) => {
        const startedAt = Number(slot?.startedAt);
        return Number.isFinite(startedAt) && startedAt > 0 && now - startedAt >= EJECT_SLOT_TIMEOUT_MS;
      });
      if (timedOutSlots.length === 0) return;

      const timedOutSlotKeys = new Set(timedOutSlots.map(getTrackedSlotKey));

      debugEjectUi('Eject slots timed out', timedOutSlots);
      timedOutSlots.forEach((slot) => {
        flashFailedEjectSlot(slot.stationid, slot.moduleid, slot.slotid);
      });

      setEjectingSlots((prev) => prev.filter((slot) => !timedOutSlotKeys.has(getTrackedSlotKey(slot))));
      setPendingSlots((prev) => prev.filter((slot) => !timedOutSlotKeys.has(getTrackedSlotKey(slot))));
      setCommandStatus({
        state: 'error',
        message: timedOutSlots.length === 1
          ? t('eject_timeout_single')
          : t('eject_timeout_multiple').replace('{count}', timedOutSlots.length),
      });
    };

    const interval = setInterval(checkTimedOutEjectSlots, EJECT_TIMEOUT_CHECK_INTERVAL_MS);
    checkTimedOutEjectSlots();

    return () => clearInterval(interval);
  }, [debugEjectUi, ejectingSlots.length, flashFailedEjectSlot, t]);

  const latestTimestamp = useMemo(() => {
    if (!allStationsData?.length) {
      return new Date();
    }
    const latestStation = allStationsData.reduce((latest, current) => {
      if (!current?.timestamp) return latest;
      if (!latest?.timestamp) return current;
      const latestDate = new Date(latest.timestamp.endsWith('Z') ? latest.timestamp : latest.timestamp + 'Z');
      const currentDate = new Date(current.timestamp.endsWith('Z') ? current.timestamp : current.timestamp + 'Z');
      return currentDate > latestDate ? current : latest;
    }, null);

    return latestStation?.lastUpdated ? new Date(latestStation.lastUpdated) : new Date();
  }, [allStationsData]);

  const dedupedStationsData = useMemo(() => {
    if (!Array.isArray(allStationsData) || allStationsData.length === 0) {
      return [];
    }

    const winningLocations = new Map();

    allStationsData.forEach((kiosk, kioskIndex) => {
      const kioskOnline = isKioskOnline(kiosk, latestTimestamp);
      const kioskTimestamp = getKioskRecencyTimestamp(kiosk);

      (kiosk.modules || []).forEach((module, moduleIndex) => {
        (module.slots || []).forEach((slot, slotIndex) => {
          const chargerSn = String(slot?.sn || '').trim();
          if (!chargerSn || chargerSn === '0') return;

          const existing = winningLocations.get(chargerSn);
          const candidate = {
            kioskIndex,
            moduleIndex,
            slotIndex,
            kioskOnline,
            kioskTimestamp,
            slotQuality: getSlotDedupQuality(slot),
          };

          if (!existing) {
            winningLocations.set(chargerSn, candidate);
            return;
          }

          const shouldReplace = (
            (candidate.kioskOnline && !existing.kioskOnline) ||
            (
              candidate.kioskOnline === existing.kioskOnline &&
              candidate.slotQuality > existing.slotQuality
            ) ||
            (
              candidate.kioskOnline === existing.kioskOnline &&
              candidate.slotQuality === existing.slotQuality &&
              candidate.kioskTimestamp > existing.kioskTimestamp
            )
          );

          if (shouldReplace) {
            winningLocations.set(chargerSn, candidate);
          }
        });
      });
    });

    return allStationsData.map((kiosk, kioskIndex) => {
      const modules = kiosk.modules || [];
      let nextModules = null;

      modules.forEach((module, moduleIndex) => {
        const slots = module.slots || [];
        let nextSlots = null;

        slots.forEach((slot, slotIndex) => {
          const chargerSn = String(slot?.sn || '').trim();
          if (!chargerSn || chargerSn === '0') return;

          const winner = winningLocations.get(chargerSn);
          const isWinner = winner &&
            winner.kioskIndex === kioskIndex &&
            winner.moduleIndex === moduleIndex &&
            winner.slotIndex === slotIndex;

          if (!isWinner) {
            if (!nextSlots) nextSlots = slots.slice();
            nextSlots[slotIndex] = clearDerivedSlot(slot);
          }
        });

        if (nextSlots) {
          if (!nextModules) nextModules = modules.slice();
          nextModules[moduleIndex] = { ...module, slots: nextSlots };
        }
      });

      return nextModules ? { ...kiosk, modules: nextModules } : kiosk;
    });
  }, [allStationsData, latestTimestamp]);

  const manageIgnoredKiosk = useCallback((kioskId, shouldIgnore) => {
    if (shouldIgnore) {
      ignoredKiosksRef.current = { ...ignoredKiosksRef.current, [kioskId]: Date.now() + 3600000 }; // Ignore for 1 hour
    } else {
      const newIgnored = { ...ignoredKiosksRef.current };
      delete newIgnored[kioskId];
      ignoredKiosksRef.current = newIgnored;
    }
  }, []);

  const pruneOutgoingCommandScopes = useCallback((now = Date.now()) => {
    for (const [requestId, scope] of outgoingCommandScopesRef.current.entries()) {
      if (now >= Number(scope?.expiresAt || 0)) {
        outgoingCommandScopesRef.current.delete(requestId);
      }
    }
  }, []);

  const rememberOutgoingCommandScope = useCallback((requestId, metadata = {}) => {
    const normalizedRequestId = String(requestId || '').trim();
    if (!normalizedRequestId) return;

    const now = Date.now();
    pruneOutgoingCommandScopes(now);
    outgoingCommandScopesRef.current.set(normalizedRequestId, {
      ...metadata,
      requestId: normalizedRequestId,
      createdAt: now,
      expiresAt: now + COMMAND_RESPONSE_SCOPE_TTL_MS,
    });
  }, [pruneOutgoingCommandScopes]);

  const getCommandStatusVisibility = useCallback((data) => {
    const username = String(clientInfo?.username || '').trim().toLowerCase();
    if (!data || typeof data !== 'object') {
      return { shouldShow: username === 'chargerent', reason: 'unscoped-message' };
    }

    pruneOutgoingCommandScopes();

    const requestIds = getCommandResponseRequestIds(data);
    const adminId = getCommandResponseAdminId(data);
    const requestScope = getMatchingOutgoingCommandScope(outgoingCommandScopesRef.current, requestIds);
    const currentSocketSessionId = currentSocketSessionIdRef.current;
    const hasConflictingKnownAdmin = Boolean(
      !requestScope && adminId && currentSocketSessionId && adminId !== currentSocketSessionId
    );
    const legacyScope = requestScope || hasConflictingKnownAdmin
      ? null
      : getMatchingLegacyCommandScope(outgoingCommandScopesRef.current, data);
    const matchingScope = requestScope || legacyScope;

    if (matchingScope?.suppressCommandToast) {
      return {shouldShow: false, reason: 'profile-page-feedback'};
    }
    if (matchingScope) {
      if (adminId && (requestScope || !currentSocketSessionId)) {
        currentSocketSessionIdRef.current = adminId;
      }
      return {
        shouldShow: true,
        reason: requestScope ? 'matching-request' : 'matching-legacy-command',
        requestIds,
        adminId,
        matchedRequestId: matchingScope.requestId,
      };
    }

    if (username === 'chargerent') return {shouldShow: true, reason: 'chargerent'};

    const knownSocketSessionId = currentSocketSessionIdRef.current;
    if (adminId && knownSocketSessionId && adminId === knownSocketSessionId) {
      return {
        shouldShow: true,
        reason: 'matching-admin',
        requestIds,
        adminId,
        matchedRequestId: '',
      };
    }

    return {
      shouldShow: false,
      reason: adminId ? 'different-admin' : (requestIds.length > 0 ? 'unknown-request' : 'missing-scope'),
      requestIds,
      adminId,
      matchedRequestId: '',
    };
  }, [clientInfo?.username, pruneOutgoingCommandScopes]);

  const setScopedCommandStatus = useCallback((data, status) => {
    const visibility = getCommandStatusVisibility(data);
    if (visibility.shouldShow) {
      setCommandStatus(status);
      return true;
    }

    console.info('[WS Receive] Suppressed toast for different command scope', {
      action: data?.action,
      status: data?.status,
      status_en: data?.status_en,
      reason: visibility.reason,
      requestIds: visibility.requestIds,
      admin: visibility.adminId,
      currentSocketSessionId: currentSocketSessionIdRef.current,
      user: clientInfo?.username,
    });
    return false;
  }, [clientInfo?.username, getCommandStatusVisibility]);

  const getFreshCommandToken = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Not signed in');
    }

    const currentToken = localStorage.getItem('dashboardToken') || token || '';
    const freshToken = await auth.currentUser.getIdToken(shouldRefreshAuthToken(currentToken));

    if (freshToken && freshToken !== currentToken) {
      localStorage.setItem('dashboardToken', freshToken);
      setToken(freshToken);
    }

    return freshToken || currentToken;
  }, [token]);

  const onCommand = useCallback(async (stationid, action, moduleid = null, provisionid = null, uiVersion = null, details = null) => {
    const checkingTunnel = action === 'ssh status' || action === 'ngrok status';
    const isProfilePush = action === 'uichange' && details?.pushOnly === true && details?.suppressCommandToast === true;
    const isScreenshotRequest = action === 'screenshot';
    if (isScreenshotRequest) {
      showKioskScreenshotRequest(stationid);
    }
    let commandToken = '';
    try {
      commandToken = await getFreshCommandToken();
    } catch (error) {
      if (isProfilePush) throw error;
      if (checkingTunnel) return;
      setCommandStatus({
        state: 'error',
        message: error?.message ? `${t('command_failed')} ${error.message}` : t('command_failed'),
      });
      if (isScreenshotRequest) {
        failKioskScreenshot(stationid, error?.message || t('connection_lost'));
      }
      return;
    }

    const targetKiosk = stationid
      ? allStationsDataRef.current.find((kiosk) => kiosk.stationid === stationid)
      : null;
    const targetIsV2Kiosk = isV2Kiosk(targetKiosk);
    const kioskType = String(targetKiosk?.hardware?.type || '').trim();
    if (targetKiosk?.canadaControllerActive && CANADIAN_CONTROLLER_ACTIONS.has(action)) {
      const requestId = createCommandRequestId(action, stationid, moduleid);
      const command = {stationid, requestId, action: action === 'vend' ? 'eject specific' : action};
      if (isScreenshotRequest) setKioskScreenshot(previous => ({...previous, requestId}));
      const reportScreenshotError = error => setKioskScreenshot(previous =>
        previous.isOpen && previous.requestId === requestId ?
          {...previous, state: 'error', error} : previous);
      setCommandStatus({state: 'sending', message: t('sending_command')});
      try {
        let receipt = await callFunctionWithAuth('kiosk_canadaStationCommand', {
          ...command, moduleid, slotid: details?.slotid, chargerid: details?.chargerid,
          volume: details?.volume,
        });
        const bankAction = action.startsWith('eject') || action === 'vend' || action === 'rent';
        const deadline = Date.now() + (bankAction ? 35 * 60 * 1000 : 125000);
        while (['queued', 'running', 'delivered'].includes(receipt.state) && Date.now() < deadline) {
          setCommandStatus({state: 'pending', message: receipt.message || `Waiting for ${stationid} to confirm the command…`});
          await new Promise(resolve => setTimeout(resolve, 2000));
          receipt = await callFunctionWithAuth('kiosk_canadaStationCommand', {...command, status: true});
        }
        if (receipt.state === 'completed') {
          if (isScreenshotRequest) {
            const imageUrl = normalizeKioskScreenshotDataUrl(receipt.result?.dataUrl);
            if (!imageUrl) throw new Error('The kiosk did not return an image.');
            setKioskScreenshot(previous => previous.isOpen && previous.requestId === requestId ?
              {...previous, state: 'received', imageUrl, capturedAt: receipt.result.capturedAt} : previous);
          }
          if (action === 'set volume' && Number.isFinite(receipt.result?.volume)) {
            setAllStationsData(stations => stations.map(station => station.stationid === stationid ?
              withAudioHardwareState(station, receipt.result.volume) : station));
          }
          if (receipt.kiosk) {
            setAllStationsData(stations => stations.map(station => station.stationid === stationid ?
              {...station, ...receipt.kiosk} : station));
          }
        } else if (isScreenshotRequest) {
          reportScreenshotError(receipt.message || 'The kiosk did not confirm the screenshot.');
        }
        const state = receipt.state === 'completed' ? 'success' :
          ['failed', 'rejected', 'expired'].includes(receipt.state) ? 'error' : 'pending';
        setCommandStatus({state, message: receipt.message || (state === 'success' ? t('command_success') :
          state === 'error' ? t('command_failed') : 'The kiosk result still needs verification.')});
      } catch (error) {
        const message = error?.message || t('command_failed');
        setCommandStatus({state: 'error', message});
        if (isScreenshotRequest) reportScreenshotError(message);
      }
      return;
    }
    if (targetKiosk?.canadaControllerActive && LEGACY_CONTROLLER_ACTIONS.has(action)) {
      setCommandStatus({state: 'error', message: 'The Android serial controller does not support this command.'});
      return;
    }
    if (targetKiosk?.hardware?.checkoutExecution === 'local' && (action.startsWith('eject') || action === 'rent' || action === 'check' || action === 'reload ui' || action === 'recover reader' || action === 'exit app' || action === 'enable' || action === 'disable')) {
      const requestId = createCommandRequestId(action, stationid, moduleid);
      setCommandStatus({ state: 'sending', message: t('sending_command') });
      try {
        let receipt = await callFunctionWithAuth('kiosk_localStationCommand', {stationid, moduleid, action, requestId, slotid: details?.slotid, confirmed: action === 'recover reader' || action === 'exit app'});
        if (receipt.kiosk && ['enable', 'disable'].includes(action)) {
          setAllStationsData((stations) => stations.map((station) => {
            if (station.stationid !== stationid) return station;
            const updated = {...station, enabled: receipt.kiosk.enabled, disabled: receipt.kiosk.disabled};
            return {...updated, count: normalizeKioskData([updated])[0].count};
          }));
        }
        const deadline = Date.now() + (receipt.selection ? 17 * 60 * 1000 : 180000);
        while (['queued', 'running'].includes(receipt.state) && Date.now() < deadline) {
          setCommandStatus({state: 'pending', message: action === 'exit app' ? 'Waiting for the kiosk app to exit safely…' : action === 'recover reader' ? 'Waiting for the card reader to reconnect…' : action === 'reload ui' ? 'Waiting for the transaction flow to reset safely…' : 'Waiting for the local controller result…'});
          await new Promise(resolve => setTimeout(resolve, 1000));
          receipt = await callFunctionWithAuth('kiosk_localStationCommandStatus', {requestId});
        }
        setCommandStatus({state: receipt.state === 'completed' ? 'success' : receipt.state === 'failed' ? 'error' : 'pending',
          message: receipt.message || (receipt.state === 'completed' ? t('command_success') : 'Station result needs verification.')});
      } catch (error) { setCommandStatus({state: 'error', message: error?.message || t('command_failed')}); }
      return;
    }
    if (kioskType === 'CTF7' && CTF7_OPERATOR_ACTIONS.has(action)) {
      const requestId = createCommandRequestId(action, stationid, moduleid);
      setCommandStatus({ state: 'sending', message: t('sending_command') });
      try {
        let receipt = await callFunctionWithAuth('kiosk_ctf7Command', {
          stationid, moduleid, action, requestId, slotid: details?.slotid,
          chargerid: details?.chargerid, info: details?.info,
        });
        if (receipt.kiosk) {
          const normalized = normalizeKioskData([receipt.kiosk])[0];
          setAllStationsData((stations) => stations.map((station) => station.stationid === stationid ? normalized : station));
        }
        if (receipt.state === 'queued') {
          const targets = receipt.targets.map((target) => ({...target, stationid, startedAt: Date.now()}));
          setEjectingSlots((tracked) => [
            ...tracked.filter((slot) => !targets.some((target) => target.moduleid === slot.moduleid &&
              Number(target.slotid) === Number(slot.slotid) && slot.stationid === stationid)), ...targets,
          ]);
        }
        const deadline = Date.now() + 120000;
        while (['queued', 'running'].includes(receipt.state) && Date.now() < deadline) {
          setCommandStatus({ state: 'pending', message: 'Waiting for the module result…' });
          await new Promise((resolve) => setTimeout(resolve, 750));
          receipt = await callFunctionWithAuth('kiosk_ctf7CommandStatus', { requestId });
        }
        setAllStationsData((stations) => applyCtf7EjectResults(stations, receipt));
        for (const result of receipt.results || []) {
          if (result.state === 'verification_pending') continue;
          clearEjectCommandState(stationid, result.moduleId, result.position, result.sn);
          if (result.state !== 'dispensed') flashFailedEjectSlot(stationid, result.moduleId, result.position);
        }
        setCommandStatus({ state: receipt.state === 'completed' ? 'success' : receipt.state === 'failed' ? 'error' : 'pending',
          message: receipt.message || (receipt.state === 'completed' ? t('command_success') : 'The result still needs verification.') });
      } catch (error) {
        setCommandStatus({ state: 'error', message: error?.message || t('command_failed') });
      }
      return;
    }
    if (kioskType === 'CTF7' && !['lock slot', 'unlock slot'].includes(action) && !FIREBASE_SAVE_ACTIONS[action]) {
      setCommandStatus({ state: 'error', message: 'This operation is not supported by the CTF7 protocol.' });
      return;
    }
    const shouldUseFirebaseForLock = Boolean(
      targetKiosk &&
      isNewSchemaKiosk(targetKiosk) &&
      (action === 'lock slot' || action === 'unlock slot')
    );
    const firebaseSection = FIREBASE_SAVE_ACTIONS[action];
    const shouldUseFirebaseForSave = Boolean(
      firebaseSection &&
      targetKiosk &&
      (targetIsV2Kiosk || firebaseSection === 'active') &&
      details?.pushOnly !== true
    );
    const normalizedKioskPayload = normalizeKioskPayloadForSave(
      action,
      details?.kiosk || null,
      shouldUseFirebaseForSave,
    );

    const pushUiChangeToKiosk = async (kioskPayload, parentRequestId = '') => {
      const commandSocket = ws.current?.readyState === WebSocket.OPEN
        ? ws.current
        : await waitForOpenWebSocket(ws.current);

      if (!commandSocket || commandSocket.readyState !== WebSocket.OPEN) {
        return false;
      }

      const requestId = parentRequestId
        ? `${parentRequestId}-push`
        : createCommandRequestId('uichange', stationid, moduleid);
      const commandData = {
        stationid,
        action: 'uichange',
        requestId,
        timerequested: Date.now(),
        ...(provisionid && { provisionid }),
        ...(uiVersion && { version: uiVersion }),
        kiosk: kioskPayload,
      };

      rememberOutgoingCommandScope(requestId, {
        action: 'uichange',
        stationid,
        moduleid,
        provisionid,
        version: uiVersion,
        suppressCommandToast: isProfilePush,
      });
      commandSocket.send(JSON.stringify({
        type: 'command',
        token: commandToken,
        data: commandData,
      }));
      if (!isProfilePush) ignoredKiosksRef.current = { ...ignoredKiosksRef.current, [stationid]: Date.now() + 30000 };
      return true;
    };

    if (isProfilePush) {
      if (!await pushUiChangeToKiosk(normalizedKioskPayload)) throw new Error(`${stationid}: ${t('connection_lost')}`);
      return true;
    }

    if (shouldUseFirebaseForLock) {
      const requestId = createCommandRequestId(action, stationid, moduleid);
      const slotid = Number(details?.slotid);
      const lockReason = typeof details?.info === 'string' ? details.info : '';

      if (moduleid != null && Number.isFinite(slotid)) {
        setLockingSlots((prev) => {
          const alreadyTracking = prev.some((slot) => (
            slot.stationid === stationid &&
            String(slot.moduleid) === String(moduleid) &&
            Number(slot.slotid) === slotid
          ));

          return alreadyTracking ? prev : [...prev, { stationid, moduleid, slotid }];
        });
      }

      setCommandStatus({ state: 'sending', message: t('sending_command') });

      try {
        const payload = await callFunctionWithAuth('kiosk_updateSlotLock', {
          stationid,
          moduleid,
          slotid,
          locked: action === 'lock slot',
          lockReason,
          requestId,
        });
        const normalizedKiosk = payload?.kiosk
          ? normalizeKioskData([payload.kiosk])[0]
          : null;

        ignoredKiosksRef.current = {
          ...ignoredKiosksRef.current,
          [stationid]: Date.now() + 30000,
        };

        if (normalizedKiosk) {
          setAllStationsData((prevKiosks) =>
            prevKiosks.map((station) =>
              station.stationid === normalizedKiosk.stationid ? normalizedKiosk : station
            )
          );
        }

        setCommandStatus({
          state: 'success',
          message: payload?.message || t('command_success'),
        });
      } catch (error) {
        setCommandStatus({
          state: 'error',
          message: error?.message ? `${t('command_failed')} ${error.message}` : t('command_failed'),
        });
      } finally {
        if (moduleid != null && Number.isFinite(slotid)) {
          setLockingSlots((prev) => prev.filter((slot) => !(
            slot.stationid === stationid &&
            String(slot.moduleid) === String(moduleid) &&
            Number(slot.slotid) === slotid
          )));
        }
      }
      return;
    }

    if (shouldUseFirebaseForSave) {
      const requestId = createCommandRequestId(action, stationid, moduleid);
      setCommandStatus({ state: 'sending', message: t('sending_command') });

      try {
        const payload = await callFunctionWithAuth('kiosk_updateSection', {
          stationid,
          section: firebaseSection,
          kiosk: normalizedKioskPayload,
          autoGeocode: details?.autoGeocode === true,
          requestId,
        });
        const normalizedKiosk = payload?.kiosk
          ? normalizeKioskData([payload.kiosk])[0]
          : null;

        if (normalizedKiosk) {
          setAllStationsData((prevKiosks) =>
            prevKiosks.map((station) =>
              station.stationid === normalizedKiosk.stationid ? normalizedKiosk : station
            )
          );
        }

        const shouldPushUiChange = action === 'uichange';
        const pushSent = shouldPushUiChange
          ? await pushUiChangeToKiosk(normalizedKiosk || normalizedKioskPayload, requestId)
          : false;

        setCommandStatus({
          state: pushSent || !shouldPushUiChange ? 'success' : 'error',
          message: pushSent
            ? `${payload?.message || t('command_success')} Push sent.`
            : shouldPushUiChange
              ? `${payload?.message || t('command_success')} Kiosk push failed: ${t('connection_lost')}`
              : payload?.message || t('command_success'),
        });
      } catch (error) {
        setCommandStatus({
          state: 'error',
          message: error?.message ? `${t('command_failed')} ${error.message}` : t('command_failed'),
        });
      }
      return;
    }

    const commandSocket = ws.current?.readyState === WebSocket.OPEN
      ? ws.current
      : await waitForOpenWebSocket(ws.current);

    if (commandSocket && commandSocket.readyState === WebSocket.OPEN) {
      const timerequested = Date.now();
      const providedRequestId = String(details?.requestId || details?.firmwareSessionId || '').trim();
      const requestId = providedRequestId || createCommandRequestId(action, stationid, moduleid);
      const baseData = {
        stationid,
        action,
        requestId,
        timerequested,
        ...(action.startsWith('eject') && kioskType ? { kioskType } : {}),
        ...(provisionid && { provisionid }),
        ...(uiVersion && { version: uiVersion }),
        ...(moduleid && { moduleid }),
      };
      const audioVolume = action === 'set volume'
        ? normalizeAudioVolume(details?.volume, 0)
        : null;

      let commandData = {};
      switch (action) {
        case 'lock slot':
        case 'unlock slot':
          if (details?.slotid != null && moduleid != null) {
            setLockingSlots(prev => [...prev, {
              stationid: stationid,
              moduleid: moduleid,
              slotid: details.slotid,
            }]);
          }
          commandData = {
            ...baseData,
            slotid: details?.slotid,
            ...(details?.info != null ? { info: details.info } : {}),
          };
          break;
        case 'lock module':
          commandData = { ...baseData };
          break;
        case 'eject specific':
          commandData = {
            ...baseData,
            slotid: details.slotid,
            info: details.info,
            ...(Number.isFinite(Number(details?.chargerid)) && Number(details?.chargerid) > 0 ? { chargerid: Number(details.chargerid) } : {})
          };
          break;
        case 'rent':
          commandData = { ...baseData, slotid: details.slotid, info: details.info };
          break;
        case 'vend':
          commandData = {
            ...baseData,
            slotid: details?.slotid,
            chargerid: details?.chargerid,
            info: details?.info
          };
          break;
        case 'eject count':
        case 'eject 0e':
        case 'eject locked manual':
        case 'eject locked auto':
        case 'eject module':
        case 'reboot module':
        case 'start charge module':
        case 'stop charge module':
        case 'enable module':
        case 'disable module':
          commandData = { ...baseData, ...details };
          break;
        case 'update module':
          commandData = { ...baseData, ...details };
          break;
        case 'refund':
          commandData = { ...baseData, ...details };
          break;
        case 'provision':
          commandData = { ...baseData, kiosk: details.kiosk };
          break;
        case 'set volume':
          commandData = {
            ...baseData,
            volume: audioVolume,
            muted: details?.muted === true || audioVolume === 0,
          };
          break;
        case 'wifichange': {
          const wifiPayload = normalizeWifiCommandPayload(normalizedKioskPayload);
          commandData = {
            ...baseData,
            kiosk: normalizedKioskPayload,
            wifi: wifiPayload.wifi,
            ssid: wifiPayload.ssid,
            password: wifiPayload.password,
          };
          break;
        }
        default:
          commandData = {
            ...baseData,
            ...(moduleid && { moduleid }),
            ...(details && {
              kiosk: normalizedKioskPayload,
              autoGeocode: details.autoGeocode,
            }),
          };
      }

      const message = {
        type: 'command',
        token: commandToken,
        data: commandData
      };

      rememberOutgoingCommandScope(requestId, {
        action,
        stationid,
        moduleid,
        provisionid,
        version: uiVersion,
      });
      commandSocket.send(JSON.stringify(message));
      if (checkingTunnel) {
        const key = action + stationid;
        const pending = { requestId, sent: Date.now() };
        tunnelChecks.current.set(key, pending);
        const update = action === 'ssh status' ? setSshConnectivityByStation : setNgrokConnectivityByStation;
        setTimeout(() => {
          if (tunnelChecks.current.get(key) !== pending) return;
          tunnelChecks.current.delete(key);
          update(previous => {
            if (!previous[stationid]) return previous;
            const next = { ...previous };
            delete next[stationid];
            return next;
          });
        }, 10_000);
        return;
      }
      if (isScreenshotRequest) {
        armKioskScreenshotTimeout(stationid, requestId);
      }
      console.log('[WS Send]', message);
      if (action.startsWith('eject') || action === 'rent' || action === 'vend') {
        debugEjectUi('Sent eject-style command', commandData);
      }
      if (action === 'set volume') {
        setAllStationsData((prevStations) =>
          prevStations.map((station) =>
            station.stationid === stationid ? withAudioHardwareState(station, audioVolume) : station
          )
        );
      }

      const shouldIgnoreKioskSnapshot = action !== 'update flow' && action !== 'update ui';
      if (shouldIgnoreKioskSnapshot) {
        console.log(`[2. IGNORE] Ignoring Firestore updates for ${stationid} for 30s.`);
        ignoredKiosksRef.current = { ...ignoredKiosksRef.current, [stationid]: Date.now() + 30000 };
      } else {
        const nextIgnoredKiosks = { ...ignoredKiosksRef.current };
        delete nextIgnoredKiosks[stationid];
        ignoredKiosksRef.current = nextIgnoredKiosks;
      }

      setCommandStatus({ state: 'sending', message: t('sending_command') });
    } else if (!checkingTunnel) {
      setCommandStatus({ state: 'error', message: t('connection_lost') });
      if (isScreenshotRequest) {
        failKioskScreenshot(stationid, t('connection_lost'));
      }
    }
  }, [armKioskScreenshotTimeout, clearEjectCommandState, debugEjectUi, failKioskScreenshot, flashFailedEjectSlot, getFreshCommandToken, rememberOutgoingCommandScope, showKioskScreenshotRequest, t]);

  // ---------------------------------------------
  // WebSocket connect (FULL HANDLER INCLUDED)
  // ---------------------------------------------
  useEffect(() => {
    if (!token || !clientInfo) return;

    let isCleaningUp = false;
    let reconnectTimer = null;

    const connect = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws.current && (ws.current.readyState === WebSocket.OPEN || ws.current.readyState === WebSocket.CONNECTING)) {
        return;
      }
      currentSocketSessionIdRef.current = '';
      const socket = new WebSocket(`wss://chargerentstations.com/ws/commands?token=${token}`);
      ws.current = socket;

      socket.onmessage = (event) => {
        if (ws.current !== socket) return;
        try {
          const data = JSON.parse(event.data);
          console.log('[WS Receive]', data);

          const refundStatus = resolveRefundConfirmationStatus(data);
          const flowUpdateResponse = parseKioskSoftwareUpdateResponse(data, 'flow');
          const uiUpdateResponse = parseKioskSoftwareUpdateResponse(data, 'ui');

          if (data.action === 'refund' && isRecognizedRefundStatus(refundStatus)) {
            const refundConfirmation = {
              ...data,
              refundStatus,
              receivedAt: Date.now(),
            };
            setRentalData(prevData =>
              prevData.map(rental =>
                rentalMatchesRefundConfirmation(rental, refundConfirmation)
                  ? applyRefundConfirmationToRental(rental, refundConfirmation)
                  : rental
              )
            );
            setRentalRefundConfirmation(refundConfirmation);
          }

          if (data.action === 'screenshot') {
            const imageUrl = normalizeKioskScreenshotDataUrl(
              data.screenshot ?? data.image ?? data.imageData ?? data.data,
            );
            const responseFailed = Number(data.status) === 0 || data.status === 'error';
            const statusMessage = responseFailed
              ? (data.status_en || 'The kiosk could not capture its display.')
              : imageUrl
                ? 'Screenshot received. Decoding image…'
                : 'The kiosk returned an invalid screenshot image.';
            const shouldShowScreenshot = setScopedCommandStatus(data, {
              state: responseFailed || !imageUrl ? 'error' : 'pending',
              message: statusMessage,
            });

            if (shouldShowScreenshot) {
              clearKioskScreenshotTimeout();
              const rawCapturedAt = data.capturedAt ?? data.timeresponded ?? Date.now();
              const numericCapturedAt = Number(rawCapturedAt);
              const parsedCapturedAt = Number.isFinite(numericCapturedAt)
                ? numericCapturedAt
                : Date.parse(rawCapturedAt);
              setKioskScreenshot((previous) => ({
                ...previous,
                isOpen: true,
                stationid: String(data.stationid || data.kiosk || previous.stationid),
                requestId: String(data.requestId || previous.requestId),
                state: responseFailed || !imageUrl ? 'error' : 'received',
                imageUrl: responseFailed ? '' : imageUrl,
                capturedAt: Number.isFinite(parsedCapturedAt) ? parsedCapturedAt : Date.now(),
                error: responseFailed || !imageUrl ? statusMessage : '',
              }));
            }
          } else if (flowUpdateResponse) {
            setScopedCommandStatus(data, {
              state: flowUpdateResponse.state,
              message: flowUpdateResponse.message || t('sending_command'),
            });

            if (flowUpdateResponse.complete) {
              const responseStationId = flowUpdateResponse.stationid.toLowerCase();
              setAllStationsData((prevKiosks) =>
                prevKiosks.map((station) =>
                  String(station.stationid || '').toLowerCase() === responseStationId
                    ? { ...station, fversion: flowUpdateResponse.version }
                    : station
                )
              );
            }
          } else if (uiUpdateResponse) {
            setScopedCommandStatus(data, {
              state: uiUpdateResponse.state,
              message: uiUpdateResponse.message || t('sending_command'),
            });

            if (uiUpdateResponse.complete) {
              const responseStationId = uiUpdateResponse.stationid.toLowerCase();
              setAllStationsData((prevKiosks) =>
                prevKiosks.map((station) =>
                  String(station.stationid || '').toLowerCase() === responseStationId
                    ? {
                        ...station,
                        ui: { ...(station.ui || {}), version: uiUpdateResponse.version },
                        uiVersion: uiUpdateResponse.version,
                      }
                    : station
                )
              );
            }
          } else if (data.action === 'ssh status') {
            const responseStationId = String(data.kiosk || data.stationid || '').trim();
            if (!acceptTunnelCheck(tunnelChecks.current, data, responseStationId)) return;
            if (responseStationId) {
              const activeSessions = Math.max(0, Number(data.activeSessions || 0));
              const tunnelConnected = tunnelIsUp(data);
              setSshConnectivityByStation((previous) => ({
                ...previous,
                [responseStationId]: {
                  tunnelConnected,
                  activeSessions,
                  checkedAt: Date.now(),
                  requestId: data.requestId || '',
                },
              }));
              if (!tunnelConnected) {
                rememberSshStateOverride(sshStateOverridesRef.current, responseStationId, false);
                setAllStationsData((previous) => previous.map((station) => (
                  station.stationid === responseStationId ? { ...station, ssh: false } : station
                )));
              }
            }
          } else if (data.action === 'ngrok status') {
            const responseStationId = String(data.kiosk || data.stationid || '').trim();
            if (!acceptTunnelCheck(tunnelChecks.current, data, responseStationId)) return;
            if (responseStationId) {
              const tunnelConnected = tunnelIsUp(data);
              setNgrokConnectivityByStation((previous) => {
                const next = { ...previous };
                if (tunnelConnected) {
                  next[responseStationId] = {
                    tunnelConnected: true,
                    activeConnections: Math.max(0, Number(data.activeConnections || 0)),
                    recentRequestRate: Math.max(0, Number(data.recentRequestRate || 0)),
                    totalRequests: Math.max(0, Number(data.totalRequests || 0)),
                    publicUrl: String(data.publicUrl || ''),
                    checkedAt: Date.now(),
                    requestId: data.requestId || '',
                  };
                } else {
                  delete next[responseStationId];
                }
                return next;
              });
              if (!tunnelConnected) {
                rememberNgrokStateOverride(ngrokStateOverridesRef.current, responseStationId, false);
                setAllStationsData((previous) => previous.map((station) => (
                  station.stationid === responseStationId ? { ...station, ngrok: false } : station
                )));
              }
            }
          } else if (data.action === 'ngrok connect' || data.action === 'ngrok disconnect' || data.action === 'ssh connect' || data.action === 'ssh disconnect') {
            const isSuccess = data.status == 1;
            const shouldShowCommandStatus = setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
            if (isSuccess) {
              const isConnecting = data.action.endsWith(' connect');
              const type = data.action.startsWith('ngrok') ? 'ngrok' : 'ssh';
              const responseStationId = data.kiosk || data.stationid;
              tunnelChecks.current.delete(type + ' status' + responseStationId);
              if (type === 'ssh') {
                rememberSshStateOverride(
                  sshStateOverridesRef.current,
                  responseStationId,
                  isConnecting,
                );
                setSshConnectivityByStation((previous) => {
                  const next = { ...previous };
                  if (isConnecting) {
                    next[responseStationId] = {
                      tunnelConnected: true,
                      activeSessions: 0,
                      checkedAt: 0,
                      requestId: data.requestId || '',
                    };
                  } else {
                    delete next[responseStationId];
                  }
                  return next;
                });
              } else {
                rememberNgrokStateOverride(
                  ngrokStateOverridesRef.current,
                  responseStationId,
                  isConnecting,
                );
                setNgrokConnectivityByStation((previous) => {
                  const next = { ...previous };
                  if (isConnecting) {
                    next[responseStationId] = {
                      tunnelConnected: true,
                      activeConnections: 0,
                      recentRequestRate: 0,
                      totalRequests: 0,
                      publicUrl: '',
                      checkedAt: 0,
                      requestId: data.requestId || '',
                    };
                  } else {
                    delete next[responseStationId];
                  }
                  return next;
                });
              }
              setAllStationsData(prev => prev.map(station =>
                station.stationid === responseStationId
                  ? { ...station, [type]: isConnecting }
                  : station
              ));
              if (shouldShowCommandStatus && isConnecting && type === 'ngrok' && data.status_en && data.action === 'ngrok connect') {
                setNgrokInfo({ kioskId: data.kiosk, message: data.status_en });
                setNgrokModalOpen(true);
              }
            }
          } else if (data.action === 'provision') {
            const isSuccess = data.status_en === 'kiosk provisioned on server';
            const shouldShowCommandStatus = setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'pending', message: data.status_en });

            if (shouldShowCommandStatus && isSuccess && data.admin) {
              setLastProvisionedId(data.admin);
            }
          } else if (data.action && (data.action.startsWith('eject') || data.action === 'rent' || data.action === 'vend')) { // EJECT LOGIC
            const isSuccess = data.status == 1;
            const bulkPhase = String(data.bulkPhase || '').trim().toLowerCase();
            const isCompletedBulkConfirmation = bulkPhase === 'completed';
            const fallbackFailureMessage = t('eject_failed');
            const shouldShowCommandStatus = setScopedCommandStatus(data, {
              state: isSuccess ? 'success' : 'error',
              message: data.status_en || (isSuccess ? t('command_success') : fallbackFailureMessage)
            });

            const stationId = data.kiosk || data.stationid;
            const moduleRef = data.moduleid || data.module;
            const slotRef = data.slot ?? data.slotid;
            const chargerId = data.chargerid ?? data.sn;
            const confirmedBulkSlots = isSuccess && isCompletedBulkConfirmation
              ? ejectingSlotsRef.current.filter((slot) => (
                  String(slot?.stationid || '').trim().toLowerCase() === String(stationId || '').trim().toLowerCase()
                ))
              : [];

            debugEjectUi('Received eject response', {
              action: data.action,
              status: data.status,
              stationId,
              moduleRef,
              slotRef,
              chargerId,
              bulkPhase,
              confirmedBulkSlotCount: confirmedBulkSlots.length,
              message: data.status_en,
            });
            clearEjectCommandState(stationId, moduleRef, slotRef, chargerId);
            if (confirmedBulkSlots.length > 0) {
              const confirmedKeys = new Set(confirmedBulkSlots.map(getTrackedSlotKey));
              setEjectingSlots((prev) => prev.filter((slot) => !confirmedKeys.has(getTrackedSlotKey(slot))));
              setFailedEjectSlots((prev) => prev.filter((slot) => !confirmedKeys.has(getTrackedSlotKey(slot))));
            }

            if (isSuccess && stationId) {
              setAllStationsData(prevStations => {
                const updatedStations = prevStations.map(station => {
                  if (!stationMatchesResponse(station, stationId)) return station;

                  const targetModule = findMatchingModule(station.modules, moduleRef, chargerId);
                  const targetSlot = findMatchingSlot(targetModule, slotRef, chargerId);
                  const confirmedKeys = new Set(confirmedBulkSlots.map(getTrackedSlotKey));

                  if (targetModule && targetSlot) {
                    clearEjectCommandState(stationId, targetModule.id, targetSlot.position, chargerId);
                  }

                  return {
                    ...station,
                    modules: station.modules.map(module => {
                      const moduleHasConfirmedBulkSlot = module.slots.some((slot) => confirmedKeys.has(getTrackedSlotKey({
                        stationid: station.stationid,
                        moduleid: module.id,
                        slotid: slot.position,
                      })));

                      if (module.id !== targetModule?.id && !moduleHasConfirmedBulkSlot) {
                        return module;
                      }

                      return {
                        ...module,
                        slots: module.slots.map(slot =>
                          slot.position === targetSlot?.position || confirmedKeys.has(getTrackedSlotKey({
                                stationid: station.stationid,
                                moduleid: module.id,
                                slotid: slot.position,
                              }))
                            ? {
                                ...slot,
                                sn: 0,
                                batteryLevel: 0,
                                chargingCurrent: 0,
                                sstat: '0C',
                                cmos: null,
                                isLocked: false,
                                lock: false,
                                lockReason: null,
                              }
                            : slot
                        )
                      };
                    })
                  };
                });
                return updatedStations;
              });

              setAllStationsData(prev => {
                ignoredKiosksRef.current = { ...ignoredKiosksRef.current, [stationId]: Date.now() + 30000 };
                return prev;
              });
            } else if (shouldShowCommandStatus && stationId) {
              debugEjectUi('Eject response failed', {
                action: data.action,
                stationId,
                moduleRef,
                slotRef,
                chargerId,
                message: data.status_en,
              });
              flashFailedEjectSlot(stationId, moduleRef, slotRef);
            }

          } else if (data.action && (data.action.includes('lock') || data.action.includes('unlock'))) { // LOCK/UNLOCK LOGIC
            const isSuccess = data.status == 1;
            const stationId = data.kiosk;
            const moduleIdNum = data.module ? parseInt(data.module, 10) : null;
            const slotId = data.slot ? parseInt(data.slot, 10) : null;

            const isExplicitStatusUpdate = data.status === 'locked' || data.status === 'unlocked';
            const isImplicitSuccessUpdate = isSuccess && (data.status_en?.includes('locked') || data.status_en?.includes('unlocked'));

            if (isExplicitStatusUpdate || isImplicitSuccessUpdate) {
              setScopedCommandStatus(data, { state: 'success', message: data.status_en });

              let isNowLocked = undefined;
              if (data.status === 'locked') {
                isNowLocked = true;
              } else if (data.status === 'unlocked' || (isSuccess && data.status_en?.includes('unlocked'))) {
                isNowLocked = false;
              } else {
                isNowLocked = true;
              }

              console.log(`[4. CONFIRMATION] Flipping color for ${stationId}-${moduleIdNum}-${slotId}. New state isLocked: ${isNowLocked}`);
              setAllStationsData(prevStations => prevStations.map(s =>
                s.stationid !== stationId ? s : {
                  ...s,
                  modules: s.modules.map(m => {
                    if (!m.id.endsWith(`m${moduleIdNum}`)) return m;
                    return { ...m, slots: m.slots.map(sl => sl.position === slotId ? { ...sl, isLocked: isNowLocked } : sl) };
                  })
                }
              ));

              console.log(`[5. IGNORE] Ignoring Firestore updates for ${stationId} for 30s.`);
              ignoredKiosksRef.current = { ...ignoredKiosksRef.current, [stationId]: Date.now() + 30000 };

              setLockingSlots(prev => prev.filter(l => !(l.stationid === stationId && l.moduleid.toString().endsWith(`m${moduleIdNum}`) && l.slotid === slotId)));
            } else if (data.status_en) {
              setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en });
            }
          } else if (data.action === 'enable' || data.action === 'disable') {
            const isSuccess = data.status == 1;
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? 'Command successful!' : 'Command failed.') });
            if (isSuccess && data.kiosk) {
              const stationId = data.kiosk;
              const isDisabled = data.action === 'disable';
              setAllStationsData(prevStations => prevStations.map(station =>
                station.stationid === stationId ? { ...station, disabled: isDisabled ? { status: true } : null } : station
              ));
            }
          } else if (data.action === 'set volume' || data.action === 'volume') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted' || data.status === 'success';
            const stationId = data.kiosk || data.stationid;
            const audioVolume = normalizeAudioVolume(data.volume ?? data.data, null);
            setScopedCommandStatus(data, {
              state: isSuccess ? 'success' : 'error',
              message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')),
            });
            if (isSuccess && stationId && audioVolume !== null) {
              setAllStationsData((prevStations) =>
                prevStations.map((station) =>
                  station.stationid === stationId ? withAudioHardwareState(station, audioVolume) : station
                )
              );
            }
          } else if (data.action === 'update module') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted';
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
          } else if (data.action === 'reboot module' || data.action === 'module reboot') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted' || data.status === 'success';
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
          } else if (data.action === 'start charge module' || data.action === 'stop charge module') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted' || data.status === 'success';
            const stationId = data.kiosk || data.stationid;
            const moduleId = data.moduleid || data.module;
            const enabled = data.action === 'start charge module' || data.enabled === true;
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
            if (isSuccess && stationId && moduleId) {
              rememberModuleChargeControlOverride(stationId, moduleId, enabled, data.requestId, data.action);
              setAllStationsData((prevStations) => {
                const nextStations = updateStationsModuleChargeControl(prevStations, stationId, moduleId, enabled);
                allStationsDataRef.current = nextStations;
                return nextStations;
              });
            }
          } else if (data.action === 'enable module' || data.action === 'disable module') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted' || data.status === 'success';
            const stationId = data.kiosk || data.stationid;
            const moduleId = data.moduleid || data.module;
            const enabled = data.action === 'enable module' || data.enabled === true;
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
            if (isSuccess && stationId && moduleId) {
              setAllStationsData((prevStations) => {
                const nextStations = updateStationsModuleOperationalState(prevStations, stationId, moduleId, enabled, {
                  requestId: data.requestId,
                  updatedAt: data.updatedAt || data.timestamp,
                  updatedBy: data.admin,
                });
                allStationsDataRef.current = nextStations;
                return nextStations;
              });
            }
          } else if (data.action === 'lock module') {
            const isSuccess = Number(data.status) === 1 || data.status === 'accepted' || data.status === 'success';
            const stationId = data.kiosk || data.stationid;
            const moduleId = data.moduleid || data.module;
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });
            if (isSuccess && stationId && moduleId) {
              setAllStationsData((prevStations) => {
                const nextStations = updateStationsModuleLocks(prevStations, stationId, moduleId, true);
                allStationsDataRef.current = nextStations;
                return nextStations;
              });
            }
          } else if (data.action === 'odroid reboot') {
            setScopedCommandStatus(data, { state: 'success', message: data.status_en });
          } else if (data.action === 'hotspot' && data.stationid) {
            const isSuccess = data.status === 1;
            setScopedCommandStatus(data, { state: isSuccess ? 'success' : 'error', message: data.status_en || (isSuccess ? t('command_successful') : t('command_failed')) });
          } else if (data.action && data.action.includes('change')) {
            const statusValue = data.statuscode ?? data.status;
            const isSuccess = Number(statusValue) === 1 || statusValue === 'success' || statusValue === 'accepted';
            const isPending = Number(statusValue) === 2 || statusValue === 'pending';
            let toastState = 'error';
            if (isSuccess) toastState = 'success';
            if (isPending) toastState = 'pending';

            setScopedCommandStatus(data, { state: toastState, message: data.status_en || (isSuccess ? t('command_success') : t('command_failed')) });

            if (isSuccess && data.kiosk && typeof data.kiosk === 'object') {
              const [normalizedKiosk] = normalizeKioskData([data.kiosk]);
              const stationId = normalizedKiosk.stationid;

              setAllStationsData(prevKiosks =>
                prevKiosks.map(station =>
                  station.stationid === stationId ? normalizedKiosk : station
                )
              );
            }
          } else if (data.action === 'refund') {
            const isSuccess = isSuccessfulRefundStatus(refundStatus);
            const isPending = isPendingRefundStatus(refundStatus);
            const statusState = isSuccess ? 'success' : (isPending ? 'pending' : 'error');
            setScopedCommandStatus(data, { state: statusState, message: data.status_en || (isSuccess ? t('refund_success') : (isPending ? t('pending') : t('refund_failed'))) });
          }

        } catch (e) {
          console.error("Error handling WebSocket message in App.jsx:", e);
          setScopedCommandStatus(null, { state: 'error', message: t('invalid_response') });
        }
      };

      socket.onerror = (err) => {
        console.error("WebSocket error:", err);
        socket.close();
      };
      socket.onclose = () => {
        if (ws.current === socket) {
          tunnelChecks.current.clear();
          setSshConnectivityByStation({});
          setNgrokConnectivityByStation({});
          ws.current = null;
        }
        if (!isCleaningUp) {
          reconnectTimer = setTimeout(connect, 1000);
        }
      };
    };

    connect();

    return () => {
      isCleaningUp = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      const socket = ws.current;
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
      }
      if (ws.current === socket) {
        tunnelChecks.current.clear();
        setSshConnectivityByStation({});
        setNgrokConnectivityByStation({});
        ws.current = null;
      }
    };
  }, [token, clientInfo, t, clearEjectCommandState, clearKioskScreenshotTimeout, debugEjectUi, flashFailedEjectSlot, rememberModuleChargeControlOverride, setScopedCommandStatus]);

  // Login handler (kept for LoginPage)
  const handleLogin = () => {
    const navigation = readActivityNavigation();
    setSupportTicketId(navigation.supportTicketId);
    setPage(navigation.supportTicketId ? 'support-case' : navigation.page === 'accounting' ? 'accounting' : 'dashboard');
  };

  const dashboard = (
    <DashboardPage
      token={token}
      onLogout={handleLogout}
      clientInfo={clientInfo}
      t={t}
      language={language}
      setLanguage={setLanguage}
      onNavigateToAdmin={() => setPage('admin')}
      onNavigateToAiBooths={openObailixConciergeWorkspace}
      onNavigateToBinding={() => setPage('binding')}
      onNavigateToRentals={(selection = '7days') => {
        if (!canViewRentalDetails) return;
        const period = typeof selection === 'string' ? selection : selection?.period;
        const stationIds = Array.isArray(selection?.stationIds) ? selection.stationIds : [];
        const searchTerm = typeof selection?.searchTerm === 'string' ? selection.searchTerm : '';
        setRentalsInitialPeriod(['today', '7days', '30days'].includes(period) ? period : '7days');
        setRentalsInitialStationIds(stationIds);
        setRentalsInitialSearch(searchTerm);
        setRentalsInitialData([]);
        setPage('rentals');
      }}
      onNavigateToChargers={(searchTerm = '') => {
        setChargerSearchTerm(normalizeNavigationSearch(searchTerm));
        setPage('chargers');
      }}
      onNavigateToActivity={onNavigateToActivity}
      onNavigateToPhoneControl={onNavigateToPhoneControl}
      onNavigateToCustomerSupport={clientInfo?.isAdmin === true && isCustomerSupportDesktopViewport
        ? () => setPage('customer-support')
        : undefined}
      assignedDeviceAssignmentsByStationId={assignedDeviceAssignmentsByStationId}
      assignedPhoneDevicesByStationId={assignedPhoneDevicesByStationId}
      operationalActivityEnabled={clientInfo?.isAdmin === true}
      initialSearch={dashboardSearchTerm}
      onNavigateToReporting={() => {
        if (isDesktopOnlyViewport) setPage('reporting');
      }}
      onNavigateToTesting={() => setPage('testing')}
      onNavigateToUiProfiles={(navigation = {}) => {setProfileNavigation(navigation); setPage('ui-profiles');}}
      onNavigateToAnalytics={onNavigateToAnalytics}
      onNavigateToKioskEditor={() => setPage('kiosk-editor')}
      rentalData={rentalData}
      rentalDashboardStatsByStationId={rentalDashboardStatsByStationId}
      useRentalDashboardSummaries={useRentalDashboardSummaries}
      allStationsData={dedupedStationsData}
      setAllStationsData={setAllStationsData}
      ngrokModalOpen={ngrokModalOpen}
      setNgrokModalOpen={setNgrokModalOpen}
      ngrokInfo={ngrokInfo}
      setNgrokInfo={setNgrokInfo}
      onCommand={onCommand}
      sshConnectivityByStation={sshConnectivityByStation}
      ngrokConnectivityByStation={ngrokConnectivityByStation}
      commandStatus={commandStatus}
      setCommandStatus={setCommandStatus}
      firestoreError={firestoreError}
      pendingSlots={pendingSlots}
      setPendingSlots={setPendingSlots}
      ejectingSlots={ejectingSlots}
      setEjectingSlots={setEjectingSlots}
      failedEjectSlots={failedEjectSlots}
      lockingSlots={lockingSlots}
      initialStatusCheck={initialStatusCheck}
      setInitialStatusCheck={setInitialStatusCheck}
      serverFlowVersion={serverFlowVersion || clientInfo?.serverFlowVersion}
      serverUiVersion={serverUiVersion || clientInfo?.serverUiVersion}
      ignoredKiosksRef={ignoredKiosksRef}
      manageIgnoredKiosk={manageIgnoredKiosk}
      kiosksReady={kiosksReady}
      sessionWarningOpen={showWarning}
      sessionCountdown={sessionCountdown}
      onStayLoggedIn={handleStayLoggedIn}
    />
  );

  const renderPage = () => {
    if (partnerInviteToken) {
      return <RegionalPartnerOnboardingPage token={partnerInviteToken} />;
    }

    if (import.meta.env.DEV && page === 'regional-partner-invite-preview') {
      return <RegionalPartnerOnboardingPage previewMode token="preview" />;
    }

    if (import.meta.env.DEV && page === 'regional-partner-onboarding-preview') {
      return (
        <RegionalPartnerOnboardingAdminPage
          previewMode
          onLogout={() => setPage('dashboard')}
          onNavigateToDashboard={() => setPage('dashboard')}
          onNavigateToAdmin={() => setPage('dashboard')}
        />
      );
    }

    if (import.meta.env.DEV && page === 'chargedrops-client-portal-preview') {
      return (
        <ChargeDropsClientPortalPage
          previewMode
          clientInfo={{
            username: 'hudson',
            clientId: 'HUDSON',
            commission: 20,
            paymentSchedule: 'monthly',
            chargedrops: {
              city: {displayName: 'Phoenix'},
              location: {
                venueName: 'The Hudson Eatery & Bar',
                address: '1601 E Apache Blvd, Tempe, AZ 85281',
                phone: '(480) 555-0123',
                website: 'https://example.com',
              },
              payout: {status: 'requirements_due', mode: 'test', requirementsDue: 2},
              onboarding: {agreementStatus: 'not_sent', payoutStatus: 'in_progress', publicMapStatus: 'published'},
            },
          }}
          stations={[
            {stationid: 'US8004', status: 'online', info: {place: 'The Hudson', address: '1601 E Apache Blvd'}},
            {stationid: 'US8012', status: 'offline', info: {place: 'The Hudson Patio', address: '1601 E Apache Blvd'}},
          ]}
          rentals={[
            {status: 'returned', totalCharged: 18},
            {status: 'returned', totalCharged: 12},
          ]}
          onLogout={() => setPage('dashboard')}
        />
      );
    }

    if (import.meta.env.DEV && page === 'accounting-preview') {
      return (
        <AccountingPage
          previewMode
          onLogout={() => setPage('dashboard')}
          onNavigateToDashboard={() => setPage('dashboard')}
          onNavigateToAdmin={() => setPage('dashboard')}
          t={t}
        />
      );
    }

    if (import.meta.env.DEV && page === 'chargedrops-client-setup-preview') {
      return (
        <ChargeDropsClientSetupPage
          previewMode
          onLogout={() => setPage('dashboard')}
          onNavigateToDashboard={() => setPage('dashboard')}
          onNavigateToAdmin={() => setPage('dashboard')}
        />
      );
    }

    if (import.meta.env.DEV && page === 'profiles-preview') {
      return <UiProfilesPage previewMode currentUser={{isAdmin: true, username: 'local-preview'}}
        onLogout={() => setPage('dashboard')} onNavigateToAdmin={() => setPage('dashboard')}
        onNavigateToDashboard={() => setPage('dashboard')} referenceTime={latestTimestamp} t={t} />;
    }

    if (import.meta.env.DEV && page === 'payter-preview') {
      return (
        <PayterPage
          previewMode
          onLogout={() => setPage('dashboard')}
          onNavigateToDashboard={() => setPage('dashboard')}
          onNavigateToAdmin={() => setPage('dashboard')}
          currentUser={{isAdmin: true, role: 'admin', username: 'local-preview'}}
          t={t}
        />
      );
    }

    // ✅ Don’t render authenticated routes until Firebase Auth initializes
    if (!authReady) {
      return (
        <div className="flex items-center justify-center h-screen bg-gray-100">
          <div className="text-xl font-semibold text-gray-700">Checking sign-in...</div>
        </div>
      );
    }

    if (loginMfa) {
      return <LoginPage mfa={loginMfa} onCancel={handleLogout} onLogin={() => {
        setAuthReady(false);
        setLoginMfa(null);
        setLoginSessionVersion(version => version + 1);
        handleLogin();
      }} />;
    }

    if (auth.currentUser && (!token || !clientInfo)) {
      return (
        <div className="flex items-center justify-center h-screen bg-gray-100">
          <div className="text-xl font-semibold text-gray-700">Checking sign-in...</div>
        </div>
      );
    }

    // ✅ Must have firebase session + token + profile
    if (!auth.currentUser || !token || !clientInfo) {
      return <LoginPage onLogin={handleLogin} />;
    }

    const hasTestingAccess = clientInfo.username === 'chargerent' || clientInfo.features?.testing === true;
    const hasBindingAccess = clientInfo.username === 'chargerent' || clientInfo.features?.binding === true || clientInfo.commands?.binding === true;
    const hasReportingAccess = clientInfo.isAdmin || clientInfo.features?.reporting === true;
    const hasMediaAccess = clientInfo.isAdmin || clientInfo.features?.media === true;
    const isPartnerAccount = clientInfo.partner === true || clientInfo.role === 'partner';
    const hasCampaignManagerAccess = clientInfo.isAdmin || (isPartnerAccount && clientInfo.features?.campaign_manager === true);
    const hasUiProfilesAccess = clientInfo.isAdmin || clientInfo.features?.ui_editor === true || clientInfo.commands?.edit === true || clientInfo.commands?.['client edit'] === true;
    const hasPhoneControlAccess = clientInfo.isAdmin || clientInfo.features?.phone_control === true;
    const hasCustomerSupportAccess = clientInfo.isAdmin === true && isCustomerSupportDesktopViewport;
    const hasPayterAccess = clientInfo.isAdmin === true;
    const hasAccountingAccess = canAccessAccounting(clientInfo);
    const hasChargersAccess = canViewRentalDetails || clientInfo.features?.search === true;
    const hasDemosAccess = clientInfo.isAdmin || clientInfo.features?.demos === true;
    const canOpenAdminTools = hasDemosAccess || clientInfo.commands?.['client edit'] === true || hasMediaAccess || hasCampaignManagerAccess || hasUiProfilesAccess;
    const hasAiBoothsAccess = clientInfo.isAdmin || clientInfo.commands?.['client edit'] === true || hasMediaAccess || hasUiProfilesAccess;
    const isRegularReportingUser = !clientInfo.isAdmin && clientInfo.role !== 'partner';
    const isChargeDropsClient = !clientInfo.isAdmin && (
      clientInfo.portalBrand === 'chargedrops' ||
      clientInfo.product === 'chargedrops' ||
      clientInfo.products?.chargedrops === true
    );

    if (isChargeDropsClient && !(hasDemosAccess && ['admin', 'demos'].includes(page))) {
      return (
        <ChargeDropsClientPortalPage
          clientInfo={clientInfo}
          stations={dedupedStationsData}
          rentals={rentalData}
          onLogout={handleLogout}
          onNavigateToAdmin={hasDemosAccess ? () => setPage('admin') : undefined}
        />
      );
    }

    switch (page) {
      case 'demos':
        if (!hasDemosAccess) return dashboard;
        return <DemosPage currentUser={clientInfo} onLogout={handleLogout} onNavigateToDashboard={() => setPage('dashboard')} onNavigateToAdmin={() => setPage('admin')} t={t} />;
      case 'activity':
        if (clientInfo?.isAdmin !== true) {
          return dashboard;
        }

        return (
          <ActivityPage
            onLogout={handleLogout}
            onNavigateToDashboard={onNavigateFromActivityToDashboard}
            onNavigateToAdmin={() => setPage('admin')}
            allStationsData={dedupedStationsData}
            initialStationId={activityInitialStation}
            onStationChange={onActivityStationChange}
          />
        );
      case 'phone-control':
        if (!hasPhoneControlAccess) {
          return dashboard;
        }

        return (
          <PhoneControlPage
            onLogout={handleLogout}
            onNavigateToDashboard={onNavigateFromPhoneToDashboard}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
            initialSearch={phoneControlInitialSearch}
            initialDeviceKind={phoneControlInitialDeviceKind}
            t={t}
          />
        );
      case 'support-case':
      case 'customer-support': {
        const linkedTicketId = page === 'support-case' ? supportTicketId : '';
        if (!hasCustomerSupportAccess && !(clientInfo.isAdmin === true && linkedTicketId)) {
          return dashboard;
        }

        return (
          <CustomerSupportPage
            key={linkedTicketId || 'inbox'}
            ticketId={linkedTicketId}
            onLogout={handleLogout}
            onNavigateToAdmin={linkedTicketId ? undefined : () => setPage('admin')}
            onNavigateToDashboard={(searchTerm = '') => {
              if (linkedTicketId) {
                window.location.assign(import.meta.env.BASE_URL);
                return;
              }
              setDashboardSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('dashboard');
            }}
            onNavigateToChargers={(searchTerm = '') => {
              setChargerSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('chargers');
            }}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
            t={t}
            onCommand={onCommand}
            commandStatus={commandStatus}
            setCommandStatus={setCommandStatus}
            refundConfirmation={rentalRefundConfirmation}
          />
        );
      }
      case 'admin':
        if (!canOpenAdminTools) {
          return dashboard;
        }

        return (
          <AdminPage
            token={token}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToProvisionPage={() => setPage('provision')}
            onNavigateToAgreement={() => setPage('agreement')}
            onNavigateToTemplates={() => setPage('templates')}
            onNavigateToMedia={() => {
              setMediaInitialTab('legacy');
              setPage('media');
            }}
            onNavigateToUiProfiles={(navigation = {}) => {setProfileNavigation(navigation); setPage('ui-profiles');}}
            onNavigateToAiBooths={openObailixConciergeWorkspace}
            onNavigateToPayouts={() => setPage('payouts')}
            onNavigateToAccounting={() => { if (hasAccountingAccess) setPage('accounting'); }}
            onNavigateToDemos={() => setPage('demos')}
            onNavigateToPayter={() => setPage('payter')}
            onNavigateToChargeDropsClientSetup={() => setPage('chargedrops-client-setup')}
            onNavigateToRegionalPartnerOnboarding={() => setPage('regional-partner-onboarding')}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
            t={t}
            language={language}
            setLanguage={setLanguage}
          />
        );
      case 'chargedrops-client-setup':
        if (!clientInfo.isAdmin) {
          return dashboard;
        }

        return (
          <ChargeDropsClientSetupPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
          />
        );
      case 'regional-partner-onboarding':
        if (!clientInfo.isAdmin) {
          return dashboard;
        }

        return (
          <RegionalPartnerOnboardingAdminPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
          />
        );
      case 'payter':
        if (!hasPayterAccess) {
          return dashboard;
        }

        return (
          <PayterPage
            onNavigateToProfiles={(serialNumber = '') => {
              const kiosk = serialNumber ? dedupedStationsData.find((candidate) => String(candidate.hardware?.sn || '') === serialNumber) : null;
              setProfileNavigation({initialClientId: kiosk?.info?.client || kiosk?.info?.clientId || '', initialSection: 'apollo'});
              setPage('ui-profiles');
            }}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            currentUser={clientInfo}
            t={t}
          />
        );
      case 'payouts':
        if (!clientInfo.isAdmin) {
          return dashboard;
        }

        return (
          <PayoutsPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            currentUser={clientInfo}
            t={t}
          />
        );
      case 'accounting':
        if (!hasAccountingAccess) {
          return dashboard;
        }

        return (
          <AccountingPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            t={t}
          />
        );
      case 'ui-profiles':
        if (!hasUiProfilesAccess && !hasCampaignManagerAccess) {
          return dashboard;
        }

        return (
          <UiProfilesPage
            {...profileNavigation}
            onStationUpdated={kiosk => {
              ignoredKiosksRef.current = {...ignoredKiosksRef.current, [kiosk.stationid]: Date.now() + 5000};
              const normalized = normalizeKioskData([kiosk])[0];
              setAllStationsData(stations => stations.map(station => station.stationid === normalized.stationid ? normalized : station));
            }}
            allowCampaignManager={hasCampaignManagerAccess}
            onLogout={handleLogout}
            onNavigateToDashboard={(searchTerm = '') => {
              setDashboardSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('dashboard');
            }}
            onNavigateToAdmin={() => setPage('admin')}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
            referenceTime={latestTimestamp}
            onCommand={onCommand}
            t={t}
          />
        );
      case 'ai-booths':
        if (!hasAiBoothsAccess) {
          return dashboard;
        }

        return (
          <AiBoothsPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            onNavigateToProvisionPage={() => setPage('provision')}
            allStationsData={dedupedStationsData}
            t={t}
          />
        );
      case 'media':
        if (!hasMediaAccess && !hasCampaignManagerAccess) {
          return dashboard;
        }

        if (hasCampaignManagerAccess && (mediaInitialTab === 'campaign' || !hasMediaAccess)) return <UiProfilesPage initialSection="campaigns" allowCampaignManager currentUser={clientInfo} allStationsData={dedupedStationsData} referenceTime={latestTimestamp} onCommand={onCommand} t={t} onLogout={handleLogout} onNavigateToDashboard={(searchTerm = '') => {setDashboardSearchTerm(normalizeNavigationSearch(searchTerm)); onNavigateFromMedia('dashboard');}} onNavigateToAdmin={() => onNavigateFromMedia('admin')}/>;

        return (
          <ChargerentMediaPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => onNavigateFromMedia('dashboard')}
            onNavigateToAdmin={() => onNavigateFromMedia('admin')}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
            referenceTime={latestTimestamp}
            t={t}
            initialTab={mediaInitialTab}
            allowLegacyMedia={hasMediaAccess}
            allowCampaignManager={hasCampaignManagerAccess}
            onNavigateToDeviceManagement={hasPhoneControlAccess ? () => onNavigateToPhoneControl('') : undefined}
            onNavigateToUiProfiles={hasCampaignManagerAccess ? () => {
              setProfileNavigation({initialSection: 'campaigns'});
              setPage('ui-profiles');
            } : undefined}
          />
        );
      case 'binding':
        if (!hasBindingAccess) {
          return dashboard;
        }

        return (
          <BindingPage
            t={t}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            currentUser={clientInfo}
            allStationsData={dedupedStationsData}
          />
        );
      case 'agreement':
        return (
          <ProfessionalAgreementPDF
            t={t}
            language={language}
            setLanguage={setLanguage}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
          />
        );
      case 'templates':
        return (
          <TemplatesPage
            t={t}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            currentUser={clientInfo}
          />
        );
      case 'rentals':
        if (!canViewRentalDetails) return dashboard;
        return (
          <RentalsPage
            onNavigateToProvisionPage={() => setPage('provision')}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            onNavigateToDashboard={(searchTerm = '') => {
              setDashboardSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('dashboard');
            }}
            onNavigateToChargers={(searchTerm = '') => {
              setChargerSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('chargers');
            }}
            clientInfo={clientInfo}
            allStationsData={dedupedStationsData}
            t={t}
            language={language}
            setLanguage={setLanguage}
            onLogout={handleLogout}
            onCommand={onCommand}
            commandStatus={commandStatus}
            setCommandStatus={setCommandStatus}
            refundConfirmation={rentalRefundConfirmation}
            referenceTime={latestTimestamp}
            initialPeriod={rentalsInitialPeriod}
            initialStationIds={rentalsInitialStationIds}
            initialSearch={rentalsInitialSearch}
            initialRentals={rentalsInitialData}
          />
        );
      case 'chargers':
        if (!hasChargersAccess) return dashboard;
        return (
          <ChargersPage
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            onNavigateToDashboard={(searchTerm = '') => {
              setDashboardSearchTerm(normalizeNavigationSearch(searchTerm));
              setPage('dashboard');
            }}
            onNavigateToRentals={canViewRentalDetails ? (selection = '30days') => {
              const period = typeof selection === 'string' ? selection : selection?.period;
              const stationIds = Array.isArray(selection?.stationIds) ? selection.stationIds : [];
              const searchTerm = typeof selection?.searchTerm === 'string' ? selection.searchTerm : '';
              const initialRentals = Array.isArray(selection?.rentals) ? selection.rentals : [];
              setRentalsInitialPeriod(['today', '7days', '30days'].includes(period) ? period : '30days');
              setRentalsInitialStationIds(stationIds);
              setRentalsInitialSearch(searchTerm);
              setRentalsInitialData(initialRentals);
              setPage('rentals');
            } : null}
            rentalData={rentalData}
            rentalsLoading={shouldLoadRawRentals && !rawRentalsReady}
            kioskData={dedupedStationsData}
            t={t}
            language={language}
            setLanguage={setLanguage}
            onLogout={handleLogout}
            onCommand={onCommand}
            commandStatus={commandStatus}
            setCommandStatus={setCommandStatus}
            clientInfo={clientInfo}
            initialSearch={chargerSearchTerm}
          />
        );
      case 'reporting':
        if (!hasReportingAccess || !isDesktopOnlyViewport) {
          return dashboard;
        }

        return (
          <ReportingPage
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            onNavigateToAnalytics={onNavigateToAnalytics}
            onLogout={handleLogout}
            t={t}
            rentalData={[]}
            allStationsData={dedupedStationsData}
            clientInfo={clientInfo}
            userMode={isRegularReportingUser}
          />
        );
      case 'analytics':
        if (!isDesktopOnlyViewport) {
          return dashboard;
        }

        return (
          <AnalyticsPage
            allStationsData={dedupedStationsData}
            rentalData={rentalData}
            initialData={analyticsInitialData}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            onLogout={handleLogout}
            t={t}
          />
        );
      case 'testing':
        if (!hasTestingAccess) {
          return dashboard;
        }

        return (
          <TestingPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            clientInfo={clientInfo}
            t={t}
            language={language}
            setLanguage={setLanguage}
            rentalData={rentalData}
            allStationsData={dedupedStationsData}
            onCommand={onCommand}
            commandStatus={commandStatus}
            setCommandStatus={setCommandStatus}
            firestoreError={firestoreError}
            serverFlowVersion={serverFlowVersion || clientInfo?.serverFlowVersion}
            serverUiVersion={serverUiVersion || clientInfo?.serverUiVersion}
            pendingSlots={pendingSlots}
            ejectingSlots={ejectingSlots}
            setEjectingSlots={setEjectingSlots}
            failedEjectSlots={failedEjectSlots}
            lockingSlots={lockingSlots}
            manageIgnoredKiosk={manageIgnoredKiosk}
            ngrokModalOpen={ngrokModalOpen}
            setNgrokModalOpen={setNgrokModalOpen}
            ngrokInfo={ngrokInfo}
            kiosksReady={kiosksReady}
          />
        );
      case 'kiosk-editor':
        return (
          <KioskEditorPage
            token={token}
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={canOpenAdminTools ? () => setPage('admin') : undefined}
            t={t}
            kioskData={dedupedStationsData}
            onCommand={onCommand}
          />
        );
      case 'provision':
        return (
          <ProvisionPage
            onLogout={handleLogout}
            onNavigateToDashboard={() => setPage('dashboard')}
            onNavigateToAdmin={() => setPage('admin')}
            t={t}
            onCommand={onCommand}
            allStationsData={allStationsData}
            lastProvisionedId={lastProvisionedId}
            commandStatus={commandStatus}
            setCommandStatus={setCommandStatus}
          />
        );
      case 'dashboard':
      default:
        return dashboard;
    }
  };

  return (
    <>
      <InactivityModal
        isOpen={showWarning && page !== 'dashboard'}
        onStay={handleStayLoggedIn}
        onLogout={handleLogout}
        countdown={sessionCountdown}
        t={t}
      />
      <KioskScreenshotModal
        screenshot={kioskScreenshot}
        onClose={closeKioskScreenshot}
        onRefresh={() => onCommand(kioskScreenshot.stationid, 'screenshot')}
        onImageLoad={() => {
          setKioskScreenshot((previous) => (
            previous.state === 'received' ? { ...previous, state: 'ready' } : previous
          ));
          setCommandStatus({
            state: 'success',
            message: `${t('display_screenshot')} ${kioskScreenshot.stationid}`,
          });
        }}
        onImageError={() => {
          failKioskScreenshot(
            kioskScreenshot.stationid,
            'The returned screenshot could not be decoded.',
          );
          setCommandStatus({
            state: 'error',
            message: 'The returned screenshot could not be decoded.',
          });
        }}
        t={t}
      />
      <ErrorBoundary>
        <Suspense fallback={<RouteLoadingState />}>
          {renderPage()}
        </Suspense>
      </ErrorBoundary>
    </>
  );
}

export default App;
