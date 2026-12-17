import {isClientWorkspaceStation} from '../utils/clientStationWorkspace.js';
import EventChargingAffiliate from '../components/profiles/EventChargingAffiliate.jsx';
// src/pages/DashboardPage.jsx
import { useState, useEffect, useMemo, useCallback, useRef, useLayoutEffect } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import FilterPanel from '../components/Dashboard/FilterPanel';
import SshConnectivityPanel from '../components/Dashboard/SshConnectivityPanel';
import PortalUpdateNotice from '../components/Dashboard/PortalUpdateNotice';
import KioskPanel from '../components/kiosk/kioskPanel';
import { resolveKioskManagedDevice } from '../utils/kioskManagedDevice.js';
import KioskDetailPanel from '../components/kiosk/KioskDetailPanel';
import KioskEditPanel from '../components/kiosk/KioskEditPanel';
import ConfirmationModal from '../components/UI/ConfirmationModal';
import NgrokModal from '../components/UI/NgrokModal';
import LoadingSpinner from '../components/UI/LoadingSpinner';
import InitialStatusPage from '../components/UI/InitialStatusPage';
import SoldOutKiosksModal from '../components/UI/SoldOutKiosksModal.jsx';
import FirmwareUpdateModal from '../components/UI/FirmwareUpdateModal.jsx';
import InactivityModal from '../components/InactivityModal';
import { filterProvisionedStations, filterStationsForClient, isKioskOnline, isKioskActive, isModuleOnline, isNewSchemaKiosk, isStationProvisioned, isV2Kiosk } from '../utils/helpers';
import GlobalRentalActivity from '../components/Dashboard/GlobalRentalActivity';
import LocationSummary from '../components/Dashboard/LocationSummary';
import CommandStatusToast from '../components/UI/CommandStatusToast';
import DashboardPageActions, { DashboardLanguageToggle } from '../components/UI/DashboardPageActions.jsx';
import { ChatBubbleLeftRightIcon, CheckCircleIcon, CpuChipIcon, ExclamationTriangleIcon, QrCodeIcon, SparklesIcon } from '@heroicons/react/24/outline';
import DeviceManagementIcon from '../components/UI/DeviceManagementIcon.jsx';
import useKioskCommandFlow from '../hooks/useKioskCommandFlow';
import { callFunctionWithAuth } from '../utils/callableRequest';
import { aggregateRentalDashboardStats } from '../utils/rentalDashboardStats';
import { VERSION as DASHBOARD_VERSION } from '../version';
import { db } from '../firebase-config';

const EMPTY_RENTALS = Object.freeze([]);
const EMPTY_INCIDENTS = Object.freeze([]);
const EMPTY_PHONE_DEVICE_MAP = new Map();
const MOBILE_KIOSK_PREVIEW_LIMIT = 4;
const DESKTOP_KIOSK_PREVIEW_LIMIT = 8;
const UNRESOLVED_SUPPORT_STATUSES = Object.freeze(['new', 'in_progress', 'waiting_customer']);
const INITIAL_STATUS_SETTLE_MS = 1500;
const AI_BOOTH_DOCUMENT_ID_PATTERN = /^aid-/i;
const COUNTRY_ORDER = { CA: 1, FR: 2, US: 3 };
const STATUS_BUTTON_CLASSES = {
    offline: 'bg-red-100 text-red-700 hover:bg-red-200',
    disconnected: 'bg-orange-100 text-orange-700 hover:bg-orange-200',
    soldout: 'bg-purple-100 text-purple-700 hover:bg-purple-200',
    healthy: 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200',
};
const STATUS_BADGE_CLASSES = {
    offline: 'bg-red-500',
    disconnected: 'bg-orange-500',
    soldout: 'bg-purple-500',
    healthy: 'bg-emerald-500',
};

const getCountrySortOrder = (country) => COUNTRY_ORDER[(country || 'ZZ').toUpperCase()] || 99;

const useCompactDashboardLayout = () => {
    const [isCompact, setIsCompact] = useState(() => (
        typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
    ));

    useEffect(() => {
        const mediaQuery = window.matchMedia('(max-width: 639px)');
        const handleChange = (event) => setIsCompact(event.matches);
        setIsCompact(mediaQuery.matches);
        mediaQuery.addEventListener('change', handleChange);
        return () => mediaQuery.removeEventListener('change', handleChange);
    }, []);

    return isCompact;
};

const normalizeFirmwareSessionPart = (value, fallback = 'na') => {
    const normalized = String(value || '').trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '');
    return normalized || fallback;
};

const createFirmwareSessionRequestId = (details, firmware) => {
    const stationPart = normalizeFirmwareSessionPart(details?.stationid, 'station');
    const modulePart = normalizeFirmwareSessionPart(details?.moduleid, 'module');
    const targetPart = normalizeFirmwareSessionPart(firmware?.target, 'firmware').toLowerCase();
    const randomPart = Math.random().toString(36).slice(2, 10);
    return `firmware-${stationPart}-${modulePart}-${targetPart}-${Date.now()}-${randomPart}`;
};

const getDisconnectedModules = (kiosk, referenceTime) => {
    const modules = Array.isArray(kiosk?.modules) ? kiosk.modules : [];

    return modules.filter(module => (
        isNewSchemaKiosk(kiosk) ? !isModuleOnline(module, referenceTime) : module?.output === false
    ));
};

const buildStationStatusIssues = (kiosk, referenceTime) => {
    if (!isStationProvisioned(kiosk)) return [];

    const issues = [];

    if (!isKioskOnline(kiosk, referenceTime)) {
        issues.push({ type: 'offline' });
    }

    if (kiosk?.count === 0) {
        issues.push({ type: 'soldout' });
    }

    const disconnectedModules = getDisconnectedModules(kiosk, referenceTime);
    if (disconnectedModules.length > 0) {
        issues.push({
            type: 'disconnected',
            count: disconnectedModules.length,
            moduleIds: disconnectedModules.map(module => module?.id).filter(Boolean),
        });
    }

    return issues;
};

