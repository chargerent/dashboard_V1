/* eslint-env node */
const {HttpsError} = require("firebase-functions/v2/https");
const {normalizeDeviceId, normalizeDeviceKind, normalizeStationId} = require("./phoneControl");

const cleanStation = (value) => value ? normalizeStationId(value) : "";
const activeStates = new Set(["queued", "delivered", "running"]);

async function removePhoneAssignment(data, authState, {db, admin}, {deletePhone = false} = {}) {
  if (authState?.isAdmin !== true) {
    throw new HttpsError("permission-denied", "Only Chargerent administrators can remove phones.");
  }
  if (data?.confirmed !== true) {
    throw new HttpsError("failed-precondition", "Confirm this phone action before continuing.");
  }
  const deviceId = normalizeDeviceId(data?.deviceId);
  if (typeof data?.expectedStationId !== "string") {
    throw new HttpsError("invalid-argument", "The displayed phone assignment is required.");
  }
  const expectedStationId = cleanStation(data.expectedStationId);
  const deviceRef = db.collection("phoneDevices").doc(deviceId);
  return db.runTransaction(async (tx) => {
    const deviceSnapshot = await tx.get(deviceRef);
    if (!deviceSnapshot.exists) throw new HttpsError("not-found", "Managed phone was not found.");
    const device = deviceSnapshot.data() || {};
    const stationId = cleanStation(device.stationId);
    if (stationId !== expectedStationId) {
      throw new HttpsError("aborted", "This phone's assignment changed. Refresh and try again.");
    }
    if (normalizeDeviceKind(device.deviceKind || device.inventory?.deviceKind, {allowLegacy: true}) !== "managed_phone") {
      throw new HttpsError("failed-precondition", "These actions are available for managed phones only.");
    }
    if (device.pendingAssignment || device.assignmentTransitionOutcome?.commandId) {
      throw new HttpsError("failed-precondition", "Wait for the current assignment change to finish.");
    }
    const [assignments, pendingAssignments, installations, commands, enrollments, stationAssignment] = await Promise.all([
      tx.get(db.collection("phoneKioskAssignments").where("deviceId", "==", deviceId)),
      tx.get(db.collection("phoneKioskAssignments").where("pendingDeviceId", "==", deviceId)),
      tx.get(db.collection("kioskInstallations").where("deviceId", "==", deviceId)),
      tx.get(db.collection("phoneDeviceCommands").where("deviceId", "==", deviceId)),
      tx.get(db.collection("phoneDeviceEnrollments").where("deviceId", "==", deviceId)),
      stationId ? tx.get(db.collection("phoneKioskAssignments").doc(stationId)) : null,
    ]);
    if (pendingAssignments.docs.length || assignments.docs.some((doc) =>
      doc.id !== stationId || doc.data()?.pendingDeviceId) ||
      (stationAssignment?.exists && stationAssignment.data()?.deviceId !== deviceId)) {
      throw new HttpsError("failed-precondition", "The phone has a conflicting assignment. Refresh and try again.");
    }
    if (commands.docs.some((doc) => activeStates.has(doc.data()?.status) &&
      (!Number(doc.data()?.expiresAt) || Number(doc.data()?.expiresAt) > Date.now()))) {
      throw new HttpsError("failed-precondition", "Wait for the current phone command to finish.");
    }
    const inventory = device.inventory || {};
    if (inventory.media?.checkoutBusy === true) {
      throw new HttpsError("failed-precondition", "Finish the current checkout before removing this phone.");
    }
    if (device.terminal?.enabled === true || inventory.stripeTerminal?.configured === true ||
      inventory.m2Terminal?.configured === true || inventory.terminalLockdownActive === true ||
      inventory.terminalLockdownDesired === true || device.terminal?.lockdownEnabled === true ||
      installations.docs.some((doc) => doc.data()?.active === true)) {
      throw new HttpsError("failed-precondition",
          "Turn off Run Stripe terminal on this phone, save, and wait for confirmation before removing it.");
    }
    if ((device.screen?.live?.active === true && Number(device.screen.live.expiresAt || 0) > Date.now()) ||
      (["awaiting_permission", "starting", "connecting", "connected", "disconnected"].includes(device.screen?.webrtc?.state) &&
      Number(device.screen?.webrtc?.expiresAt || 0) > Date.now())) {
      throw new HttpsError("failed-precondition", "Stop the live screen session before removing this phone.");
    }
    // Invalidate old enrollment codes so they cannot restore a removed binding.
    for (const enrollment of enrollments.docs) tx.delete(enrollment.ref);
    for (const assignment of assignments.docs) tx.delete(assignment.ref);
    if (deletePhone) {
      tx.delete(deviceRef);
    } else {
      tx.update(deviceRef, {
        stationId: null,
        assignmentState: "unassigned",
        market: device.market || stationId.slice(0, 2),
        activeCommandId: null,
        assignmentError: admin.firestore.FieldValue.delete(),
        unassignedAt: admin.firestore.FieldValue.serverTimestamp(),
        unassignedBy: authState.uid,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    return {ok: true, deviceId, stationId: "", previousStationId: stationId, deleted: deletePhone,
      message: deletePhone ? "Phone deleted from Mobile Device Management." : "Phone moved to Unassigned inventory."};
  });
}

const unassignPhone = (data, auth, dependencies) => removePhoneAssignment(data, auth, dependencies);
const deletePhone = (data, auth, dependencies) => removePhoneAssignment(data, auth, dependencies, {deletePhone: true});

module.exports = {unassignPhone, deletePhone};
