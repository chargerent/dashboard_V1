/* eslint-env node */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const forge = require("node-forge");
const test = require("node:test");

function decryptCommandSecret(privateKey, encrypted) {
  const pem = privateKey.export({type: "pkcs8", format: "pem"});
  const plaintext = forge.pki.privateKeyFromPem(pem).decrypt(
      Buffer.from(encrypted.ciphertext, "base64").toString("binary"),
      "RSA-OAEP",
      {
        md: forge.md.sha256.create(),
        mgf1: {md: forge.md.sha1.create()},
      },
  );
  return JSON.parse(Buffer.from(plaintext, "binary").toString("utf8"));
}

const {
  ALLOWED_OPERATIONS,
  HIGH_IMPACT_OPERATIONS,
  assignEnrolledDeviceToKiosk,
  availableKioskIdsForMarket,
  authenticateDeviceRequest,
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
  encryptCommandSecret,
  enrollDevice,
  enrollmentHash,
  hasPhoneControlAccess,
  hasCampaignManagerAccess,
  normalizeArguments,
  normalizeAppUpdateArguments,
  normalizeConnectWifiArguments,
  normalizeDeviceKind,
  normalizeHotspotArguments,
  normalizeSystemUpdateArguments,
  normalizeUpdatePolicyArguments,
  normalizePaymentLaunchArguments,
  normalizeTerminalLockdownArguments,
  normalizeWebRtcStartArguments,
  normalizeDeviceId,
  normalizeEnrollmentCode,
  normalizePhoneNumber,
  normalizePhoneMarket,
  normalizeScreenUpdate,
  normalizeStationId,
  provisionTerminalConfigForKiosk,
  resolveManagedPhoneNumber,
  signCommand,
  setManualPhoneNumber,
  terminalCommandArguments,
  terminalConfigForKiosk,
  terminalPackageForDevice,
  terminalCommandResultMatches,
  terminalReaderType,
  terminalStateAfterAppRestrictions,
} = require("./phoneControl");

function createPhoneAssignmentTestDatabase(initialDocuments = {}) {
  const documents = new Map(Object.entries(initialDocuments));
  const snapshot = (ref) => ({
    exists: documents.has(ref.path),
    id: ref.id,
    ref,
    data: () => documents.get(ref.path),
  });
  const db = {
    collection(name) {
      return {
        doc(id) {
          const ref = {
            id,
            path: `${name}/${id}`,
          };
          ref.get = async () => snapshot(ref);
          return ref;
        },
        where() {
          return {
            limit() {
              return {get: async () => ({empty: true, docs: []})};
            },
          };
        },
      };
    },
    async runTransaction(callback) {
      return callback({
        get: async (ref) => snapshot(ref),
        set: (ref, data, options = {}) => {
          const current = options.merge ? documents.get(ref.path) || {} : {};
          documents.set(ref.path, {...current, ...data});
        },
      });
    },
  };
  return {db, documents};
}

test("normalizes manual phone numbers without guessing a country code", () => {
  assert.equal(normalizePhoneNumber("+1 (310) 555-0123"), "+13105550123");
  assert.equal(normalizePhoneNumber("06 12 34 56 78"), "0612345678");
  assert.equal(normalizePhoneNumber("", {allowEmpty: true}), "");
  assert.throws(() => normalizePhoneNumber("555"), /7 to 15 digits/);
  assert.throws(() => normalizePhoneNumber("+1-800-FLOWERS"), /7 to 15 digits/);
});

test("returns the Agent-reported number before a retained or manual phone record", () => {
  assert.deepEqual(resolveManagedPhoneNumber("+13105550123", {
    reportedPhoneNumber: "+13105550456",
    manualPhoneNumber: "+13105550789",
  }), {phoneNumber: "+13105550123", source: "agent"});
  assert.deepEqual(resolveManagedPhoneNumber("", {
    reportedPhoneNumber: "+33123456789",
    manualPhoneNumber: "+33612345678",
  }), {phoneNumber: "+33123456789", source: "agent"});
  assert.deepEqual(resolveManagedPhoneNumber("", {
    manualPhoneNumber: "+33612345678",
  }), {phoneNumber: "+33612345678", source: "manual"});
  assert.deepEqual(resolveManagedPhoneNumber("", {}), {phoneNumber: "", source: ""});
});

test("normalizes the supported staging markets", () => {
  assert.equal(normalizePhoneMarket(" us "), "US");
  assert.equal(normalizePhoneMarket("CA"), "CA");
  assert.equal(normalizePhoneMarket("FR"), "FR");
  assert.equal(normalizePhoneMarket("", {allowEmpty: true}), "");
  assert.throws(() => normalizePhoneMarket("GB"), /Canada, France, or US/);
});

test("keeps managed phones and integrated kiosks as distinct enrollment types", () => {
  assert.equal(normalizeDeviceKind("managed_phone"), "managed_phone");
  assert.equal(normalizeDeviceKind("integrated_kiosk"), "integrated_kiosk");
  assert.equal(normalizeDeviceKind("", {allowLegacy: true}), "managed_phone");
  assert.throws(() => normalizeDeviceKind("tablet"), /managed phone or an integrated kiosk/);
  assert.equal(terminalPackageForDevice({deviceKind: "integrated_kiosk"}), "com.chargerent.media.lab");
  assert.equal(
      terminalPackageForDevice(
          {deviceKind: "integrated_kiosk"},
          "test",
          "com.chargerent.kiosk.test.debug",
      ),
      "com.chargerent.media.lab",
  );
  assert.equal(terminalPackageForDevice({deviceKind: "managed_phone"}, "test"), "com.chargerent.kiosk.test.debug");
  assert.equal(
      terminalPackageForDevice(
          {deviceKind: "managed_phone"},
          "test",
          "com.chargerent.kiosk.partner.test",
      ),
      "com.chargerent.kiosk.partner.test",
  );
});

test("lists only available kiosk IDs for the selected country", () => {
  const document = (id, data) => ({id, data: () => data});
  const kiosks = [
    document("US0118", {stationid: "US0118"}),
    document("id-us77", {stationId: "US0077"}),
    document("FR0070", {stationid: "FR0070"}),
    document("aid-unassigned", {}),
  ];
  const assignments = [
    document("US0077", {stationId: "US0077", deviceId: "another-phone"}),
    document("US0118", {stationId: "US0118", deviceId: "this-phone"}),
  ];
  assert.deepEqual(
      availableKioskIdsForMarket(kiosks, assignments, "US", "this-phone"),
      ["US0118"],
  );
  assert.deepEqual(
      availableKioskIdsForMarket(kiosks, assignments, "FR", "this-phone"),
      ["FR0070"],
  );
});