export default function DashboardPage({ _token, onLogout, clientInfo, t, language, setLanguage, onNavigateToAdmin, onNavigateToAiBooths, onNavigateToBinding, onNavigateToRentals, onNavigateToChargers, onNavigateToActivity, onNavigateToPhoneControl, onNavigateToCustomerSupport, assignedDeviceAssignmentsByStationId = EMPTY_PHONE_DEVICE_MAP, assignedPhoneDevicesByStationId = EMPTY_PHONE_DEVICE_MAP, onNavigateToReporting, onNavigateToTesting, onNavigateToUiProfiles, rentalData, rentalDashboardStatsByStationId, useRentalDashboardSummaries = false, allStationsData, _setAllStationsData, onCommand, commandStatus, setCommandStatus, firestoreError, initialStatusCheck, setInitialStatusCheck, serverFlowVersion, serverUiVersion, pendingSlots, _setPendingSlots, ejectingSlots, setEjectingSlots, failedEjectSlots, lockingSlots, _ignoredKiosksRef, ngrokModalOpen, setNgrokModalOpen, ngrokInfo, _setNgrokInfo, manageIgnoredKiosk, kiosksReady, sshConnectivityByStation = {}, ngrokConnectivityByStation = {}, initialSearch = '', sessionWarningOpen = false, sessionCountdown = 60, onStayLoggedIn, operationalActivityEnabled = false }) {
    const [loading, setLoading] = useState(!kiosksReady);
    const [urgentIncidents, setUrgentIncidents] = useState([]);
    const [unresolvedSupportCount, setUnresolvedSupportCount] = useState(0);
    const [error] = useState(null);
    const [expandedKioskId, setExpandedKioskId] = useState(null);
    const [editingKioskId, setEditingKioskId] = useState(null);
    const [activeFilters, setActiveFilters] = useState({ all: true });
    const [showActiveOnly, setShowActiveOnly] = useState(true);
    const [showV1, setShowV1] = useState(true);
    const [showV2, setShowV2] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(searchTerm);
    const ITEMS_PER_PAGE = 12;
    const [showInitialStatus, setShowInitialStatus] = useState(false);
    const [showSoldOutModal, setShowSoldOutModal] = useState(false);
    const [statusFocusedKioskId, setStatusFocusedKioskId] = useState('');
    const [firmwareUpdateDetails, setFirmwareUpdateDetails] = useState(null);
    const [expandedLocations, setExpandedLocations] = useState(() => new Set());
    const isCompactDashboard = useCompactDashboardLayout();
    const visibleStationsData = allStationsData || [];
    const isShowingRetainedStations = !kiosksReady && visibleStationsData.length > 0;
    const isAdminUser = !!clientInfo?.isAdmin;
    const hasRentalsAccess = clientInfo?.features?.rentals === true || isAdminUser;
    const hasChargersAccess = hasRentalsAccess || clientInfo?.features?.search === true;
    const hasStatusAccess = clientInfo?.features?.status === true;
    const hasReportingAccess = clientInfo?.features?.reporting === true || isAdminUser;
    const hasBindingAccess = clientInfo?.username === 'chargerent' || clientInfo?.features?.binding === true || clientInfo?.commands?.binding === true;
    const hasTestingAccess = clientInfo?.username === 'chargerent' || clientInfo?.features?.testing === true;
    const canOpenAdminTools = isAdminUser || clientInfo?.features?.demos === true || clientInfo?.commands?.['client edit'] === true || clientInfo?.features?.media === true || clientInfo?.features?.ui_editor === true;
    const hasPhoneControlAccess = isAdminUser || clientInfo?.features?.phone_control === true;
    const canUseCustomerSupport = isAdminUser && typeof onNavigateToCustomerSupport === 'function';
    const visibleStationIds = useMemo(() => new Set(
        visibleStationsData.map((station) => String(station.stationid || '').trim()).filter(Boolean)
    ), [visibleStationsData]);
    const urgentIncidentsByStation = useMemo(() => {
        const byStation = new Map();
        urgentIncidents.forEach((incident) => {
            if (!visibleStationIds.has(incident.stationId)) return;
            const stationIncidents = byStation.get(incident.stationId) || [];
            stationIncidents.push(incident);
            byStation.set(incident.stationId, stationIncidents);
        });
        byStation.forEach((stationIncidents) => stationIncidents.sort((left, right) => {
            const severityDifference = Number(right.severity === 'critical') - Number(left.severity === 'critical');
            if (severityDifference !== 0) return severityDifference;
            return Number(right.durationMs || 0) - Number(left.durationMs || 0);
        }));
        return byStation;
    }, [urgentIncidents, visibleStationIds]);
    useEffect(() => {
        if (!operationalActivityEnabled) {
            setUrgentIncidents([]);
            return undefined;
        }
        const urgentQuery = query(collection(db, 'kioskIncidents'), where('state', '==', 'open'));
        return onSnapshot(urgentQuery, (snapshot) => {
            setUrgentIncidents(snapshot.docs
                .map((document) => ({ id: document.id, ...document.data() }))
                .filter((incident) => ['critical', 'error'].includes(incident.severity)));
        }, (snapshotError) => {
            console.error('Unable to load urgent kiosk incidents', snapshotError);
        });
    }, [operationalActivityEnabled]);

    useEffect(() => {
        if (!canUseCustomerSupport) {
            setUnresolvedSupportCount(0);
            return undefined;
        }
        const unresolvedQuery = query(
            collection(db, 'supportTickets'),
            where('status', 'in', UNRESOLVED_SUPPORT_STATUSES),
        );
        return onSnapshot(unresolvedQuery, (snapshot) => {
            setUnresolvedSupportCount(snapshot.size);
        }, (snapshotError) => {
            console.error('Unable to load unresolved customer service count', snapshotError);
            setUnresolvedSupportCount(0);
        });
    }, [canUseCustomerSupport]);

    const handleFirmwareUpdateRequest = useCallback((details) => {
        setFirmwareUpdateDetails(details);
    }, []);

    const handleFirmwareReady = useCallback(async (firmware) => {
        if (!firmwareUpdateDetails?.stationid || !firmwareUpdateDetails?.moduleid) {
            return;
        }

        const requestId = createFirmwareSessionRequestId(firmwareUpdateDetails, firmware);
        const trackedFirmware = {
            ...firmware,
            requestId,
            sessionId: requestId,
        };

        await callFunctionWithAuth('firmware_createUpdateSession', {
            requestId,
            stationid: firmwareUpdateDetails.stationid,
            moduleid: firmwareUpdateDetails.moduleid,
            target: firmware.target,
            fileName: firmware.fileName,
            size: firmware.size,
            version: firmware.version,
            release: firmware.release,
        }, {
            timeoutMs: 30000,
            timeoutMessage: 'Creating firmware update session took too long.',
        });

        onCommand(
            firmwareUpdateDetails.stationid,
            'update module',
            firmwareUpdateDetails.moduleid,
            null,
            null,
            {
                firmware: trackedFirmware,
                requestId,
                firmwareSessionId: requestId,
            }
        );
    }, [firmwareUpdateDetails, onCommand]);

    const {
        commandDetails,
        commandModalOpen,
        setCommandModalOpen,
        handleGeneralCommand,
        handleKioskSave,
        handleLockSlotClick,
        handleSendCommand,
        handleSlotClick,
    } = useKioskCommandFlow({
        allStationsData: visibleStationsData,
        setEjectingSlots,
        manageIgnoredKiosk,
        onCommand,
        onFirmwareUpdateRequest: handleFirmwareUpdateRequest,
        t,
    });

    useEffect(() => {
        setLoading(!kiosksReady);
    }, [kiosksReady]);

    // Debounce search term
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
            setCurrentPage(1); // Reset to first page on new search
        }, 300);
        return () => clearTimeout(handler);
    }, [searchTerm]);

    useEffect(() => {
        setSearchTerm(initialSearch);
        setStatusFocusedKioskId('');
    }, [initialSearch]);
    const handleToggleDetails = useCallback((stationid) => {
        setEditingKioskId(null); 
        setExpandedKioskId(prevId => (prevId === stationid ? null : stationid));
    }, []);

    const editNavigationRef = useRef({stations: visibleStationsData, assignments: assignedDeviceAssignmentsByStationId, devices: assignedPhoneDevicesByStationId, navigate: onNavigateToUiProfiles});
    useLayoutEffect(() => {
        editNavigationRef.current = {stations: visibleStationsData, assignments: assignedDeviceAssignmentsByStationId, devices: assignedPhoneDevicesByStationId, navigate: onNavigateToUiProfiles};
    }, [visibleStationsData, assignedDeviceAssignmentsByStationId, assignedPhoneDevicesByStationId, onNavigateToUiProfiles]);
    const handleToggleEditMode = useCallback((stationid) => {
        const context = editNavigationRef.current;
        const kiosk = context.stations.find(station => station.stationid === stationid);
        const device = resolveKioskManagedDevice(context.assignments.get(stationid), context.devices.get(stationid));
        if (isClientWorkspaceStation(kiosk, device) && context.navigate) {
            context.navigate({initialClientId: kiosk.info?.client || kiosk.info?.clientId || '', initialSection: 'stationSettings', initialStationId: stationid});
            return;
        }
        setExpandedKioskId(null);
        setEditingKioskId(prevId => (prevId === stationid ? null : stationid));
    }, []);

    // Effect to manage ignoring kiosk updates while editing
    useEffect(() => {
        if (editingKioskId) {
            manageIgnoredKiosk(editingKioskId, true);
        }

        // Cleanup function to remove the kiosk from the ignore list when editing is done
        return () => {
            if (editingKioskId) manageIgnoredKiosk(editingKioskId, false);
        };
    }, [editingKioskId, manageIgnoredKiosk]);

    const handleShowRentalDetails = useCallback((kioskId, period) => {
        if (!clientInfo?.isAdmin && clientInfo?.features?.rentals !== true) return;
        setExpandedKioskId(null);
        setEditingKioskId(null);
        onNavigateToRentals({ period, stationIds: [kioskId] });
    }, [clientInfo?.features?.rentals, clientInfo?.isAdmin, onNavigateToRentals]);

    const clientStations = useMemo(() => {
        return filterStationsForClient(visibleStationsData, clientInfo)
            .filter(station => !AI_BOOTH_DOCUMENT_ID_PATTERN.test(String(station?.stationid || '').trim()));
    }, [visibleStationsData, clientInfo]);
    const provisionedClientStations = useMemo(() => (
        filterProvisionedStations(clientStations)
    ), [clientStations]);

    const [latestTimestamp, setLatestTimestamp] = useState(() => new Date().toISOString());

    // Admin probes are already scheduled by the Remote Connections panel.
    const detail = !isAdminUser && clientInfo.commands?.connectivity && expandedKioskId
        ? allStationsData.find(station => station.stationid === expandedKioskId) : null;
    const {stationid, provisionid, ssh, ngrok} = detail || {};
    useEffect(() => {
        if (!stationid || (!ssh && !ngrok)) return;
        const refresh = () => {
            if (ssh && provisionid) onCommand(stationid, 'ssh status', null, provisionid);
            if (ngrok) onCommand(stationid, 'ngrok status');
        };
        refresh();
        const timer = setInterval(refresh, 60_000);
        return () => clearInterval(timer);
    }, [stationid, provisionid, ssh, ngrok, onCommand]);

    useEffect(() => {
        const updateReferenceTime = () => setLatestTimestamp(new Date().toISOString());
        const timer = window.setInterval(updateReferenceTime, 30_000);
        return () => window.clearInterval(timer);
    }, []);

    const initialStatusStations = useMemo(() => {
        const countryFilter = clientInfo?.features?.country;
        if (!countryFilter || countryFilter.toLowerCase() === 'all') {
            return provisionedClientStations;
        }

        return provisionedClientStations.filter(station => (
            station.info.country?.toUpperCase() === countryFilter.toUpperCase()
        ));
    }, [clientInfo, provisionedClientStations]);

    const stationStatusRows = useMemo(() => {
        return initialStatusStations
            .filter(kiosk => isKioskActive(kiosk, latestTimestamp))
            .map(kiosk => ({
                kiosk,
                issues: buildStationStatusIssues(kiosk, latestTimestamp),
            }))
            .filter(row => row.issues.length > 0)
            .sort((a, b) => {
                const countryOrder = getCountrySortOrder(a.kiosk.info.country) - getCountrySortOrder(b.kiosk.info.country);
                if (countryOrder !== 0) return countryOrder;
                return a.kiosk.stationid.localeCompare(b.kiosk.stationid);
            });
    }, [initialStatusStations, latestTimestamp]);

    const stationStatusIssueCount = stationStatusRows.length;
    const initialStatusStationCount = initialStatusStations.length;
    const stationStatusSeverity = stationStatusRows.some(row => row.issues.some(issue => issue.type === 'offline'))
        ? 'offline'
        : stationStatusRows.some(row => row.issues.some(issue => issue.type === 'disconnected'))
            ? 'disconnected'
            : stationStatusRows.some(row => row.issues.some(issue => issue.type === 'soldout'))
                ? 'soldout'
                : 'healthy';
    const StatusButtonIcon = stationStatusSeverity === 'healthy' ? CheckCircleIcon : ExclamationTriangleIcon;
    
    const normalizedSearchTerm = debouncedSearchTerm.trim().toLowerCase();
    const isSearchActive = !!normalizedSearchTerm && (clientInfo.features.search || isAdminUser || !!statusFocusedKioskId || !!initialSearch);

    const preFilteredKiosks = useMemo(() => {
        let kiosks = clientStations;

        // Search all stations this user can access, independently of display filters.
        if (isSearchActive) {
            const lowercasedSearch = normalizedSearchTerm;

            // Navigation from another page passes a station ID and should resolve to that kiosk only.
            if (initialSearch && lowercasedSearch === String(initialSearch).trim().toLowerCase()) {
                kiosks = kiosks.filter(k => k.stationid.toLowerCase() === lowercasedSearch);
            } else {
                kiosks = kiosks.filter(k =>
                    k.info.location?.toLowerCase().includes(lowercasedSearch) ||
                    k.stationid.toLowerCase().includes(lowercasedSearch) ||
                    k.info.city?.toLowerCase().includes(lowercasedSearch) ||
                    k.info.place?.toLowerCase().includes(lowercasedSearch) ||
                    k.info.locationtype?.toLowerCase().includes(lowercasedSearch)
                );
            }
            return kiosks;
        }

        if (showActiveOnly) {
            kiosks = kiosks.filter(k => isKioskActive(k, latestTimestamp));
        }

        const countryFilters = ['us', 'ca', 'fr'];
        const activeCountry = Object.keys(activeFilters).find(key => activeFilters[key] && countryFilters.includes(key));
        if (activeCountry && !activeFilters.all) {
            kiosks = kiosks.filter(k => k.info.country?.toLowerCase() === activeCountry.toLowerCase());
        }

        // Handle 'master' and 'disney' special filters
        if (activeFilters.master) {
            kiosks = kiosks.filter(k => k.info.place?.toLowerCase().includes('master'));
        }

        if (activeFilters.disney) {
            kiosks = kiosks.filter(k => k.info.location?.toLowerCase().includes('disneyland'));
        }

        if (activeFilters.event) {
            kiosks = kiosks.filter(k => k.info.locationtype === 'EVENT');
        }

        if (!showV1 || !showV2) {
            kiosks = kiosks.filter(k => {
                const isV2 = isV2Kiosk(k);
                if (!showV1 && !isV2) return false;
                if (!showV2 && isV2) return false;
                return true;
            });
        }

        return kiosks;
    }, [clientStations, isSearchActive, normalizedSearchTerm, showActiveOnly, showV1, showV2, activeFilters, latestTimestamp, initialSearch]);
    
    const alertEligibleKiosks = useMemo(() => (
        preFilteredKiosks.filter(isStationProvisioned)
    ), [preFilteredKiosks]);

    const offlineKioskCount = useMemo(() => {
        return alertEligibleKiosks.filter(kiosk => !isKioskOnline(kiosk, latestTimestamp)).length;
    }, [alertEligibleKiosks, latestTimestamp]);

    const soldOutKioskCount = useMemo(() => {
        return alertEligibleKiosks.filter(kiosk => kiosk.count === 0).length;
    }, [alertEligibleKiosks]);

    const disconnectedKioskCount = useMemo(() => {
        return alertEligibleKiosks.filter(kiosk => getDisconnectedModules(kiosk, latestTimestamp).length > 0).length;
    }, [alertEligibleKiosks, latestTimestamp]);

    const totalLeaseRevenue = useMemo(() => {
        if (!clientInfo?.features?.lease_revenue) return 0;
        return preFilteredKiosks.filter(k => k.pricing?.kioskmode === 'LEASE').reduce((sum, k) => sum + (Number(k.pricing?.leaseamount) || 0), 0);
    }, [preFilteredKiosks, clientInfo]);

    const filteredLocations = useMemo(() => {
        const locations = preFilteredKiosks.reduce((acc, station) => {
            const location = station.info.location;
            if (!acc[location]) acc[location] = [];
            acc[location].push(station);
            return acc;
        }, {});

        let allEntries = Object.entries(locations);

        // Operational filters apply when the search box is empty.
        const statusFilters = isSearchActive ? [] : Object.keys(activeFilters).filter(key => activeFilters[key] && (key === 'offline' || key === 'soldout' || key === 'disconnected'));
        if (statusFilters.length > 0) {
            allEntries = allEntries.filter(([_location, kiosks]) => {
                return statusFilters.every(filter => {
                    switch(filter) {
                        case 'offline':
                            return kiosks.some(k => isStationProvisioned(k) && !isKioskOnline(k, latestTimestamp));
                        case 'soldout':
                            return kiosks.some(k => isStationProvisioned(k) && k.count === 0);
                        case 'disconnected':
                            return kiosks.some(k => isStationProvisioned(k) && getDisconnectedModules(k, latestTimestamp).length > 0);
                        default:
                            return true;
                    }
                });
            });
        }

        allEntries.forEach(([_location, kiosks]) => {
            kiosks.sort((a, b) => a.stationid.localeCompare(b.stationid));
        });
        allEntries.sort(([_locationA, kiosksA], [_locationB, kiosksB]) => {
            const orderA = getCountrySortOrder(kiosksA[0]?.info.country);
            const orderB = getCountrySortOrder(kiosksB[0]?.info.country);
            if (orderA !== orderB) return orderA - orderB;
            return kiosksA[0].stationid.localeCompare(kiosksB[0].stationid);
        });

        return allEntries;

    }, [preFilteredKiosks, activeFilters, latestTimestamp, isSearchActive]);

    // Reset page to 1 if filters change and current page becomes invalid
    useEffect(() => {
        const totalPages = Math.ceil(filteredLocations.length / ITEMS_PER_PAGE);
        if (currentPage > totalPages) setCurrentPage(1);
    }, [filteredLocations, currentPage]);

    const filteredKiosksForGlobalStats = useMemo(() => {
        return filteredLocations.flatMap(([_location, kiosks]) => kiosks);
    }, [filteredLocations]);

    const kioskToEdit = useMemo(() => {
        return editingKioskId ? visibleStationsData.find(k => k.stationid === editingKioskId) : null;
    }, [editingKioskId, visibleStationsData]);
    
    useEffect(() => {
        if (loading || !hasStatusAccess || initialStatusCheck || initialStatusStationCount === 0 || stationStatusIssueCount === 0) {
            return undefined;
        }

        const settleTimer = window.setTimeout(() => {
            setShowInitialStatus(true);
        }, INITIAL_STATUS_SETTLE_MS);

        return () => window.clearTimeout(settleTimer);
    }, [loading, hasStatusAccess, initialStatusCheck, initialStatusStationCount, stationStatusIssueCount]);

    const handleInitialStatusDone = () => {
        setShowInitialStatus(false);
        setInitialStatusCheck(true); // Mark it as seen for this session
    };

    const handleStatusKioskSelect = (stationid) => {
        setShowInitialStatus(false);
        setInitialStatusCheck(true);
        setActiveFilters({ all: true });
        setStatusFocusedKioskId(stationid);
        setSearchTerm(stationid);
        setDebouncedSearchTerm(stationid);
        setCurrentPage(1);
    };

    const handleFilterChange = (filterKey) => {
        setStatusFocusedKioskId('');
        const countryFilters = ['us', 'ca', 'fr']; // Disney is handled separately
        const statusFilters = ['offline', 'soldout', 'disconnected'];
        const exclusiveFilters = ['master', 'disney', 'event', ...countryFilters];

        if (filterKey === 'all') {
            setActiveFilters({ all: true });
            return;
        }

        setActiveFilters(prev => {
            const isCurrentlyActive = !!prev[filterKey];
            let newFilters = { ...prev, [filterKey]: !isCurrentlyActive };
            delete newFilters.all;

            if (exclusiveFilters.includes(filterKey) && !isCurrentlyActive) {
                // Country filters are radio-button-like
                countryFilters.forEach(cf => delete newFilters[cf]);
                // Master is also mutually exclusive with countries
                delete newFilters.master;
                delete newFilters.disney;
                delete newFilters.event;
                if (!isCurrentlyActive) newFilters[filterKey] = true;
            } else if (statusFilters.includes(filterKey)) {
                // Status filters are also radio-button like in the current UI
                statusFilters.forEach(sf => {
                    if (sf !== filterKey) delete newFilters[sf];
                });
                newFilters[filterKey] = !isCurrentlyActive;
            }

            // If toggling off a filter results in no active filters, default to 'all'
            const hasActiveFilter = Object.keys(newFilters).some(key => newFilters[key]);

            if (!hasActiveFilter) {
                // Default to 'all' if no filters are active.
                return { all: true };
            }

            return newFilters;
        });
    };

    const handleSearchChange = (value) => {
        if (!value) {
            setStatusFocusedKioskId('');
        }
        setSearchTerm(value);
    }

    // Pagination logic
    const paginatedLocations = useMemo(() => {
        const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
        return filteredLocations.slice(startIndex, startIndex + ITEMS_PER_PAGE);
    }, [filteredLocations, currentPage]);

    const locationListRef = useRef(null);
    const [locationListOffset, setLocationListOffset] = useState(0);
    const getLocationKey = useCallback((index) => paginatedLocations[index]?.[0] || index, [paginatedLocations]);
    const locationVirtualizer = useWindowVirtualizer({
        count: paginatedLocations.length,
        estimateSize: () => isCompactDashboard ? 2_300 : 1_300,
        getItemKey: getLocationKey,
        overscan: 0,
        scrollMargin: locationListOffset,
    });

    useLayoutEffect(() => {
        const locationList = locationListRef.current;
        if (!locationList) return undefined;

        const updateOffset = () => {
            const nextOffset = locationList.getBoundingClientRect().top + window.scrollY;
            setLocationListOffset(previous => previous === nextOffset ? previous : nextOffset);
        };
        updateOffset();
        window.addEventListener('resize', updateOffset, { passive: true });
        return () => window.removeEventListener('resize', updateOffset);
    }, [paginatedLocations.length]);

    const toggleLocationExpansion = useCallback((location) => {
        setExpandedLocations((previous) => {
            const next = new Set(previous);
            if (next.has(location)) next.delete(location);
            else next.add(location);
            return next;
        });
    }, []);

    const stationInfoSignature = useMemo(() => (
        visibleStationsData
            .map(station => `${station.stationid}:${station.info.client || ''}:${station.info.rep || ''}`)
            .join('|')
    ), [visibleStationsData]);

    const stationInfoForEnrichment = useMemo(() => new Map(
        visibleStationsData.map(station => [
            station.stationid,
            { client: station.info.client, rep: station.info.rep },
        ])
    // The signature intentionally prevents heartbeat-only station changes from rebuilding this map.
    ), [stationInfoSignature]);

    const enrichedRentalData = useMemo(() => {
        if (useRentalDashboardSummaries) return EMPTY_RENTALS;
        const enriched = (rentalData || []).map(rental => ({
            ...rental,
            clientId: stationInfoForEnrichment.get(rental.rentalStationid)?.client || rental.clientId,
            repId: stationInfoForEnrichment.get(rental.rentalStationid)?.rep || rental.repId,
        }));
        return enriched;
    }, [rentalData, stationInfoForEnrichment, useRentalDashboardSummaries]);

    const rentalsByStationId = useMemo(() => {
        const groupedRentals = new Map();

        (enrichedRentalData || []).forEach((rental) => {
            const stationid = String(rental?.rentalStationid || '').trim();
            if (!stationid) return;

            if (!groupedRentals.has(stationid)) {
                groupedRentals.set(stationid, []);
            }

            groupedRentals.get(stationid).push(rental);
        });

        return groupedRentals;
    }, [enrichedRentalData]);

    const filteredStationIdsKey = useMemo(() => (
        filteredKiosksForGlobalStats.map(kiosk => kiosk.stationid).join('\u001f')
    ), [filteredKiosksForGlobalStats]);
    const filteredRentalDataForGlobalStats = useMemo(() => (
        !useRentalDashboardSummaries && filteredStationIdsKey
            ? filteredStationIdsKey.split('\u001f').flatMap(stationid => rentalsByStationId.get(stationid) || EMPTY_RENTALS)
            : EMPTY_RENTALS
    ), [filteredStationIdsKey, rentalsByStationId, useRentalDashboardSummaries]);
    const rentalsByLocation = useMemo(() => new Map(
        filteredLocations.map(([location, kiosks]) => [
            location,
            useRentalDashboardSummaries
                ? EMPTY_RENTALS
                : kiosks.flatMap(kiosk => rentalsByStationId.get(kiosk.stationid) || EMPTY_RENTALS),
        ])
    ), [filteredLocations, rentalsByStationId, useRentalDashboardSummaries]);
    const globalRentalSymbol = useMemo(() => {
        const symbols = new Set(
            filteredKiosksForGlobalStats
                .map(kiosk => String(kiosk.pricing?.symbol || '').trim())
                .filter(Boolean)
        );
        return symbols.size === 1 ? [...symbols][0] : '';
    }, [filteredKiosksForGlobalStats]);
    const globalRentalDashboardTotals = useMemo(() => (
        useRentalDashboardSummaries
            ? aggregateRentalDashboardStats(
                rentalDashboardStatsByStationId,
                filteredKiosksForGlobalStats.map(kiosk => kiosk.stationid),
                latestTimestamp,
                globalRentalSymbol
            )
            : null
    ), [
        filteredKiosksForGlobalStats,
        globalRentalSymbol,
        latestTimestamp,
        rentalDashboardStatsByStationId,
        useRentalDashboardSummaries,
    ]);

    const statusKiosksByCountry = useMemo(() => {
        return stationStatusRows.reduce((acc, row) => {
            const { kiosk } = row;
            const country = kiosk.info.country || 'Unknown';
            if (!acc[country]) acc[country] = [];
            acc[country].push(row);
            return acc;
        }, {});
    }, [stationStatusRows]);

