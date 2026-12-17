# V1 kiosk provisioning

The provisioning page offers US, Canada and France for ordinary kiosks and AI booths. Country is sent as `info.country` (`US`, `CA`, `FR`); selecting a country also sets the matching currency and symbol (`US`/`$`, `CAN`/`$`, `EUR`/`€`). Country defaults replace blank or known headquarters defaults, preserving manually entered client and address details.

Ordinary V1 kiosk station IDs are assigned by the provisioning server. A typed or stale `stationid` must not override that allocation. The page describes the requested country prefix without claiming that an ID is already reserved. AI booths retain their existing dashboard-assigned IDs.

UI mode uses `MEDIA` and `UI`, matching the existing kiosk editor. Audio and quarantine units retain their lowercase values. Connection hostnames and serial device paths preserve their case.

`buildProvisionPayload` calculates `pricing.rate` before confirmation, removes legacy module-version data and adds the normal modules/Wi-Fi defaults. The page snapshots that payload for review and submits the same object after confirmation. Canceling does not send a command.

## Verification

```sh
node --test scripts/provisioning-station-id.test.mjs
npx playwright test --config=playwright.resilience.config.js tests/e2e/v1-provisioning.spec.js
```

The isolated fixture captures commands in memory. It never provisions a real station. Desktop and phone checks cover country/currency selection, mode/audio/unit selection, recalculated rates, preservation of entered client data, cancellation and equality of the reviewed and submitted payload. The same browser checks also passed against the compiled release using the existing live shared components.

## Published page fix

Release `v1-provisioning-20261208-r1` changes only provisioning behavior. The release builder uses the current live App exports for shared forms, confirmation, gateway, branding and pricing; unrelated JavaScript modules change only their asset URLs. All 52 published files passed public SHA-256 verification. No backend flow deployment or restart was needed.

Server release and index backup:

- `/home/george/dashboard-releases/v1-provisioning-20261208-r1/`
- `/home/george/dashboard-releases/v1-provisioning-20261208-r1/backup/index.html`

The previous asset graph remains available; restoring that index rolls back the page release. No MDM installers were copied or removed. Storage preflight found 13.36 GiB free and no retention candidates.

The Google Node-RED runtime was online, but its live flow API required an editor login. Its saved flow was inspected only as a fallback: `send provision` removes a caller-supplied station ID and forwards the kiosk, including `info.country`, to `admin/req-provision`. No Google backend flow was edited. A fresh hardware provisioning run has not been performed.

## Completed Station 11 correction

Disneyland Paris, Station 11 was corrected from `US0943` to `FR1011` on both the kiosk and backend. The provision ID remains `id-3780864185`. Country is `FR`; the three module IDs and `modules.list` are `FR1011m1`, `FR1011m2`, `FR1011m3`. Pricing, rate tiers and UI settings were preserved.

The kiosk's authenticated live Node-RED context was verified before and after the change. Live-flow, live-kiosk, saved-flow and persisted-context backups were created on the selected Odroid under `/home/odroid/.node-red/codex-backups/us0943-to-fr1011-20261208/`. A temporary guarded repair flow updated only the selected identity and country fields. The temporary nodes were removed and the original live flow graph was restored exactly.

The persisted context file was checked before restarting `nodered.service`. After the restart, the process ID had changed and the authenticated live runtime and persisted configuration both still reported `FR1011`, country `FR`, the original provision ID and the three corrected module IDs. Pricing and UI settings matched the pre-change snapshot.

Fresh backend heartbeats reported the corrected identity. Firestore verification found exactly one `FR1011` kiosk, using the original document/provision ID, and zero `US0943` kiosk records. The temporary `stationIdReservations/FR1011` reservation was removed when the backend identity was committed. No rentals were recorded against the old ID in the scoped pre-change checks, and no rental records were modified.

Non-secret verification evidence is in `tmp/us0943-fr1011-20261208/verification.json` and `backend-verification.json`. Private configuration snapshots in that directory must not be printed or included in a release. No Amazon relay files, processes or configuration were modified.

The final device heartbeat still reported `FR1011` / `FR`. The task tunnel was closed, with relay loopback port 7070 confirmed no longer listening.

## Completed FR1011 screen initialization