test("allows administrators to control staged phones without enabling kiosk features", () => {
  const admin = {isAdmin: true, profile: {}};
  const partner = {profile: {role: "partner", features: {phone_control: true}}};
  assert.equal(canControlUnassignedPhone("GET_INVENTORY", admin), true);
  assert.equal(canControlUnassignedPhone("INSTALL_APP_UPDATE", admin), true);
  assert.equal(canControlUnassignedPhone("SET_TERMINAL_LOCKDOWN", admin), false);
  assert.equal(canControlUnassignedPhone("LAUNCH_PAYMENT_APP", admin), false);
  assert.equal(canControlUnassignedPhone("GET_INVENTORY", partner), false);
});

test("campaign inventory access is limited to admins and explicitly permitted partners", () => {
  assert.equal(hasCampaignManagerAccess({isAdmin: true, profile: {}}), true);
  assert.equal(hasCampaignManagerAccess({profile: {role: "partner", features: {campaign_manager: true}}}), true);
  assert.equal(hasCampaignManagerAccess({profile: {partner: true, features: {campaign_manager: true}}}), true);
  assert.equal(hasCampaignManagerAccess({profile: {role: "partner", features: {}}}), false);
  assert.equal(hasCampaignManagerAccess({profile: {role: "user", features: {campaign_manager: true}}}), false);
});

test("creates and consumes a one-time enrollment without a kiosk assignment", async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"});
  const privateKeyPem = privateKey.export({type: "pkcs8", format: "pem"});
  const publicKeyBase64 = publicKey.export({type: "spki", format: "der"}).toString("base64");
  const documents = new Map();
  const timestamp = {serverTimestamp: true};
  const snapshot = (ref) => ({
    exists: documents.has(ref.path),
    id: ref.id,
    data: () => documents.get(ref.path),
  });
  const db = {
    collection(name) {
      return {
        doc(id) {
          return {id, path: `${name}/${id}`};
        },
      };
    },
    async runTransaction(callback) {
      return callback({
        get: async (ref) => snapshot(ref),
        set: (ref, data, options = {}) => {
          const current = options.merge ? documents.get(ref.path) || {} : {};
          documents.set(ref.path, {...current, ...data});
        },
      });
    },
  };
  const enrollmentWrites = [];
  const enrollmentCollection = db.collection("phoneDeviceEnrollments");
  db.collection = (name) => {
    const collection = name === "phoneDeviceEnrollments" ? enrollmentCollection : {
      doc(id) {
        return {id, path: `${name}/${id}`};
      },
    };
    return {
      ...collection,
      doc(id) {
        const ref = collection.doc(id);
        if (name === "phoneDeviceEnrollments") {
          ref.set = async (data) => {
            documents.set(ref.path, data);
            enrollmentWrites.push(data);
          };
        }
        return ref;
      },
    };
  };
  const dependencies = {
    db,
    admin: {firestore: {FieldValue: {serverTimestamp: () => timestamp}}},
    privateKeyPem,
  };

  const created = await createEnrollment(
      {market: "US"},
      {uid: "admin-1", isAdmin: true, profile: {}},
      dependencies,
  );
  assert.equal(created.stationId, "");
  assert.equal(created.assignmentState, "unassigned");
  assert.equal(created.market, "US");
  assert.equal(enrollmentWrites[0].purpose, "staging");
  assert.equal(enrollmentWrites[0].stationId, null);

  const enrolled = await enrollDevice({
    enrollmentCode: created.enrollmentCode,
    publicKey: publicKeyBase64,
    inventory: {model: "Pixel 6a"},
  }, dependencies);
  assert.equal(enrolled.stationId, "");
  assert.equal(enrolled.assignmentState, "unassigned");
  const device = documents.get(`phoneDevices/${enrolled.deviceId}`);
  assert.equal(device.stationId, null);
  assert.equal(device.assignmentState, "unassigned");
  assert.equal(device.market, "US");
  assert.equal(
      [...documents.keys()].some((path) => path.startsWith("phoneKioskAssignments/")),
      false,
  );

  const kioskEnrollment = await createEnrollment(
      {market: "FR", deviceKind: "integrated_kiosk"},
      {uid: "admin-1", isAdmin: true, profile: {}},
      dependencies,
  );
  const kioskPublicKey = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"})
      .publicKey.export({type: "spki", format: "der"}).toString("base64");
  const enrolledKiosk = await enrollDevice({
    enrollmentCode: kioskEnrollment.enrollmentCode,
    publicKey: kioskPublicKey,
    inventory: {
      model: "Kiosk tablet",
      deviceKind: "media_kiosk",
      packageName: "com.chargerent.media.lab",
    },
  }, dependencies);
  assert.equal(enrolledKiosk.deviceKind, "integrated_kiosk");
  assert.match(enrolledKiosk.mediaToken, /^[A-Za-z0-9_-]{43}$/);
  const kioskDevice = documents.get(`phoneDevices/${enrolledKiosk.deviceId}`);
  assert.equal(kioskDevice.deviceKind, "integrated_kiosk");
  assert.equal(kioskDevice.packageName, "com.chargerent.media.lab");
  assert.equal(kioskDevice.mediaAccess.enabled, true);
  assert.equal(
      kioskDevice.mediaAccess.tokenHash,
      crypto.createHash("sha256").update(enrolledKiosk.mediaToken).digest("hex"),
  );
  assert.equal(Object.hasOwn(enrolled, "mediaToken"), false);

  const phoneOnlyEnrollment = await createEnrollment(
      {market: "FR", deviceKind: "managed_phone"},
      {uid: "admin-1", isAdmin: true, profile: {}},
      dependencies,
  );
  const anotherKioskKey = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"})
      .publicKey.export({type: "spki", format: "der"}).toString("base64");
  await assert.rejects(() => enrollDevice({
    enrollmentCode: phoneOnlyEnrollment.enrollmentCode,
    publicKey: anotherKioskKey,
    inventory: {
      deviceKind: "media_kiosk",
      packageName: "com.chargerent.media.lab",
    },
  }, dependencies), /code is for a managed phone/);
});

