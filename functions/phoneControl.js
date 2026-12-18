/* eslint-env node */
const crypto = require("node:crypto");
const forge = require("node-forge");
const {HttpsError} = require("firebase-functions/v2/https");
const {resolveKioskOffer} = require("./kioskTerminal");
const {approvedLiveReader} = require("./stripeTerminalPolicy");
const {normalizeStationBrand} = require("./stationBrand");
const {normalizeAppSetup, assertAppSetupMatchesKiosk} = require("./kioskAppSetup");

const DEVICES_COLLECTION = "phoneDevices";
const COMMANDS_COLLECTION = "phoneDeviceCommands";
const ENROLLMENTS_COLLECTION = "phoneDeviceEnrollments";
const ASSIGNMENTS_COLLECTION = "phoneKioskAssignments";
const KIOSK_INSTALLATIONS_COLLECTION = "kioskInstallations";

const TERMINAL_PACKAGE_NAME = "com.chargerent.kiosk";
const TERMINAL_TEST_PACKAGE_NAME = "com.chargerent.kiosk.test.debug";
const INTEGRATED_KIOSK_PACKAGE_NAME = "com.chargerent.media.lab";
const DEVICE_KIND_PHONE = "managed_phone";
const DEVICE_KIND_KIOSK = "integrated_kiosk";
const TERMINAL_AGENT_MIN_VERSION_CODE = 29;
const TERMINAL_STRIPE_MODE = "test";
const TERMINAL_ACCOUNT_COUNTRIES = new Set(["US", "CA", "FR"]);
const TERMINAL_READER_TYPES = new Set(["stripe_m2", "bbpos_wisepad3"]);
const DEFAULT_TERMINAL_READER_BY_COUNTRY = Object.freeze({
  US: "stripe_m2",
  CA: "bbpos_wisepad3",
  FR: "bbpos_wisepad3",
});
const PHONE_MARKETS = new Set(["US", "CA", "FR"]);

const COMMAND_TTL_MS = 2 * 60 * 1000;
const ASSIGNMENT_COMMAND_TTL_MS = 5 * 60 * 1000;
const TERMINAL_INVENTORY_FRESH_MS = 3 * 60 * 1000;
const ENROLLMENT_TTL_MS = 15 * 60 * 1000;
const ENROLLMENT_ALPHABET = "0123456789";
const ENROLLMENT_CODE_LENGTH = 6;
const AGENT_RELEASE_HOST = "chargerentstations.com";
const DEVICE_REQUEST_CLOCK_SKEW_MS = 2 * 60 * 1000;
const TURN_CREDENTIAL_TTL_SECONDS = 10 * 60;
const TURN_SERVER_HOST = "turn.chargerentstations.com";
const PHONE_WEBRTC_STUN_URLS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
];
const PHONE_WEBRTC_TURN_URLS = [
  `turns:${TURN_SERVER_HOST}:5349?transport=tcp`,
  `turns:${TURN_SERVER_HOST}:5349?transport=udp`,
];

const ALLOWED_OPERATIONS = new Set([
  "PING",
  "GET_INVENTORY",
  "GET_LOCATION",
  "SET_LOCATION_ENABLED",
  "SET_WIFI_ENABLED",
  "SET_HOTSPOT_ENABLED",
  "SCAN_WIFI_NETWORKS",
  "CONNECT_WIFI",
  "OPEN_CAPTIVE_PORTAL",
  "SET_ALWAYS_ON_HOTSPOT",
  "OPEN_TETHER_SETTINGS",
  "SET_BLUETOOTH_ENABLED",
  "LOCK_NOW",
  "WAKE_AND_UNLOCK",
  "REBOOT",
  "POWER_OFF",
  "SET_UPDATE_POLICY",
  "SET_SCREEN_BRIGHTNESS",
  "SET_SCREEN_TIMEOUT",
  "SET_AUTOMATIC_TIME",
  "SET_TIME_ZONE",
  "SET_KEYGUARD_DISABLED",
  "SET_KIOSK_ALLOWLIST",
  "SET_TERMINAL_LOCKDOWN",
  "LAUNCH_PAYMENT_APP",
  "SET_APP_HIDDEN",
  "SET_APP_SUSPENDED",
  "SET_RUNTIME_PERMISSION",
  "REQUEST_BUGREPORT",
  "SET_NETWORK_LOGGING",
  "SET_SECURITY_LOGGING",
  "UI_TAP",
  "UI_SWIPE",
  "UI_GLOBAL_ACTION",
  "UI_SET_FOCUSED_TEXT",
  "CAPTURE_SCREEN",
  "MEDIA_RELOAD",
  "MEDIA_SET_VOLUME",
  "MEDIA_CAPTURE_KIOSK",
  "START_LIVE_SCREEN",
  "STOP_LIVE_SCREEN",
  "START_WEBRTC_SCREEN",
  "SET_WEBRTC_PROFILE",
  "STOP_WEBRTC_SCREEN",
  "INSTALL_SYSTEM_UPDATE",
  "INSTALL_APP_UPDATE",
  "INSTALL_PAYMENT_APP",
  "WIPE_DEVICE",
]);

const HIGH_IMPACT_OPERATIONS = new Set([
  "REBOOT",
  "POWER_OFF",
  "REQUEST_BUGREPORT",
  "SET_UPDATE_POLICY",
  "INSTALL_SYSTEM_UPDATE",
  "INSTALL_APP_UPDATE",
  "INSTALL_PAYMENT_APP",
  "WIPE_DEVICE",
]);

const UNASSIGNED_PHONE_OPERATIONS = new Set([
  ...ALLOWED_OPERATIONS,
]);
[
  "SET_KIOSK_ALLOWLIST",
  "SET_TERMINAL_LOCKDOWN",
  "LAUNCH_PAYMENT_APP",
  "INSTALL_PAYMENT_APP",
].forEach((operation) => UNASSIGNED_PHONE_OPERATIONS.delete(operation));

function isPhoneControlAdmin(authState) {
  const username = String(authState?.profile?.username || "").trim().toLowerCase();
  const role = String(authState?.profile?.role || "").trim().toLowerCase();
  return authState?.isAdmin === true || role === "admin" || username === "chargerent";
}

function hasPhoneControlAccess(authState) {
  return isPhoneControlAdmin(authState) || authState?.profile?.features?.phone_control === true;
}

function hasCampaignManagerAccess(authState) {
  const role = String(authState?.profile?.role || "").trim().toLowerCase();
  const isPartner = authState?.profile?.partner === true || role === "partner";
  return isPhoneControlAdmin(authState) ||
    (isPartner && authState?.profile?.features?.campaign_manager === true);
}

function assertPhoneControlAccess(authState) {
  if (!hasPhoneControlAccess(authState)) {
    throw new HttpsError("permission-denied", "Phone Control is not enabled for this account.");
  }
  return authState;
}

function normalizeAccountId(value) {
  return String(value || "").trim().toLowerCase();
}

function canAccessKiosk(authState, kioskData) {
  if (isPhoneControlAdmin(authState)) return true;
  if (!hasPhoneControlAccess(authState)) return false;

  const clientId = normalizeAccountId(authState?.profile?.clientId);
  if (!clientId) return false;
  const role = String(authState?.profile?.role || "").trim().toLowerCase();
  const isPartner = authState?.profile?.partner === true || role === "partner";
  const kioskOwner = isPartner ? kioskData?.info?.rep : kioskData?.info?.client;
  return normalizeAccountId(kioskOwner) === clientId;
}

function canAccessCampaignKiosk(authState, kioskData) {
  if (isPhoneControlAdmin(authState)) return true;
  if (!hasCampaignManagerAccess(authState)) return false;
  const clientId = normalizeAccountId(authState?.profile?.clientId);
  return Boolean(clientId) && normalizeAccountId(kioskData?.info?.rep) === clientId;
}

function invalidArgument(message) {
  throw new HttpsError("invalid-argument", message);
}

function normalizeDeviceId(value) {
  const deviceId = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{8,160}$/.test(deviceId)) {
    invalidArgument("A valid phone device ID is required.");
  }
  return deviceId;
}

function normalizePhoneNumber(value, {allowEmpty = false} = {}) {
  const raw = String(value || "").trim();
  if (!raw && allowEmpty) return "";
  const compact = raw.replace(/[\s().-]/g, "");
  if (!/^\+?\d{7,15}$/.test(compact)) {
    invalidArgument("Enter a phone number with 7 to 15 digits, including the country code when available.");
  }
  return compact;
}

function normalizeReportedPhoneNumber(value) {
  try {
    return normalizePhoneNumber(value, {allowEmpty: true});
  } catch {
    return "";
  }
}

function resolveManagedPhoneNumber(inventoryPhoneNumber, device = {}) {
  const reportedPhoneNumber = normalizeReportedPhoneNumber(inventoryPhoneNumber);
  const retainedPhoneNumber = normalizeReportedPhoneNumber(device.reportedPhoneNumber);
  const manualPhoneNumber = normalizeReportedPhoneNumber(device.manualPhoneNumber);
  const phoneNumber = reportedPhoneNumber || retainedPhoneNumber || manualPhoneNumber;
  return {
    phoneNumber,
    source: reportedPhoneNumber || retainedPhoneNumber ?
      "agent" : manualPhoneNumber ? "manual" : "",
  };
}

function normalizeStationId(value) {
  const stationId = String(value || "").trim().toUpperCase();
  if (!/^[A-Z]{2,4}\d{3,5}$/.test(stationId)) {
    invalidArgument("A valid kiosk station ID is required.");
  }
  return stationId;
}

function normalizePhoneMarket(value, {allowEmpty = false} = {}) {
  const market = String(value || "").trim().toUpperCase();
  if (!market && allowEmpty) return "";
  if (!PHONE_MARKETS.has(market)) {
    invalidArgument("Choose Canada, France, or US for this phone.");
  }
  return market;
}

function normalizeDeviceKind(value, {allowLegacy = false} = {}) {
  const kind = String(value || "").trim().toLowerCase();
  if (!kind && allowLegacy) return DEVICE_KIND_PHONE;
  if (![DEVICE_KIND_PHONE, DEVICE_KIND_KIOSK].includes(kind)) {
    invalidArgument("Choose a managed phone or an integrated kiosk.");
  }
  return kind;
}

function reportedDeviceKind(inventory = {}) {
  return String(inventory.deviceKind || "").trim().toLowerCase() === "media_kiosk" ?
    DEVICE_KIND_KIOSK : DEVICE_KIND_PHONE;
}

function terminalPackageForDevice(
    device = {},
    stripeMode = TERMINAL_STRIPE_MODE,
    packageOverride = "",
) {
  const kind = normalizeDeviceKind(
      device.deviceKind || reportedDeviceKind(device.inventory),
      {allowLegacy: true},
  );
  if (kind === DEVICE_KIND_KIOSK) return INTEGRATED_KIOSK_PACKAGE_NAME;
  const override = String(packageOverride || "").trim();
  if (override) return override;
  return String(stripeMode).trim().toLowerCase() === "test" ?
    TERMINAL_TEST_PACKAGE_NAME : TERMINAL_PACKAGE_NAME;
}

function availableKioskIdsForMarket(kioskSnapshots, assignmentSnapshots, market, deviceId) {
  const normalizedMarket = normalizePhoneMarket(market);
  const assignedStationIds = new Set((assignmentSnapshots || []).flatMap((snapshot) => {
    const assignment = snapshot.data() || {};
    const assignedDeviceId = String(assignment.deviceId || "").trim();
    const pendingDeviceId = String(assignment.pendingDeviceId || "").trim();
    if ((!assignedDeviceId || assignedDeviceId === deviceId) &&
        (!pendingDeviceId || pendingDeviceId === deviceId)) return [];
    const stationId = String(assignment.stationId || snapshot.id || "").trim().toUpperCase();
    return stationId ? [stationId] : [];
  }));

  return [...new Set((kioskSnapshots || []).flatMap((snapshot) => {
    const kiosk = snapshot.data() || {};
    const stationId = String(kiosk.stationid || kiosk.stationId || snapshot.id || "")
        .trim()
        .toUpperCase();
    if (!stationId.startsWith(normalizedMarket) || assignedStationIds.has(stationId)) return [];
    try {
      return normalizeStationId(stationId) === stationId ? [stationId] : [];
    } catch {
      return [];
    }
  }))].sort((left, right) => left.localeCompare(right)).slice(0, 1000);
}

function canControlUnassignedPhone(operation, authState) {
  return isPhoneControlAdmin(authState) && UNASSIGNED_PHONE_OPERATIONS.has(operation);
}

function normalizeRequestId(value) {
  const requestId = String(value || "").trim();
  if (!/^[A-Za-z0-9._:-]{12,180}$/.test(requestId)) {
    invalidArgument("A valid command request ID is required.");
  }
  return requestId;
}

function normalizeOperation(value) {
  const operation = String(value || "").trim().toUpperCase();
  if (!ALLOWED_OPERATIONS.has(operation)) {
    invalidArgument("This phone operation is not supported.");
  }
  return operation;
}

function normalizeArguments(value, maxBytes = 16 * 1024) {
  const input = value == null ? {} : value;
  if (!input || Array.isArray(input) || typeof input !== "object") {
    invalidArgument("Command arguments must be a JSON object.");
  }

  let clean;
  try {
    clean = JSON.parse(JSON.stringify(input));
  } catch {
    invalidArgument("Command arguments must be valid JSON.");
  }

  if (Buffer.byteLength(JSON.stringify(clean), "utf8") > maxBytes) {
    invalidArgument("Command arguments are too large.");
  }
  return clean;
}

function normalizeWebRtcStartArguments(value) {
  const input = normalizeArguments(value, 128 * 1024);
  const source = Array.isArray(input.iceServers) ? input.iceServers : [];
  let hasTurn = false;
  const iceServers = source.flatMap((server) => {
    if (!server || Array.isArray(server) || typeof server !== "object") return [];
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
        .map((url) => String(url || "").trim())
        .filter((url) => PHONE_WEBRTC_STUN_URLS.includes(url) || PHONE_WEBRTC_TURN_URLS.includes(url));
    if (!urls.length) return [];

    const includesTurn = urls.some((url) => PHONE_WEBRTC_TURN_URLS.includes(url));
    if (!includesTurn) return [{urls}];

    const username = String(server.username || "").trim();
    const credential = String(server.credential || "").trim();
    if (!username || !credential || username.length > 180 || credential.length > 180) return [];
    hasTurn = true;
    return [{urls, username, credential}];
  });

  if (!hasTurn) {
    throw new HttpsError(
        "failed-precondition",
        "This dashboard is out of date. Refresh the page before starting live screen.",
    );
  }
  return {...input, iceServers};
}

function normalizeAppUpdateArguments(value, device = null) {
  const input = normalizeArguments(value);
  const deviceKind = normalizeDeviceKind(
      device?.deviceKind || reportedDeviceKind(device?.inventory),
      {allowLegacy: true},
  );
  const integratedKiosk = deviceKind === DEVICE_KIND_KIOSK;
  let packageUrl;
  try {
    packageUrl = new URL(String(input.httpsUrl || "").trim());
  } catch {
    invalidArgument("A valid Agent update URL is required.");
  }
  const allowedPath = integratedKiosk ?
    /^\/media-kiosk\/remote\/releases\/chargerent-media-lab-v\d+\.\d+\.\d+-hosted\.apk$/ :
    /^\/portal\/mdm\/remote-agent-v\d+\.\d+\.\d+\.apk$/;
  if (packageUrl.protocol !== "https:" || packageUrl.hostname !== AGENT_RELEASE_HOST ||
      packageUrl.port || packageUrl.username || packageUrl.password || packageUrl.search ||
      packageUrl.hash || !allowedPath.test(packageUrl.pathname)) {
    invalidArgument("Only official Chargerent Agent releases can be installed.");
  }

  const sha256 = String(input.sha256 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    invalidArgument("A valid Agent package SHA-256 is required.");
  }
  const versionCode = Number(input.versionCode);
  const versionName = String(input.versionName || "").trim();
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 ||
      !(integratedKiosk ? /^\d+\.\d+\.\d+-hosted$/ : /^\d+\.\d+\.\d+$/).test(versionName)) {
    invalidArgument("A valid Agent release version is required.");
  }
  return {
    httpsUrl: packageUrl.toString(),
    sha256,
    versionCode,
    versionName,
  };
}

function normalizePaymentAppArguments(value) {
  const input = normalizeArguments(value);
  let packageUrl;
  try {
    packageUrl = new URL(String(input.httpsUrl || "").trim());
  } catch {
    invalidArgument("A valid payment app URL is required.");
  }
  if (packageUrl.protocol !== "https:" || packageUrl.hostname !== AGENT_RELEASE_HOST ||
      packageUrl.port || packageUrl.username || packageUrl.password || packageUrl.search ||
      packageUrl.hash ||
      !/^\/portal\/mdm\/chargerent-payment-v\d+\.\d+\.\d+(?:-[a-z0-9-]+)?\.apk$/.test(
          packageUrl.pathname,
      )) {
    invalidArgument("Only official Chargerent payment releases can be installed.");
  }
  const sha256 = String(input.sha256 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    invalidArgument("A valid payment package SHA-256 is required.");
  }
  const packageName = String(input.packageName || "").trim();
  if (!/^com\.chargerent\.kiosk(?:\.[A-Za-z0-9_]+)*$/.test(packageName)) {
    invalidArgument("A valid Chargerent payment package is required.");
  }
  return {httpsUrl: packageUrl.toString(), sha256, packageName};
}

function normalizeHotspotArguments(value) {
  const input = normalizeArguments(value);
  if (typeof input.enabled !== "boolean") {
    invalidArgument("Always-on hotspot requires an enabled value.");
  }
  return {enabled: input.enabled};
}

