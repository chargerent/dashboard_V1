import {getPhoneConnectionState, isIntegratedKiosk, isPhoneTerminalDisabledConfirmed, isPhoneTerminalEnabledConfirmed} from './phoneControl.js';

export const SETUP_STEPS = ['Connection', 'Machine', 'Station', 'Payment', 'Stripe account', 'Enroll app', 'Check setup'];
export const setupSteps = setup => SETUP_STEPS.filter(label => label !== 'Stripe account' || isStripeSetup(setup));
export const SETUP_MARKETS = [{code: 'US', label: 'United States'}, {code: 'CA', label: 'Canada'}, {code: 'FR', label: 'France'}];
export const PAYMENT_TERMINALS = [
  {id: 'stripe_m2', label: 'Stripe M2', detail: 'United States · connects to the Android app'},
  {id: 'bbpos_wisepad3', label: 'Stripe WisePad 3', detail: 'France and Canada · connects to the Android app'},
  {id: 'nayax', label: 'Nayax', detail: 'Integration required · payment setup stays pending'},
  {id: 'none', label: 'Set up payments later', detail: 'Enroll the screen without enabling a payment terminal'},
];
export const setupStationId = kiosk => String(kiosk?.stationid || kiosk?.stationId || '').trim().toUpperCase();
export const setupStationLabel = kiosk => [setupStationId(kiosk), kiosk?.info?.location || kiosk?.info?.place].filter(Boolean).join(' — ');
export const setupTerminalLabel = id => PAYMENT_TERMINALS.find(item => item.id === id)?.label || 'Choose a terminal';
export const isStripeSetup = setup => ['stripe_m2', 'bbpos_wisepad3'].includes(setup.paymentTerminal);
export function setupStationMatches(kiosk, setup, market) {
  return setupStationId(kiosk).startsWith(market) &&
    (kiosk.hardware?.vendor || 'besiter') === setup.hardwareVendor &&
    (kiosk.hardware?.checkoutExecution || 'backend') === (setup.connectionMode === 'direct' ? 'local' : 'backend');
}
export function setupStationProblem(kiosk, setup, market, assignedElsewhere = false) {
  if (!kiosk) return 'Select a station.';
  const id = setupStationId(kiosk);
  if (!/^(US|CA|FR)\d{4}$/.test(id)) return 'This station ID is not supported by app enrollment.';
  if (kiosk.active === false || kiosk.enabled === false) return 'This station is disabled. Enable it in the dashboard first.';
  if (assignedElsewhere) return 'Already assigned to another screen. Manage its assignment in the dashboard.';
  if (!id.startsWith(market)) return `Choose ${id.slice(0, 2)} as the setup market for this station.`;
  const vendor = kiosk.hardware?.vendor || 'besiter';
  if (vendor !== setup.hardwareVendor) return `This station is configured as ${vendor === 'lita' ? 'Lita' : vendor === 'besiter' ? 'Besiter' : vendor}. Go back to Machine or update station provisioning.`;
  const execution = kiosk.hardware?.checkoutExecution || 'backend';
  if (execution !== (setup.connectionMode === 'direct' ? 'local' : 'backend')) {
    return !kiosk.hardware?.checkoutExecution ? `${id} is selected. Module connection is not configured. Complete Direct controller settings in dashboard provisioning, then refresh.` :
      `This station is configured for ${execution === 'local' ? 'Direct' : 'Remote'} control. Go back to Connection or update station provisioning.`;
  }
  return '';
}
export function setupPaymentProblem(setup, market, isAdmin) {
  if (setup.paymentTerminal === 'stripe_m2' && market !== 'US') return 'Stripe M2 is available for US stations. Choose WisePad 3 for France or Canada.';
  if (setup.paymentTerminal === 'bbpos_wisepad3' && !['CA', 'FR'].includes(market)) return 'WisePad 3 is available for France and Canada. Choose Stripe M2 for the US.';
  if (isStripeSetup(setup) && setup.stripeMode === 'live' && (!isAdmin || market === 'CA')) return 'Live payments are enabled for administrators using US M2 or French WisePad 3 stations.';
  return '';
}
export function findSetupDevice(devices, enrollment) {
  if (!enrollment?.enrollmentId) return null;
  return devices.find(device => isIntegratedKiosk(device) && device.enrollmentState === 'enrolled' &&
    device.enrollmentId === enrollment.enrollmentId) || null;
}
export function setupDeviceChecks(device, setup, stationId, now, enrollment, market) {
  const connected = Boolean(device && getPhoneConnectionState(device, now) === 'online' &&
    device.inventoryAtMs > Number(enrollment?.expiresAt || 0) - 15 * 60 * 1000 && device.inventoryAtMs >= now - 3 * 60 * 1000);
  const media = device?.inventory?.media || {};
  const reported = device?.inventory?.stripeTerminal || device?.inventory?.m2Terminal || {};
  const assignment = Boolean(device && (stationId ? device.stationId === stationId && device.inventory?.agentStationId === stationId :
    !device.stationId && !device.inventory?.agentStationId && device.market === market));
  const checks = [
    {label: 'App enrolled', ready: Boolean(device), detail: device ? `Device ${device.id}` : 'Waiting for this setup code to be used on the screen.'},
    {label: 'Screen connected', ready: connected, detail: connected ? 'Fresh device report received.' : 'Waiting for a fresh report from the Android app.'},
    {label: stationId ? 'Station confirmed' : 'Inventory confirmed', ready: assignment,
      detail: stationId ? `The screen must report ${stationId}.` : `The screen stays in unassigned ${market} inventory.`},
  ];
  if (!stationId) return checks;
  if (setup.paymentTerminal === 'nayax') {
    checks.push({label: 'Nayax payment terminal', ready: false, detail: 'Nayax integration is required before payment setup can be completed.'});
  } else if (isStripeSetup(setup)) {
    const confirmed = Boolean(device && device.terminal?.enabled === true && device.terminal?.state === 'ready' &&
      device.terminal?.stationId === stationId && !device.assignmentTransition && !device.assignmentTransitionOutcome &&
      isPhoneTerminalEnabledConfirmed(device, stationId, now) && device.terminal?.stripeMode === setup.stripeMode &&
      device.terminal?.stripeReaderType === setup.paymentTerminal && reported.readerType === setup.paymentTerminal &&
      reported.stripeMode === setup.stripeMode && reported.hardwareVendor === setup.hardwareVendor &&
      reported.checkoutExecution === (setup.connectionMode === 'direct' ? 'local' : 'backend'));
    checks.push({label: 'Payment settings confirmed', ready: confirmed, detail: confirmed ? 'The app confirmed the selected payment settings.' : 'Configure the terminal and wait for the app to confirm.'});
    checks.push({label: `${setupTerminalLabel(setup.paymentTerminal)} connected`, ready: connected && confirmed && reported.readerReady === true,
      detail: reported.readerReady && confirmed ? 'Reader connection reported by the app.' : 'Power on and connect the reader at the kiosk. Approve its requested USB or Bluetooth permissions.'});
    checks.push({label: setup.connectionMode === 'direct' ? 'Charger modules connected' : 'Station link connected',
      ready: connected && (setup.connectionMode === 'direct' ? media.moduleControl?.state === 'ready' && media.moduleControl?.inventoryFresh === true &&
        media.moduleControl?.hardwareVendor === setup.hardwareVendor : media.stationLinkReady === true),
      detail: setup.connectionMode === 'direct' ? 'On the kiosk, open Admin → Charger modules → Use this app and confirm. Wait for fresh inventory.' : 'The app must confirm its connection to the station.'});
  } else {
    checks.push({label: 'Payments left disabled', ready: Boolean(device && isPhoneTerminalDisabledConfirmed(device, stationId, now)), detail: 'Payment setup can be completed later from the app card.'});
  }
  return checks;
}