test("allows an enrolled unassigned phone to claim an available kiosk in its market", async () => {
  const {db, documents} = createPhoneAssignmentTestDatabase({
    "phoneDevices/phone-device-1234": {
      deviceId: "phone-device-1234",
      enrollmentState: "enrolled",
      stationId: null,
      assignmentState: "unassigned",
      market: "US",
    },
    "kiosks/US0118": {stationid: "US0118"},
  });
  const deviceRef = db.collection("phoneDevices").doc("phone-device-1234");
  const timestamp = {serverTimestamp: true};

  const result = await assignEnrolledDeviceToKiosk(
      {stationId: "us0118"},
      {deviceId: "phone-device-1234", deviceRef},
      {
        db,
        admin: {firestore: {FieldValue: {serverTimestamp: () => timestamp}}},
      },
  );

  assert.equal(result.stationId, "US0118");
  assert.equal(documents.get("phoneDevices/phone-device-1234").stationId, "US0118");
  assert.deepEqual(documents.get("phoneKioskAssignments/US0118"), {
    stationId: "US0118",
    deviceId: "phone-device-1234",
    terminalEnabled: false,
    source: "agent-self-assignment",
    updatedAt: timestamp,
    updatedBy: "phone-agent:phone-device-1234",
  });
});

test("allows country selection but prevents Agent-side reassignment and kiosk conflicts", async () => {
  const timestamp = {serverTimestamp: true};
  const dependencies = (db) => ({
    db,
    admin: {firestore: {FieldValue: {serverTimestamp: () => timestamp}}},
  });

  const crossMarket = createPhoneAssignmentTestDatabase({
    "phoneDevices/phone-device-1234": {
      enrollmentState: "enrolled",
      stationId: null,
      market: "CA",
    },
    "kiosks/US0118": {stationid: "US0118"},
  });
  const crossMarketResult = await assignEnrolledDeviceToKiosk(
      {stationId: "US0118"},
      {
        deviceId: "phone-device-1234",
        deviceRef: crossMarket.db.collection("phoneDevices").doc("phone-device-1234"),
      },
      dependencies(crossMarket.db),
  );
  assert.equal(crossMarketResult.market, "US");
  assert.equal(crossMarket.documents.get("phoneDevices/phone-device-1234").market, "US");

  const reassignment = createPhoneAssignmentTestDatabase({
    "phoneDevices/phone-device-1234": {
      enrollmentState: "enrolled",
      stationId: "US0077",
      market: "US",
    },
    "kiosks/US0118": {stationid: "US0118"},
  });
  await assert.rejects(() => assignEnrolledDeviceToKiosk(
      {stationId: "US0118"},
      {
        deviceId: "phone-device-1234",
        deviceRef: reassignment.db.collection("phoneDevices").doc("phone-device-1234"),
      },
      dependencies(reassignment.db),
  ), /already assigned to US0077/);

  const conflict = createPhoneAssignmentTestDatabase({
    "phoneDevices/phone-device-1234": {
      enrollmentState: "enrolled",
      stationId: null,
      market: "US",
    },
    "kiosks/US0118": {stationid: "US0118"},
    "phoneKioskAssignments/US0118": {deviceId: "another-phone"},
  });
  await assert.rejects(() => assignEnrolledDeviceToKiosk(
      {stationId: "US0118"},
      {
        deviceId: "phone-device-1234",
        deviceRef: conflict.db.collection("phoneDevices").doc("phone-device-1234"),
      },
      dependencies(conflict.db),
  ), /already has another managed phone/);
});

test("allows only administrators to save a manual phone number", async () => {
  const writes = [];
  const timestamp = {serverTimestamp: true};
  const deviceRef = {
    get: async () => ({exists: true, data: () => ({})}),
    set: async (data, options) => writes.push({data, options}),
  };
  const dependencies = {
    db: {
      collection: (name) => {
        assert.equal(name, "phoneDevices");
        return {doc: (id) => {
          assert.equal(id, "phone-device-1234");
          return deviceRef;
        }};
      },
    },
    admin: {firestore: {FieldValue: {serverTimestamp: () => timestamp}}},
  };

  const result = await setManualPhoneNumber({
    deviceId: "phone-device-1234",
    phoneNumber: "+1 (310) 555-0123",
  }, {uid: "admin-1", isAdmin: true, profile: {}}, dependencies);
  assert.equal(result.phoneNumber, "+13105550123");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.manualPhoneNumber, "+13105550123");
  assert.equal(writes[0].data.manualPhoneNumberUpdatedBy, "admin-1");
  assert.deepEqual(writes[0].options, {merge: true});

  await assert.rejects(() => setManualPhoneNumber({
    deviceId: "phone-device-1234",
    phoneNumber: "+13105550123",
  }, {uid: "partner-1", profile: {role: "partner", features: {phone_control: true}}}, dependencies),
  /Only Chargerent administrators/);

  deviceRef.get = async () => ({
    exists: true,
    data: () => ({inventory: {phoneNumber: "+13105550999"}}),
  });
  await assert.rejects(() => setManualPhoneNumber({
    deviceId: "phone-device-1234",
    phoneNumber: "+13105550123",
  }, {uid: "admin-1", isAdmin: true, profile: {}}, dependencies),
  /already reporting its number/);
});

test("allowlists fixed remote screen and tethering controls", () => {
  assert.equal(ALLOWED_OPERATIONS.has("UI_SWIPE"), true);
  assert.equal(ALLOWED_OPERATIONS.has("OPEN_TETHER_SETTINGS"), true);
  assert.equal(ALLOWED_OPERATIONS.has("SET_ALWAYS_ON_HOTSPOT"), true);
  assert.equal(ALLOWED_OPERATIONS.has("SET_HOTSPOT_ENABLED"), true);
  assert.equal(ALLOWED_OPERATIONS.has("SCAN_WIFI_NETWORKS"), true);
  assert.equal(ALLOWED_OPERATIONS.has("CONNECT_WIFI"), true);
  assert.equal(ALLOWED_OPERATIONS.has("OPEN_CAPTIVE_PORTAL"), true);
  assert.equal(ALLOWED_OPERATIONS.has("START_WEBRTC_SCREEN"), true);
  assert.equal(ALLOWED_OPERATIONS.has("SET_WEBRTC_PROFILE"), true);
  assert.equal(ALLOWED_OPERATIONS.has("STOP_WEBRTC_SCREEN"), true);
  assert.equal(ALLOWED_OPERATIONS.has("WAKE_AND_UNLOCK"), true);
  assert.equal(ALLOWED_OPERATIONS.has("SET_TERMINAL_LOCKDOWN"), true);
  assert.equal(ALLOWED_OPERATIONS.has("LAUNCH_PAYMENT_APP"), true);
  assert.equal(ALLOWED_OPERATIONS.has("POWER_OFF"), true);
  assert.equal(HIGH_IMPACT_OPERATIONS.has("POWER_OFF"), true);
  assert.equal(HIGH_IMPACT_OPERATIONS.has("INSTALL_SYSTEM_UPDATE"), true);
  assert.equal(HIGH_IMPACT_OPERATIONS.has("SET_UPDATE_POLICY"), true);
});