return (
    <div>
        {commandModalOpen ? (
            <ConfirmationModal
                isOpen
                onClose={() => setCommandModalOpen(false)}
                onConfirm={handleSendCommand}
                details={commandDetails}
                t={t}
            />
        ) : firmwareUpdateDetails ? (
            <FirmwareUpdateModal
                isOpen
                details={firmwareUpdateDetails}
                onClose={() => setFirmwareUpdateDetails(null)}
                onFirmwareReady={handleFirmwareReady}
                setCommandStatus={setCommandStatus}
                t={t}
            />
        ) : ngrokModalOpen ? (
            <NgrokModal
                isOpen
                onClose={() => setNgrokModalOpen(false)}
                info={ngrokInfo}
                t={t}
            />
        ) : showSoldOutModal ? (
            <SoldOutKiosksModal
                isOpen
                onClose={() => setShowSoldOutModal(false)}
                soldOutKiosks={alertEligibleKiosks.filter(kiosk => kiosk.count === 0)}
                t={t}
            />
        ) : sessionWarningOpen ? (
            <InactivityModal
                isOpen
                onStay={onStayLoggedIn}
                onLogout={onLogout}
                countdown={sessionCountdown}
                t={t}
            />
        ) : null}
        <CommandStatusToast status={commandStatus} onDismiss={() => setCommandStatus(null)} />
        <div className="min-h-screen bg-gray-100">
            {showInitialStatus ? (
                <InitialStatusPage
                    statusKiosksByCountry={statusKiosksByCountry}
                    onDone={handleInitialStatusDone}
                    onSelectKiosk={handleStatusKioskSelect}
                    t={t}
                />
            ) : (
                <>
            <header className="bg-white shadow-sm">
                <div className="max-w-screen-2xl mx-auto py-3 px-3 sm:px-4 lg:px-6">
                    <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-3">
                        <DashboardLanguageToggle language={language} setLanguage={setLanguage} />
                        <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600 whitespace-nowrap">
                            Dashboard v{DASHBOARD_VERSION}
                        </span>
                        <DashboardPageActions
                            onNavigateToAdmin={canOpenAdminTools ? onNavigateToAdmin : undefined}
                            onLogout={onLogout}
                            t={t}
                        />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2 sm:gap-4">
                    {hasStatusAccess && (
                        <button
                            onClick={() => setShowInitialStatus(true)}
                            className={`relative p-2 rounded-md transition-colors ${STATUS_BUTTON_CLASSES[stationStatusSeverity]}`}
                            title={t('station_status_title')}
                        >
                            <StatusButtonIcon className="h-6 w-6" />
                            {stationStatusIssueCount > 0 && (
                                <span className={`absolute -top-1 -right-1 text-white text-[0.6rem] font-bold rounded-full px-1 py-0.5 leading-none ${STATUS_BADGE_CLASSES[stationStatusSeverity]}`}>
                                    {stationStatusIssueCount}
                                </span>
                            )}
                        </button>
                    )}
                    {operationalActivityEnabled && (
                        <button
                            onClick={() => onNavigateToActivity('')}
                            className="rounded-md bg-[#B784A7] p-2 text-white transition-colors hover:bg-[#9D6B8F]"
                            title="Kiosk activity"
                            aria-label="Kiosk activity"
                            data-icon="activity-pulse"
                        >
                            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 12h4l2.25-6 4.5 12L16 12h5" />
                            </svg>
                        </button>
                    )}
                    {hasPhoneControlAccess && (
                        <button
                            onClick={onNavigateToPhoneControl}
                            className="rounded-md bg-violet-100 p-2 text-violet-700 transition-colors hover:bg-violet-200"
                            title="Device Management"
                            aria-label="Device Management"
                        >
                            <DeviceManagementIcon className="h-6 w-6" />
                        </button>
                    )}
                    {canUseCustomerSupport && (
                        <button
                            onClick={onNavigateToCustomerSupport}
                            className="relative inline-flex items-center justify-center rounded-md bg-sky-100 p-2 text-sky-700 transition-colors hover:bg-sky-200"
                            title={`Customer Service · ${unresolvedSupportCount} unresolved`}
                            aria-label={`Customer Service, ${unresolvedSupportCount} unresolved cases`}
                            data-testid="customer-service-button"
                        >
                            <ChatBubbleLeftRightIcon className="h-6 w-6" />
                            <span className="absolute -right-2 -top-2 min-w-5 rounded-full bg-red-600 px-1.5 py-0.5 text-center text-[0.65rem] font-bold leading-none text-white">
                                {unresolvedSupportCount > 99 ? '99+' : unresolvedSupportCount}
                            </span>
                        </button>
                    )}
                    {hasRentalsAccess && (
                        <button onClick={onNavigateToRentals} className="p-2 rounded-md bg-green-100 text-green-700 hover:bg-green-200" title={t('rentals_page_title')} aria-label={t('rentals_page_title')}>
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                            </svg>
                        </button>
                    )}
                    {hasChargersAccess && (
                        <button onClick={() => onNavigateToChargers()} className="p-2 rounded-md bg-yellow-100 text-yellow-700 hover:bg-yellow-200" title={t('chargers_page_title')} aria-label={t('chargers_page_title')}>
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                            </svg>
                        </button>
                    )}
                    {hasReportingAccess && !isCompactDashboard && (
                        <button onClick={onNavigateToReporting} className="inline-flex items-center justify-center p-2 rounded-md bg-indigo-100 text-indigo-700 hover:bg-indigo-200" title={t('reporting_page_title')}>
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                            </svg>
                        </button>
                    )}
	                    {hasBindingAccess && (
	                        <button onClick={onNavigateToBinding} className="p-2 rounded-md bg-blue-100 text-blue-700 hover:bg-blue-200" title={t('module_binding')}>
	                            <CpuChipIcon className="h-6 w-6" />
	                        </button>
	                    )}
	                    {hasTestingAccess && (
	                        <button onClick={onNavigateToTesting} className="p-2 rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200" title={t('testing_page_title')}>
	                            <QrCodeIcon className="h-6 w-6" />
	                        </button>
	                    )}
	                    {canOpenAdminTools && (
	                        <button onClick={onNavigateToAiBooths} className="hidden sm:inline-flex items-center justify-center p-2 rounded-md bg-cyan-100 text-cyan-800 hover:bg-cyan-200" title="AI Booths">
	                            <SparklesIcon className="h-6 w-6" />
		                        </button>
	                    )}
                    </div>
                </div>
            </header>
            <main className="max-w-screen-2xl mx-auto py-6 sm:px-4 lg:px-6">
                {(clientInfo?.role === 'partner' || clientInfo?.partner === true) && <div className="mb-4 rounded-lg bg-white shadow-sm"><EventChargingAffiliate key={clientInfo.uid} client={clientInfo} /></div>}
                {loading && visibleStationsData.length === 0 ? (
                    <LoadingSpinner t={t} />
                ) : (
                <>
                        {firestoreError && (
                            <div className="bg-red-100 border-l-4 border-red-500 text-red-700 p-4 mb-6" role="alert">
                                <p className="font-bold">{t('connection_error_title')}</p>
                                <p>{firestoreError}</p>
                                {visibleStationsData.length > 0 && <p className="mt-1 text-sm">Showing the last successfully loaded dashboard data.</p>}
                            </div>
                        )}
                        {isShowingRetainedStations && !firestoreError && (
                            <div className="bg-amber-50 border-l-4 border-amber-400 text-amber-800 p-3 mb-6" role="status">
                                Reconnecting… showing the last successfully loaded dashboard data.
                            </div>
                        )}
                        <PortalUpdateNotice />
                        {error && <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded relative mb-4" role="alert">{error}</div>}
                        {(clientInfo.features.rentals || clientInfo.features.search || isAdminUser || !!statusFocusedKioskId) && (
                            <FilterPanel
                                activeFilters={activeFilters}
                                onFilterChange={handleFilterChange}
                                showActiveOnly={showActiveOnly}
                                onShowActiveOnlyChange={setShowActiveOnly}
                                showV1={showV1}
                                onShowV1Change={setShowV1}
                                showV2={showV2}
                                onShowV2Change={setShowV2}
                                searchTerm={searchTerm}
                                onSearchChange={handleSearchChange}
                                offlineCount={offlineKioskCount}
                                soldOutCount={soldOutKioskCount}
                                disconnectedCount={disconnectedKioskCount}
                                clientInfo={clientInfo}
                                t={t}
                                searchEnabled={!!clientInfo.features.search || isAdminUser || !!statusFocusedKioskId}
                            />
                        )}
                        {isAdminUser && (
                            <SshConnectivityPanel
                                kiosks={allStationsData}
                                statusByStation={sshConnectivityByStation}
                                onRefresh={(kiosk) => onCommand(kiosk.stationid, 'ssh status', null, kiosk.provisionid)}
                                onDisconnect={(kiosk) => handleGeneralCommand(kiosk.stationid, 'ssh disconnect', null, kiosk.provisionid)}
                                ngrokStatusByStation={ngrokConnectivityByStation}
                                onRefreshNgrok={(kiosk) => onCommand(kiosk.stationid, 'ngrok status')}
                                onDisconnectNgrok={(kiosk) => handleGeneralCommand(kiosk.stationid, 'ngrok disconnect')}
                                referenceTime={latestTimestamp}
                            />
                        )}
                        {(clientInfo.features.rentals || isAdminUser) && (
                            <GlobalRentalActivity
                                rentalData={filteredRentalDataForGlobalStats}
                                dashboardStats={globalRentalDashboardTotals}
                                clientInfo={clientInfo}
                                referenceTime={latestTimestamp}
                                onShowRentalDetails={onNavigateToRentals}
                                activeFilters={activeFilters}
                                leaseRevenue={totalLeaseRevenue}
                                t={t}
                            />
                        )}

                        {visibleStationsData.length === 0 && loading ? (
                            <LoadingSpinner t={t} />
                        ) : paginatedLocations.length > 0 ? (
                            <>
                                <div
                                    ref={locationListRef}
                                    className="relative w-full"
                                    style={{ height: `${locationVirtualizer.getTotalSize()}px` }}
                                >
                                {locationVirtualizer.getVirtualItems().map((virtualLocation) => {
                                    const [location, kiosks] = paginatedLocations[virtualLocation.index];
                                    const previewLimit = isCompactDashboard ? MOBILE_KIOSK_PREVIEW_LIMIT : DESKTOP_KIOSK_PREVIEW_LIMIT;
                                    const isLocationExpanded = expandedLocations.has(location);
                                    const visibleKiosks = isLocationExpanded ? kiosks : kiosks.slice(0, previewLimit);
                                    const hiddenKioskCount = kiosks.length - visibleKiosks.length;

                                    return (
                                    <div
                                        key={virtualLocation.key}
                                        data-index={virtualLocation.index}
                                        ref={locationVirtualizer.measureElement}
                                        className="absolute left-0 top-0 w-full pb-12"
                                        style={{ transform: `translateY(${virtualLocation.start - locationListOffset}px)` }}
                                    >
                                        <LocationSummary 
                                            location={location} 
                                            kiosks={kiosks} 
                                            chargerThreshold={0.25} 
                                            clientInfo={clientInfo}
                                            rentalData={rentalsByLocation.get(location) || EMPTY_RENTALS}
                                            rentalDashboardStatsByStationId={rentalDashboardStatsByStationId}
                                            useRentalDashboardSummaries={useRentalDashboardSummaries}
                                            referenceTime={latestTimestamp}
                                            t={t}
                                            onNavigateToRentals={onNavigateToRentals}
                                            onCommand={handleGeneralCommand}
                                        />
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                            {visibleKiosks.map(kiosk => {
                                                const isExpanded = expandedKioskId === kiosk.stationid;
                                                const isEditing = editingKioskId === kiosk.stationid;
                                                const stationRentalData = rentalsByStationId.get(kiosk.stationid) || EMPTY_RENTALS;
                                                const stationRentalDashboardTotals = useRentalDashboardSummaries
                                                    ? aggregateRentalDashboardStats(
                                                        rentalDashboardStatsByStationId,
                                                        [kiosk.stationid],
                                                        latestTimestamp,
                                                        kiosk.pricing?.symbol || '$'
                                                    )
                                                    : null;

                                                const managedDevice = resolveKioskManagedDevice(
                                                    assignedDeviceAssignmentsByStationId.get(kiosk.stationid),
                                                    assignedPhoneDevicesByStationId.get(kiosk.stationid),
                                                );
                                                return (
                                                <div key={kiosk.stationid}>
                                                    <KioskPanel kiosk={kiosk} isExpanded={isExpanded || isEditing} onToggle={handleToggleDetails} onToggleEdit={handleToggleEditMode} mockNow={latestTimestamp} rentalData={stationRentalData} rentalDashboardStats={stationRentalDashboardTotals} clientInfo={clientInfo} t={t} onCommand={handleGeneralCommand} onShowRentalDetails={handleShowRentalDetails} urgentIncidents={urgentIncidentsByStation.get(kiosk.stationid) || EMPTY_INCIDENTS} onNavigateToActivity={onNavigateToActivity} serverFlowVersion={serverFlowVersion} managedDevice={managedDevice} onNavigateToPhoneControl={onNavigateToPhoneControl} />
                                                    {isEditing && kioskToEdit ? (
                                                        <KioskEditPanel kiosk={kioskToEdit} onSave={handleKioskSave} clientInfo={clientInfo} isVisible={editingKioskId === kiosk.stationid} t={t} onCommand={handleGeneralCommand} />
                                                    ) : (
                                                        clientInfo.features.details && isExpanded && <KioskDetailPanel kiosk={{...kiosk, sshCheck: sshConnectivityByStation[kiosk.stationid], ngrokCheck: ngrokConnectivityByStation[kiosk.stationid]}} managedDevice={managedDevice} isVisible={true} onSlotClick={handleSlotClick} onLockSlot={handleLockSlotClick} pendingSlots={pendingSlots} ejectingSlots={ejectingSlots} failedEjectSlots={failedEjectSlots} lockingSlots={lockingSlots} t={t} onCommand={handleGeneralCommand} onNavigateToChargers={onNavigateToChargers} clientInfo={clientInfo} mockNow={latestTimestamp} serverFlowVersion={serverFlowVersion} serverUiVersion={serverUiVersion} />
                                                    )}
                                                </div>
                                            )})}
                                        </div>
                                        {kiosks.length > previewLimit && (
                                            <div className="mt-4 flex justify-center">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleLocationExpansion(location)}
                                                    className="min-h-11 rounded-md border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-700 shadow-sm hover:bg-blue-50"
                                                >
                                                    {isLocationExpanded ? 'Show fewer kiosks' : `Show ${hiddenKioskCount} more kiosk${hiddenKioskCount === 1 ? '' : 's'}`}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                    );
                                })}
                                </div>
                                <PaginationControls currentPage={currentPage} totalPages={Math.ceil(filteredLocations.length / ITEMS_PER_PAGE)} onPageChange={setCurrentPage} />
                            </>
                        ) : (
                            <div className="text-center text-gray-500 mt-10 bg-white p-8 rounded-lg shadow-md">{t('no_stations_found')}</div>
                        )}
                    </>
                )}
            </main>
                </>
            )}
        </div>
    </div>
);

}

const PaginationControls = ({ currentPage, totalPages, onPageChange }) => {
    if (totalPages <= 1) return null;

    return (
        <div className="flex justify-center items-center gap-4 mt-8">
            <button onClick={() => onPageChange(currentPage - 1)} disabled={currentPage === 1} className="px-4 py-2 bg-white border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed">
                Previous
            </button>
            <span className="text-sm text-gray-700">Page {currentPage} of {totalPages}</span>
            <button onClick={() => onPageChange(currentPage + 1)} disabled={currentPage === totalPages} className="px-4 py-2 bg-white border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed">
                Next
            </button>
        </div>
    );
};
