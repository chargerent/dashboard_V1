import { Profiler, StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DashboardPage from '../../src/pages/DashboardPage.jsx';
import { normalizeKioskData } from '../../src/utils/helpers.js';
import { translations } from '../../src/utils/translations.js';
import '../../src/index.css';
import './dashboard-harness.css';

const KIOSK_COUNT = 20;
const RENTAL_COUNT = 10_000;
const TARGET_STATION_ID = 'US9001';

const clientInfo = {
  uid: 'dashboard-resilience-user',
  username: 'chargerent',
  clientId: 'dashboard-resilience',
  role: 'admin',
  isAdmin: true,
  revShare: 10,
  features: {
    address: true,
    binding: true,
    client_commission: true,
    country: null,
    details: true,
    lease_revenue: false,
    media: true,
    pricing: true,
    rentals: true,
    rental_counts: true,
    rental_revenue: true,
    rep_commission: true,
    reporting: true,
    search: true,
    stationid: true,
    status: false,
    testing: true,
    ui_editor: true,
  },
  commands: {
    audio: false,
    binding: true,
    connectivity: true,
    disable: true,
    edit: false,
    eject: true,
    eject_multiple: true,
    lock: true,
    reboot: true,
    reload: true,
    updates: true,
  },
};

const makeRawKiosk = (index, timestamp) => {
  const stationid = `US${String(9001 + index).padStart(4, '0')}`;
  const locationNumber = Math.floor(index / 10) + 1;
  const slots = Array.from({ length: 30 }, (_, slotIndex) => ({
    position: slotIndex + 1,
    status: slotIndex % 4 === 0 ? 0 : 1,
    sn: slotIndex % 4 === 0 ? 0 : Number(`${9001 + index}${String(slotIndex + 1).padStart(2, '0')}`),
    batteryLevel: 15 + ((index * 7 + slotIndex * 11) % 80),
    chargingCurrent: slotIndex % 3 === 0 ? 650 : 0,
    chargingVoltage: 5,
    lock: slotIndex % 17 === 0,
    softwareVersion: 2,
  }));

  return {
    stationid,
    provisionid: `fixture-${stationid}`,
    active: true,
    status: 'provisioned',
    timestamp,
    count: slots.filter((slot) => slot.status === 1 && slot.batteryLevel >= 80 && !slot.lock).length,
    fversion: index === 0 ? '496' : index === 2 ? '500' : '478',
    hardware: {
      type: 'CK30',
      gateway: 'P68',
      sn: `FIXTURE-${stationid}`,
    },
    info: {
      location: `RESILIENCE TEST LOCATION ${locationNumber}`,
      place: `TEST STATION ${index + 1}`,
      address: `${100 + index} Test Avenue`,
      city: 'Los Angeles',
      state: 'CA',
      zip: '90001',
      country: 'US',
      client: 'dashboard-resilience',
      accountpercent: 10,
      rep: 'fixture-rep',
      reppercent: 5,
    },
    pricing: {
      kioskmode: 'PURCHASE',
      profile: 'MIXED DAILY',
      gatewayoption: 'FULLPRICE',
      symbol: '$',
      authamount: 30,
      initialprice: 5,
      initialperiod: 2,
      dailyprice: 10,
      buyprice: 30,
      buyperiod: 1,
    },
    ui: { mode: 'fixture', version: '120' },
    uistate: 'startpage',
    modules: {
      [`${stationid}m1`]: {
        id: `${stationid}m1`,
        output: true,
        heartbeatOutput: true,
        lastUpdated: timestamp,
        FW: index === 0 ? 2 : index === 3 ? null : 1,
        slots,
      },
    },
  };
};

const makeStations = () => {
  const timestamp = new Date().toISOString();
  return normalizeKioskData(
    Array.from({ length: KIOSK_COUNT }, (_, index) => makeRawKiosk(index, timestamp)),
  );
};

const makeRentals = (stations) => {
  const now = Date.now();
  return Array.from({ length: RENTAL_COUNT }, (_, index) => {
    const station = stations[index % stations.length];
    return {
      rawid: `fixture-rental-${index}`,
      orderid: `fixture-order-${index}`,
      rentalStationid: station.stationid,
      rentalTime: new Date(now - (index % 30) * 86_400_000 - (index % 1_000) * 1_000).toISOString(),
      status: index % 97 === 0 ? 'lost' : index % 11 === 0 ? 'rented' : 'returned',
      symbol: '$',
      totalCharged: 5 + (index % 4) * 5,
      initialCharge: 5,
      clientId: 'dashboard-resilience',
      repId: 'fixture-rep',
    };
  });
};

const makeRentalDashboardStats = (rentals) => {
  const statsByStationId = new Map();

  rentals.forEach((rental) => {
    const stationStats = statsByStationId.get(rental.rentalStationid) || {
      days: {},
    };
    const dayKey = rental.rentalTime.slice(0, 10);
    const dayStats = stationStats.days[dayKey] || {
      count: 0,
      revenue: 0,
      initialCharge: 0,
      rented: 0,
      lost: 0,
    };
    dayStats.count += 1;
    dayStats.revenue += Number(rental.totalCharged) || 0;
    dayStats.initialCharge += Number(rental.initialCharge) || 0;
    stationStats.days[dayKey] = dayStats;
    if (rental.status === 'rented' || rental.status === 'lost') {
      dayStats[rental.status] += 1;
    }
    statsByStationId.set(rental.rentalStationid, stationStats);
  });

  return statsByStationId;
};

function DashboardHarness() {
  const queryParameters = new URLSearchParams(window.location.search);
  const noRentalDetails = queryParameters.get('noRentalDetails') === '1';
  const seedStations = useMemo(() => makeStations(), []);
  const rentals = useMemo(() => makeRentals(seedStations), [seedStations]);
  const rentalDashboardStats = useMemo(() => makeRentalDashboardStats(rentals), [rentals]);
  const useRentalDashboardSummaries = queryParameters.get('rentalSummaries') === '1';
  const effectiveClientInfo = useMemo(() => {
    if (!noRentalDetails) return clientInfo;
    return {
      ...clientInfo,
      isAdmin: false,
      role: 'client',
      username: 'summary-only-client',
      features: {
        ...clientInfo.features,
        rentals: false,
      },
    };
  }, [noRentalDetails]);
  const [stations, setStations] = useState(seedStations);
  const [kiosksReady, setKiosksReady] = useState(true);
  const [ngrokModalOpen, setNgrokModalOpen] = useState(false);
  const [commandStatus, setCommandStatus] = useState(null);
  const [churnIntervalMs, setChurnIntervalMs] = useState(0);

  const t = useCallback((key) => translations.en[key] || key, []);

  const pulseHeartbeat = useCallback(() => {
    const timestamp = new Date().toISOString();
    setStations((previous) => previous.map((station, stationIndex) => ({
      ...station,
      lastUpdated: timestamp,
      modules: station.modules.map((module, moduleIndex) => ({
        ...module,
        lastUpdated: timestamp,
        slots: module.slots.map((slot, slotIndex) => ({
          ...slot,
          batteryLevel: stationIndex === 0 && moduleIndex === 0 && slotIndex === 1
            ? Math.min(100, Number(slot.batteryLevel || 0) + 1)
            : slot.batteryLevel,
        })),
      })),
    })));
  }, []);

  useEffect(() => {
    if (!churnIntervalMs) return undefined;
    const timer = window.setInterval(pulseHeartbeat, churnIntervalMs);
    return () => window.clearInterval(timer);
  }, [churnIntervalMs, pulseHeartbeat]);

  useEffect(() => {
    window.__dashboardHarness = {
      disconnect() {
        setKiosksReady(false);
      },
      openCompetingModal() {
        setNgrokModalOpen(true);
      },
      pulseHeartbeat,
      recover() {
        setStations(seedStations);
        setKiosksReady(true);
      },
      setTargetLocalController() {
        setStations((previous) => previous.map((station) => station.stationid === TARGET_STATION_ID
          ? {...station, hardware: {...station.hardware, checkoutExecution: 'local', billingOwner: 'local_station_v1'}}
          : station));
      },
      setTargetOffline() {
        const offlineTimestamp = new Date(Date.now() - 15 * 60 * 1000).toISOString();
        setStations((previous) => previous.map((station) => (
          station.stationid === TARGET_STATION_ID
            ? {
                ...station,
                lastUpdated: offlineTimestamp,
                modules: station.modules.map((module) => ({
                  ...module,
                  lastUpdated: offlineTimestamp,
                })),
              }
            : station
        )));
      },
      startChurn(intervalMs = 50) {
        setChurnIntervalMs(intervalMs);
      },
      stopChurn() {
        setChurnIntervalMs(0);
      },
    };

    return () => {
      delete window.__dashboardHarness;
    };
  }, [pulseHeartbeat, seedStations]);

  const recordRender = useCallback((_id, _phase, actualDuration) => {
    const previous = window.__dashboardRenderMetrics || {
      commits: 0,
      maxActualDuration: 0,
      totalActualDuration: 0,
    };
    window.__dashboardRenderMetrics = {
      commits: previous.commits + 1,
      maxActualDuration: Math.max(previous.maxActualDuration, actualDuration),
      totalActualDuration: previous.totalActualDuration + actualDuration,
    };
  }, []);

  return (
    <Profiler id="dashboard-resilience" onRender={recordRender}>
      <DashboardPage
        onLogout={() => {}}
        clientInfo={effectiveClientInfo}
        t={t}
        language="en"
        setLanguage={() => {}}
        onNavigateToAdmin={() => {}}
        onNavigateToAiBooths={() => {}}
        onNavigateToBinding={() => {}}
        onNavigateToRentals={() => {}}
        onNavigateToChargers={() => {}}
        onNavigateToPhoneControl={(stationId) => {
          window.__phoneControlNavigationTarget = stationId;
        }}
        assignedDeviceAssignmentsByStationId={new Map([[TARGET_STATION_ID, {stationId: TARGET_STATION_ID, deviceKind: 'managed_phone'}]])}
        onNavigateToReporting={() => {}}
        onNavigateToTesting={() => {}}
        rentalData={useRentalDashboardSummaries ? [] : rentals}
        rentalDashboardStatsByStationId={rentalDashboardStats}
        useRentalDashboardSummaries={useRentalDashboardSummaries}
        allStationsData={stations}
        onCommand={(...args) => {
          window.__dashboardLastCommand = args;
          const [stationid, action] = args;
          // Simulate the server's persisted response; never call a live station.
          if (!['enable', 'disable'].includes(action) || stations.find(station => station.stationid === stationid)?.hardware?.checkoutExecution !== 'local') return;
          const enabled = action === 'enable';
          window.__dashboardRentalSetting = {stationid, enabled, disabled: !enabled};
          setStations(previous => previous.map(station => station.stationid === stationid
            ? {...station, enabled, disabled: !enabled} : station));
          setCommandStatus({state: 'success', message: 'Rental setting saved. The station applies it at its next online sync.'});
        }}
        commandStatus={commandStatus}
        setCommandStatus={setCommandStatus}
        firestoreError={null}
        initialStatusCheck={true}
        setInitialStatusCheck={() => {}}
        serverFlowVersion="496"
        serverUiVersion="130"
        pendingSlots={[]}
        ejectingSlots={[]}
        setEjectingSlots={() => {}}
        failedEjectSlots={[]}
        lockingSlots={[]}
        ngrokModalOpen={ngrokModalOpen}
        setNgrokModalOpen={setNgrokModalOpen}
        ngrokInfo={{ kioskId: TARGET_STATION_ID, message: 'Fixture ngrok connection' }}
        manageIgnoredKiosk={() => {}}
        kiosksReady={kiosksReady}
      />
    </Profiler>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <DashboardHarness />
  </StrictMode>,
);