test("validates controlled Android update windows and policies", () => {
  assert.deepEqual(normalizeSystemUpdateArguments({}), {timeoutHours: 24});
  assert.deepEqual(normalizeSystemUpdateArguments({timeoutHours: 12}), {timeoutHours: 12});
  assert.throws(() => normalizeSystemUpdateArguments({timeoutHours: 0}), /1 to 72 hours/);
  assert.throws(() => normalizeSystemUpdateArguments({contentUri: "content://untrusted"}),
      /managed Android update window/i);

  assert.deepEqual(normalizeUpdatePolicyArguments({mode: "postponed"}), {mode: "POSTPONED"});
  assert.deepEqual(normalizeUpdatePolicyArguments({
    mode: "windowed",
    startMinutes: 120,
    endMinutes: 240,
  }), {mode: "WINDOWED", startMinutes: 120, endMinutes: 240});
  assert.throws(() => normalizeUpdatePolicyArguments({mode: "later"}), /valid Android update policy/);
  assert.throws(() => normalizeUpdatePolicyArguments({
    mode: "windowed",
    startMinutes: -1,
    endMinutes: 240,
  }), /minutes from midnight/);
});

test("derives payment-app lockdown from the assigned terminal", () => {
  assert.deepEqual(normalizeTerminalLockdownArguments({enabled: false}, {
    terminal: {enabled: true, packageName: "com.chargerent.kiosk"},
  }), {
    enabled: false,
    packageName: "com.chargerent.kiosk",
  });
  assert.throws(() => normalizeTerminalLockdownArguments({enabled: true}, {
    terminal: {enabled: false},
  }), /Enable the Stripe terminal assignment/);
  assert.throws(() => normalizeTerminalLockdownArguments({enabled: "true"}, {
    terminal: {enabled: true},
  }), /enabled value/);
});

test("derives payment-app launch from the assigned terminal", () => {
  assert.deepEqual(normalizePaymentLaunchArguments({
    terminal: {enabled: true, packageName: "com.chargerent.kiosk.test.debug"},
  }), {packageName: "com.chargerent.kiosk.test.debug"});
  assert.throws(() => normalizePaymentLaunchArguments({
    terminal: {enabled: false},
  }), /Enable the Stripe terminal assignment/);
});

test("does not downgrade a confirmed terminal when provisioning completes", () => {
  const updatedAt = {serverTimestamp: true};
  const confirmed = terminalStateAfterAppRestrictions({
    enabled: true,
    state: "ready",
    confirmedAt: 1786850619169,
    message: "Payment app confirmed CA8019 configuration.",
  }, {
    status: "completed",
    requestedEnabled: true,
    lockdownActive: false,
    errorMessage: "",
    updatedAt,
  });
  assert.equal(confirmed.state, "ready");
  assert.equal(confirmed.message, "Payment app confirmed CA8019 configuration.");
  assert.equal(confirmed.lockdownState, "locking");
  assert.equal(confirmed.updatedAt, updatedAt);

  const waiting = terminalStateAfterAppRestrictions({
    enabled: true,
    state: "provisioning",
  }, {
    status: "completed",
    requestedEnabled: true,
    lockdownActive: true,
    errorMessage: "",
    updatedAt,
  });
  assert.equal(waiting.state, "awaiting_app_confirmation");
  assert.equal(waiting.lockdownState, "locked");
});

test("accepts only an exact integrated-app terminal provisioning result", () => {
  const terminal = {
    stationId: "FR8011",
    installationId: "a".repeat(64),
    provisionId: "id-9987807842",
    moduleId: "864253060991866",
    stripeLocationId: "tml_fr_live",
    packageName: "com.chargerent.media.lab",
  };
  const command = {
    stationId: "FR8011",
    arguments: {
      restrictions: {
        provision_id: "id-9987807842",
        module_id: "864253060991866",
        slot_count: 12,
        currency: "eur",
        stripe_mode: "live",
        stripe_account_country: "FR",
        stripe_reader_type: "bbpos_wisepad3",
        stripe_location_id: "tml_fr_live",
      },
    },
  };
  const result = {
    applied: true,
    packageName: "com.chargerent.media.lab",
    terminal: {
      configured: true,
      installationId: "a".repeat(64),
      stationId: "FR8011",
      provisionId: "id-9987807842",
      moduleId: "864253060991866",
      slotCount: 12,
      currency: "eur",
      stripeMode: "live",
      stripeAccountCountry: "FR",
      readerType: "bbpos_wisepad3",
      stripeLocationId: "tml_fr_live",
    },
  };
  assert.equal(terminalCommandResultMatches(terminal, command, result), true);
  assert.equal(terminalCommandResultMatches(terminal, command, {
    ...result,
    terminal: {...result.terminal, stripeMode: "test"},
  }), false);
  assert.equal(terminalCommandResultMatches(terminal, command, {
    ...result,
    terminal: {...result.terminal, installationId: "b".repeat(64)},
  }), false);
});

test("marks integrated kiosk provisioning ready without Device Owner lockdown", () => {
  const updatedAt = {serverTimestamp: true};
  const ready = terminalStateAfterAppRestrictions({
    stationId: "FR8011",
    packageName: "com.chargerent.media.lab",
    state: "provisioning",
  }, {
    status: "completed",
    requestedEnabled: true,
    lockdownActive: false,
    applicationConfirmed: true,
    errorMessage: "",
    updatedAt,
  });
  assert.equal(ready.state, "ready");
  assert.equal(ready.lockdownEnabled, false);
  assert.equal(ready.lockdownState, "not_required");
  assert.equal(ready.message, "Integrated app confirmed FR8011 configuration.");
});

