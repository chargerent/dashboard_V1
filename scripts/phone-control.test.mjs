import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

import {
  createPhoneCommandRequestId,
  formatPhoneRelativeTime,
  getPhoneAndroidUpdateState,
  getKioskForPhone,
  getPhoneKioskCountryCode,
  getPhoneStationCountryCode,
  getPhoneConnectionState,
  getPhonePowerState,
  isPhoneWebRtcActive,
  isPhoneAgentUpdateAvailable,
  isIntegratedKiosk,
  isPhoneRemoteInputAvailable,
  phoneLocationMapUrls,
  phoneKioskPlaceLabel,
  phoneLineNumberKey,
  phoneNetworkLabel,
  phoneSignalLevelFromDbm,
  phoneHotspotControlLabel,
  phoneHotspotLabel,
  normalizePhoneDevice,
  normalizeAgentRelease,
  normalizePaymentAppRelease,
  phoneDeviceTypeLabel,
  phoneMatchesSearch,
  phoneTimestampToMillis,
  summarizePhoneLines,
} from '../src/utils/phoneControl.js';
import {
  encodeGlobalActionPacket,
  encodePointerPacket,
  normalizePhoneWebRtcIceServers,
} from '../src/utils/phoneWebRtc.js';

const appSource = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const phoneControlSource = readFileSync(
  new URL('../src/pages/PhoneControlPage.jsx', import.meta.url),
  'utf8',
);
const mediaPageSource = readFileSync(
  new URL('../src/pages/MediaPage.jsx', import.meta.url),
  'utf8',
);
const chargerentMediaPageSource = readFileSync(
  new URL('../src/pages/ChargerentMediaPage.jsx', import.meta.url),
  'utf8',
);
const uiProfilesPageSource = readFileSync(
  new URL('../src/pages/UiProfilesPage.jsx', import.meta.url),
  'utf8',
);
const integratedMediaStudioSource = readFileSync(
  new URL('../src/integrated-media/MediaStudio.jsx', import.meta.url),
  'utf8',
);
const integratedKioskAppsSource = readFileSync(
  new URL('../src/components/media/IntegratedKioskApps.jsx', import.meta.url),
  'utf8',
);
const kioskSetupWizardSource = readFileSync(new URL('../src/components/media/KioskSetupWizard.jsx', import.meta.url), 'utf8');