FR1011 initially remained on a loading spinner because it had no applied Disney UI profile and no schema-v2 `global.languages`. Its live renderer rejected that missing data with `global_languages_schema_v2_required`.

Disney profile `disneyparis`, version 27, was applied specifically to FR1011. The device loaded and acknowledged that profile, initialized the English start screen and loaded the English, French and Spanish language bundles. The current shared Disney profile was not edited or globally published. Station identity, provision ID, pricing, hardware and access settings were preserved. The live and persisted profile and language data were verified.

A fresh physical-display capture confirmed that the spinner was replaced by the Disneyland Paris / Station 11 rental start screen, with START, rental prices, language selection, map, terms and information controls. Verification evidence and the capture are in `tmp/fr1011-ui-apply-20261208/verification.json` and `fr1011-disney-v27.jpg`. The kiosk configuration backup is `/home/odroid/.node-red/codex-backups/fr1011-disney-ui-20261208/`.

The screen-profile task’s temporary SSH tunnel was closed and relay loopback port 7070 was confirmed no longer listening.

## Automatic V1 client-screen setup

The V1 page now prepares the selected client's screen snapshot before confirmation. The reviewed JSON includes the profile ID/version, schema-v2 languages, a fresh provisioning-attempt ID and the calculated rate structure. Missing or ambiguous client profiles and incomplete language bundles stop the request before station allocation. The canonical client profile can be used without globally publishing its draft or updating other kiosks. Kiosk-owned UI mode/version/creation fields are preserved.

The authenticated `v1Provisioning_httpPrepare`, `v1Provisioning_httpStart`, `v1Provisioning_httpStatus` and `v1Provisioning_httpRetry` endpoints use the existing dashboard admin/MFA checks. Private `v1Provisioning` jobs and `v1ProvisioningActive` pointers keep attempts separate and prevent a second active setup for the same provision ID. Progress survives a page reload. A screen-setup retry uses the existing station identity and reviewed profile; it does not send another station-allocation command.

The Google coordinator captures the flow delivered in the selected kiosk's normal provisioning response, preserves its existing nodes and adds the V1 startup check. It loads the reviewed client UI through the normal change-UI command, waits for a matching device response and allows the profile to persist before installing startup support through the existing targeted flow-update route. A missing or incompatible base flow remains an explicit setup failure. A bounded update retry requires another current device response; it never broadcasts an update to all stations.

The startup check restores `global.languages`, the default locale and profile globals from the persisted client snapshot, initializes the existing start-screen renderer and acknowledges only after the language and pricing rendering checks pass. Missing saved profile/language data requests the pinned snapshot from the Google coordinator. Completed checks do not repeatedly reset an operating screen.

Readiness is stored in the dedicated provisioning job; routine full-document kiosk heartbeats cannot erase it.

**Ready** requires a device acknowledgement matching the current attempt, station ID, provision ID, client, profile ID/version/hash, schema-v2 language bundle, all configured locales, default locale and successful screen initialization. A server provisioning-success message or an older profile acknowledgement cannot make the page Ready. Country/station-prefix mismatches also stop setup.

Source and checks:

- `functions/v1Provisioning.js` and `functions/v1ProvisioningService.js`
- `server/v1-provisioning/worker.cjs` and `protocol.cjs`
- `scripts/v1-kiosk-bootstrap.cjs`
- `scripts/v1-provisioning-flow.test.cjs` runs the complete new-device coordinator sequence with isolated Firestore/MQTT fixtures and the actual startup/acknowledgement function code.

```sh
node --test functions/v1Provisioning.test.js functions/v1ProvisioningService.test.js scripts/v1-kiosk-bootstrap.test.cjs scripts/v1-provisioning-coordinator.test.cjs scripts/v1-provisioning-flow.test.cjs scripts/provisioning-station-id.test.mjs
npx playwright test --config=playwright.resilience.config.js tests/e2e/v1-provisioning.spec.js
```

All 19 Node tests and the three source-browser and three compiled-release browser checks passed. The tests cover missing profiles/languages, stale and incomplete acknowledgements, country/rate preservation, no duplicate active setup, targeted flow installation, startup recovery and Ready gating.

## Deployment and live verification