test("encrypts Wi-Fi credentials for only the enrolled phone", () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("rsa", {modulusLength: 2048});
  const publicKeyBase64 = publicKey.export({type: "spki", format: "der"}).toString("base64");
  const normalized = normalizeConnectWifiArguments({
    ssid: "Chargerent Test",
    security: "wpa3",
    passphrase: "private-password",
  }, publicKeyBase64);

  assert.equal(normalized.ssid, "Chargerent Test");
  assert.equal(normalized.security, "wpa3");
  assert.equal(Object.hasOwn(normalized, "passphrase"), false);
  assert.equal(JSON.stringify(normalized).includes("private-password"), false);
  assert.equal(normalized.encryptedCredentials.algorithm, "RSA-OAEP-256-MGF1-SHA1");
  assert.deepEqual(decryptCommandSecret(privateKey, normalized.encryptedCredentials), {
    passphrase: "private-password",
  });

  assert.deepEqual(normalizeConnectWifiArguments({
    ssid: "Guest Wi-Fi",
    security: "open",
  }, ""), {ssid: "Guest Wi-Fi", security: "open"});
  assert.throws(() => normalizeConnectWifiArguments({
    ssid: "Secure Wi-Fi",
    security: "wpa2",
    passphrase: "short",
  }, publicKeyBase64), /8 to 63/);
});

test("builds encrypted CA8019 terminal provisioning without persisting the token", () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("rsa", {modulusLength: 2048});
  const publicKeyBase64 = publicKey.export({type: "spki", format: "der"}).toString("base64");
  const config = terminalConfigForKiosk("CA8019", {
    id: "id-9987807816",
    data: () => ({
      info: {
        address: "4514 Conchita Way",
        city: "Tarzana",
        state: "CA",
        zip: "91356",
        country: "US",
        location: "Test Kiosk",
      },
      hardware: {gateway: "STRIPE", gatewayoptions: "FULLPRICE"},
      pricing: {
        text: "LEASE - SIMPLE DAILY",
        currency: "US",
        symbol: "$",
        kioskmode: "PURCHASE",
        initialperiod: 24,
        authamount: 1,
        dailyprice: 1,
        buyprice: 1,
        overdue: 30,
      },
      modules: [{
        moduleid: "100049231111490591",
        slots: [{position: 1}, {position: 2}, {position: 3}],
      }],
    }),
  });
  assert.equal(config.packageName, "com.chargerent.kiosk.test.debug");
  assert.equal(config.stripeAccountCountry, "US");
  assert.equal(config.stripeReaderType, "stripe_m2");
  assert.equal(config.stripeLocationId, "");
  assert.deepEqual(config.stripeLocationAddress, {
    line1: "4514 Conchita Way",
    city: "Tarzana",
    postal_code: "91356",
    country: "US",
    state: "CA",
  });
  assert.equal(config.moduleId, "100049231111490591");
  assert.deepEqual(config.slotNumbers, [1, 2, 3]);

  const installationToken = "installation-token-that-must-not-be-persisted";
  const encryptedSecrets = encryptCommandSecret({installationToken}, publicKeyBase64);
  const arguments_ = terminalCommandArguments({
    ...config,
    stripeLocationId: "tml_us_test",
  }, encryptedSecrets);
  assert.equal(JSON.stringify(arguments_).includes(installationToken), false);
  assert.equal(arguments_.restrictions.terminal_enabled, true);
  assert.equal(arguments_.restrictions.provision_id, "id-9987807816");
  assert.equal(arguments_.restrictions.stripe_account_country, "US");
  assert.equal(arguments_.restrictions.stripe_mode, "test");
  assert.equal(arguments_.restrictions.stripe_reader_type, "stripe_m2");
  assert.equal(arguments_.restrictions.stripe_location_id, "tml_us_test");
  assert.equal(arguments_.encryptedSecrets.algorithm, "RSA-OAEP-256-MGF1-SHA1");
  assert.deepEqual(decryptCommandSecret(privateKey, arguments_.encryptedSecrets), {
    installationToken,
  });
});

test("creates and reuses a Stripe Terminal location from the kiosk address", async () => {
  const created = [];
  const kioskData = {
    info: {
      address: "4514 Conchita Way",
      city: "Tarzana",
      state: "CA",
      zip: "91356",
      country: "US",
      location: "Tarzana Pilot",
    },
    hardware: {gateway: "STRIPE", gatewayoptions: "FULLPRICE"},
    pricing: {
      text: "LEASE - SIMPLE DAILY",
      currency: "US",
      kioskmode: "PURCHASE",
      initialperiod: 24,
      authamount: 1,
      dailyprice: 1,
      buyprice: 1,
      overdue: 30,
    },
    modules: [{moduleid: "module-us", slots: [{position: 1}]}],
  };
  const kiosk = {
    id: "id-us-terminal",
    data: () => kioskData,
  };
  const options = {
    getStripeClient: ({accountCountry, mode}) => {
      assert.equal(accountCountry, "US");
      assert.equal(mode, "test");
      return {
        accounts: {
          retrieve: async () => ({country: "US"}),
        },
        terminal: {
          locations: {
            create: async (body, requestOptions) => {
              created.push({body, requestOptions});
              return {id: "tml_us_test"};
            },
            retrieve: async (id) => ({id, address: {country: "US"}}),
          },
        },
      };
    },
  };
  const config = await provisionTerminalConfigForKiosk("CA8019", kiosk, options);
  assert.equal(config.stripeAccountCountry, "US");
  assert.equal(config.stripeLocationId, "tml_us_test");
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].body.address, {
    line1: "4514 Conchita Way",
    city: "Tarzana",
    postal_code: "91356",
    country: "US",
    state: "CA",
  });
  assert.equal(created[0].body.metadata.chargerent_station_id, "CA8019");
  assert.match(created[0].requestOptions.idempotencyKey, /^chargerent-terminal-location-test-US-/);

  kioskData.paymentTerminal = {
    stripeLocations: {
      test_US: {
        locationId: config.stripeLocationId,
        addressHash: config.stripeLocationAddressHash,
        accountCountry: "US",
        stripeMode: "test",
      },
    },
  };
  const reused = await provisionTerminalConfigForKiosk("CA8019", kiosk, options);
  assert.equal(reused.stripeLocationId, "tml_us_test");
  assert.equal(created.length, 1);

  const wrongAccountOptions = {
    getStripeClient: () => ({
      accounts: {retrieve: async () => ({country: "CA"})},
      terminal: {locations: {create: async () => ({id: "tml_wrong_account"})}},
    }),
  };
  await assert.rejects(
      provisionTerminalConfigForKiosk("CA8019", kiosk, wrongAccountOptions),
      /address, but the configured Stripe test account is CA/,
  );
});