function normalizeSystemUpdateArguments(value) {
  const input = normalizeArguments(value);
  if (Object.keys(input).some((key) => key !== "timeoutHours")) {
    invalidArgument("Only a managed Android update window can be requested from the dashboard.");
  }
  const timeoutHours = Number(input.timeoutHours ?? 24);
  if (!Number.isInteger(timeoutHours) || timeoutHours < 1 || timeoutHours > 72) {
    invalidArgument("The Android update window must be 1 to 72 hours.");
  }
  return {timeoutHours};
}

function normalizeUpdatePolicyArguments(value) {
  const input = normalizeArguments(value);
  const mode = String(input.mode || "").trim().toUpperCase();
  if (!["AUTOMATIC", "POSTPONED", "WINDOWED", "NONE"].includes(mode)) {
    invalidArgument("Choose a valid Android update policy.");
  }
  if (mode !== "WINDOWED") return {mode};

  const startMinutes = Number(input.startMinutes);
  const endMinutes = Number(input.endMinutes);
  if (!Number.isInteger(startMinutes) || startMinutes < 0 || startMinutes >= 1440 ||
      !Number.isInteger(endMinutes) || endMinutes < 0 || endMinutes >= 1440) {
    invalidArgument("Android update window times must be minutes from midnight.");
  }
  return {mode, startMinutes, endMinutes};
}

function normalizeTerminalLockdownArguments(value, device = {}) {
  if (typeof value?.enabled !== "boolean") {
    invalidArgument("A terminal lockdown enabled value is required.");
  }
  const terminal = device.terminal && typeof device.terminal === "object" ?
    device.terminal : {};
  if (terminal.enabled !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Enable the Stripe terminal assignment before changing payment-app lockdown.",
    );
  }
  return {
    enabled: value.enabled,
    packageName: String(terminal.packageName || TERMINAL_PACKAGE_NAME),
  };
}

function normalizePaymentLaunchArguments(device = {}) {
  const terminal = device.terminal && typeof device.terminal === "object" ?
    device.terminal : {};
  if (terminal.enabled !== true) {
    throw new HttpsError(
        "failed-precondition",
        "Enable the Stripe terminal assignment before launching the payment app.",
    );
  }
  return {
    packageName: String(terminal.packageName || TERMINAL_PACKAGE_NAME),
  };
}

function parseCommandEncryptionPublicKey(publicKeyBase64) {
  try {
    const publicKey = crypto.createPublicKey({
      key: Buffer.from(String(publicKeyBase64 || ""), "base64"),
      type: "spki",
      format: "der",
    });
    const details = publicKey.asymmetricKeyDetails || {};
    if (publicKey.asymmetricKeyType !== "rsa" || Number(details.modulusLength || 0) < 2048) {
      invalidArgument("The phone command-encryption key is invalid.");
    }
    return publicKey;
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError(
        "failed-precondition",
        "Update the app before receiving encrypted remote configuration.",
    );
  }
}

function encryptCommandSecret(secret, publicKeyBase64) {
  const publicKey = parseCommandEncryptionPublicKey(publicKeyBase64);
  const pem = publicKey.export({type: "spki", format: "pem"});
  const encrypted = forge.pki.publicKeyFromPem(pem).encrypt(
      JSON.stringify(secret),
      "RSA-OAEP",
      {
        md: forge.md.sha256.create(),
        // Android Keystore before API 35 authorizes SHA-1 for OAEP's MGF1
        // even when the OAEP message digest itself is SHA-256.
        mgf1: {md: forge.md.sha1.create()},
      },
  );
  return {
    algorithm: "RSA-OAEP-256-MGF1-SHA1",
    ciphertext: Buffer.from(encrypted, "binary").toString("base64"),
  };
}

function normalizeConnectWifiArguments(value, publicKeyBase64) {
  const input = normalizeArguments(value);
  const ssid = String(input.ssid || "").trim();
  const ssidBytes = Buffer.byteLength(ssid, "utf8");
  if (!ssid || ssidBytes > 32) invalidArgument("Choose a valid Wi-Fi network name.");

  const requestedSecurity = String(input.security || "").trim().toLowerCase();
  const security = requestedSecurity === "wpa2_wpa3" ? "wpa2" : requestedSecurity;
  if (!["open", "wpa2", "wpa3"].includes(security)) {
    invalidArgument("This Wi-Fi security type cannot be joined remotely.");
  }

  const normalized = {ssid, security};
  if (security === "open") return normalized;

  const passphrase = String(input.passphrase || "");
  const passphraseBytes = Buffer.byteLength(passphrase, "utf8");
  if (passphraseBytes < 8 || passphraseBytes > 63) {
    invalidArgument("Wi-Fi passwords must contain 8 to 63 characters.");
  }
  normalized.encryptedCredentials = encryptCommandSecret({passphrase}, publicKeyBase64);
  return normalized;
}

function normalizeTerminalCountry(value) {
  const normalized = String(value || "").trim().toUpperCase();
  const aliases = {
    USA: "US",
    "UNITED STATES": "US",
    CANADA: "CA",
    FRANCE: "FR",
  };
  return aliases[normalized] || normalized;
}

function terminalAccountCountry(stationId, kiosk) {
  const addressCountry = normalizeTerminalCountry(kiosk?.info?.country || kiosk?.country);
  if (!addressCountry) {
    throw new HttpsError(
        "failed-precondition",
        `${stationId} needs a country in its physical address before terminal assignment.`,
    );
  }
  if (!TERMINAL_ACCOUNT_COUNTRIES.has(addressCountry)) {
    throw new HttpsError(
        "failed-precondition",
        `${stationId} has an unsupported ${addressCountry} terminal address country.`,
    );
  }
  return addressCountry;
}

function terminalReaderType(accountCountry, value = "") {
  const country = normalizeTerminalCountry(accountCountry);
  const requested = String(value || DEFAULT_TERMINAL_READER_BY_COUNTRY[country] || "")
      .trim().toLowerCase();
  if (!TERMINAL_READER_TYPES.has(requested)) {
    throw new HttpsError("failed-precondition", "Choose a supported Stripe Terminal reader.");
  }
  const supported = requested === "stripe_m2" ? country === "US" : new Set(["CA", "FR"]).has(country);
  if (!supported) {
    const name = requested === "stripe_m2" ? "Stripe M2" : "BBPOS WisePad 3";
    throw new HttpsError(
        "failed-precondition",
        `${name} is not supported for Stripe Terminal in ${country}.`,
    );
  }
  return requested;
}

function terminalAddressForKiosk(stationId, kiosk) {
  const info = kiosk?.info && typeof kiosk.info === "object" ? kiosk.info : {};
  const country = terminalAccountCountry(stationId, kiosk);
  const address = {
    line1: String(info.address || kiosk?.address || "").trim().replace(/[\s,;]+$/, ""),
    city: String(info.city || kiosk?.city || "").trim(),
    postal_code: String(info.zip || info.postalcode || kiosk?.zip || kiosk?.postalcode || "")
        .trim().replace(/[.,;]+$/, ""),
    country,
  };
  const state = String(info.state || kiosk?.state || "").trim();
  if (state) address.state = state;
  const required = ["line1", "city", "postal_code"];
  if (new Set(["US", "CA"]).has(country)) required.push("state");
  const missing = required.filter((field) => !address[field]);
  if (missing.length) {
    throw new HttpsError(
        "failed-precondition",
        `${stationId} needs a complete physical address before terminal assignment.`,
    );
  }
  return address;
}

function terminalAddressHash(address) {
  return crypto.createHash("sha256")
      .update(canonicalJson(address), "utf8")
      .digest("hex");
}

function terminalLocationCacheKey(stripeMode, accountCountry) {
  return `${String(stripeMode || "").toLowerCase()}_${accountCountry}`;
}

function cachedTerminalLocation(kiosk, cacheKey, addressHash) {
  const locations = kiosk?.paymentTerminal?.stripeLocations;
  const cached = locations && typeof locations === "object" ? locations[cacheKey] : null;
  const locationId = String(cached?.locationId || "").trim();
  return locationId.startsWith("tml_") && cached?.addressHash === addressHash ?
    {locationId, ...cached} : null;
}

async function assertStripeAccountCountry(config, stripe) {
  if (!stripe?.accounts?.retrieve) {
    throw new HttpsError(
        "failed-precondition",
        `The ${config.stripeAccountCountry} Stripe ${config.stripeMode} account cannot be verified.`,
    );
  }
  let account;
  try {
    account = await stripe.accounts.retrieve();
  } catch {
    throw new HttpsError(
        "failed-precondition",
        `The ${config.stripeAccountCountry} Stripe ${config.stripeMode} account cannot be verified.`,
    );
  }
  const actualCountry = normalizeTerminalCountry(account?.country);
  if (actualCountry !== config.stripeAccountCountry) {
    throw new HttpsError(
        "failed-precondition",
        `${config.stationId} has a ${config.stripeAccountCountry} address, but the configured ` +
        `Stripe ${config.stripeMode} account is ${actualCountry || "missing its country"}.`,
    );
  }
  if (config.stripeMode === "live" &&
      (account?.details_submitted !== true || account?.charges_enabled !== true)) {
    throw new HttpsError(
        "failed-precondition",
        `The ${config.stripeAccountCountry} Stripe account must finish verification and enable live charges before ` +
        `${config.stationId} can use live payments.`,
    );
  }
}

function assertStripeLocationCountry(config, location) {
  const actualCountry = normalizeTerminalCountry(location?.address?.country);
  if (actualCountry !== config.stripeAccountCountry) {
    throw new HttpsError(
        "failed-precondition",
        `${config.stationId} has a ${config.stripeAccountCountry} address, but its cached ` +
        `Stripe Terminal Location is ${actualCountry || "missing its country"}.`,
    );
  }
}

async function ensureStripeTerminalLocation(config, kiosk, stripe) {
  if (!stripe?.terminal?.locations?.create) {
    throw new HttpsError(
        "failed-precondition",
        `The ${config.stripeAccountCountry} Stripe ${config.stripeMode} account is not configured.`,
    );
  }
  await assertStripeAccountCountry(config, stripe);
  const cached = cachedTerminalLocation(
      kiosk,
      config.stripeLocationCacheKey,
      config.stripeLocationAddressHash,
  );
  if (cached) {
    if (!stripe.terminal.locations.retrieve) return cached;
    try {
      const location = await stripe.terminal.locations.retrieve(cached.locationId);
      if (location && location.id && location.deleted !== true) {
        assertStripeLocationCountry(config, location);
        return cached;
      }
    } catch (error) {
      if (Number(error?.statusCode || error?.status) !== 404) throw error;
    }
  }

  const location = await stripe.terminal.locations.create({
    display_name: config.stripeLocationDisplayName,
    address: config.stripeLocationAddress,
    metadata: {
      chargerent_station_id: config.stationId,
      chargerent_provision_id: config.provisionId,
      chargerent_account_country: config.stripeAccountCountry,
      chargerent_address_hash: config.stripeLocationAddressHash,
    },
  }, {
    idempotencyKey: `chargerent-terminal-location-${config.stripeMode}-` +
      `${config.stripeAccountCountry}-${config.provisionId}-${config.stripeLocationAddressHash.slice(0, 24)}`,
  });
  const locationId = String(location?.id || "").trim();
  if (!locationId.startsWith("tml_")) {
    throw new HttpsError(
        "internal",
        "Stripe did not return a valid Terminal location.",
    );
  }
  return {
    locationId,
    accountCountry: config.stripeAccountCountry,
    stripeMode: config.stripeMode,
    addressHash: config.stripeLocationAddressHash,
    displayName: config.stripeLocationDisplayName,
  };
}

function terminalConfigForKiosk(stationId, kioskSnapshot, options = {}) {
  const kiosk = kioskSnapshot.data() || {};
  let stationBrand;
  try { stationBrand = normalizeStationBrand(kiosk.stationBrand); }
  catch (error) { throw new HttpsError("failed-precondition", error.message); }
  const vendor = kiosk.hardware?.vendor || "besiter";
  const local = kiosk.hardware?.checkoutExecution === "local";
  if (!["lita", "besiter"].includes(vendor) || (vendor === "lita" && !local) ||
    (local && kiosk.hardware?.billingOwner !== "local_station_v1")) {
    throw new HttpsError("failed-precondition", "Select the station vendor and local billing owner before provisioning.");
  }
  if (local) {
    try { require("./localStationBackend").localTopology(kiosk, {moduleId: kiosk.modules?.[0]?.id}); }
    catch (error) { throw new HttpsError("failed-precondition", error.message); }
  }
  const modules = Array.isArray(kiosk.modules) ? kiosk.modules : [];
  const module = modules.find((candidate) => (
    candidate && String(candidate.moduleid || candidate.moduleId || candidate.id || "").trim()
  ));
  const moduleId = String(module?.moduleid || module?.moduleId || module?.id || "").trim();
  if (!moduleId) {
    throw new HttpsError(
        "failed-precondition",
        `${stationId} has no V2 module available for terminal assignment.`,
    );
  }
  const configuredSlots = Array.isArray(module?.slots) ? module.slots : [];
  const slotNumbers = configuredSlots
      .map((slot, index) => Number(slot?.position || slot?.slot || slot?.id || index + 1))
      .filter((slot) => Number.isInteger(slot) && slot > 0);
  if (!slotNumbers.length) {
    throw new HttpsError(
        "failed-precondition",
      `${stationId} has no V2 slots available for terminal assignment.`,
    );
  }
  const stripeMode = String(options.stripeMode || TERMINAL_STRIPE_MODE).trim().toLowerCase();
  if (!new Set(["test", "live"]).has(stripeMode)) {
    throw new HttpsError("failed-precondition", "A valid Stripe terminal mode is required.");
  }
  const stripeAccountCountry = terminalAccountCountry(stationId, kiosk);
  const stripeReaderType = terminalReaderType(
      stripeAccountCountry,
      options.readerType || kiosk?.paymentTerminal?.readerType,
  );
  if (stripeMode === "live" &&
      !approvedLiveReader(stripeAccountCountry, stripeReaderType)) {
    throw new HttpsError(
        "failed-precondition",
        "Live Stripe Terminal requires US Stripe M2 or French WisePad 3.",
    );
  }
  const offerInstallation = {
    stationId,
    provisionId: kioskSnapshot.id,
    moduleId,
    stripeMode,
    stripeAccountCountry,
    stripeReaderType,
  };
  const offer = kiosk.hardware?.checkoutExecution === 'local' ?
    require('./localStationBackend').resolveLocalOffer(offerInstallation, kiosk) : resolveKioskOffer(offerInstallation, kiosk);
  const stripeLocationAddress = terminalAddressForKiosk(stationId, kiosk);
  const stripeLocationAddressHash = terminalAddressHash(stripeLocationAddress);
  const stripeLocationCacheKey = terminalLocationCacheKey(stripeMode, stripeAccountCountry);
  const place = String(kiosk.info?.location || kiosk.info?.place || "Chargerent").trim();
  return {
    packageName: String(options.packageName ||
      (stripeMode === "test" ? TERMINAL_TEST_PACKAGE_NAME : TERMINAL_PACKAGE_NAME))
        .trim().slice(0, 160),
    stationId,
    provisionId: kioskSnapshot.id,
    moduleId,
    slotNumbers: [...new Set(slotNumbers)].sort((left, right) => left - right),
    stripeMode,
    stripeAccountCountry,
    stripeReaderType,
    stripeLocationId: "",
    stripeLocationAddress,
    stripeLocationAddressHash,
    stripeLocationCacheKey,
    stripeLocationDisplayName: `${stationId} - ${place}`.slice(0, 100),
    // Legacy terminal restrictions require a positive amount. Local checkout
    // always obtains its actual (including zero) amount from localStationApi.
    amountCents: Math.max(50, offer.paymentAmountCents),
    currency: offer.currency,
    pricingPlan: offer.planCode,
    gatewayOption: offer.gatewayOption,
    hardwareVendor: kiosk.hardware?.vendor || "besiter",
    stationBrand,
    checkoutExecution: kiosk.hardware?.checkoutExecution || "backend",
    serialPort: kiosk.hardware?.serialPort || (kiosk.hardware?.vendor === "lita" ? "/dev/ttyS1" : "/dev/ttySMT7"),
    boardCount: Number(kiosk.hardware?.boardCount || (kiosk.hardware?.vendor === 'lita' ? 1 : Math.max(1, Math.ceil(slotNumbers.length / 4)))),
    slotsPerBoard: Number(kiosk.hardware?.slotsPerBoard || (kiosk.hardware?.vendor === "lita" ? slotNumbers.length : 4)),
  };
}

async function provisionTerminalConfigForKiosk(stationId, kioskSnapshot, options = {}) {
  if (typeof options.getStripeClient !== "function") {
    throw new HttpsError("failed-precondition", "Regional Stripe accounts are not configured.");
  }
  const config = terminalConfigForKiosk(stationId, kioskSnapshot, options);
  const stripe = options.getStripeClient({
    accountCountry: config.stripeAccountCountry,
    mode: config.stripeMode,
  });
  const location = await ensureStripeTerminalLocation(config, kioskSnapshot.data() || {}, stripe);
  return {
    ...config,
    stripeLocationId: location.locationId,
    stripeLocationRecord: location,
  };
}