- Dashboard release: `/home/george/dashboard-releases/v1-provisioning-20261208-r2/`; all 52 published files passed public SHA-256 checks. The mode, country and rate-confirmation fixes remain included. Shared live modules were preserved apart from asset URLs.
- Google service: `chargerent-v1-provisioning.service`, running `/usr/local/bin/node /home/george/v1-provisioning/current/worker.cjs`; release `20261208-r5`, state/backups under `/home/george/v1-provisioning/state/`.
- Only the four new provisioning HTTP functions were deployed, from an isolated copy of the deployed profile-function source plus the new modules. Unrelated local function changes were excluded. All four endpoints rejected unauthenticated requests.
- Storage preflight passed with over 13 GiB free. No MDM installers or dependency archives were copied. The current coordinator and recent compatible rollback source releases are retained.
- The existing Google Node-RED process remained online with the same process ID. Its editor HTTP check passed, but its authenticated live-flow API was unavailable without an editor login. No Google Node-RED flow or PM2 restart was used; the coordinator is a separate service using the configured broker connection, verified with actual device messages.

FR1011 (`id-3780864185`) passed a fresh Disney v27 setup attempt. The device loaded English, French and Spanish, validated the start screen and sent the matching acknowledgement before the backend marked the job Ready.

For the startup test, the derived language/selection caches were deliberately removed and their absence on disk was verified while the desired client profile remained intact. After restarting kiosk Node-RED, its process ID changed and the startup check restored all three languages, selected English and sent a new successful screen acknowledgement. A fresh display capture confirmed the Disneyland Paris / Station 11 start screen, START button and correct pricing. Pricing, hardware, access settings and station identity were preserved.

The temporary test nodes and hold controls were removed. The kiosk flow graph was restored exactly to the production startup-check version, including its nine added support nodes. Persisted language data and successful initialization were verified again.

A new station ID was not allocated during this verification: the new-device provisioning sequence was exercised with isolated fixtures, and actual hardware/profile/startup behaviour was verified on FR1011. Non-secret evidence is under `tmp/v1-auto-profile-20261208/`, including the job result, restart proof, cleanup proof, public asset verification and `fr1011-startup-verified.jpg`. Private kiosk/flow backups remain on the selected kiosk under `/home/odroid/.node-red/codex-backups/v1-profile-bootstrap-20261208/`; do not print or include those in releases.


The task emergency SSH tunnel was closed through `admin/req-emergency`. Two successful read-only relay checks confirmed no listener on port 7070. The legacy Firestore `ssh` flag remained true at the final check; actual socket state was used to verify closure.

## LIVE master flow 536

The server LIVE master was updated from `535 09/29/26` to **`536 12/08/26`** through the existing `admin/req-liveflow` publisher. The actual server-served 535 master was retrieved through the normal flow-update response protocol using a unique non-device target, then backed up before modification. A station export was not used as the release base.

The master grew from 4,108 to 4,117 nodes. Changes consist of the nine generic startup-check nodes, the three existing UI connections and the LIVE version marker. Every unrelated node was preserved. The new bootstrap nodes contain no FR1011 identity, client-specific profile data or temporary recovery controls.

The publication script checked the current server copy against the backed-up source immediately before publishing. It then read the master back through the same server response protocol and compared the complete served flow with the prepared release. Both the served master and Firestore `server/flow_current` reported `536 12/08/26`. The verified semantic payload SHA-256 is `f0538133cc8132bb2419ee95205a7e71c160fda9f7f794c2d05be1e38de1ad82`.

Coordinator release `20261208-r5` recognizes startup support already included in a new kiosk's initial master. It skips the follow-up flow installation while continuing to require the matching device profile/language/screen acknowledgement before Ready. The fallback remains available for older provisioning templates. The complete integration fixture covers both paths, and all 21 relevant Node tests passed.

Build/validation code is `scripts/build-v1-master-flow.cjs`, with tests in `scripts/build-v1-master-flow.test.cjs`. Safe release audit and publication proof are in `tmp/v1-master-flow-20261208/`. Private full-flow source, release and read-back copies are retained on Google under `/home/george/v1-master-flow-20261208/`; do not print or commit those configuration exports. The existing Google Node-RED process stayed online without a restart, and the coordinator service was verified active on release r5.