test("requires the French live account to be verified and charge-enabled", async () => {
  const kiosk = {
    id: "id-fr-terminal",
    data: () => ({
      info: {
        address: "1 Rue de Rivoli",
        city: "Paris",
        zip: "75001",
        country: "FR",
        location: "Paris Pilot",
      },
      hardware: {gateway: "STRIPE", gatewayoptions: "FULLPRICE"},
      pricing: {
        text: "LEASE - SIMPLE DAILY",
        currency: "FR",
        kioskmode: "PURCHASE",
        initialperiod: 24,
        authamount: 2,
        dailyprice: 3,
        buyprice: 30,
        overdue: 30,
      },
      modules: [{moduleid: "module-fr", slots: [{position: 1}]}],
    }),
  };
  const stripeClient = (account) => ({
    accounts: {retrieve: async () => account},
    terminal: {
      locations: {
        create: async () => ({id: "tml_fr_live"}),
      },
    },
  });

  await assert.rejects(
      provisionTerminalConfigForKiosk("FR8011", kiosk, {
        stripeMode: "live",
        packageName: "com.chargerent.media.lab",
        getStripeClient: () => stripeClient({
          country: "FR",
          details_submitted: false,
          charges_enabled: false,
        }),
      }),
      /finish verification and enable live charges/,
  );

  const ready = await provisionTerminalConfigForKiosk("FR8011", kiosk, {
    stripeMode: "live",
    packageName: "com.chargerent.media.lab",
    getStripeClient: () => stripeClient({
      country: "FR",
      details_submitted: true,
      charges_enabled: true,
    }),
  });
  assert.equal(ready.stripeMode, "live");
  assert.equal(ready.stripeLocationId, "tml_fr_live");
});

test("uses only the address country and rejects unsupported or incomplete addresses", () => {
  const kiosk = (country, address = "1 Main Street") => ({
    id: "id-terminal",
    data: () => ({
      info: {address, city: "Paris", zip: "75001", country},
      hardware: {gateway: "STRIPE", gatewayoptions: "FULLPRICE"},
      pricing: {
        text: "LEASE - SIMPLE DAILY",
        currency: "FR",
        kioskmode: "PURCHASE",
        initialperiod: 24,
        authamount: 1,
        dailyprice: 1,
        buyprice: 1,
        overdue: 30,
      },
      modules: [{moduleid: "module-1", slots: [{position: 1}]}],
    }),
  });
  assert.throws(() => terminalConfigForKiosk("GB8009", kiosk("GB")), /unsupported GB/);
  assert.equal(terminalConfigForKiosk("US8009", kiosk("FR")).stripeAccountCountry, "FR");
  assert.throws(() => terminalConfigForKiosk("CA8009", kiosk("")), /country in its physical address/);
  assert.throws(() => terminalConfigForKiosk("FR8009", kiosk("FR", "")), /complete physical address/);
});

test("keeps French test terminals in the configured EUR currency", () => {
  const kiosk = {
    id: "id-fr-terminal",
    data: () => ({
      info: {
        address: "212 Rue de Rivoli",
        city: "Paris",
        state: "FR",
        zip: "75001",
        country: "FR",
      },
      hardware: {gatewayoptions: "FULLPRICE"},
      pricing: {
        text: "PURCHASE - SIMPLE DAILY",
        currency: "FR",
        symbol: "€",
        kioskmode: "PURCHASE",
        initialperiod: 24,
        authamount: 2,
        dailyprice: 4,
        buyprice: 30,
        overdue: 30,
      },
      modules: [{moduleid: "module-fr", slots: [{position: 1}]}],
    }),
  };
  const config = terminalConfigForKiosk("FR8011", kiosk);

  assert.equal(config.stripeAccountCountry, "FR");
  assert.equal(config.stripeMode, "test");
  assert.equal(config.stripeReaderType, "bbpos_wisepad3");
  assert.equal(config.currency, "eur");
  assert.equal(config.amountCents, 3000);

  const live = terminalConfigForKiosk("FR8011", kiosk, {stripeMode: "live"});
  assert.equal(live.stripeMode, "live");
  assert.equal(live.stripeAccountCountry, "FR");
  assert.equal(live.stripeReaderType, "bbpos_wisepad3");
  assert.equal(live.currency, "eur");
  assert.equal(live.amountCents, 3000);
});

test("selects only region-supported mobile Stripe readers", () => {
  assert.equal(terminalReaderType("US"), "stripe_m2");
  assert.equal(terminalReaderType("FR"), "bbpos_wisepad3");
  assert.equal(terminalReaderType("CA"), "bbpos_wisepad3");
  assert.throws(() => terminalReaderType("FR", "stripe_m2"), /not supported.*FR/);
  assert.throws(() => terminalReaderType("US", "bbpos_wisepad3"), /not supported.*US/);
});

test("accepts US M2 live mode and keeps unsupported Canadian live mode blocked", () => {
  const usKiosk = {
    id: "id-us-live-approved",
    data: () => ({
      info: {
        address: "1 Main Street",
        city: "Los Angeles",
        state: "CA",
        zip: "90001",
        country: "US",
      },
      hardware: {gatewayoptions: "FULLPRICE"},
      pricing: {
        text: "PURCHASE - SIMPLE DAILY",
        currency: "US",
        kioskmode: "PURCHASE",
        initialperiod: 24,
        authamount: 2,
        dailyprice: 4,
        buyprice: 30,
        overdue: 30,
      },
      modules: [{moduleid: "module-us", slots: [{position: 1}]}],
    }),
  };
  const config = terminalConfigForKiosk("US8012", usKiosk, {stripeMode: "live"});
  assert.equal(config.stripeMode, "live");
  assert.equal(config.stripeAccountCountry, "US");
  assert.equal(config.stripeReaderType, "stripe_m2");
  assert.equal(config.currency, "usd");
  const caData = usKiosk.data();
  caData.info.country = "CA";
  caData.pricing.currency = "CA";
  assert.throws(() => terminalConfigForKiosk("CA8019", {...usKiosk, data: () => caData},
      {stripeMode: "live"}), /requires US Stripe M2 or French WisePad 3/);
});