function terminalCommandArguments(config, encryptedSecrets, {supportsStationBrand = true} = {}) {
  const stationBrand = normalizeStationBrand(config.stationBrand);
  if (!supportsStationBrand && stationBrand !== "chargerent") {
    throw new HttpsError("failed-precondition", "Update the integrated kiosk app before assigning another station brand.");
  }
  const restrictions = {
    terminal_enabled: true,
    station_id: config.stationId,
    provision_id: config.provisionId,
    module_id: config.moduleId,
    slot_count: config.slotNumbers.length,
    currency: config.currency,
    test_amount_cents: config.amountCents,
    stripe_account_country: config.stripeAccountCountry,
    stripe_mode: config.stripeMode,
    stripe_reader_type: config.stripeReaderType,
    stripe_location_id: config.stripeLocationId,
    hardware_vendor: config.hardwareVendor || "besiter",
    checkout_execution: config.checkoutExecution || "backend",
    serial_port: config.serialPort || "/dev/ttySMT7",
    board_count: config.boardCount || 1,
    slots_per_board: config.slotsPerBoard || 4,
    ...(supportsStationBrand ? {station_brand: stationBrand} : {}),
  };
  return {
    packageName: config.packageName,
    restrictions,
    encryptedSecrets,
  };
}

function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${jsonStringForAndroid(key)}:${canonicalJson(value[key])}`
    )).join(",")}}`;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalidArgument("Command arguments contain an invalid number.");
    return String(value);
  }
  return typeof value === "string" ? jsonStringForAndroid(value) : JSON.stringify(value);
}

function jsonStringForAndroid(value) {
  return JSON.stringify(String(value)).replaceAll("/", "\\/");
}

function canonicalCommandPayload(command) {
  return [
    command.id,
    command.operation,
    String(command.issuedAt),
    String(command.expiresAt),
    canonicalJson(command.arguments),
  ].join("\n");
}

function requireSigningKey(privateKeyPem) {
  const value = String(privateKeyPem || "").trim();
  if (!value) {
    throw new HttpsError(
        "failed-precondition",
        "Phone command signing is not configured.",
    );
  }
  return value;
}

function controllerPublicKeyBase64(privateKeyPem) {
  try {
    return crypto.createPublicKey(requireSigningKey(privateKeyPem))
        .export({type: "spki", format: "der"})
        .toString("base64");
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("failed-precondition", "Phone command signing key is invalid.");
  }
}

function signCommand(command, privateKeyPem) {
  try {
    return crypto.sign(
        "sha256",
        Buffer.from(canonicalCommandPayload(command), "utf8"),
        requireSigningKey(privateKeyPem),
    ).toString("base64");
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", "Could not sign the phone command.");
  }
}

function createEnrollmentCode() {
  let code = "";
  for (let index = 0; index < ENROLLMENT_CODE_LENGTH; index += 1) {
    code += ENROLLMENT_ALPHABET[crypto.randomInt(ENROLLMENT_ALPHABET.length)];
  }
  return code;
}

function normalizeEnrollmentCode(value) {
  const normalizedCode = String(value || "").trim().replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(normalizedCode)) {
    invalidArgument("Enter the 6-digit enrollment code shown in the dashboard.");
  }
  return normalizedCode;
}

function enrollmentHash(code) {
  return crypto.createHash("sha256").update(String(code).replace(/-/g, "")).digest("hex");
}

function canResumeEnrollment(enrollment, deviceId) {
  return String(enrollment?.state || "") === "used" &&
    String(enrollment?.deviceId || "").trim().toLowerCase() === deviceId;
}

function deviceIdFromPublicKey(publicKeyBase64) {
  return crypto.createHash("sha256")
      .update(String(publicKeyBase64 || ""), "utf8")
      .digest("hex")
      .slice(0, 16);
}

function parseDevicePublicKey(publicKeyBase64) {
  try {
    const publicKey = crypto.createPublicKey({
      key: Buffer.from(String(publicKeyBase64 || ""), "base64"),
      type: "spki",
      format: "der",
    });
    const details = publicKey.asymmetricKeyDetails || {};
    if (publicKey.asymmetricKeyType !== "ec" || details.namedCurve !== "prime256v1") {
      invalidArgument("The phone identity must use a P-256 EC key.");
    }
    return publicKey;
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    invalidArgument("The phone public key is invalid.");
  }
}

function cleanDevicePayload(value, maxBytes = 64 * 1024) {
  return normalizeArguments(value, maxBytes);
}

function normalizeScreenUpdate(value) {
  const input = cleanDevicePayload(value || {}, 400 * 1024);
  const dataUrl = String(input.dataUrl || "").trim();
  if (dataUrl && !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    invalidArgument("Screen frames must be base64 JPEG data URLs.");
  }
  if (dataUrl.length > 350 * 1024) {
    invalidArgument("The screen frame is too large.");
  }

  const sessionId = String(input.sessionId || "").trim();
  if (sessionId && !/^[A-Za-z0-9._:-]{8,100}$/.test(sessionId)) {
    invalidArgument("The live screen session ID is invalid.");
  }

  const liveInput = input.live && typeof input.live === "object" && !Array.isArray(input.live) ?
    input.live : {};
  const active = liveInput.active === true;
  if (active && !sessionId) invalidArgument("An active screen stream requires a session ID.");

  const expiresAt = active ? Number(liveInput.expiresAt || 0) : 0;
  if (active && (!Number.isFinite(expiresAt) || expiresAt < Date.now() - 5_000 ||
      expiresAt > Date.now() + 6 * 60 * 1000)) {
    invalidArgument("The live screen expiry is invalid.");
  }

  const intervalMs = Math.max(0, Math.min(Number(liveInput.intervalMs || 0), 10_000));
  const sequence = Math.max(0, Math.min(Number(input.sequence || 0), Number.MAX_SAFE_INTEGER));
  const normalized = {
    sessionId,
    sequence: Number.isFinite(sequence) ? Math.floor(sequence) : 0,
    live: {
      active,
      expiresAt,
      intervalMs: Number.isFinite(intervalMs) ? Math.floor(intervalMs) : 0,
      error: String(liveInput.error || "").trim().slice(0, 500),
    },
  };

  const webRtcInput = input.webrtc && typeof input.webrtc === "object" &&
    !Array.isArray(input.webrtc) ? input.webrtc : null;
  if (webRtcInput) {
    const webRtcSessionId = String(webRtcInput.sessionId || sessionId).trim();
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(webRtcSessionId)) {
      invalidArgument("The WebRTC session ID is invalid.");
    }
    const webRtcState = String(webRtcInput.state || "").trim().toLowerCase();
    const allowedStates = new Set([
      "awaiting_permission", "starting", "connecting", "connected", "disconnected",
      "stopped", "expired", "projection_stopped", "permission_denied", "failed",
    ]);
    if (!allowedStates.has(webRtcState)) invalidArgument("The WebRTC state is invalid.");
    const answerSdp = String(webRtcInput.answerSdp || "");
    if (answerSdp && (!answerSdp.trimStart().startsWith("v=0") ||
        answerSdp.length > 96 * 1024)) {
      invalidArgument("The WebRTC answer is invalid.");
    }
    const webRtcExpiresAt = Number(webRtcInput.expiresAt || 0);
    if (!Number.isFinite(webRtcExpiresAt) || webRtcExpiresAt < 0 ||
        webRtcExpiresAt > Date.now() + 6 * 60 * 1000) {
      invalidArgument("The WebRTC expiry is invalid.");
    }
    const width = Number(webRtcInput.width || 0);
    const height = Number(webRtcInput.height || 0);
    const rotation = Number(webRtcInput.rotation || 0);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0 ||
        width > 10_000 || height > 10_000 || !Number.isInteger(rotation) ||
        rotation < 0 || rotation > 3) {
      invalidArgument("The WebRTC screen dimensions are invalid.");
    }
    const profileInput = webRtcInput.profile && typeof webRtcInput.profile === "object" ?
      webRtcInput.profile : {};
    normalized.webrtc = {
      sessionId: webRtcSessionId,
      state: webRtcState,
      expiresAt: webRtcExpiresAt,
      answerSdp,
      error: String(webRtcInput.error || "").trim().slice(0, 500),
      width: Math.floor(width),
      height: Math.floor(height),
      rotation,
      inputAvailable: webRtcInput.inputAvailable === true,
      profile: {
        longEdge: Math.max(360, Math.min(1440, Math.floor(Number(profileInput.longEdge || 720)))),
        fps: Math.max(5, Math.min(60, Math.floor(Number(profileInput.fps || 24)))),
        bitrateKbps: Math.max(250,
            Math.min(8000, Math.floor(Number(profileInput.bitrateKbps || 1800)))),
      },
      updatedAt: Number.isFinite(Number(webRtcInput.updatedAt)) ?
        Number(webRtcInput.updatedAt) : Date.now(),
    };
  }

  if (dataUrl) {
    const width = Number(input.width || 0);
    const height = Number(input.height || 0);
    if (!Number.isFinite(width) || !Number.isFinite(height) ||
        width < 1 || width > 10_000 || height < 1 || height > 10_000) {
      invalidArgument("The screen dimensions are invalid.");
    }
    normalized.dataUrl = dataUrl;
    normalized.width = Math.floor(width);
    normalized.height = Math.floor(height);
    normalized.capturedAt = Number.isFinite(Number(input.capturedAt)) ?
      Number(input.capturedAt) : Date.now();
    normalized.wokeScreen = input.wokeScreen === true;
  }
  return normalized;
}

function completedCommandScreenUpdate(operation, result, currentScreen = {}) {
  if (operation === "CAPTURE_SCREEN") return result;
  if (operation === "START_LIVE_SCREEN") {
    return {
      ...currentScreen,
      sessionId: String(result.sessionId || ""),
      sequence: 0,
      live: {
        active: result.active === true,
        expiresAt: Number(result.expiresAt || 0),
        intervalMs: Number(result.intervalMs || 0),
        error: "",
      },
    };
  }
  if (operation === "STOP_LIVE_SCREEN") {
    return {
      ...currentScreen,
      live: {
        active: false,
        expiresAt: 0,
        intervalMs: Number(currentScreen.live?.intervalMs || 0),
        error: "",
      },
    };
  }
  if (operation === "START_WEBRTC_SCREEN") {
    return {
      ...currentScreen,
      sessionId: String(result.sessionId || ""),
      webrtc: {
        sessionId: String(result.sessionId || ""),
        state: String(result.state || "awaiting_permission"),
        expiresAt: Number(result.expiresAt || 0),
        answerSdp: "",
        error: "",
        width: 0,
        height: 0,
        rotation: 0,
        inputAvailable: false,
        profile: result.profile && typeof result.profile === "object" ? result.profile : {},
        updatedAt: Date.now(),
      },
    };
  }
  if (operation === "STOP_WEBRTC_SCREEN") {
    return {
      ...currentScreen,
      webrtc: {
        ...(currentScreen.webrtc || {}),
        state: "stopped",
        expiresAt: 0,
        answerSdp: "",
        error: "",
        updatedAt: Date.now(),
      },
    };
  }
  return null;
}

function terminalStateAfterAppRestrictions(
    currentTerminal,
    {status, requestedEnabled, lockdownActive, applicationConfirmed = false,
      errorMessage, updatedAt},
) {
  const appAlreadyConfirmed = status === "completed" && requestedEnabled &&
    (applicationConfirmed ||
      (currentTerminal?.state === "ready" && Boolean(currentTerminal?.confirmedAt)));
  const integratedKiosk = currentTerminal?.packageName === INTEGRATED_KIOSK_PACKAGE_NAME;
  return {
    ...currentTerminal,
    enabled: requestedEnabled,
    state: status === "completed" ?
      (requestedEnabled ?
        (appAlreadyConfirmed ? "ready" : "awaiting_app_confirmation") : "disabled") :
      "error",
    lockdownEnabled: status === "completed" && requestedEnabled && !integratedKiosk,
    lockdownState: status === "completed" ?
      (requestedEnabled ?
        (integratedKiosk ? "not_required" : (lockdownActive ? "locked" : "locking")) :
        "unlocked") : "error",
    message: status === "completed" ?
      (requestedEnabled ?
        (applicationConfirmed ?
          `Integrated app confirmed ${currentTerminal.stationId} configuration.` :
          appAlreadyConfirmed ? currentTerminal.message :
          "Waiting for the payment app to confirm its kiosk configuration.") :
        "Payment terminal removed from the phone.") :
      (errorMessage || "The phone could not apply terminal configuration."),
    updatedAt,
  };
}

function terminalCommandResultMatches(currentTerminal, commandData, result) {
  const expected = commandData?.arguments?.restrictions;
  const reported = result?.terminal;
  if (!expected || !reported || result?.applied !== true || reported.configured !== true ||
      !/^[a-f0-9]{64}$/.test(String(currentTerminal?.installationId || ""))) {
    return false;
  }
  const same = (left, right) => String(left || "").trim() === String(right || "").trim();
  return same(result.packageName, currentTerminal?.packageName) &&
    same(reported.installationId, currentTerminal?.installationId) &&
    same(reported.stationId, currentTerminal?.stationId) &&
    same(reported.stationId, commandData?.stationId) &&
    same(reported.provisionId, currentTerminal?.provisionId) &&
    same(reported.provisionId, expected.provision_id) &&
    same(reported.moduleId, currentTerminal?.moduleId) &&
    same(reported.moduleId, expected.module_id) &&
    Number(reported.slotCount) === Number(expected.slot_count) &&
    same(String(reported.currency).toLowerCase(), String(expected.currency).toLowerCase()) &&
    same(String(reported.stripeMode).toLowerCase(), String(expected.stripe_mode).toLowerCase()) &&
    same(String(reported.stripeAccountCountry).toUpperCase(),
        String(expected.stripe_account_country).toUpperCase()) &&
    same(reported.readerType, expected.stripe_reader_type) &&
    (!expected.station_brand || same(reported.stationBrand, expected.station_brand)) &&
    same(reported.stripeLocationId, currentTerminal?.stripeLocationId) &&
    same(reported.stripeLocationId, expected.stripe_location_id) &&
    (!expected.hardware_vendor || same(reported.hardwareVendor, expected.hardware_vendor) ||
      (!reported.hardwareVendor && expected.hardware_vendor === "besiter" && expected.checkout_execution === "backend")) &&
    (!expected.checkout_execution || same(reported.checkoutExecution, expected.checkout_execution) ||
      (!reported.checkoutExecution && expected.checkout_execution === "backend")) &&
    (expected.checkout_execution !== "local" || (same(reported.serialPort, expected.serial_port) &&
      Number(reported.boardCount) === Number(expected.board_count) && Number(reported.slotsPerBoard) === Number(expected.slots_per_board)));
}

async function findKiosk(db, stationId) {
  const direct = await db.collection("kiosks").doc(stationId).get();
  if (direct.exists) return direct;

  for (const field of ["stationid", "stationId"]) {
    const snapshot = await db.collection("kiosks").where(field, "==", stationId).limit(1).get();
    if (!snapshot.empty) return snapshot.docs[0];
  }
  throw new HttpsError("not-found", `Kiosk ${stationId} was not found.`);
}

function timestampToMillis(value) {
  if (!value) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  return value;
}

function safeDeviceData(snapshot) {
  const data = snapshot.data() || {};
  const inventory = data.inventory && typeof data.inventory === "object" ? data.inventory : {};
  const deviceKind = normalizeDeviceKind(
      data.deviceKind || reportedDeviceKind(inventory),
      {allowLegacy: true},
  );
  const terminal = data.terminal && typeof data.terminal === "object" ? data.terminal : {};
  const stationId = String(data.stationId || "").trim().toUpperCase();
  return {
    id: snapshot.id,
    deviceId: String(data.deviceId || snapshot.id),
    stationId,
    assignmentState: stationId ? "assigned" : "unassigned",
    market: String(data.market || stationId.slice(0, 2) || "").trim().toUpperCase(),
    displayName: String(data.displayName || "").trim(),
    deviceKind,
    packageName: String(data.packageName || inventory.packageName || "").trim(),
    enrollmentState: String(data.enrollmentState || "pending"),
    enrollmentId: String(data.enrollmentId || ""),
    setup: data.setup || null,
    reportedPhoneNumber: String(data.reportedPhoneNumber || "").trim(),
    reportedPhoneNumberAt: timestampToMillis(data.reportedPhoneNumberAt),
    manualPhoneNumber: String(data.manualPhoneNumber || "").trim(),
    manualPhoneNumberUpdatedAt: timestampToMillis(data.manualPhoneNumberUpdatedAt),
    inventory,
    location: data.location && typeof data.location === "object" ? data.location : {},
    screen: data.screen && typeof data.screen === "object" ? data.screen : {},
    terminal: {
      enabled: terminal.enabled === true,
      state: String(terminal.state || (terminal.enabled ? "pending" : "disabled")),
      stationId: String(terminal.stationId || "").trim().toUpperCase(),
      provisionId: String(terminal.provisionId || ""),
      moduleId: String(terminal.moduleId || ""),
      stripeLocationId: String(terminal.stripeLocationId || ""),
      stripeAccountCountry: String(terminal.stripeAccountCountry || ""),
      stripeMode: String(terminal.stripeMode || ""),
      stripeReaderType: String(terminal.stripeReaderType || ""),
      packageName: String(terminal.packageName || ""),
      installationId: String(terminal.installationId || ""),
      lockdownEnabled: terminal.lockdownEnabled === true,
      lockdownState: String(terminal.lockdownState ||
        (terminal.lockdownEnabled ? "pending" : "unlocked")),
      message: String(terminal.message || ""),
      updatedAt: timestampToMillis(terminal.updatedAt),
    },
    assignmentTransition: data.pendingAssignment ? {
      state: "pending",
      fromStationId: String(data.pendingAssignment.fromStationId || "").trim().toUpperCase(),
      toStationId: String(data.pendingAssignment.toStationId || "").trim().toUpperCase(),
      startedAt: Number(data.pendingAssignment.createdAt || 0),
    } : null,
    assignmentError: data.assignmentError ? {
      stationId: String(data.assignmentError.stationId || "").trim().toUpperCase(),
      message: String(data.assignmentError.message || "Assignment could not be completed.").slice(0, 300),
      at: timestampToMillis(data.assignmentError.at),
    } : null,
    assignmentTransitionOutcome: data.assignmentTransitionOutcome ? {
      commandId: String(data.assignmentTransitionOutcome.commandId || ""),
      state: String(data.assignmentTransitionOutcome.state || ""),
      toStationId: String(data.assignmentTransitionOutcome.toStationId || "").trim().toUpperCase(),
    } : null,
    inventoryAt: timestampToMillis(data.inventoryAt),
    lastCommand: data.lastCommand && typeof data.lastCommand === "object" ? data.lastCommand : null,
    lastSeenAt: timestampToMillis(data.lastSeenAt),
    enrolledAt: timestampToMillis(data.enrolledAt),
    updatedAt: timestampToMillis(data.updatedAt),
  };
}