test('separates Chargerent app enrollment from Besiter media management', () => {
  assert.doesNotMatch(mediaPageSource, /IntegratedKioskApps/);
  assert.match(mediaPageSource, />Besiter Media</);
  assert.match(mediaPageSource, /isNewSchemaKiosk\(kiosk\).*V2_MEDIA_CONFIGURABLE_KIOSK_TYPES\.has/s);
  assert.match(chargerentMediaPageSource, /Legacy media player/);
  assert.match(chargerentMediaPageSource, /Client campaigns → UI Editor/);
  assert.match(chargerentMediaPageSource, /<MediaPage[\s\S]*?embedded/);
  assert.doesNotMatch(chargerentMediaPageSource, /IntegratedKioskApps|Apps & enrollment/);
  assert.doesNotMatch(chargerentMediaPageSource, /<MediaCampaignWizard/);
  assert.match(uiProfilesPageSource, /<ClientCampaigns/);
  assert.doesNotMatch(chargerentMediaPageSource, /<StripeProfileEditor/);
  assert.match(chargerentMediaPageSource, /onClick=\{onNavigateToUiProfiles\}/);
  assert.match(uiProfilesPageSource, /<StripeProfileEditor/);
  assert.match(chargerentMediaPageSource, /data-chargerent-media-page="true"/);
  assert.doesNotMatch(chargerentMediaPageSource, /media-lab|kiosk-control-lab|ui-profiles-lab/);
  assert.doesNotMatch(integratedMediaStudioSource, /Open payment scenarios|>Device lab|Local simulation|Lab activity|\/lab\//);
  assert.match(integratedMediaStudioSource, /presentation-only preview/);
  assert.match(integratedKioskAppsSource, /phoneControl_listDevices/);
  assert.match(integratedKioskAppsSource, /filter\(isIntegratedKiosk\)/);
  assert.match(integratedKioskAppsSource, /<KioskSetupWizard/);
  assert.match(kioskSetupWizardSource, /deviceKind: 'integrated_kiosk'/);
  assert.match(integratedKioskAppsSource, /phoneControl_assignDevice/);
  assert.match(integratedKioskAppsSource, /Live — real charges/);
  assert.match(integratedKioskAppsSource, /stripeMode,/);
  assert.match(integratedKioskAppsSource, /will use the French live Stripe account and real cards can be charged/);
  assert.match(phoneControlSource, /<IntegratedKioskApps/);
  assert.match(phoneControlSource, />\s*App\s*</);
  assert.match(phoneControlSource, />\s*Phone\s*</);
  assert.match(phoneControlSource, /filter\(\(device\) => !isIntegratedKiosk\(device\)\)/);
  assert.match(phoneControlSource, /deviceKind: 'managed_phone'/);
  assert.doesNotMatch(phoneControlSource, /PHONE_DEVICE_KINDS\.map/);
  assert.doesNotMatch(appSource, /case 'chargerent-media'/);
});

test('empty device selection and malformed inventory records do not crash the page', () => {
  assert.equal(isIntegratedKiosk(null), false);
  assert.equal(phoneDeviceTypeLabel(null), 'Managed device');
  const emptyDevice = normalizePhoneDevice(null);
  assert.equal(emptyDevice.id, '');
  assert.equal(emptyDevice.deviceKind, 'unknown');
  assert.deepEqual(emptyDevice.raw, {});
});

test('routes assigned phone Station IDs to an exact dashboard filter', () => {
  assert.match(appSource, /const onNavigateFromPhoneToDashboard = useCallback/);
  assert.match(appSource, /setDashboardSearchTerm\(normalized\)/);
  assert.match(appSource, /onNavigateToDashboard=\{onNavigateFromPhoneToDashboard\}/);
  assert.match(phoneControlSource, /function StationDashboardLink/);
  assert.match(phoneControlSource, /Show \$\{normalizedStationId\} on the main dashboard/);
});

test('keeps the live phone frame and assignment panel inside a mobile viewport', () => {
  assert.match(phoneControlSource, /min-h-screen w-full max-w-full touch-pan-y overflow-x-hidden/);
  assert.match(phoneControlSource, /mx-auto w-full min-w-0 max-w-screen-2xl space-y-5 overflow-x-hidden/);
  assert.match(phoneControlSource, /max-w-\[160px\]/);
  assert.match(phoneControlSource, /sm:max-w-\[240px\]/);
  assert.match(phoneControlSource, /min-w-0 overflow-hidden rounded-xl/);
  assert.match(phoneControlSource, /w-full rounded-xl border border-slate-200 bg-slate-50 p-3 sm:w-auto sm:min-w-\[300px\]/);
  assert.match(phoneControlSource, /grid min-w-0 grid-cols-1 gap-5 xl:grid-cols/);
  assert.match(phoneControlSource, /min-w-0 flex-1 truncate font-mono/);
  assert.doesNotMatch(phoneControlSource, />Phone location</);
  assert.doesNotMatch(phoneControlSource, /phoneHotspotControlLabel\(inventory\)/);
});

test('shows both kiosk place and location on assigned phone cards', () => {
  assert.equal(phoneKioskPlaceLabel({
    info: {place: 'RBC Canadian Open', location: 'TOUR'},
  }), 'RBC Canadian Open · TOUR');
  assert.equal(phoneKioskPlaceLabel({
    info: {place: 'Los Angeles', location: 'los angeles'},
  }), 'Los Angeles');
  assert.equal(phoneKioskPlaceLabel({info: {}}), '');
  assert.match(phoneControlSource, /phoneKioskPlaceLabel\(kiosk\)/);
});

test('shows kiosk place and location in phone lines and filters the needs-attention summary', () => {
  assert.match(phoneControlSource, /kioskByStationId=\{kioskByStationId\}/);
  assert.match(phoneControlSource, /kiosk\?\.info\?\.place/);
  assert.match(phoneControlSource, /kiosk\?\.info\?\.location/);
  assert.match(phoneControlSource, />Place:<\/span>/);
  assert.match(phoneControlSource, />Location:<\/span>/);
  assert.match(phoneControlSource, /setPhoneCardFilter\('attention'\)/);
  assert.match(phoneControlSource, /onClick=\{showPhonesNeedingAttention\}/);
});

test('validates the signed Agent release metadata used for updates', () => {
  const release = normalizeAgentRelease({
    packageName: 'com.chargerent.remoteagent',
    versionName: '1.2.0',
    versionCode: 15,
    apkUrl: 'https://chargerentstations.com/portal/mdm/remote-agent-v1.2.0.apk',
    apkSha256: 'A'.repeat(64),
  });
  assert.equal(release.versionCode, 15);
  assert.equal(release.apkSha256, 'a'.repeat(64));
  assert.throws(() => normalizeAgentRelease({
    ...release,
    packageName: 'com.chargerent.remoteagent',
    apkUrl: 'https://example.com/remote-agent-v1.2.0.apk',
  }), /approved Chargerent download location/);
});

test('validates the signed payment app release metadata used for terminal updates', () => {
  const release = normalizePaymentAppRelease({
    packageName: 'com.chargerent.kiosk.test.debug',
    versionName: '0.2.3-stripe-test',
    versionCode: 5,
    apkUrl: 'https://chargerentstations.com/portal/mdm/chargerent-payment-v0.2.3-stripe-test-portrait.apk',
    apkSha256: 'B'.repeat(64),
  });
  assert.equal(release.packageName, 'com.chargerent.kiosk.test.debug');
  assert.equal(release.versionCode, 5);
  assert.equal(release.apkSha256, 'b'.repeat(64));
  assert.throws(() => normalizePaymentAppRelease({
    ...release,
    apkUrl: 'https://example.com/chargerent-payment-v0.2.3-stripe-test.apk',
  }), /approved Chargerent download location/);
});

test('detects Agent updates from version codes with semantic fallback', () => {
  assert.equal(isPhoneAgentUpdateAvailable(
    { agentVersion: '1.2.7', agentVersionCode: 22 },
    { versionName: '1.2.8', versionCode: 23 },
  ), true);
  assert.equal(isPhoneAgentUpdateAvailable(
    { agentVersion: '1.2.8', agentVersionCode: 23 },
    { versionName: '1.2.8', versionCode: 23 },
  ), false);
  assert.equal(isPhoneAgentUpdateAvailable(
    { agentVersion: '1.9.9' },
    { versionName: '2.0.0' },
  ), true);
  assert.equal(isPhoneAgentUpdateAvailable(
    { agentVersion: 'unknown' },
    { versionName: '2.0.0' },
  ), false);
});

test('normalizes kiosk assignment and Android inventory', () => {
  const device = normalizePhoneDevice({
    stationid: 'us0118',
    terminal: {
      enabled: true,
      state: 'ready',
      stationId: 'US0118',
      provisionId: 'provision-1',
      moduleId: 'module-1',
      stripeLocationId: 'tml_test',
      lockdownEnabled: true,
      lockdownState: 'locked',
    },
    lastSeenAt: { seconds: 1_000, nanoseconds: 500_000_000 },
    inventory: {
      manufacturer: 'Google',
      model: 'Pixel 6a',
      androidVersion: '16',
      securityPatch: '2026-08-05',
      systemUpdatePolicy: 'postponed',
      systemUpdateWindowActive: false,
      systemUpdatePending: true,
      systemUpdateReceivedAt: 900,
      agentVersionCode: 15,
      batteryPercent: 84,
      batteryCharging: true,
      batteryPowerConnected: true,
      batteryPowerSource: 'usb',
      batteryProtectionEnabled: true,
      batteryProtectionThresholdPercent: 50,
      isDeviceOwner: true,
      network: 'wifi',
      networkStatus: 'online',
      phoneNumber: '+33612345678',
      wifiSsid: 'OurHome',
      wifiSignalLevel: 4,
      wifiRssiDbm: -48,
      cellularCarrier: 'Example Mobile',
      cellularTechnology: '5G',
      cellularSignalLevel: 3,
      cellularSignalDbm: -92,
      commandEncryptionPublicKey: 'public-key',
      terminalPackageInstalled: true,
      terminalPackageVersionName: '0.2.3-stripe-test',
      terminalPackageVersionCode: 5,
      terminalLockdownDesired: true,
      terminalLockdownPermitted: true,
      terminalLockdownActive: true,
      availableWifiNetworks: [{
        ssid: 'OurHome',
        security: 'wpa2_wpa3',
        signalLevel: 4,
        signalDbm: -48,
        band: '5 GHz',
        connected: true,
        joinSupported: true,
      }],
      hotspotSupported: true,
      hotspotControlMode: 'settings_automation',
      hotspotControlGranted: true,
      hotspotAlwaysOn: true,
      hotspotActive: true,
      hotspotState: 'on',
      usbTetherDesired: true,
      usbConnected: true,
      usbConfigured: true,
      usbTetherFunctionEnabled: true,
      usbTetherLinkActive: true,
      usbTetherState: 'active',
      usbTetherRetryCount: 0,
      usbTetherControlMode: 'settings_automation',
      usbTetherControlGranted: true,
    },
    location: {
      latitude: 45.5019,
      longitude: -73.5674,
      accuracyMeters: 18,
      capturedAt: 1234,
    },
  }, 'phone-1');

  assert.equal(device.id, 'phone-1');
  assert.equal(device.stationId, 'US0118');
  assert.equal(device.terminal.enabled, true);
  assert.equal(device.terminal.state, 'ready');
  assert.equal(device.terminal.provisionId, 'provision-1');
  assert.equal(device.terminal.lockdownState, 'locked');
  assert.equal(device.lastSeenAtMs, 1_000_500);
  assert.equal(device.inventory.model, 'Pixel 6a');
  assert.equal(device.inventory.androidVersion, '16');
  assert.equal(device.inventory.systemUpdatePolicy, 'postponed');
  assert.equal(device.inventory.systemUpdateWindowActive, false);
  assert.equal(device.inventory.systemUpdatePending, true);
  assert.equal(device.inventory.systemUpdateReceivedAt, 900);
  assert.equal(device.inventory.agentVersionCode, 15);
  assert.equal(device.inventory.batteryPercent, 84);
  assert.equal(device.inventory.batteryCharging, true);
  assert.equal(device.inventory.batteryPowerConnected, true);
  assert.equal(device.inventory.batteryPowerSource, 'usb');
  assert.equal(device.inventory.batteryProtectionEnabled, true);
  assert.equal(device.inventory.batteryProtectionThresholdPercent, 50);
  assert.equal(device.inventory.isDeviceOwner, true);
  assert.equal(device.inventory.wifiSsid, 'OurHome');
  assert.equal(device.inventory.phoneNumber, '+33612345678');
  assert.equal(device.phoneLine.number, '+33612345678');
  assert.equal(device.phoneLine.source, 'agent');
  assert.equal(device.inventory.networkStatus, 'online');
  assert.equal(device.inventory.wifiSignalLevel, 4);
  assert.equal(device.inventory.cellularTechnology, '5G');
  assert.equal(device.inventory.commandEncryptionReady, true);
  assert.equal(device.inventory.terminalPackageInstalled, true);
  assert.equal(device.inventory.terminalPackageVersionName, '0.2.3-stripe-test');
  assert.equal(device.inventory.terminalPackageVersionCode, 5);
  assert.equal(device.inventory.terminalLockdownActive, true);
  assert.equal(device.inventory.availableWifiNetworks[0].security, 'wpa2_wpa3');
  assert.equal(device.inventory.hotspotActive, true);
  assert.equal(device.inventory.hotspotControlMode, 'settings_automation');
  assert.equal(device.inventory.usbTetherDesired, true);
  assert.equal(device.inventory.usbConnected, true);
  assert.equal(device.inventory.usbTetherFunctionEnabled, true);
  assert.equal(device.inventory.usbTetherLinkActive, true);
  assert.equal(device.inventory.usbTetherState, 'active');
  assert.equal(device.inventory.usbTetherControlGranted, true);
  assert.equal(phoneHotspotLabel(device.inventory), 'Last confirmed on');
  assert.equal(phoneHotspotControlLabel(device.inventory), 'Compatibility control');
  assert.equal(device.location.latitude, 45.5019);
  assert.equal(device.location.capturedAtMs, 1234);
});

test('normalizes an integrated kiosk and its public regional reader readiness without a token', () => {
  const device = normalizePhoneDevice({
    deviceKind: 'integrated_kiosk',
    packageName: 'com.chargerent.media.lab',
    stationId: 'FR8011',
    inventory: {
      deviceKind: 'media_kiosk',
      packageName: 'com.chargerent.media.lab',
      stripeTerminal: {
        configured: true,
        stationId: 'FR8011',
        moduleId: 'module-fr',
        stripeMode: 'test',
        stripeAccountCountry: 'FR',
        readerType: 'bbpos_wisepad3',
        readerName: 'BBPOS WisePad 3',
        connectedReaderSerial: 'WPC322001234',
      },
    },
  }, 'kiosk-1');
  assert.equal(isIntegratedKiosk(device), true);
  assert.equal(phoneDeviceTypeLabel(device), 'Integrated kiosk');
  assert.equal(device.inventory.m2Terminal.stationId, 'FR8011');
  assert.equal(device.inventory.m2Terminal.readerType, 'bbpos_wisepad3');
  assert.equal(device.inventory.m2Terminal.readerName, 'BBPOS WisePad 3');
  assert.equal(device.inventory.m2Terminal.connectedReaderSerial, 'WPC322001234');
  assert.equal('installationToken' in device.inventory.m2Terminal, false);
});

test('presents Android update requests as an Android-managed lifecycle', () => {
  assert.deepEqual(getPhoneAndroidUpdateState({
    systemUpdateWindowActive: true,
    systemUpdatePending: true,
    systemUpdatePolicy: 'automatic',
  }), {
    key: 'pending-requested',
    buttonLabel: 'Requested',
    detail: 'Update pending · Android will install and restart automatically',
  });
  assert.deepEqual(getPhoneAndroidUpdateState({
    systemUpdateWindowActive: true,
    systemUpdatePending: false,
    systemUpdatePolicy: 'automatic',
  }), {
    key: 'requested',
    buttonLabel: 'Requested',
    detail: 'Automatic update requested · waiting for Android',
  });
  assert.equal(getPhoneAndroidUpdateState({
    systemUpdateWindowActive: false,
    systemUpdatePending: true,
    systemUpdatePolicy: 'postponed',
  }).buttonLabel, 'Start');
  assert.match(phoneControlSource, /Start Android's automatic update process/);
  assert.match(phoneControlSource, /displayState = command\.operation === 'INSTALL_SYSTEM_UPDATE'/);
});

test('maps kiosk phone power state with offline status taking priority', () => {
  const now = 2_000_000;
  const device = normalizePhoneDevice({
    lastSeenAt: now - 1_000,
    inventory: {batteryPercent: 72, batteryPowerConnected: true},
  }, 'powered-phone');
  assert.equal(getPhonePowerState(device, now), 'powered');

  device.inventory.batteryPowerConnected = false;
  assert.equal(getPhonePowerState(device, now), 'unplugged');

  device.inventory.batteryPowerConnected = true;
  assert.equal(getPhonePowerState(device, now + 91_000), 'offline');

  const legacyDevice = normalizePhoneDevice({
    lastSeenAt: now,
    inventory: {batteryCharging: true},
  }, 'legacy-phone');
  assert.equal(legacyDevice.inventory.batteryPowerConnected, true);
  assert.equal(getPhonePowerState(legacyDevice, now), 'powered');
});

test('feeds Agent battery telemetry into the clickable kiosk-card phone status', () => {
  const kioskPanelSource = readFileSync(
    new URL('../src/components/kiosk/kioskPanel.jsx', import.meta.url),
    'utf8',
  );
  const dashboardSource = readFileSync(
    new URL('../src/pages/DashboardPage.jsx', import.meta.url),
    'utf8',
  );
  assert.match(appSource, /phoneControl_listDevices/);
  assert.match(appSource, /setAssignedPhoneDevicesByStationId/);
  assert.match(dashboardSource, /resolveKioskManagedDevice/);
  assert.match(dashboardSource, /managedDevice=\{managedDevice\}/);
  assert.match(kioskPanelSource, /data-phone-power-state=\{isPhone \? phonePowerState : undefined\}/);
  assert.match(kioskPanelSource, /powered: 'text-green-600/);
  assert.match(kioskPanelSource, /unplugged: 'text-orange-500/);
  assert.match(kioskPanelSource, /offline: 'text-red-600/);
});

test('distinguishes direct, compatibility, and unavailable hotspot control', () => {
  assert.equal(phoneHotspotLabel({
    hotspotSupported: true,
    hotspotControlMode: 'android_api',
    hotspotControlGranted: true,
    hotspotAlwaysOn: true,
    hotspotActive: true,
  }), 'On · Always-on');
  assert.equal(phoneHotspotLabel({
    hotspotSupported: true,
    hotspotControlMode: 'settings_automation',
    hotspotControlGranted: false,
    hotspotAlwaysOn: true,
  }), 'Remote UI needed');
  assert.equal(phoneHotspotLabel({
    hotspotSupported: false,
    hotspotControlMode: 'unavailable',
  }), 'Control unavailable');
});

test('uses a manual phone number only when the Agent has not reported one', () => {
  const manualDevice = normalizePhoneDevice({
    manualPhoneNumber: '+1 (310) 555-0123',
    manualPhoneNumberUpdatedAt: 1_000,
    inventory: {phoneNumber: ''},
  }, 'manual-phone');
  assert.equal(manualDevice.phoneLine.number, '+1 (310) 555-0123');
  assert.equal(manualDevice.phoneLine.source, 'manual');
  assert.equal(manualDevice.phoneLine.key, '13105550123');

  const reportedDevice = normalizePhoneDevice({
    reportedPhoneNumber: '+33123456789',
    manualPhoneNumber: '+13105550123',
    inventory: {phoneNumber: ''},
  }, 'reported-phone');
  assert.equal(reportedDevice.phoneLine.number, '+33123456789');
  assert.equal(reportedDevice.phoneLine.source, 'agent');
  assert.equal(phoneLineNumberKey('(310) 555-0123'), '3105550123');
});

test('keeps staged phones unassigned while retaining their inventory market', () => {
  const device = normalizePhoneDevice({
    stationId: null,
    assignmentState: 'unassigned',
    market: 'us',
    enrollmentState: 'enrolled',
    inventory: {model: 'Pixel 6a'},
  }, 'staged-phone-1234');
  assert.equal(device.stationId, '');
  assert.equal(device.assignmentState, 'unassigned');
  assert.equal(device.market, 'US');
  assert.equal(phoneMatchesSearch(device, null, 'US'), true);
});

test('summarizes unique live, offline, duplicate, and unavailable phone lines', () => {
  const now = 100_000;
  const devices = [
    normalizePhoneDevice({
      lastSeenAt: now - 10_000,
      inventory: {phoneNumber: '+13105550123'},
    }, 'phone-1'),
    normalizePhoneDevice({
      lastSeenAt: now - 200_000,
      reportedPhoneNumber: '+13105550123',
    }, 'phone-2'),
    normalizePhoneDevice({
      lastSeenAt: now - 200_000,
      manualPhoneNumber: '+33612345678',
    }, 'phone-3'),
    normalizePhoneDevice({lastSeenAt: now - 5_000}, 'phone-4'),
  ];
  const summary = summarizePhoneLines(devices, now);
  assert.equal(summary.lineCount, 2);
  assert.equal(summary.liveCount, 1);
  assert.equal(summary.offlineCount, 1);
  assert.equal(summary.unavailableCount, 1);
  assert.equal(summary.duplicateCount, 1);
});

test('uses the connected scan entry when Android redacts the Wi-Fi summary', () => {
  const device = normalizePhoneDevice({
    inventory: {
      network: 'wifi',
      networkStatus: 'online',
      networkValidated: true,
      wifiEnabled: true,
      wifiConnected: false,
      wifiSsid: '',
      availableWifiNetworks: [{
        ssid: 'OurHome',
        security: 'wpa2',
        signalLevel: 4,
        signalDbm: -37,
        frequencyMhz: 2452,
        band: '2.4 GHz',
        connected: true,
        joinSupported: true,
      }],
    },
  }, 'phone-redacted-wifi');

  assert.equal(device.inventory.wifiConnected, true);
  assert.equal(device.inventory.wifiValidated, true);
  assert.equal(device.inventory.wifiSsid, 'OurHome');
  assert.equal(device.inventory.wifiSignalLevel, 4);
  assert.equal(device.inventory.wifiRssiDbm, -37);
  assert.equal(device.inventory.wifiFrequencyMhz, 2452);
  assert.equal(device.inventory.wifiBand, '2.4 GHz');
  assert.equal(device.inventory.wifiSecurity, 'wpa2');
});

test('formats Wi-Fi names and safe OpenStreetMap links', () => {
  assert.equal(phoneNetworkLabel({ network: 'wifi', wifiSsid: 'OurHome' }), 'Wi-Fi · OurHome');
  assert.equal(phoneNetworkLabel({ network: 'cellular' }), 'Cellular');
  assert.equal(phoneHotspotLabel({
    hotspotSupported: true,
    hotspotControlGranted: true,
    hotspotAlwaysOn: true,
    hotspotActive: true,
  }), 'On · Always-on');
  assert.equal(phoneHotspotLabel({
    hotspotSupported: true,
    hotspotControlGranted: false,
    hotspotAlwaysOn: true,
  }), 'Permission needed');
  const urls = phoneLocationMapUrls({
    latitude: 45.5019,
    longitude: -73.5674,
    accuracyMeters: 20,
  });
  assert.match(urls.embed, /^https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?/);
  assert.match(urls.external, /mlat=45\.5019/);
  assert.equal(phoneLocationMapUrls({ latitude: 200, longitude: 0 }), null);
  assert.equal(phoneLocationMapUrls({ latitude: null, longitude: null }), null);
  assert.equal(phoneLocationMapUrls({ latitude: '', longitude: '' }), null);
});

test('derives signal bars from the displayed dBm value', () => {
  assert.equal(phoneSignalLevelFromDbm(-45, 'wifi'), 4);
  assert.equal(phoneSignalLevelFromDbm(-65, 'wifi'), 2);
  assert.equal(phoneSignalLevelFromDbm(-82, 'wifi'), 0);
  assert.equal(phoneSignalLevelFromDbm(-92, 'cellular'), 3);
  assert.equal(phoneSignalLevelFromDbm(null, 'cellular'), null);
});

test('keeps live screen session metadata in the normalized phone', () => {
  const device = normalizePhoneDevice({
    stationId: 'CA0042',
    screen: {
      dataUrl: 'data:image/jpeg;base64,frame',
      live: { active: true, expiresAt: 12345 },
    },
  }, 'phone-live');

  assert.equal(device.screen.live.active, true);
  assert.equal(device.screen.live.expiresAt, 12345);
});

test('expires stale WebRTC permission waits instead of leaving live screen starting', () => {
  const now = 50_000;
  assert.equal(isPhoneWebRtcActive({ state: 'awaiting_permission', expiresAt: now + 1_000 }, now), true);
  assert.equal(isPhoneWebRtcActive({ state: 'awaiting_permission', expiresAt: now - 1 }, now), false);
  assert.equal(isPhoneWebRtcActive({ state: 'stopped', expiresAt: now + 1_000 }, now), false);
});

test('uses current WebRTC input availability while heartbeat inventory catches up', () => {
  const now = 2_000_000;
  assert.equal(isPhoneRemoteInputAvailable({
    inventory: { remoteUiInputEnabled: false },
    screen: { webrtc: { state: 'connected', expiresAt: now + 60_000, inputAvailable: true } },
  }, now), true);
  assert.equal(isPhoneRemoteInputAvailable({
    inventory: { remoteUiInputEnabled: false },
    screen: { webrtc: { state: 'stopped', expiresAt: now + 60_000, inputAvailable: true } },
  }, now), false);
});

test('computes connection status and relative time', () => {
  const now = 1_000_000;
  assert.equal(getPhoneConnectionState({ lastSeenAtMs: now - 20_000 }, now), 'online');
  assert.equal(getPhoneConnectionState({ lastSeenAtMs: now - 120_000 }, now), 'offline');
  assert.equal(formatPhoneRelativeTime(now - 65_000, now), '1m ago');
  assert.equal(formatPhoneRelativeTime(0, now), 'Never connected');
});

test('joins and searches using kiosk context', () => {
  const device = normalizePhoneDevice({ stationId: 'CA0042', inventory: { model: 'Pixel 6a' } }, 'phone-2');
  const kiosks = [{ stationid: 'CA0042', info: { location: 'Convention Center', client: 'Example' } }];
  const kiosk = getKioskForPhone(device, kiosks);

  assert.equal(kiosk.info.location, 'Convention Center');
  assert.equal(phoneMatchesSearch(device, kiosk, 'example'), true);
  assert.equal(phoneMatchesSearch(device, kiosk, 'pixel'), true);
  assert.equal(phoneMatchesSearch(device, kiosk, 'missing'), false);
});

test('creates scoped request ids and accepts Firestore timestamp shapes', () => {
  const requestId = createPhoneCommandRequestId('GET_INVENTORY', 'Device 123', 42);
  assert.match(requestId, /^phone-get-inventory-device-123-42-[a-z0-9]+$/);
  assert.equal(phoneTimestampToMillis({ toMillis: () => 1234 }), 1234);
});

test('resolves enrollment kiosk countries from explicit data and station prefixes', () => {
  assert.equal(getPhoneKioskCountryCode({ stationid: 'CA0042', info: {} }), 'CA');
  assert.equal(getPhoneKioskCountryCode({ stationid: 'OTHER', info: { country: 'France' } }), 'FR');
  assert.equal(getPhoneKioskCountryCode({ stationId: 'US0118', country: 'USA' }), 'US');
  assert.equal(getPhoneKioskCountryCode({ stationid: 'XX0001' }), '');
});

test('derives phone list and assignment countries only from station ids', () => {
  assert.equal(getPhoneStationCountryCode('ca8019'), 'CA');
  assert.equal(getPhoneStationCountryCode(' FR8011 '), 'FR');
  assert.equal(getPhoneStationCountryCode('US0118'), 'US');
  assert.equal(getPhoneStationCountryCode('OTHER'), '');
});

test('encodes the versioned binary WebRTC control protocol', () => {
  const pointer = new DataView(encodePointerPacket('move', 0.5, 0.25, 32));
  assert.equal(pointer.byteLength, 9);
  assert.equal(pointer.getUint8(0), 1);
  assert.equal(pointer.getUint8(1), 1);
  assert.equal(pointer.getUint8(2), 1);
  assert.equal(pointer.getUint16(3), 32768);
  assert.equal(pointer.getUint16(5), 16384);
  assert.equal(pointer.getUint16(7), 32);

  assert.deepEqual(
    [...new Uint8Array(encodeGlobalActionPacket('HOME'))],
    [1, 2, 2],
  );
});

test('accepts only short-lived ICE configuration from the Chargerent relay', () => {
  const servers = normalizePhoneWebRtcIceServers({
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302'] },
      {
        urls: ['turns:turn.chargerentstations.com:5349?transport=tcp'],
        username: '1700000600:operator:nonce',
        credential: 'short-lived-credential',
      },
    ],
  });
  assert.equal(servers.length, 2);
  assert.equal(servers[1].username, '1700000600:operator:nonce');
  assert.throws(
    () => normalizePhoneWebRtcIceServers({
      iceServers: [{ urls: ['turns:example.com:5349'], username: 'u', credential: 'p' }],
    }),
    /Secure live connection is unavailable/,
  );
});


test('campaign device capability survives inventory normalization without trusting truthy strings',()=>{
  const normalize=flag=>normalizePhoneDevice({deviceKind:'integrated_kiosk',inventory:{media:{supportsStationBackground:flag}}});
  assert.equal(normalize(true).inventory.media.supportsStationBackground,true);
  assert.equal(normalize('true').inventory.media.supportsStationBackground,false);
  assert.equal(normalize(undefined).inventory.media.supportsStationBackground,false);
});

test('synchronized media capability is retained only when explicitly reported by an enrolled app',()=>{
 const normalize=flag=>normalizePhoneDevice({deviceKind:'integrated_kiosk',inventory:{media:{supportsSynchronizedMedia:flag}}});
 assert.equal(normalize(true).inventory.media.supportsSynchronizedMedia,true);
 for(const value of [false,undefined,'true',1])assert.equal(normalize(value).inventory.media.supportsSynchronizedMedia,false);
});