test("requires a boolean always-on hotspot setting", () => {
  assert.deepEqual(normalizeHotspotArguments({enabled: true}), {enabled: true});
  assert.throws(() => normalizeHotspotArguments({enabled: "true"}), /enabled value/);
});

test("requires the Chargerent relay before starting a WebRTC screen", () => {
  const normalized = normalizeWebRtcStartArguments({
    sessionId: "webrtc-test-session",
    offerSdp: "v=0",
    iceServers: [
      {urls: ["stun:stun.l.google.com:19302", "stun:untrusted.example:19302"]},
      {
        urls: ["turns:turn.chargerentstations.com:5349?transport=tcp"],
        username: "1700000600:operator:nonce",
        credential: "short-lived-credential",
      },
    ],
  });
  assert.deepEqual(normalized.iceServers[0].urls, ["stun:stun.l.google.com:19302"]);
  assert.equal(normalized.iceServers[1].username, "1700000600:operator:nonce");
  assert.throws(
      () => normalizeWebRtcStartArguments({
        sessionId: "webrtc-stale-session",
        offerSdp: "v=0",
        iceServers: [{urls: ["stun:stun.l.google.com:19302"]}],
      }),
      /dashboard is out of date/,
  );
});

test("normalizes managed phone identifiers", () => {
  assert.equal(normalizeDeviceId(" 06a0b983b8a221fe "), "06a0b983b8a221fe");
  assert.equal(normalizeStationId(" us0118 "), "US0118");
  assert.throws(() => normalizeStationId("kiosk 1"));
});

test("canonical JSON matches the Android sorted-key contract", () => {
  assert.equal(
      canonicalJson({z: [true, null, 4], a: {b: "two", a: 1}}),
      "{\"a\":{\"a\":1,\"b\":\"two\"},\"z\":[true,null,4]}",
  );
  assert.deepEqual(normalizeArguments({enabled: true}), {enabled: true});
  assert.equal(
      canonicalJson({offer: "a=https://example.com/path"}),
      "{\"offer\":\"a=https:\\/\\/example.com\\/path\"}",
  );
});

test("allows only versioned Chargerent Agent update packages", () => {
  const update = normalizeAppUpdateArguments({
    httpsUrl: "https://chargerentstations.com/portal/mdm/remote-agent-v1.2.0.apk",
    sha256: "A".repeat(64),
    versionCode: 15,
    versionName: "1.2.0",
  });
  assert.equal(
      update.httpsUrl,
      "https://chargerentstations.com/portal/mdm/remote-agent-v1.2.0.apk",
  );
  assert.equal(update.sha256, "a".repeat(64));
  assert.throws(() => normalizeAppUpdateArguments({
    ...update,
    httpsUrl: "https://example.com/remote-agent-v1.2.0.apk",
  }), /Only official Chargerent Agent releases/);
  assert.throws(() => normalizeAppUpdateArguments({
    ...update,
    sha256: "not-a-checksum",
  }), /valid Agent package SHA-256/);

  const kioskUpdate = normalizeAppUpdateArguments({
    httpsUrl: "https://chargerentstations.com/media-kiosk/remote/releases/chargerent-media-lab-v0.8.0-hosted.apk",
    sha256: "B".repeat(64),
    versionCode: 29,
    versionName: "0.8.0-hosted",
  }, {
    deviceKind: "integrated_kiosk",
    packageName: "com.chargerent.media.lab",
  });
  assert.equal(kioskUpdate.versionName, "0.8.0-hosted");
  assert.equal(kioskUpdate.sha256, "b".repeat(64));
  assert.throws(() => normalizeAppUpdateArguments({
    ...kioskUpdate,
    httpsUrl: "https://chargerentstations.com/portal/mdm/remote-agent-v0.8.0.apk",
  }, {
    deviceKind: "integrated_kiosk",
    packageName: "com.chargerent.media.lab",
  }), /Only official Chargerent Agent releases/);
  assert.throws(() => normalizeAppUpdateArguments({
    ...kioskUpdate,
    httpsUrl: "https://chargerentstations.com/media-kiosk/remote/releases/chargerent-media-lab-v0.8.0-hosted.apk",
  }), /Only official Chargerent Agent releases/);
});

test("signs a command with an Android-compatible P-256 public key", () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"});
  const privateKeyPem = privateKey.export({type: "pkcs8", format: "pem"});
  const command = {
    id: "phone-GET_LOCATION-123456",
    operation: "GET_LOCATION",
    issuedAt: 1730000000000,
    expiresAt: 1730000120000,
    arguments: {},
  };
  const signature = Buffer.from(signCommand(command, privateKeyPem), "base64");
  assert.equal(
      crypto.verify(
          "sha256",
          Buffer.from(canonicalCommandPayload(command), "utf8"),
          publicKey,
          signature,
      ),
      true,
  );
  assert.equal(
      controllerPublicKeyBase64(privateKeyPem),
      publicKey.export({type: "spki", format: "der"}).toString("base64"),
  );
});

test("enrollment codes are stored as deterministic hashes", () => {
  assert.equal(enrollmentHash("123-456"), enrollmentHash("123456"));
  assert.equal(enrollmentHash("123456").length, 64);
});

test("creates six-digit numeric enrollment codes", () => {
  for (let index = 0; index < 100; index += 1) {
    assert.match(createEnrollmentCode(), /^\d{6}$/);
  }
});

test("accepts only six numeric enrollment digits", () => {
  assert.equal(normalizeEnrollmentCode(" 123456 "), "123456");
  assert.equal(normalizeEnrollmentCode("123-456"), "123456");
  assert.throws(
      () => normalizeEnrollmentCode("ABC-123"),
      /Enter the 6-digit enrollment code/,
  );
  assert.throws(
      () => normalizeEnrollmentCode("12345"),
      /Enter the 6-digit enrollment code/,
  );
});