function safeCommandArguments(operation, arguments_) {
  const commandArguments = arguments_ && typeof arguments_ === "object" ? arguments_ : {};
  if (operation === "CONNECT_WIFI") {
    return {
      ssid: String(commandArguments.ssid || ""),
      security: String(commandArguments.security || ""),
    };
  }
  if (operation === "SET_APP_RESTRICTIONS") {
    return {
      packageName: String(commandArguments.packageName || ""),
      restrictions: commandArguments.restrictions || {},
    };
  }
  return commandArguments;
}

function safeCommandData(snapshot) {
  const data = snapshot.data() || {};
  return {
    id: snapshot.id,
    deviceId: String(data.deviceId || ""),
    stationId: String(data.stationId || "").trim().toUpperCase(),
    operation: String(data.operation || ""),
    arguments: safeCommandArguments(data.operation, data.arguments),
    status: String(data.status || "queued"),
    result: data.result && typeof data.result === "object" ? data.result : {},
    error: String(data.error || ""),
    issuedAt: Number(data.issuedAt || 0),
    expiresAt: Number(data.expiresAt || 0),
    createdAt: timestampToMillis(data.createdAt),
    updatedAt: timestampToMillis(data.updatedAt),
    deliveredAt: timestampToMillis(data.deliveredAt),
    completedAt: timestampToMillis(data.completedAt),
  };
}

async function accessibleStationIds(db, authState, {campaignOnly = false} = {}) {
  if (campaignOnly) {
    if (!hasCampaignManagerAccess(authState)) {
      throw new HttpsError("permission-denied", "Campaign Manager is not enabled for this account.");
    }
  } else {
    assertPhoneControlAccess(authState);
  }
  if (isPhoneControlAdmin(authState)) return null;

  const kioskSnapshot = await db.collection("kiosks").get();
  return new Set(kioskSnapshot.docs
      .filter((snapshot) => campaignOnly ?
        canAccessCampaignKiosk(authState, snapshot.data() || {}) :
        canAccessKiosk(authState, snapshot.data() || {}))
      .map((snapshot) => String(
          snapshot.data()?.stationid || snapshot.data()?.stationId || snapshot.id,
      ).trim().toUpperCase())
      .filter(Boolean));
}

async function assertDeviceAccess(db, authState, deviceId) {
  assertPhoneControlAccess(authState);
  const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) throw new HttpsError("not-found", "Managed phone was not found.");
  if (isPhoneControlAdmin(authState)) return deviceSnapshot;

  const stationId = String(deviceSnapshot.data()?.stationId || "").trim().toUpperCase();
  if (!stationId) throw new HttpsError("permission-denied", "This phone is not in your kiosk scope.");
  const kioskSnapshot = await findKiosk(db, stationId);
  if (!canAccessKiosk(authState, kioskSnapshot.data() || {})) {
    throw new HttpsError("permission-denied", "This phone is not in your kiosk scope.");
  }
  return deviceSnapshot;
}

async function listDevices(data, authState, dependencies) {
  const {db} = dependencies;
  const requestedKind = String(data?.deviceKind || "").trim();
  const campaignOnly = requestedKind === "integrated_kiosk" &&
    !hasPhoneControlAccess(authState) && hasCampaignManagerAccess(authState);
  if (!hasPhoneControlAccess(authState) && !campaignOnly) {
    throw new HttpsError("permission-denied", "Phone Control is not enabled for this account.");
  }
  const stationIds = await accessibleStationIds(db, authState, {campaignOnly});
  const snapshot = await db.collection(DEVICES_COLLECTION).get();
  const devices = snapshot.docs
      .map(safeDeviceData)
      .filter((device) => stationIds === null || stationIds.has(device.stationId))
      .filter((device) => !requestedKind || device.deviceKind === requestedKind)
      .sort((left, right) => left.stationId.localeCompare(right.stationId));
  return {ok: true, devices};
}

async function setManualPhoneNumber(data, authState, dependencies) {
  if (!isPhoneControlAdmin(authState)) {
    throw new HttpsError(
        "permission-denied",
        "Only Chargerent administrators can edit a phone number.",
    );
  }
  const {db, admin} = dependencies;
  const deviceId = normalizeDeviceId(data?.deviceId);
  const phoneNumber = normalizePhoneNumber(data?.phoneNumber, {allowEmpty: true});
  const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists) {
    throw new HttpsError("not-found", "Managed phone was not found.");
  }
  const existingDevice = deviceSnapshot.data() || {};
  const agentPhoneNumber = normalizeReportedPhoneNumber(
      existingDevice.inventory?.phoneNumber || existingDevice.reportedPhoneNumber,
  );
  if (phoneNumber && agentPhoneNumber) {
    throw new HttpsError(
        "failed-precondition",
        "This phone is already reporting its number through Agent.",
    );
  }

  await deviceRef.update({
    manualPhoneNumber: phoneNumber,
    manualPhoneNumberUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    manualPhoneNumberUpdatedBy: String(authState.uid || authState.profile?.username || "admin")
        .trim().slice(0, 160),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return {
    ok: true,
    deviceId,
    phoneNumber,
    message: phoneNumber ? "Phone number saved." : "Manual phone number removed.",
  };
}

async function listCommands(data, authState, dependencies) {
  const {db} = dependencies;
  const deviceId = normalizeDeviceId(data?.deviceId);
  await assertDeviceAccess(db, authState, deviceId);
  const snapshot = await db.collection(COMMANDS_COLLECTION)
      .where("deviceId", "==", deviceId)
      .limit(250)
      .get();
  const commands = snapshot.docs
      .map(safeCommandData)
      .sort((left, right) => (
        Number(right.updatedAt || right.createdAt || right.issuedAt || 0) -
        Number(left.updatedAt || left.createdAt || left.issuedAt || 0)
      ))
      .slice(0, 10);
  return {ok: true, commands};
}

async function getScreen(data, authState, dependencies) {
  const {db} = dependencies;
  const deviceId = normalizeDeviceId(data?.deviceId);
  const deviceSnapshot = await assertDeviceAccess(db, authState, deviceId);
  const screen = deviceSnapshot.data()?.screen;
  return {
    ok: true,
    deviceId,
    screen: screen && typeof screen === "object" ? screen : {},
  };
}

function createTurnIceConfiguration(subject, sharedSecret, nowMs = Date.now(), nonce = "") {
  const secret = String(sharedSecret || "").trim();
  if (!secret || Buffer.byteLength(secret, "utf8") > 1024) {
    throw new HttpsError(
        "failed-precondition",
        "Secure live-screen relay is not configured.",
    );
  }
  const safeSubject = String(subject || "controller")
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .slice(0, 80) || "controller";
  const credentialNonce = String(nonce || crypto.randomBytes(8).toString("hex"))
      .replace(/[^A-Za-z0-9._-]/g, "")
      .slice(0, 32);
  const expiresAtSeconds = Math.floor(Number(nowMs) / 1000) +
    TURN_CREDENTIAL_TTL_SECONDS;
  const username = `${expiresAtSeconds}:${safeSubject}:${credentialNonce}`;
  const credential = crypto.createHmac("sha1", secret)
      .update(username, "utf8")
      .digest("base64");

  return {
    expiresAt: expiresAtSeconds * 1000,
    iceServers: [
      {urls: PHONE_WEBRTC_STUN_URLS},
      {
        urls: PHONE_WEBRTC_TURN_URLS,
        username,
        credential,
      },
    ],
  };
}

async function getIceServers(data, authState, dependencies) {
  const {db, sharedSecret} = dependencies;
  const deviceId = normalizeDeviceId(data?.deviceId);
  await assertDeviceAccess(db, authState, deviceId);
  return {
    ok: true,
    deviceId,
    ...createTurnIceConfiguration(authState?.uid, sharedSecret),
  };
}

async function createEnrollment(data, authState, dependencies) {
  const {db, admin, privateKeyPem} = dependencies;
  const requestedStationId = String(data?.stationId || "").trim();
  const stationId = requestedStationId ? normalizeStationId(requestedStationId) : "";
  const market = normalizePhoneMarket(data?.market || stationId.slice(0, 2));
  const deviceKind = normalizeDeviceKind(data?.deviceKind, {allowLegacy: true});
  const setup = normalizeAppSetup(data?.setup);
  if (setup && deviceKind !== DEVICE_KIND_KIOSK) {
    invalidArgument("Guided kiosk setup requires the integrated kiosk app.");
  }
  let setupProvisionId = "";
  if (stationId) {
    const kiosk = await findKiosk(db, stationId);
    assertAppSetupMatchesKiosk(setup, kiosk.data() || {}, stationId);
    if (setup) {
      if (stationId.slice(0, 2) !== market) invalidArgument("Choose a station in the selected market.");
      setupProvisionId = kiosk.id;
    }

    const assignmentRef = db.collection(ASSIGNMENTS_COLLECTION).doc(stationId);
    const assignment = await assignmentRef.get();
    if (assignment.exists && (assignment.data()?.deviceId || assignment.data()?.pendingDeviceId)) {
      throw new HttpsError(
          "already-exists",
          `${stationId} already has a managed Android device. Unassign it before enrolling another.`,
      );
    }
  }

  const code = createEnrollmentCode();
  const normalizedCode = code.replace(/-/g, "");
  const now = Date.now();
  const expiresAt = now + ENROLLMENT_TTL_MS;
  await db.collection(ENROLLMENTS_COLLECTION).doc(enrollmentHash(normalizedCode)).set({
    purpose: stationId ? "kiosk_assignment" : "staging",
    stationId: stationId || null,
    market,
    deviceKind,
    ...(setup ? {setup, setupProvisionId} : {}),
    codeLength: normalizedCode.length,
    state: "pending",
    expiresAt,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    createdBy: authState.uid,
  });

  return {
    ok: true,
    stationId,
    assignmentState: stationId ? "assigned" : "unassigned",
    market,
    deviceKind,
    enrollmentCode: code,
    enrollmentId: enrollmentHash(normalizedCode),
    expiresAt,
    controllerPublicKey: controllerPublicKeyBase64(privateKeyPem),
    message: stationId ?
      `Enrollment code created for ${stationId}. It expires in 15 minutes.` :
      `Enrollment code created for ${market} ${deviceKind === DEVICE_KIND_KIOSK ? "kiosk" : "phone"} inventory. It expires in 15 minutes.`,
  };
}

// Billing ownership is backend authority. Keep it across replacement and moves;
// it is deliberately absent from the Android restrictions payload.
function billingOwnershipForAssignment(stationId, device, previousInstallation) {
  return stationId === "FR8012" || device?.billingOwner === "amazon_v2" ||
    device?.terminal?.billingOwner === "amazon_v2" ||
    previousInstallation?.billingOwner === "amazon_v2" ?
    {billingOwner: "amazon_v2"} : {};
}

async function assignDevice(data, authState, dependencies) {
  const {db, admin, privateKeyPem, getStripeClient} = dependencies;
  const deviceId = normalizeDeviceId(data?.deviceId);
  const stationId = normalizeStationId(data?.stationId);
  if (typeof data?.terminalEnabled !== "boolean") {
    invalidArgument("Choose whether this phone will run the payment terminal.");
  }
  const terminalEnabled = data.terminalEnabled;
  const kioskSnapshot = await findKiosk(db, stationId);
  const kioskData = kioskSnapshot.data() || {};
  const setup = normalizeAppSetup(data?.setup);
  assertAppSetupMatchesKiosk(setup, kioskData, stationId);
  if (setup && (terminalEnabled !== !["none", "nayax"].includes(setup.paymentTerminal) ||
      (terminalEnabled && data?.stripeMode !== setup.stripeMode))) {
    invalidArgument("Payment settings must match the guided setup selection.");
  }
  if (setup?.paymentTerminal === "nayax") {
    throw new HttpsError("failed-precondition", "Nayax provisioning is not integrated yet. Payment setup remains pending.");
  }
  const stripeMode = String(
      data?.stripeMode || kioskData?.paymentTerminal?.stripeMode ||
      dependencies.stripeMode || TERMINAL_STRIPE_MODE,
  ).trim().toLowerCase();

  const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
  const targetRef = db.collection(ASSIGNMENTS_COLLECTION).doc(stationId);
  const initialDeviceSnapshot = await deviceRef.get();
  if (!initialDeviceSnapshot.exists) {
    throw new HttpsError("not-found", "Managed phone was not found.");
  }
  const initialDevice = initialDeviceSnapshot.data() || {};
  const supportsStationBrand = initialDevice.inventory?.stripeTerminal?.supportsStationBrand === true;
  let stationBrand;
  try { stationBrand = normalizeStationBrand(kioskData.stationBrand); }
  catch (error) { throw new HttpsError("failed-precondition", error.message); }
  if (!supportsStationBrand && stationBrand !== "chargerent") {
    throw new HttpsError("failed-precondition", "Update the integrated kiosk app before assigning another station brand.");
  }
  const deviceKind = normalizeDeviceKind(
      initialDevice.deviceKind || reportedDeviceKind(initialDevice.inventory),
      {allowLegacy: true},
  );
  const previousStationId = String(initialDevice.stationId || "").trim().toUpperCase();
  const currentTerminal = initialDevice.terminal && typeof initialDevice.terminal === "object" ?
    initialDevice.terminal : {};
  const previousInstallationId = String(currentTerminal.installationId || "").trim();
  const localTerminalEnabled = confirmedLocalTerminal(initialDevice, deviceKind, stationId);
  const localTerminalDisabled = confirmedLocalTerminalDisabled(initialDevice, deviceKind, stationId);
  const phoneOnly = !terminalEnabled && !setup && data?.forceReprovision !== true &&
    reportsNoPaymentApp(initialDevice);
  const requiresTerminalCommand = terminalEnabled || currentTerminal.enabled !== false ||
    previousStationId !== stationId || !localTerminalDisabled || data?.forceReprovision === true ||
    (supportsStationBrand && initialDevice.inventory?.stripeTerminal?.stationBrand !== stationBrand);
  if (initialDevice.inventory?.media?.checkoutBusy === true) {
    throw new HttpsError("failed-precondition", "Finish the current checkout before changing kiosk assignment.");
  }
  const pendingAssignment = initialDevice.pendingAssignment;
  if (pendingAssignment && typeof pendingAssignment === "object") {
    if (pendingAssignment.toStationId === stationId &&
        pendingAssignment.terminalEnabled === terminalEnabled &&
        (!setup || !terminalEnabled || pendingAssignment.terminal?.stripeReaderType === setup.paymentTerminal) &&
        (!terminalEnabled || pendingAssignment.stripeMode === stripeMode)) {
      return {
        ok: true, pending: true, stationId, deviceId, terminalEnabled,
        message: `Assignment to ${stationId} is waiting for device confirmation.`,
      };
    }
    throw new HttpsError("failed-precondition", "Wait for the current kiosk assignment to finish.");
  }
  if (initialDevice.assignmentTransitionOutcome?.commandId) {
    throw new HttpsError("failed-precondition",
        "Wait for the Android kiosk to finish the previous assignment before saving another.");
  }
  const currentInstallation = previousInstallationId ?
    await db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(previousInstallationId).get() : null;
  if (currentTerminal.enabled === true &&
      !previousTerminalReady(initialDevice, deviceKind, currentInstallation)) {
    throw new HttpsError("failed-precondition",
        "The current payment installation is not confirmed on this Android kiosk. Repair it before changing assignment.");
  }
  const installationReady = currentInstallation?.exists &&
    currentInstallation.data()?.active === true &&
    currentInstallation.data()?.confirmationState === "confirmed" &&
    currentInstallation.data()?.deviceId === deviceId &&
    currentInstallation.data()?.stationId === stationId;
  const currentAssignment = previousStationId === stationId ? await targetRef.get() : null;
  const assignmentReady = currentAssignment?.exists &&
    currentAssignment.data()?.deviceId === deviceId &&
    currentAssignment.data()?.stationId === stationId &&
    !currentAssignment.data()?.pendingDeviceId;
  if (previousStationId === stationId &&
      assignmentReady &&
      currentTerminal.enabled === terminalEnabled &&
      (!setup || !terminalEnabled || currentTerminal.stripeReaderType === setup.paymentTerminal) &&
      (!supportsStationBrand || initialDevice.inventory?.stripeTerminal?.stationBrand === stationBrand) &&
      (terminalEnabled ? (currentTerminal.state === "ready" &&
        currentTerminal.stripeMode === stripeMode && installationReady && localTerminalEnabled) :
        (localTerminalDisabled || phoneOnly)) &&
      data?.forceReprovision !== true) {
    return {
      ok: true, unchanged: true, stationId, deviceId, terminalEnabled,
      terminalState: currentTerminal.state || "disabled",
      message: `${stationId} is already assigned with these payment settings.`,
    };
  }
  if (!phoneOnly && currentTerminal.enabled !== true &&
      !confirmedLocalTerminalDisabled(initialDevice, deviceKind, previousStationId)) {
    throw new HttpsError("failed-precondition",
        "The Android kiosk payment state does not match the disabled assignment. Repair it before changing assignment.");
  }

  let terminalConfig = null;
  let installationId = "";
  let command = null;
  if (terminalEnabled) {
    const installedAgentVersionCode = Number(initialDevice.inventory?.agentVersionCode || 0);
    if (deviceKind === DEVICE_KIND_PHONE && installedAgentVersionCode < TERMINAL_AGENT_MIN_VERSION_CODE) {
      throw new HttpsError(
          "failed-precondition",
          "Update this phone to Chargerent Agent 1.2.14 before enabling the payment terminal.",
      );
    }
    if (stripeMode === "live" && deviceKind !== DEVICE_KIND_KIOSK) {
      throw new HttpsError(
          "failed-precondition",
          "Live payments require the integrated Chargerent kiosk app.",
      );
    }
    terminalConfig = await provisionTerminalConfigForKiosk(stationId, kioskSnapshot, {
      getStripeClient,
      stripeMode,
      ...(setup ? {readerType: setup.paymentTerminal} : {}),
      packageName: terminalPackageForDevice(
          initialDevice,
          stripeMode,
          dependencies.packageName,
      ),
    });
    if (terminalConfig.checkoutExecution === "local" &&
        (deviceKind !== DEVICE_KIND_KIOSK || installedAgentVersionCode < 52)) {
      throw new HttpsError("failed-precondition", "Update the integrated kiosk app before enabling local serial checkout.");
    }
    const encryptionPublicKey = initialDevice.inventory?.commandEncryptionPublicKey;
    const installationToken = crypto.randomBytes(32).toString("base64url");
    installationId = crypto.createHash("sha256").update(installationToken).digest("hex");
    const commandArguments = terminalCommandArguments(
        terminalConfig,
        encryptCommandSecret({installationToken}, encryptionPublicKey),
        {supportsStationBrand},
    );
    const issuedAt = Date.now();
    command = {
      id: `terminal-${deviceId}-${issuedAt}-${crypto.randomBytes(4).toString("hex")}`,
      deviceId,
      operation: "SET_APP_RESTRICTIONS",
      arguments: commandArguments,
      issuedAt,
      expiresAt: issuedAt + ASSIGNMENT_COMMAND_TTL_MS,
    };
    command.signature = signCommand(command, privateKeyPem);
  } else if (!phoneOnly && requiresTerminalCommand) {
    const issuedAt = Date.now();
    command = {
      id: `terminal-${deviceId}-${issuedAt}-${crypto.randomBytes(4).toString("hex")}`,
      deviceId,
      operation: "SET_APP_RESTRICTIONS",
      arguments: {
        packageName: String(currentTerminal.packageName ||
          terminalPackageForDevice(initialDevice, stripeMode, dependencies.packageName)),
        restrictions: {terminal_enabled: false, ...(supportsStationBrand ? {station_brand: stationBrand} : {})},
      },
      issuedAt,
      expiresAt: issuedAt + ASSIGNMENT_COMMAND_TTL_MS,
    };
    command.signature = signCommand(command, privateKeyPem);
  }

  const previousRef = previousStationId && previousStationId !== stationId ?
    db.collection(ASSIGNMENTS_COLLECTION).doc(previousStationId) : null;
  const kioskRef = kioskSnapshot.ref;
  const previousInstallationRef = previousInstallationId ?
    db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(previousInstallationId) : null;
  const reservationQuery = previousInstallationId ?
    db.collection("kioskTerminalReservations")
        .where("installationId", "==", previousInstallationId) : null;
  const installationRef = installationId ?
    db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(installationId) : null;
  const commandRef = command ? db.collection(COMMANDS_COLLECTION).doc(command.id) : null;
  const initialActiveCommandId = String(initialDevice.activeCommandId || "").trim();
  const activeCommandRef = initialActiveCommandId ?
    db.collection(COMMANDS_COLLECTION).doc(initialActiveCommandId) : null;

  await db.runTransaction(async (transaction) => {
    const reads = await Promise.all([
      transaction.get(deviceRef),
      transaction.get(targetRef),
      transaction.get(kioskRef),
      previousRef ? transaction.get(previousRef) : Promise.resolve(null),
      previousInstallationRef ? transaction.get(previousInstallationRef) : Promise.resolve(null),
      activeCommandRef ? transaction.get(activeCommandRef) : Promise.resolve(null),
      reservationQuery ? transaction.get(reservationQuery) : Promise.resolve(null),
    ]);
    const [
      deviceSnapshot,
      targetSnapshot,
      transactionKioskSnapshot,
      previousSnapshot,
      previousInstallationSnapshot,
      activeCommandSnapshot,
      reservationsSnapshot,
    ] = reads;
    if (!deviceSnapshot.exists) {
      throw new HttpsError("not-found", "Managed phone was not found.");
    }
    if (!transactionKioskSnapshot.exists) {
      throw new HttpsError("not-found", `Kiosk ${stationId} was not found.`);
    }
    assertAppSetupMatchesKiosk(setup, transactionKioskSnapshot.data() || {}, stationId);
    if (terminalEnabled) {
      const currentConfig = terminalConfigForKiosk(stationId, {
        id: transactionKioskSnapshot.id,
        data: () => transactionKioskSnapshot.data() || {},
      }, {
        stripeMode: terminalConfig.stripeMode,
        ...(setup ? {readerType: setup.paymentTerminal} : {}),
        packageName: terminalConfig.packageName,
      });
      if (currentConfig.moduleId !== terminalConfig.moduleId ||
          currentConfig.stripeAccountCountry !== terminalConfig.stripeAccountCountry ||
          currentConfig.stripeLocationAddressHash !== terminalConfig.stripeLocationAddressHash ||
          currentConfig.amountCents !== terminalConfig.amountCents ||
          currentConfig.currency !== terminalConfig.currency) {
        throw new HttpsError(
            "aborted",
            "The kiosk configuration changed while the terminal was being assigned. Try again.",
        );
      }
    }
    const transactionDevice = deviceSnapshot.data() || {};
    const previousAssignment = previousSnapshot?.data();
    if (phoneOnly && (!reportsNoPaymentApp(transactionDevice) ||
        previousAssignment?.terminalEnabled === true || previousAssignment?.terminal?.enabled === true ||
        previousAssignment?.terminal?.installationId)) {
      throw new HttpsError("aborted", "The phone's payment status changed or conflicts with its assignment. Refresh before trying again.");
    }
    if (transactionDevice.terminal?.enabled === true &&
        !previousTerminalReady(transactionDevice, deviceKind, previousInstallationSnapshot)) {
      throw new HttpsError("failed-precondition",
          "The current payment installation is not confirmed on this Android kiosk. Repair it before changing assignment.");
    }
    if (!phoneOnly && transactionDevice.terminal?.enabled !== true &&
        !confirmedLocalTerminalDisabled(transactionDevice, deviceKind, previousStationId)) {
      throw new HttpsError("failed-precondition",
          "The Android kiosk payment state does not match the disabled assignment. Repair it before changing assignment.");
    }
    if (transactionDevice.inventory?.media?.checkoutBusy === true ||
        reservationsSnapshot?.docs?.some((reservation) => {
          const expiresAt = timestampToMillis(reservation.data()?.expiresAt);
          return expiresAt && new Date(expiresAt).getTime() > Date.now();
        })) {
      throw new HttpsError("failed-precondition", "Finish the current checkout before changing kiosk assignment.");
    }
    if (String(transactionDevice.stationId || "").trim().toUpperCase() !== previousStationId ||
        String(transactionDevice.terminal?.installationId || "").trim() !== previousInstallationId ||
        String(transactionDevice.activeCommandId || "").trim() !== initialActiveCommandId) {
      throw new HttpsError("aborted", "The phone changed while it was being assigned. Try again.");
    }
    const existingDeviceId = String(targetSnapshot.data()?.deviceId || "");
    if (existingDeviceId && existingDeviceId !== deviceId) {
      throw new HttpsError("already-exists", `${stationId} already has another managed phone.`);
    }
    if (existingDeviceId && previousStationId !== stationId) {
      throw new HttpsError("failed-precondition",
          `${stationId} has an existing assignment record; resolve it before moving this phone.`);
    }
    if (targetSnapshot.data()?.pendingDeviceId) {
      throw new HttpsError("failed-precondition", `${stationId} has an assignment in progress.`);
    }
    if (transactionDevice.pendingAssignment) {
      throw new HttpsError("aborted", "The phone assignment changed. Try again.");
    }
    if (transactionDevice.assignmentTransitionOutcome?.commandId) {
      throw new HttpsError("failed-precondition",
          "Wait for the Android kiosk to finish the previous assignment before saving another.");
    }
    if ((command || phoneOnly) && activeCommandSnapshot &&
        ["queued", "delivered", "running"].includes(activeCommandSnapshot.data()?.status)) {
      throw new HttpsError(
          "failed-precondition",
          "Wait for the current phone command to finish before changing terminal assignment.",
      );
    }
    const billingOwnership = terminalEnabled && terminalConfig.checkoutExecution === "local" ? {
      billingOwner: "local_station_v1", checkoutExecution: "local", hardwareVendor: terminalConfig.hardwareVendor,
    } : billingOwnershipForAssignment(stationId, transactionDevice, previousInstallationSnapshot?.data());
    const terminalState = terminalEnabled ? {
      ...billingOwnership,
      enabled: true,
      state: "provisioning",
      stationId,
      provisionId: terminalConfig.provisionId,
      stationBrand,
      moduleId: terminalConfig.moduleId,
      stripeLocationId: terminalConfig.stripeLocationId,
      stripeAccountCountry: terminalConfig.stripeAccountCountry,
      stripeMode: terminalConfig.stripeMode,
      stripeReaderType: terminalConfig.stripeReaderType,
      packageName: terminalConfig.packageName,
      lockdownEnabled: deviceKind !== DEVICE_KIND_KIOSK,
      lockdownState: deviceKind === DEVICE_KIND_KIOSK ? "not_required" : "provisioning",
      installationId,
      commandId: command.id,
      message: "Terminal configuration queued for the phone.",
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    } : {
      ...billingOwnership,
      enabled: false,
      state: "disabled",
      stationId,
      stationBrand,
      packageName: String(currentTerminal.packageName ||
        terminalPackageForDevice(initialDevice, stripeMode, dependencies.packageName)),
      lockdownEnabled: false,
      lockdownState: command ? "unlocking" : "unlocked",
      commandId: command?.id || "",
      message: command ? "Terminal removal queued for the phone." : "Terminal is disabled.",
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    // Payment settings are confirmed asynchronously by the Android device. Keep
    // the old station and its working installation authoritative until that ACK.
    if (command) {
      if (previousStationId !== stationId) {
        transaction.set(targetRef, {
          stationId,
          pendingDeviceId: deviceId,
          pendingCommandId: command.id,
          pendingAt: admin.firestore.FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      transaction.set(deviceRef, {
        ...billingOwnership,
        pendingAssignment: {
          fromStationId: previousStationId,
          toStationId: stationId,
          commandId: command.id,
          installationId,
          previousInstallationId,
          previousTerminalEnabled: currentTerminal.enabled === true,
          terminalEnabled,
          stripeMode,
          terminal: terminalState,
          createdAt: Date.now(),
          expiresAt: command.expiresAt,
          heartbeatAt: 0,
        },
        assignmentError: admin.firestore.FieldValue.delete(),
        assignmentTransitionOutcome: admin.firestore.FieldValue.delete(),
        activeCommandId: command.id,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      if (installationRef) {
        transaction.create(installationRef, {
          ...billingOwnership,
          active: false,
          confirmationState: "pending",
          deviceId,
          stationId,
          provisionId: terminalConfig.provisionId,
          moduleId: terminalConfig.moduleId,
          slotNumbers: terminalConfig.slotNumbers,
          stripeMode: terminalConfig.stripeMode,
          stripeAccountCountry: terminalConfig.stripeAccountCountry,
          stripeReaderType: terminalConfig.stripeReaderType,
          stripeLocationId: terminalConfig.stripeLocationId,
          amountCents: terminalConfig.amountCents,
          currency: terminalConfig.currency,
          pricingSource: "kiosk",
          pricingPlan: terminalConfig.pricingPlan,
          gatewayOption: terminalConfig.gatewayOption,
          packageName: terminalConfig.packageName,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      transaction.create(commandRef, {
        ...command,
        stationId,
        status: "queued",
        confirmed: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: authState.uid,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return;
    }

    if (previousRef && previousSnapshot.data()?.deviceId === deviceId) transaction.delete(previousRef);
    if (previousInstallationRef && previousInstallationSnapshot?.exists) {
      transaction.set(previousInstallationRef, {
        active: false,
        revokedAt: admin.firestore.FieldValue.serverTimestamp(),
        revokedReason: "phone-terminal-reassigned",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
    }

    transaction.set(targetRef, {
      stationId,
      deviceId,
      terminalEnabled,
      terminal: terminalState,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: authState.uid,
    });
    transaction.update(deviceRef, {
      ...billingOwnership,
      stationId,
      assignmentState: "assigned",
      market: normalizePhoneMarket(stationId.slice(0, 2)),
      terminal: terminalState,
      assignmentError: admin.firestore.FieldValue.delete(),
      activeCommandId: command?.id || transactionDevice.activeCommandId || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: authState.uid,
    });
    if (terminalEnabled) {
      const transactionKiosk = transactionKioskSnapshot.data() || {};
      const paymentTerminal = transactionKiosk.paymentTerminal &&
        typeof transactionKiosk.paymentTerminal === "object" ?
        transactionKiosk.paymentTerminal : {};
      const stripeLocations = paymentTerminal.stripeLocations &&
        typeof paymentTerminal.stripeLocations === "object" ?
        paymentTerminal.stripeLocations : {};
      transaction.set(kioskRef, {
        paymentTerminal: {
          ...paymentTerminal,
          accountCountry: terminalConfig.stripeAccountCountry,
          stripeMode: terminalConfig.stripeMode,
          readerType: terminalConfig.stripeReaderType,
          stripeLocations: {
            ...stripeLocations,
            [terminalConfig.stripeLocationCacheKey]: {
              ...terminalConfig.stripeLocationRecord,
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
          },
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
      }, {merge: true});
    }
    if (installationRef) {
      transaction.create(installationRef, {
        ...billingOwnership,
        active: true,
        confirmationState: "pending",
        deviceId,
        stationId,
        provisionId: terminalConfig.provisionId,
        moduleId: terminalConfig.moduleId,
        slotNumbers: terminalConfig.slotNumbers,
        stripeMode: terminalConfig.stripeMode,
        stripeAccountCountry: terminalConfig.stripeAccountCountry,
        stripeReaderType: terminalConfig.stripeReaderType,
        stripeLocationId: terminalConfig.stripeLocationId,
        amountCents: terminalConfig.amountCents,
        currency: terminalConfig.currency,
        pricingSource: "kiosk",
        pricingPlan: terminalConfig.pricingPlan,
        gatewayOption: terminalConfig.gatewayOption,
        packageName: terminalConfig.packageName,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    if (commandRef) {
      transaction.create(commandRef, {
        ...command,
        stationId,
        status: "queued",
        confirmed: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: authState.uid,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  });

  return {
    ok: true,
    stationId,
    deviceId,
    terminalEnabled,
    pending: Boolean(command),
    terminalState: command ? "provisioning" : "disabled",
    message: command ?
      `Assignment to ${stationId} is pending device confirmation; the prior assignment remains active.` :
      `Phone assigned to ${stationId}; payment terminal is disabled.`,
  };
}

async function assignEnrolledDeviceToKiosk(data, authState, dependencies) {
  const {db, admin} = dependencies;
  const deviceId = normalizeDeviceId(authState?.deviceId);
  const stationId = normalizeStationId(data?.stationId);
  const targetMarket = normalizePhoneMarket(stationId.slice(0, 2));
  const deviceRef = authState?.deviceRef || db.collection(DEVICES_COLLECTION).doc(deviceId);
  const targetRef = db.collection(ASSIGNMENTS_COLLECTION).doc(stationId);
  const kioskSnapshot = await findKiosk(db, stationId);
  const kioskRef = kioskSnapshot.ref;

  await db.runTransaction(async (transaction) => {
    const [deviceSnapshot, targetSnapshot, transactionKioskSnapshot] = await Promise.all([
      transaction.get(deviceRef),
      transaction.get(targetRef),
      transaction.get(kioskRef),
    ]);
    if (!deviceSnapshot.exists || deviceSnapshot.data()?.enrollmentState !== "enrolled") {
      throw new HttpsError("unauthenticated", "Phone is not enrolled.");
    }
    if (!transactionKioskSnapshot.exists) {
      throw new HttpsError("not-found", `Kiosk ${stationId} was not found.`);
    }

    const device = deviceSnapshot.data() || {};
    const currentStationId = String(device.stationId || "").trim().toUpperCase();
    if (currentStationId && currentStationId !== stationId) {
      throw new HttpsError(
          "failed-precondition",
          `This phone is already assigned to ${currentStationId}. Use Mobile Device Management to move it.`,
      );
    }

    const existingDeviceId = String(targetSnapshot.data()?.deviceId || "").trim();
    if (existingDeviceId && existingDeviceId !== deviceId) {
      throw new HttpsError("already-exists", `${stationId} already has another managed phone.`);
    }
    if (targetSnapshot.data()?.pendingDeviceId) {
      throw new HttpsError("failed-precondition", `${stationId} has an assignment in progress.`);
    }

    const terminal = device.terminal && typeof device.terminal === "object" ?
      device.terminal : {};
    if (terminal.enabled === true) {
      throw new HttpsError(
          "failed-precondition",
          "Use Mobile Device Management to change a payment-terminal phone assignment.",
      );
    }

    transaction.set(targetRef, {
      stationId,
      deviceId,
      terminalEnabled: false,
      source: "agent-self-assignment",
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: `phone-agent:${deviceId}`,
    }, {merge: true});
    transaction.set(deviceRef, {
      stationId,
      assignmentState: "assigned",
      market: targetMarket,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: `phone-agent:${deviceId}`,
    }, {merge: true});
  });

  return {
    ok: true,
    deviceId,
    stationId,
    assignmentState: "assigned",
    market: targetMarket,
    message: `Phone assigned to ${stationId}.`,
  };
}

async function assignDeviceFromAgent(data, req, dependencies) {
  const authState = await authenticateDeviceRequest(req, dependencies);
  return assignEnrolledDeviceToKiosk(data, authState, dependencies);
}

async function listAvailableKiosksForAgent(data, req, dependencies) {
  const {db} = dependencies;
  const authState = await authenticateDeviceRequest(req, dependencies);
  const market = normalizePhoneMarket(data?.market);
  const currentStationId = String(authState.device?.stationId || "").trim().toUpperCase();
  if (currentStationId) {
    throw new HttpsError(
        "failed-precondition",
        `This phone is already assigned to ${currentStationId}.`,
    );
  }

  const [kioskSnapshot, assignmentSnapshot, deviceSnapshot] = await Promise.all([
    db.collection("kiosks").select("stationid", "stationId").get(),
    db.collection(ASSIGNMENTS_COLLECTION).select("stationId", "deviceId").get(),
    db.collection(DEVICES_COLLECTION).select("stationId", "deviceId").get(),
  ]);
  const kiosks = availableKioskIdsForMarket(
      kioskSnapshot.docs,
      [...assignmentSnapshot.docs, ...deviceSnapshot.docs],
      market,
      authState.deviceId,
  );
  return {ok: true, market, kiosks};
}

async function sendCommand(data, authState, dependencies) {
  const {db, admin, privateKeyPem, expectedIntegratedStation, expectedStationProvisionId} = dependencies;
  const kioskMediaOperation = ["MEDIA_RELOAD", "MEDIA_SET_VOLUME", "MEDIA_CAPTURE_KIOSK"]
      .includes(String(data?.operation || "").trim().toUpperCase());
  if (expectedIntegratedStation ? !kioskMediaOperation : kioskMediaOperation) {
    throw new HttpsError("permission-denied", "Send this operation from the kiosk dashboard.");
  }
  if (!expectedIntegratedStation) assertPhoneControlAccess(authState);
  const deviceId = normalizeDeviceId(data?.deviceId);
  const requestId = normalizeRequestId(data?.requestId);
  const operation = normalizeOperation(data?.operation);
  const confirmed = data?.confirmed === true;
  if ([
    "CONNECT_WIFI",
    "SET_TERMINAL_LOCKDOWN",
    "LAUNCH_PAYMENT_APP",
    "INSTALL_SYSTEM_UPDATE",
    "SET_UPDATE_POLICY",
  ].includes(operation) &&
      !isPhoneControlAdmin(authState)) {
    throw new HttpsError(
        "permission-denied",
        operation === "CONNECT_WIFI" ?
          "Only Chargerent administrators can join a phone to Wi-Fi." :
          ["INSTALL_SYSTEM_UPDATE", "SET_UPDATE_POLICY"].includes(operation) ?
            "Only Chargerent administrators can control Android updates." :
            "Only Chargerent administrators can control the payment app.",
    );
  }
  if (HIGH_IMPACT_OPERATIONS.has(operation) && !confirmed) {
    throw new HttpsError("failed-precondition", `${operation} requires explicit confirmation.`);
  }

  const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
  const authorizedDeviceSnapshot = expectedIntegratedStation ?
    await deviceRef.get() : await assertDeviceAccess(db, authState, deviceId);
  const maxArgumentBytes = operation === "START_WEBRTC_SCREEN" ? 128 * 1024 : 16 * 1024;
  let commandArguments;
  if (expectedIntegratedStation) {
    const device = authorizedDeviceSnapshot.data();
    const capability = device?.inventory?.capabilities?.[operation];
    if (device?.stationId !== expectedIntegratedStation || device.deviceKind !== DEVICE_KIND_KIOSK) {
      throw new HttpsError("failed-precondition", "The Android screen assignment changed.");
    }
    if (capability?.supported !== true) {
      throw new HttpsError("failed-precondition",
          capability?.reason || "Update the kiosk app to use this command.");
    }
    commandArguments = {expectedStationId: expectedIntegratedStation, expectedProvisionId: expectedStationProvisionId};
    if (operation === "MEDIA_SET_VOLUME") commandArguments.volume = data.arguments.volume;
  } else if (operation === "INSTALL_APP_UPDATE") {
    commandArguments = normalizeAppUpdateArguments(
        data?.arguments,
        authorizedDeviceSnapshot.data(),
    );
  } else if (operation === "INSTALL_SYSTEM_UPDATE") {
    commandArguments = normalizeSystemUpdateArguments(data?.arguments);
  } else if (operation === "SET_UPDATE_POLICY") {
    commandArguments = normalizeUpdatePolicyArguments(data?.arguments);
  } else if (operation === "INSTALL_PAYMENT_APP") {
    commandArguments = normalizePaymentAppArguments(data?.arguments);
  } else if (["SET_HOTSPOT_ENABLED", "SET_ALWAYS_ON_HOTSPOT"].includes(operation)) {
    commandArguments = normalizeHotspotArguments(data?.arguments);
  } else if (operation === "START_WEBRTC_SCREEN") {
    commandArguments = normalizeWebRtcStartArguments(data?.arguments);
  } else if (operation === "CONNECT_WIFI") {
    commandArguments = normalizeConnectWifiArguments(
        data?.arguments,
        authorizedDeviceSnapshot.data()?.inventory?.commandEncryptionPublicKey,
    );
  } else if (operation === "SET_TERMINAL_LOCKDOWN") {
    commandArguments = normalizeTerminalLockdownArguments(
        data?.arguments,
        authorizedDeviceSnapshot.data(),
    );
  } else if (operation === "LAUNCH_PAYMENT_APP") {
    commandArguments = normalizePaymentLaunchArguments(authorizedDeviceSnapshot.data());
  } else {
    commandArguments = normalizeArguments(data?.arguments, maxArgumentBytes);
  }
  if (HIGH_IMPACT_OPERATIONS.has(operation)) commandArguments.confirmed = true;

  if (operation === "INSTALL_APP_UPDATE") {
    const installedVersionCode = Number(
        authorizedDeviceSnapshot.data()?.inventory?.agentVersionCode || 0,
    );
    if (installedVersionCode > 0 && commandArguments.versionCode <= installedVersionCode) {
      throw new HttpsError("failed-precondition", "This phone already has the current Agent release.");
    }
  }
  const authorizedStationId = String(
      authorizedDeviceSnapshot.data()?.stationId || "",
  ).trim().toUpperCase();
  if (!authorizedStationId && !canControlUnassignedPhone(operation, authState)) {
    throw new HttpsError(
        "failed-precondition",
        "Assign this phone to a kiosk before using kiosk-specific controls.",
    );
  }
  const commandRef = db.collection(COMMANDS_COLLECTION).doc(requestId);
  const now = Date.now();
  const command = {
    id: requestId,
    deviceId,
    operation,
    arguments: commandArguments,
    issuedAt: now,
    expiresAt: now + COMMAND_TTL_MS,
  };
  command.signature = signCommand(command, privateKeyPem);

  await db.runTransaction(async (transaction) => {
    const [deviceSnapshot, commandSnapshot] = await Promise.all([
      transaction.get(deviceRef),
      transaction.get(commandRef),
    ]);
    if (!deviceSnapshot.exists) {
      throw new HttpsError("not-found", "Managed phone was not found.");
    }
    if (deviceSnapshot.data()?.enrollmentState !== "enrolled") {
      throw new HttpsError("failed-precondition", "This phone is not enrolled.");
    }
    const stationId = String(deviceSnapshot.data()?.stationId || "").trim().toUpperCase();
    if (stationId !== authorizedStationId) {
      throw new HttpsError("permission-denied", "The phone kiosk assignment changed.");
    }
    if (expectedIntegratedStation) {
      const assignment = (await transaction.get(db.collection(ASSIGNMENTS_COLLECTION).doc(stationId))).data();
      if (assignment?.deviceId !== deviceId || assignment.pendingDeviceId ||
          deviceSnapshot.data()?.pendingAssignment || deviceSnapshot.data()?.deviceKind !== DEVICE_KIND_KIOSK) {
        throw new HttpsError("failed-precondition", "The Android screen assignment is changing.");
      }
    }
    if (!stationId && !canControlUnassignedPhone(operation, authState)) {
      throw new HttpsError(
          "failed-precondition",
          "Assign this phone to a kiosk before using kiosk-specific controls.",
      );
    }
    if (commandSnapshot.exists) {
      throw new HttpsError("already-exists", "This command request was already submitted.");
    }
    const activeCommandId = String(deviceSnapshot.data()?.activeCommandId || "").trim();
    if (activeCommandId && activeCommandId !== requestId) {
      const activeCommandRef = db.collection(COMMANDS_COLLECTION).doc(activeCommandId);
      const activeCommandSnapshot = await transaction.get(activeCommandRef);
      if (["queued", "delivered", "running"].includes(activeCommandSnapshot.data()?.status)) {
        throw new HttpsError(
            "failed-precondition",
            "This phone already has a command in progress.",
        );
      }
    }

    transaction.create(commandRef, {
      ...command,
      stationId: stationId || null,
      status: "queued",
      confirmed,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      createdBy: authState.uid,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    transaction.set(deviceRef, {
      activeCommandId: requestId,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  });

  return {
    ok: true,
    commandId: requestId,
    status: "queued",
    message: `${operation} queued for the kiosk phone.`,
  };
}

async function enrollDevice(data, dependencies) {
  const normalizedCode = normalizeEnrollmentCode(data?.enrollmentCode);
  return enrollDeviceFromGrant(data, dependencies,
      dependencies.db.collection(ENROLLMENTS_COLLECTION).doc(enrollmentHash(normalizedCode)));
}

// Only trusted setup services supply a device-bound grant and an optional
// transaction finalizer. The HTTP enrollment route cannot select either.
async function enrollDeviceFromGrant(data, dependencies, enrollmentRef, prepareFinalizer) {
  const {db, admin, privateKeyPem} = dependencies;

  const publicKeyBase64 = String(data?.publicKey || "").trim();
  parseDevicePublicKey(publicKeyBase64);
  const deviceId = deviceIdFromPublicKey(publicKeyBase64);
  const inventory = cleanDevicePayload(data?.inventory || {});
  // Integrated kiosks use this independent credential only for the hosted
  // media service. Store its hash in Firestore and return the secret once in
  // the TLS-protected enrollment response; it never belongs in the APK.
  const mediaToken = crypto.randomBytes(32).toString("base64url");
  const mediaTokenHash = crypto.createHash("sha256").update(mediaToken).digest("hex");

  let enrolledStationId = "";
  let enrolledMarket = "";
  let enrolledDeviceKind = DEVICE_KIND_PHONE;
  await db.runTransaction(async (transaction) => {
    const enrollmentSnapshot = await transaction.get(enrollmentRef);
    if (!enrollmentSnapshot.exists) {
      throw new HttpsError("not-found", "Enrollment code was not found.");
    }
    const enrollment = enrollmentSnapshot.data() || {};
    if (enrollment.boundPublicKey && enrollment.boundPublicKey !== publicKeyBase64) {
      throw new HttpsError("permission-denied", "This setup belongs to another Android device.");
    }
    const setup = normalizeAppSetup(enrollment.setup);
    const enrollmentStationId = String(enrollment.stationId || "").trim();
    enrolledStationId = enrollmentStationId ? normalizeStationId(enrollmentStationId) : "";
    enrolledMarket = normalizePhoneMarket(
        enrollment.market || enrolledStationId.slice(0, 2),
    );
    enrolledDeviceKind = normalizeDeviceKind(enrollment.deviceKind, {allowLegacy: true});
    const actualDeviceKind = reportedDeviceKind(inventory);
    if (actualDeviceKind !== enrolledDeviceKind) {
      throw new HttpsError(
          "failed-precondition",
          enrolledDeviceKind === DEVICE_KIND_KIOSK ?
            "This code is for the integrated kiosk app, but a managed phone Agent requested it." :
            "This code is for a managed phone, but the integrated kiosk app requested it.",
      );
    }
    if (enrolledDeviceKind === DEVICE_KIND_KIOSK &&
        String(inventory.packageName || "").trim() !== INTEGRATED_KIOSK_PACKAGE_NAME) {
      throw new HttpsError(
          "failed-precondition",
          "Install the approved integrated Chargerent kiosk APK before enrolling this device.",
      );
    }
    const isResume = canResumeEnrollment(enrollment, deviceId);
    if (!isResume &&
        (enrollment.state !== "pending" || Number(enrollment.expiresAt || 0) < Date.now())) {
      throw new HttpsError("failed-precondition", "Enrollment code has expired or was already used.");
    }

    const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
    const assignmentRef = enrolledStationId ?
      db.collection(ASSIGNMENTS_COLLECTION).doc(enrolledStationId) : null;
    const [deviceSnapshot, assignmentSnapshot, setupKioskSnapshot] = await Promise.all([
      transaction.get(deviceRef),
      assignmentRef ? transaction.get(assignmentRef) : Promise.resolve(null),
      setup && enrolledStationId ?
        transaction.get(db.collection("kiosks").doc(enrollment.setupProvisionId || enrolledStationId)) : Promise.resolve(null),
    ]);
    if (setup && enrolledStationId) {
      if (!setupKioskSnapshot?.exists ||
          String(setupKioskSnapshot.data()?.stationid || setupKioskSnapshot.data()?.stationId || "").toUpperCase() !== enrolledStationId) {
        throw new HttpsError("failed-precondition", "The selected station changed. Create a new setup code.");
      }
      assertAppSetupMatchesKiosk(setup, setupKioskSnapshot.data(), enrolledStationId);
    }
    const assignedDeviceId = String(assignmentSnapshot?.data()?.deviceId || "");
    if (assignmentRef && assignedDeviceId && assignedDeviceId !== deviceId) {
      throw new HttpsError("already-exists", `${enrolledStationId} already has another managed phone.`);
    }
    if (assignmentSnapshot?.data()?.pendingDeviceId) {
      throw new HttpsError("failed-precondition", `${enrolledStationId} has an assignment in progress.`);
    }
    const finalize = prepareFinalizer ? await prepareFinalizer(transaction, {
      deviceId, stationId: enrolledStationId, kiosk: setupKioskSnapshot?.data(),
    }) : null;
    if (isResume) {
      if (!deviceSnapshot.exists ||
          String(deviceSnapshot.data()?.stationId || "").trim().toUpperCase() !==
            enrolledStationId) {
        throw new HttpsError("failed-precondition", "The original phone enrollment is incomplete.");
      }
      if (enrolledDeviceKind === DEVICE_KIND_KIOSK) {
        transaction.set(deviceRef, {
          mediaAccess: {
            tokenHash: mediaTokenHash,
            enabled: true,
            issuedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      if (finalize) finalize();
      return;
    }
    if (deviceSnapshot.exists && normalizeDeviceKind(
        deviceSnapshot.data()?.deviceKind || reportedDeviceKind(deviceSnapshot.data()?.inventory),
        {allowLegacy: true},
    ) !== enrolledDeviceKind) {
      throw new HttpsError(
          "failed-precondition",
          "This Android device is already enrolled under a different device type.",
      );
    }
    const previousStationId = String(deviceSnapshot.data()?.stationId || "").trim().toUpperCase();
    if (previousStationId && previousStationId !== enrolledStationId) {
      throw new HttpsError(
          "failed-precondition",
          `This phone is already assigned to ${previousStationId}.`,
      );
    }

    transaction.set(deviceRef, {
      deviceId,
      stationId: enrolledStationId || null,
      assignmentState: enrolledStationId ? "assigned" : "unassigned",
      market: enrolledMarket,
      deviceKind: enrolledDeviceKind,
      packageName: String(inventory.packageName || "").trim(),
      publicKey: publicKeyBase64,
      inventory,
      ...(enrolledDeviceKind === DEVICE_KIND_KIOSK ? {
        mediaAccess: {
          tokenHash: mediaTokenHash,
          enabled: true,
          issuedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
      } : {}),
      enrollmentState: "enrolled",
      enrollmentId: enrollmentRef.id,
      ...(setup ? {setup} : {}),
      enrolledAt: admin.firestore.FieldValue.serverTimestamp(),
      lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
    if (assignmentRef) {
      transaction.set(assignmentRef, {
        stationId: enrolledStationId,
        deviceId,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        source: "device-enrollment",
      });
    }
    transaction.set(enrollmentRef, {
      state: "used",
      usedAt: admin.firestore.FieldValue.serverTimestamp(),
      deviceId,
    }, {merge: true});
    if (finalize) finalize();
  });

  return {
    ok: true,
    deviceId,
    stationId: enrolledStationId,
    assignmentState: enrolledStationId ? "assigned" : "unassigned",
    market: enrolledMarket,
    deviceKind: enrolledDeviceKind,
    ...(enrolledDeviceKind === DEVICE_KIND_KIOSK ? {mediaToken} : {}),
    controllerPublicKey: controllerPublicKeyBase64(privateKeyPem),
  };
}

async function authenticateDeviceRequest(req, dependencies) {
  const {db} = dependencies;
  const deviceId = normalizeDeviceId(req.get("X-Phone-Device"));
  const timestamp = Number(req.get("X-Phone-Timestamp"));
  const nonce = String(req.get("X-Phone-Nonce") || "").trim();
  const signature = String(req.get("X-Phone-Signature") || "").trim();
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > DEVICE_REQUEST_CLOCK_SKEW_MS) {
    throw new HttpsError("unauthenticated", "Phone request timestamp is invalid.");
  }
  if (!/^[A-Za-z0-9_-]{16,120}$/.test(nonce) || !signature) {
    throw new HttpsError("unauthenticated", "Phone request authentication is incomplete.");
  }

  const deviceRef = db.collection(DEVICES_COLLECTION).doc(deviceId);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists || deviceSnapshot.data()?.enrollmentState !== "enrolled") {
    throw new HttpsError("unauthenticated", "Phone is not enrolled.");
  }

  const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(JSON.stringify(req.body || {}));
  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}\n${nonce}\n`, "utf8"),
    rawBody,
  ]);
  let valid = false;
  try {
    valid = crypto.verify(
        "sha256",
        signedPayload,
        parseDevicePublicKey(deviceSnapshot.data()?.publicKey),
        Buffer.from(signature, "base64"),
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new HttpsError("unauthenticated", "Phone request signature is invalid.");
  return {deviceId, deviceRef, device: deviceSnapshot.data() || {}};
}

function terminalInventoryMatchesAssignment(inventory, device) {
  const reported = inventory?.stripeTerminal || inventory?.m2Terminal;
  const terminal = device?.terminal || {};
  if (terminal.enabled !== true) return reported?.configured === false;
  if (reported?.configured !== true ||
      !/^[a-f0-9]{64}$/.test(String(terminal.installationId || "")) ||
      String(reported.installationId || "") !== String(terminal.installationId || "") ||
      String(reported.stationId || "").trim().toUpperCase() !==
        String(device.stationId || "").trim().toUpperCase()) return false;
  const matches = (reportedValue, expectedValue) =>
    !expectedValue || String(reportedValue || "") === String(expectedValue);
  return matches(reported.provisionId, terminal.provisionId) &&
    matches(reported.moduleId, terminal.moduleId) &&
    matches(reported.stripeLocationId, terminal.stripeLocationId) &&
    matches(reported.stripeMode, terminal.stripeMode) &&
    matches(reported.readerType, terminal.stripeReaderType);
}

function confirmedLocalTerminal(device, deviceKind, stationId) {
  return String(device?.stationId || "").trim().toUpperCase() === stationId &&
    terminalInventoryMatchesAssignment(device?.inventory, device) &&
    Number(timestampToMillis(device?.inventoryAt) || 0) > Date.now() - TERMINAL_INVENTORY_FRESH_MS &&
    (deviceKind !== DEVICE_KIND_KIOSK ||
      String(device?.inventory?.agentStationId || "").trim().toUpperCase() === stationId);
}

function confirmedLocalTerminalDisabled(device, deviceKind, stationId) {
  const inventory = device?.inventory;
  const reported = inventory?.stripeTerminal || inventory?.m2Terminal;
  return reported?.configured === false &&
    Number(timestampToMillis(device?.inventoryAt) || 0) > Date.now() - TERMINAL_INVENTORY_FRESH_MS &&
    (deviceKind !== DEVICE_KIND_KIOSK ||
      String(inventory?.agentStationId || "").trim().toUpperCase() === stationId);
}

function reportsNoPaymentApp(device) {
  const inventory = device.inventory || {};
  return device.deviceKind === DEVICE_KIND_PHONE &&
    reportedDeviceKind(inventory) === DEVICE_KIND_PHONE &&
    device.terminal?.enabled !== true && !device.terminal?.installationId &&
    !inventory.stripeTerminal && !inventory.m2Terminal &&
    Boolean(inventory.terminalPackageName) && inventory.terminalPackageInstalled === false &&
    inventory.terminalLockdownDesired !== true && inventory.terminalLockdownPermitted !== true &&
    inventory.terminalLockdownActive !== true &&
    Number(timestampToMillis(device.inventoryAt) || 0) > Date.now() - TERMINAL_INVENTORY_FRESH_MS;
}

function previousTerminalReady(device, deviceKind, installationSnapshot) {
  const stationId = String(device?.stationId || "").trim().toUpperCase();
  const installationId = String(device?.terminal?.installationId || "");
  return Boolean(stationId) && installationSnapshot?.exists &&
    installationSnapshot.data()?.active === true &&
    installationSnapshot.data()?.confirmationState === "confirmed" &&
    installationSnapshot.data()?.deviceId === device.deviceId &&
    installationSnapshot.data()?.stationId === stationId &&
    /^[a-f0-9]{64}$/.test(installationId) &&
    confirmedLocalTerminal(device, deviceKind, stationId);
}

function loadedChargerentAppProfile(inventory) {
  const media = inventory?.media;
  if (media?.available !== true || media.identityReady !== true || media.lastError ||
      typeof media.clientProfileId !== "string" || !media.clientProfileId.trim() ||
      !Number.isSafeInteger(media.clientProfileVersion) || media.clientProfileVersion < 1) return null;
  return {profileId: media.clientProfileId, profileVersion: media.clientProfileVersion};
}

async function recordHeartbeat(data, req, dependencies) {
  const {admin, db} = dependencies;
  const authState = await authenticateDeviceRequest(req, dependencies);
  const inventory = cleanDevicePayload(data?.inventory || {});
  const loadedAppProfile = loadedChargerentAppProfile(inventory);
  const reportedPhoneNumber = normalizeReportedPhoneNumber(inventory.phoneNumber);
  const heartbeatUpdate = {
    inventory,
    inventoryAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
  if (reportedPhoneNumber) {
    heartbeatUpdate.reportedPhoneNumber = reportedPhoneNumber;
    heartbeatUpdate.reportedPhoneNumberAt = admin.firestore.FieldValue.serverTimestamp();
  }
  let stationId = "";
  let transition = null;
  let transitionOutcome = null;
  let stationBrandConfiguration = null;
  await db.runTransaction(async (transaction) => {
    const attemptUpdate = {...heartbeatUpdate};
    transition = null;
    transitionOutcome = null;
    stationBrandConfiguration = null;
    const deviceSnapshot = await transaction.get(authState.deviceRef);
    if (!deviceSnapshot.exists || deviceSnapshot.data()?.enrollmentState !== "enrolled") {
      throw new HttpsError("unauthenticated", "Phone is not enrolled.");
    }
    const current = deviceSnapshot.data() || {};
    const pending = current.pendingAssignment;
    stationId = String(pending?.toStationId || current.stationId || "").trim().toUpperCase();
    if (pending?.commandId) {
      transition = {
        state: "pending",
        fromStationId: String(pending.fromStationId || "").trim().toUpperCase(),
        toStationId: stationId,
        commandId: pending.commandId,
      };
      // The first heartbeat tells the app to close checkout and persist the
      // transition marker. A later signed heartbeat must attest that marker
      // before the pending payment command can be delivered.
      const transitionApplied = String(inventory.agentStationId || "").trim().toUpperCase() === stationId &&
        inventory.assignmentTransitionPending === true &&
        inventory.assignmentTransitionCommandId === pending.commandId;
      if (transitionApplied) {
        attemptUpdate.pendingAssignment = {...pending, heartbeatAt: Date.now()};
      }
    } else if (current.assignmentTransitionOutcome?.commandId &&
        ["committed", "rolled_back"].includes(current.assignmentTransitionOutcome.state)) {
      const outcome = current.assignmentTransitionOutcome;
      const resolved = inventory.assignmentTransitionPending === false &&
        inventory.assignmentTransitionResolvedCommandId === outcome.commandId &&
        inventory.assignmentTransitionResolvedState === outcome.state &&
        String(inventory.agentStationId || "").trim().toUpperCase() ===
          String(current.stationId || "").trim().toUpperCase() &&
        terminalInventoryMatchesAssignment(inventory, current);
      if (resolved) {
        attemptUpdate.assignmentTransitionOutcome = admin.firestore.FieldValue.delete();
      } else {
        transitionOutcome = {
          commandId: outcome.commandId,
          state: outcome.state,
          stationId: outcome.stationId || "",
          terminalEnabled: outcome.terminalEnabled === true,
          installationId: outcome.installationId || "",
        };
      }
    }
    // Device reports and cosmetic updates require the current authenticated binding.
    // Never acknowledge a profile during an assignment or its rollback recovery.
    if (stationId && !pending && !current.assignmentTransitionOutcome &&
        current.deviceKind === DEVICE_KIND_KIOSK &&
        (inventory.stripeTerminal?.supportsStationBrandRefresh === true || loadedAppProfile) &&
        inventory.assignmentTransitionPending !== true &&
        String(inventory.agentStationId || '').trim().toUpperCase() === stationId) {
      const assignment = await transaction.get(db.collection(ASSIGNMENTS_COLLECTION).doc(stationId));
      if (assignment.exists && assignment.data()?.deviceId === authState.deviceId && !assignment.data()?.pendingDeviceId) {
        const kiosks = await transaction.get(db.collection('kiosks').where('stationid', '==', stationId).limit(2));
        const {hasStationScreen} = await import('./uiProfileSections.mjs');
        if (kiosks.docs.length === 1) {
          const kiosk = kiosks.docs[0].data();
          if (inventory.stripeTerminal?.supportsStationBrandRefresh === true && hasStationScreen(kiosk)) {
            try {
              stationBrandConfiguration = {stationId, brand: normalizeStationBrand(kiosk.stationBrand)};
            } catch { /* An invalid saved brand must not stop heartbeat/assignment recovery. */ }
          }
          const desired = kiosk.ui?.profileSections?.chargerentApp;
          const reported = kiosk.reportedUiProfile?.sections?.chargerentApp;
          if (loadedAppProfile && desired?.profileId === loadedAppProfile.profileId &&
              Number(desired.profileVersion) === loadedAppProfile.profileVersion &&
              !(reported?.status === "applied" && reported.deviceId === authState.deviceId &&
                reported.profileId === loadedAppProfile.profileId &&
                reported.profileVersion === loadedAppProfile.profileVersion &&
                reported.publicationAppliedAt === (desired.appliedAt || ""))) {
            const reportedAt = new Date().toISOString();
            transaction.update(kiosks.docs[0].ref, {
              "reportedUiProfile.sections.chargerentApp": {
                ...loadedAppProfile,
                status: "applied",
                deviceId: authState.deviceId,
                source: "integrated_app_heartbeat",
                publicationAppliedAt: desired.appliedAt || "",
                appliedAt: reportedAt,
                reportedAt,
              },
            });
          }
        }
      }
    }
    transaction.set(authState.deviceRef, attemptUpdate, {merge: true});
  });
  const managedPhoneNumber = resolveManagedPhoneNumber(
      reportedPhoneNumber,
      authState.device,
  );
  return {
    ok: true,
    serverTime: Date.now(),
    stationId,
    ...(transition ? {assignmentTransition: transition} : {}),
    ...(transitionOutcome ? {assignmentTransitionOutcome: transitionOutcome} : {}),
    ...(stationBrandConfiguration ? {stationBrandConfiguration} : {}),
    assignmentState: stationId ? "assigned" : "unassigned",
    market: String(authState.device?.market || stationId.slice(0, 2) || "")
        .trim().toUpperCase(),
    phoneNumber: managedPhoneNumber.phoneNumber,
    phoneNumberSource: managedPhoneNumber.source,
  };
}

async function readPendingAssignmentRecords(transaction, db, pending) {
  const fromRef = pending.fromStationId ?
    db.collection(ASSIGNMENTS_COLLECTION).doc(pending.fromStationId) : null;
  const toRef = db.collection(ASSIGNMENTS_COLLECTION).doc(pending.toStationId);
  const oldInstallationRef = pending.previousInstallationId ?
    db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(pending.previousInstallationId) : null;
  const newInstallationRef = pending.installationId ?
    db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(pending.installationId) : null;
  const [from, to, oldInstallation, newInstallation] = await Promise.all([
    fromRef ? transaction.get(fromRef) : Promise.resolve(null),
    transaction.get(toRef),
    oldInstallationRef ? transaction.get(oldInstallationRef) : Promise.resolve(null),
    newInstallationRef ? transaction.get(newInstallationRef) : Promise.resolve(null),
  ]);
  return {fromRef, toRef, oldInstallationRef, newInstallationRef,
    from, to, oldInstallation, newInstallation};
}

function rollbackPendingAssignment(transaction, deviceRef, pending, records, admin, message) {
  const at = admin.firestore.FieldValue.serverTimestamp();
  if (pending.fromStationId !== pending.toStationId &&
      records.to?.data()?.pendingCommandId === pending.commandId &&
      !records.to?.data()?.deviceId) {
    transaction.delete(records.toRef);
  }
  if (records.newInstallationRef && records.newInstallation?.exists) {
    transaction.set(records.newInstallationRef, {
      active: false,
      confirmationState: "failed",
      revokedAt: at,
      revokedReason: "phone-terminal-configuration-failed",
      updatedAt: at,
    }, {merge: true});
  }
  transaction.set(deviceRef, {
    pendingAssignment: admin.firestore.FieldValue.delete(),
    activeCommandId: null,
    assignmentTransitionOutcome: {
      commandId: pending.commandId,
      state: "rolled_back",
      stationId: pending.fromStationId,
      terminalEnabled: pending.previousTerminalEnabled === true,
      installationId: pending.previousTerminalEnabled ? pending.previousInstallationId : "",
      at,
    },
    assignmentError: {
      stationId: pending.toStationId,
      message: String(message || "The Android kiosk could not confirm its payment configuration.").slice(0, 300),
      at,
    },
    updatedAt: at,
  }, {merge: true});
}

async function expirePendingAssignments({db, admin, now = Date.now, limit = 100}) {
  const cutoff = now();
  const snapshot = await db.collection(DEVICES_COLLECTION)
      .where("pendingAssignment.expiresAt", "<=", cutoff)
      .limit(limit)
      .get();
  let expired = 0;
  for (const candidate of snapshot.docs) {
    const didExpire = await db.runTransaction(async (transaction) => {
      const deviceRef = candidate.ref;
      const deviceSnapshot = await transaction.get(deviceRef);
      const pending = deviceSnapshot.data()?.pendingAssignment;
      if (!pending?.commandId || Number(pending.expiresAt || 0) > cutoff) return false;
      const commandRef = db.collection(COMMANDS_COLLECTION).doc(pending.commandId);
      const [commandSnapshot, records] = await Promise.all([
        transaction.get(commandRef),
        readPendingAssignmentRecords(transaction, db, pending),
      ]);
      if (commandSnapshot.exists &&
          ["queued", "delivered", "running"].includes(commandSnapshot.data()?.status)) {
        transaction.set(commandRef, {
          status: "expired",
          arguments: safeCommandArguments(commandSnapshot.data()?.operation,
              commandSnapshot.data()?.arguments),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      rollbackPendingAssignment(transaction, deviceRef, pending, records, admin,
          "Device confirmation timed out; the previous assignment was retained.");
      return true;
    });
    if (didExpire) expired++;
  }
  return {scanned: snapshot.docs.length, expired};
}

async function pollDeviceCommand(_data, req, dependencies) {
  const {db, admin} = dependencies;
  const authState = await authenticateDeviceRequest(req, dependencies);
  let command = null;

  await db.runTransaction(async (transaction) => {
    const deviceSnapshot = await transaction.get(authState.deviceRef);
    const activeCommandId = String(deviceSnapshot.data()?.activeCommandId || "").trim();
    if (!activeCommandId) return;

    const commandRef = db.collection(COMMANDS_COLLECTION).doc(activeCommandId);
    const commandSnapshot = await transaction.get(commandRef);
    if (!commandSnapshot.exists || commandSnapshot.data()?.deviceId !== authState.deviceId) {
      transaction.set(authState.deviceRef, {activeCommandId: null}, {merge: true});
      return;
    }

    const data = commandSnapshot.data() || {};
    if (data.arguments?.expectedStationId && data.operation?.startsWith("MEDIA_") &&
        (deviceSnapshot.data()?.stationId !== data.arguments.expectedStationId ||
          deviceSnapshot.data()?.pendingAssignment)) {
      transaction.set(commandRef, {
        status: "rejected",
        error: "The Android screen assignment changed.",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(authState.deviceRef, {activeCommandId: null}, {merge: true});
      return;
    }
    const pending = deviceSnapshot.data()?.pendingAssignment;
    const currentPending = pending?.commandId === commandSnapshot.id ? pending : null;
    if (Number(data.expiresAt || 0) < Date.now()) {
      const pendingRecords = currentPending ?
        await readPendingAssignmentRecords(transaction, db, currentPending) : null;
      transaction.set(commandRef, {
        status: "expired",
        arguments: safeCommandArguments(data.operation, data.arguments),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      if (currentPending) {
        rollbackPendingAssignment(transaction, authState.deviceRef, currentPending,
            pendingRecords, admin, "Device confirmation timed out; the previous assignment was retained.");
      } else {
        transaction.set(authState.deviceRef, {activeCommandId: null}, {merge: true});
      }
      return;
    }
    if (!["queued", "delivered", "running"].includes(data.status)) {
      if (currentPending) {
        const pendingRecords = await readPendingAssignmentRecords(transaction, db, currentPending);
        rollbackPendingAssignment(transaction, authState.deviceRef, currentPending,
            pendingRecords, admin, "The device command ended without confirming the assignment.");
      } else {
        transaction.set(authState.deviceRef, {activeCommandId: null}, {merge: true});
      }
      return;
    }
    // A pending move must first be returned in a successful heartbeat. The
    // Android Agent applies that heartbeat's station ID before its next poll.
    if (currentPending && !Number(currentPending.heartbeatAt || 0)) return;

    command = {
      id: commandSnapshot.id,
      operation: data.operation,
      issuedAt: data.issuedAt,
      expiresAt: data.expiresAt,
      arguments: data.arguments || {},
      signature: data.signature,
    };
    transaction.set(commandRef, {
      status: data.status === "queued" ? "delivered" : data.status,
      deliveredAt: data.deliveredAt || admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(authState.deviceRef, {
      lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  });

  return {ok: true, command};
}

async function recordCommandResult(data, req, dependencies) {
  const {db, admin} = dependencies;
  const authState = await authenticateDeviceRequest(req, dependencies);
  const commandId = normalizeRequestId(data?.commandId);
  const status = String(data?.status || "").trim().toLowerCase();
  if (!["completed", "failed", "rejected"].includes(status)) {
    invalidArgument("A valid command result status is required.");
  }
  const result = cleanDevicePayload(data?.result || {}, 700 * 1024);
  const errorMessage = String(data?.error || "").trim().slice(0, 1000);
  const commandRef = db.collection(COMMANDS_COLLECTION).doc(commandId);

  const recorded = await db.runTransaction(async (transaction) => {
    const [deviceSnapshot, commandSnapshot] = await Promise.all([
      transaction.get(authState.deviceRef),
      transaction.get(commandRef),
    ]);
    if (!deviceSnapshot.exists || deviceSnapshot.data()?.enrollmentState !== "enrolled") {
      throw new HttpsError("unauthenticated", "Phone is not enrolled.");
    }
    // Older Agents persist an update result across reboot. If that command was
    // already removed, acknowledge the authenticated orphan so the Agent can
    // clear its local queue and resume polling. A command belonging to another
    // device must still be rejected.
    if (!commandSnapshot.exists) {
      transaction.set(authState.deviceRef, {
        lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      return false;
    }
    if (commandSnapshot.data()?.deviceId !== authState.deviceId) {
      throw new HttpsError("not-found", "Phone command was not found.");
    }
    const commandData = commandSnapshot.data() || {};
    // An Agent can resend a stored result after a reboot. A final command
    // cannot confirm an assignment again after it was rolled back or expired.
    if (["completed", "failed", "rejected", "expired"].includes(commandData.status)) {
      transaction.set(authState.deviceRef, {
        lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      return true;
    }
    const pending = deviceSnapshot.data()?.pendingAssignment;
    const currentPending = pending?.commandId === commandId ? pending : null;
    const pendingRecords = currentPending ?
      await readPendingAssignmentRecords(transaction, db, currentPending) : null;
    const pendingMappingValid = !currentPending || (
      (!pendingRecords.fromRef || pendingRecords.from?.data()?.deviceId === authState.deviceId) &&
      (pending.fromStationId === pending.toStationId ?
        pendingRecords.to?.data()?.deviceId === authState.deviceId :
        pendingRecords.to?.data()?.pendingDeviceId === authState.deviceId &&
        pendingRecords.to?.data()?.pendingCommandId === commandId &&
        !pendingRecords.to?.data()?.deviceId) &&
      (!pending.terminalEnabled || (pendingRecords.newInstallation?.exists &&
        pendingRecords.newInstallation.data()?.deviceId === authState.deviceId &&
        pendingRecords.newInstallation.data()?.stationId === pending.toStationId))
    );
    const pendingConfirmed = currentPending && pendingMappingValid && status === "completed" &&
      Number(pending.heartbeatAt || 0) > 0 &&
      ["delivered", "running"].includes(commandData.status) &&
      (pending.terminalEnabled ?
        terminalCommandResultMatches(pending.terminal, commandData, result) :
        result?.applied === true && result?.terminal?.configured === false &&
        result?.packageName === pending.terminal?.packageName &&
        (!commandData.arguments?.restrictions?.station_brand ||
          result?.terminal?.stationBrand === commandData.arguments.restrictions.station_brand));
    const effectiveStatus = currentPending && status === "completed" && !pendingConfirmed ?
      "failed" : status;
    const effectiveError = effectiveStatus === "failed" && !errorMessage ?
      "The Android kiosk did not confirm the requested payment settings." : errorMessage;
    const commandUpdate = {
      status: effectiveStatus,
      result,
      error: effectiveError || null,
      completedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (["CONNECT_WIFI", "SET_APP_RESTRICTIONS"].includes(commandData.operation)) {
      commandUpdate.arguments = safeCommandArguments(
          commandData.operation,
          commandData.arguments,
      );
    }
    if (status === "completed" && commandData.operation === "MEDIA_SET_VOLUME" &&
        Number.isInteger(result.volume) && result.volume >= 0 && result.volume <= 100 &&
        commandData.stationId === deviceSnapshot.data()?.stationId && !deviceSnapshot.data()?.pendingAssignment) {
      const stationRef = db.collection("kiosks").doc(commandData.arguments.expectedProvisionId);
      const kiosk = (await transaction.get(stationRef)).data();
      if (kiosk?.stationid === commandData.stationId && kiosk.regionalBackend === "canada" &&
          kiosk.mobileCheckout?.controlOwner === "canada_checkout_v1") {
        transaction.update(stationRef, {
          "hardware.volume": result.volume,
          "hardware.audio": result.volume === 0 ? "off" : "on",
        });
      }
    }
    transaction.set(commandRef, commandUpdate, {merge: true});

    if (currentPending) {
      const at = admin.firestore.FieldValue.serverTimestamp();
      if (pendingConfirmed) {
        const terminal = terminalStateAfterAppRestrictions(pending.terminal, {
          status: "completed",
          requestedEnabled: pending.terminalEnabled,
          lockdownActive: result?.lockdown?.active === true,
          applicationConfirmed: pending.terminalEnabled,
          updatedAt: at,
        });
        if (pending.terminalEnabled) terminal.confirmedAt = at;
        if (pendingRecords.fromRef && pending.fromStationId !== pending.toStationId) {
          transaction.delete(pendingRecords.fromRef);
        }
        transaction.update(pendingRecords.toRef, {
          stationId: pending.toStationId,
          deviceId: authState.deviceId,
          terminalEnabled: pending.terminalEnabled,
          terminal,
          pendingDeviceId: admin.firestore.FieldValue.delete(),
          pendingCommandId: admin.firestore.FieldValue.delete(),
          pendingAt: admin.firestore.FieldValue.delete(),
          updatedAt: at,
          updatedBy: "device-confirmed-assignment",
        });
        if (pendingRecords.oldInstallationRef && pendingRecords.oldInstallation?.exists) {
          transaction.set(pendingRecords.oldInstallationRef, {
            active: false,
            revokedAt: at,
            revokedReason: "phone-terminal-reassigned",
            updatedAt: at,
          }, {merge: true});
        }
        if (pendingRecords.newInstallationRef && pendingRecords.newInstallation?.exists) {
          transaction.set(pendingRecords.newInstallationRef, {
            active: true,
            confirmationState: "confirmed",
            confirmedAt: at,
            lastSeenAt: at,
            updatedAt: at,
          }, {merge: true});
        }
        transaction.update(authState.deviceRef, {
          stationId: pending.toStationId,
          assignmentState: "assigned",
          market: normalizePhoneMarket(pending.toStationId.slice(0, 2)),
          terminal,
          pendingAssignment: admin.firestore.FieldValue.delete(),
          assignmentError: admin.firestore.FieldValue.delete(),
          assignmentTransitionOutcome: {
            commandId,
            state: "committed",
            stationId: pending.toStationId,
            terminalEnabled: pending.terminalEnabled,
            installationId: pending.terminalEnabled ? pending.installationId : "",
            at,
          },
          activeCommandId: null,
          lastSeenAt: at,
          updatedAt: at,
          lastCommand: {id: commandId, operation: commandData.operation, status: "completed"},
        });
      } else {
        rollbackPendingAssignment(transaction, authState.deviceRef, pending,
            pendingRecords, admin, effectiveError || "The Android kiosk rejected the assignment.");
        transaction.set(authState.deviceRef, {
          lastSeenAt: at,
          lastCommand: {id: commandId, operation: commandData.operation, status: effectiveStatus},
        }, {merge: true});
      }
      return true;
    }

    const deviceUpdate = {
      activeCommandId: deviceSnapshot.data()?.activeCommandId === commandId ? null :
        deviceSnapshot.data()?.activeCommandId || null,
      lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastCommand: {id: commandId, operation: commandData.operation, status},
    };
    if (status === "completed" && commandData.operation === "GET_INVENTORY") {
      deviceUpdate.inventory = result;
    }
    if (status === "completed" && ["SCAN_WIFI_NETWORKS", "CONNECT_WIFI"].includes(
        commandData.operation,
    )) {
      const currentInventory = deviceSnapshot.data()?.inventory;
      deviceUpdate.inventory = {
        ...(currentInventory && typeof currentInventory === "object" ? currentInventory : {}),
        ...result,
      };
    }
    if (status === "completed" && commandData.operation === "GET_LOCATION") {
      deviceUpdate.location = {...result, receivedAt: Date.now()};
    }
    if (commandData.operation === "SET_APP_RESTRICTIONS") {
      const currentTerminal = deviceSnapshot.data()?.terminal;
      if (currentTerminal?.commandId === commandId) {
        const requestedEnabled = commandData.arguments?.restrictions?.terminal_enabled === true;
        const lockdownActive = result?.lockdown?.active === true;
        const applicationConfirmed = status === "completed" && requestedEnabled &&
          terminalCommandResultMatches(currentTerminal, commandData, result);
        const terminalUpdatedAt = admin.firestore.FieldValue.serverTimestamp();
        deviceUpdate.terminal = terminalStateAfterAppRestrictions(currentTerminal, {
          status,
          requestedEnabled,
          lockdownActive,
          applicationConfirmed,
          errorMessage,
          updatedAt: terminalUpdatedAt,
        });
        if (applicationConfirmed) deviceUpdate.terminal.confirmedAt = terminalUpdatedAt;
        const assignmentRef = db.collection(ASSIGNMENTS_COLLECTION)
            .doc(String(commandData.stationId || "").trim().toUpperCase());
        transaction.set(assignmentRef, {
          terminalEnabled: requestedEnabled,
          terminal: deviceUpdate.terminal,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, {merge: true});
        if (applicationConfirmed && currentTerminal.installationId) {
          transaction.set(
              db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(currentTerminal.installationId),
              {
                confirmationState: "confirmed",
                confirmedAt: terminalUpdatedAt,
                lastSeenAt: terminalUpdatedAt,
                deviceReportedConfig: {
                  stationId: result.terminal.stationId,
                  provisionId: result.terminal.provisionId,
                  moduleId: result.terminal.moduleId,
                  slotCount: result.terminal.slotCount,
                  currency: result.terminal.currency,
                  stripeMode: result.terminal.stripeMode,
                  stripeAccountCountry: result.terminal.stripeAccountCountry,
                  readerType: result.terminal.readerType,
                  stripeLocationId: result.terminal.stripeLocationId,
                  appVersion: result?.lockdown?.versionName || "",
                },
                updatedAt: terminalUpdatedAt,
              },
              {merge: true},
          );
        }
        if (status !== "completed" && currentTerminal.installationId) {
          transaction.set(
              db.collection(KIOSK_INSTALLATIONS_COLLECTION).doc(currentTerminal.installationId),
              {
                active: false,
                revokedAt: admin.firestore.FieldValue.serverTimestamp(),
                revokedReason: "phone-terminal-configuration-failed",
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
              },
              {merge: true},
          );
        }
      }
    }
    if (commandData.operation === "SET_TERMINAL_LOCKDOWN") {
      const currentTerminal = deviceSnapshot.data()?.terminal;
      if (currentTerminal?.enabled === true) {
        const requestedEnabled = commandData.arguments?.enabled === true;
        deviceUpdate.terminal = {
          ...currentTerminal,
          lockdownEnabled: status === "completed" ? requestedEnabled :
            currentTerminal.lockdownEnabled === true,
          lockdownState: status === "completed" ?
            (requestedEnabled ? "locked" : "unlocked") : "error",
          message: status === "completed" ?
            (requestedEnabled ? "Payment app locked to the screen." :
              "Payment app unlocked for maintenance.") :
            (errorMessage || "The phone could not change payment-app lockdown."),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        const assignmentRef = db.collection(ASSIGNMENTS_COLLECTION)
            .doc(String(commandData.stationId || "").trim().toUpperCase());
        transaction.set(assignmentRef, {
          terminal: deviceUpdate.terminal,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, {merge: true});
      }
    }
    if (status === "completed") {
      const screenUpdate = completedCommandScreenUpdate(
          commandData.operation,
          result,
          deviceSnapshot.data()?.screen || {},
      );
      if (screenUpdate) deviceUpdate.screen = screenUpdate;
    }
    transaction.set(authState.deviceRef, deviceUpdate, {merge: true});
    return true;
  });
  return {ok: true, recorded};
}

async function recordScreenUpdate(data, req, dependencies) {
  const {admin, db} = dependencies;
  const authState = await authenticateDeviceRequest(req, dependencies);
  const screenUpdate = normalizeScreenUpdate(data?.screen || {});
  await db.runTransaction(async (transaction) => {
    const deviceSnapshot = await transaction.get(authState.deviceRef);
    if (!deviceSnapshot.exists || deviceSnapshot.data()?.enrollmentState !== "enrolled") {
      throw new HttpsError("unauthenticated", "Phone is not enrolled.");
    }
    const currentScreen = deviceSnapshot.data()?.screen;
    const current = currentScreen && typeof currentScreen === "object" ? currentScreen : {};
    const currentSessionId = String(current.sessionId || "");
    const incomingSessionId = String(screenUpdate.sessionId || "");
    const currentExpiresAt = Number(current.live?.expiresAt || 0);
    const incomingExpiresAt = Number(screenUpdate.live?.expiresAt || 0);
    const sameSession = currentSessionId && currentSessionId === incomingSessionId;
    const staleSequence = sameSession && Number(screenUpdate.sequence || 0) <
      Number(current.sequence || 0);
    const staleSession = current.live?.active === true && !sameSession && (
      screenUpdate.live?.active !== true || incomingExpiresAt < currentExpiresAt
    );
    const currentWebRtc = current.webrtc && typeof current.webrtc === "object" ?
      current.webrtc : {};
    const incomingWebRtc = screenUpdate.webrtc && typeof screenUpdate.webrtc === "object" ?
      screenUpdate.webrtc : null;
    const activeWebRtcStates = new Set([
      "awaiting_permission", "starting", "connecting", "connected", "disconnected",
    ]);
    const staleWebRtcSession = incomingWebRtc && currentWebRtc.sessionId &&
      incomingWebRtc.sessionId !== currentWebRtc.sessionId &&
      activeWebRtcStates.has(String(currentWebRtc.state || "")) &&
      Number(currentWebRtc.expiresAt || 0) > Date.now();
    if ((!incomingWebRtc && (staleSequence || staleSession)) || staleWebRtcSession) return;

    transaction.set(authState.deviceRef, {
      screen: {
        ...current,
        ...screenUpdate,
        receivedAt: Date.now(),
      },
      lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  });
  return {ok: true, serverTime: Date.now()};
}

module.exports = {
  ALLOWED_OPERATIONS,
  HIGH_IMPACT_OPERATIONS,
  availableKioskIdsForMarket,
  assertPhoneControlAccess,
  assignDeviceFromAgent,
  assignEnrolledDeviceToKiosk,
  assignDevice,
  canAccessKiosk,
  canControlUnassignedPhone,
  canResumeEnrollment,
  completedCommandScreenUpdate,
  canonicalCommandPayload,
  canonicalJson,
  controllerPublicKeyBase64,
  createEnrollment,
  createEnrollmentCode,
  createTurnIceConfiguration,
  deviceIdFromPublicKey,
  ensureStripeTerminalLocation,
  encryptCommandSecret,
  enrollDevice,
  enrollDeviceFromGrant,
  enrollmentHash,
  expirePendingAssignments,
  getScreen,
  getIceServers,
  hasPhoneControlAccess,
  hasCampaignManagerAccess,
  authenticateDeviceRequest,
  normalizeArguments,
  normalizeAppUpdateArguments,
  normalizeDeviceKind,
  normalizePaymentAppArguments,
  normalizeConnectWifiArguments,
  normalizeHotspotArguments,
  normalizeSystemUpdateArguments,
  normalizeUpdatePolicyArguments,
  normalizePaymentLaunchArguments,
  normalizeTerminalLockdownArguments,
  normalizeWebRtcStartArguments,
  normalizeDeviceId,
  normalizePhoneNumber,
  normalizePhoneMarket,
  normalizeEnrollmentCode,
  normalizeScreenUpdate,
  normalizeStationId,
  listCommands,
  listAvailableKiosksForAgent,
  listDevices,
  pollDeviceCommand,
  recordCommandResult,
  recordHeartbeat,
  recordScreenUpdate,
  resolveManagedPhoneNumber,
  sendCommand,
  setManualPhoneNumber,
  signCommand,
  provisionTerminalConfigForKiosk,
  terminalAccountCountry,
  terminalAddressForKiosk,
  terminalCommandArguments,
  terminalConfigForKiosk,
  terminalPackageForDevice,
  terminalCommandResultMatches,
  terminalReaderType,
  terminalStateAfterAppRestrictions,
};