test("allows the same phone to resume a committed enrollment", () => {
  const deviceId = "06a0b983b8a221fe";
  assert.equal(canResumeEnrollment({state: "used", deviceId}, deviceId), true);
  assert.equal(canResumeEnrollment({state: "used", deviceId: "different-phone"}, deviceId), false);
  assert.equal(canResumeEnrollment({state: "pending", deviceId}, deviceId), false);
});

test("authenticates the exact signed request body from an enrolled phone", async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("ec", {namedCurve: "prime256v1"});
  const publicKeyBase64 = publicKey.export({type: "spki", format: "der"}).toString("base64");
  const deviceId = deviceIdFromPublicKey(publicKeyBase64);
  const timestamp = Date.now();
  const nonce = "0123456789abcdef0123456789abcdef";
  const rawBody = Buffer.from('{"data":{"inventory":{}}}', "utf8");
  const signature = crypto.sign(
      "sha256",
      Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), rawBody]),
      privateKey,
  ).toString("base64");
  const headers = {
    "x-phone-device": deviceId,
    "x-phone-timestamp": String(timestamp),
    "x-phone-nonce": nonce,
    "x-phone-signature": signature,
  };
  const deviceRef = {
    async get() {
      return {
        exists: true,
        data: () => ({enrollmentState: "enrolled", publicKey: publicKeyBase64}),
      };
    },
  };
  const db = {
    collection: () => ({doc: () => deviceRef}),
  };
  const req = {
    rawBody,
    body: JSON.parse(rawBody.toString("utf8")),
    get: (name) => headers[String(name).toLowerCase()] || "",
  };

  const authenticated = await authenticateDeviceRequest(req, {db});
  assert.equal(authenticated.deviceId, deviceId);
  assert.equal(authenticated.deviceRef, deviceRef);
});

test("accepts bounded live JPEG screen updates", () => {
  const expiresAt = Date.now() + 120_000;
  const screen = normalizeScreenUpdate({
    dataUrl: "data:image/jpeg;base64,/9j/2Q==",
    width: 1080,
    height: 2400,
    capturedAt: Date.now(),
    sessionId: "session-12345678",
    sequence: 3,
    live: {active: true, expiresAt, intervalMs: 1200},
  });
  assert.equal(screen.live.active, true);
  assert.equal(screen.live.expiresAt, expiresAt);
  assert.equal(screen.sequence, 3);
  assert.throws(() => normalizeScreenUpdate({
    dataUrl: "https://example.com/frame.jpg",
    sessionId: "session-12345678",
    live: {active: true, expiresAt},
  }));
});

test("accepts bounded WebRTC answers without persisting signaling credentials", () => {
  const expiresAt = Date.now() + 120_000;
  const screen = normalizeScreenUpdate({
    sessionId: "webrtc-session-1234",
    webrtc: {
      sessionId: "webrtc-session-1234",
      state: "connecting",
      expiresAt,
      answerSdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
      width: 1080,
      height: 2400,
      rotation: 0,
      inputAvailable: true,
      profile: {longEdge: 720, fps: 24, bitrateKbps: 1800},
    },
  });
  assert.equal(screen.webrtc.state, "connecting");
  assert.equal(screen.webrtc.answerSdp.startsWith("v=0"), true);
  assert.equal(screen.webrtc.inputAvailable, true);
  assert.equal(Object.hasOwn(screen.webrtc, "iceServers"), false);
  assert.throws(() => normalizeScreenUpdate({
    sessionId: "webrtc-session-1234",
    webrtc: {sessionId: "webrtc-session-1234", state: "unknown", expiresAt},
  }));
});

test("preserves the WebRTC SDP line terminator", () => {
  const answerSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n";
  const screen = normalizeScreenUpdate({
    sessionId: "webrtc-session-1234",
    webrtc: {
      sessionId: "webrtc-session-1234",
      state: "connecting",
      expiresAt: Date.now() + 120_000,
      answerSdp,
    },
  });
  assert.equal(screen.webrtc.answerSdp, answerSdp);
});

test("creates short-lived authenticated TURN credentials", () => {
  const now = 1_700_000_000_000;
  const result = createTurnIceConfiguration(
      "partner:user",
      "test-turn-secret",
      now,
      "fixednonce",
  );
  const username = "1700000600:partner_user:fixednonce";
  const expectedCredential = crypto.createHmac("sha1", "test-turn-secret")
      .update(username)
      .digest("base64");

  assert.equal(result.expiresAt, 1_700_000_600_000);
  assert.deepEqual(result.iceServers[0].urls, [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302",
  ]);
  assert.deepEqual(result.iceServers[1], {
    urls: [
      "turns:turn.chargerentstations.com:5349?transport=tcp",
      "turns:turn.chargerentstations.com:5349?transport=udp",
    ],
    username,
    credential: expectedCredential,
  });
  assert.throws(
      () => createTurnIceConfiguration("partner", "", now, "fixednonce"),
      /relay is not configured/,
  );
});

test("a new live session resets the prior frame sequence", () => {
  const nextScreen = completedCommandScreenUpdate(
      "START_LIVE_SCREEN",
      {
        sessionId: "new-session",
        active: true,
        expiresAt: 123456,
        intervalMs: 1200,
      },
      {sessionId: "old-session", sequence: 42, live: {active: false}},
  );
  assert.equal(nextScreen.sessionId, "new-session");
  assert.equal(nextScreen.sequence, 0);
  assert.equal(nextScreen.live.active, true);
});

test("scopes phone control to the account's kiosk relationship", () => {
  const admin = {isAdmin: true, profile: {}};
  const partner = {
    isAdmin: false,
    profile: {role: "partner", clientId: "Partner-A", features: {phone_control: true}},
  };
  const client = {
    isAdmin: false,
    profile: {role: "user", clientId: "Client-A", features: {phone_control: true}},
  };
  const disabled = {
    isAdmin: false,
    profile: {role: "partner", clientId: "Partner-A", features: {}},
  };

  assert.equal(hasPhoneControlAccess(admin), true);
  assert.equal(hasPhoneControlAccess(partner), true);
  assert.equal(hasPhoneControlAccess(disabled), false);
  assert.equal(canAccessKiosk(partner, {info: {rep: "partner-a", client: "other"}}), true);
  assert.equal(canAccessKiosk(partner, {info: {rep: "partner-b"}}), false);
  assert.equal(canAccessKiosk(client, {info: {client: "CLIENT-A"}}), true);
  assert.equal(canAccessKiosk(client, {info: {client: "Client-B"}}), false);
});
