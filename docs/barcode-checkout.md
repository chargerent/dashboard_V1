# Client-specific barcode checkout

The Android scanner reads a code; it does not decide whether that code may borrow a charger. Approval is selected from the station's saved client (`info.client`), never from client/provider fields sent by a kiosk.

## Station flow

1. Installer selects **Barcode** in Checkout options. Card and Barcode can be offered together; Button remains exclusive. Direct control and touchscreen checkout are required.
2. Customer opens Barcode checkout and scans the attached CROWN HID keyboard scanner. Leading zeroes are preserved. Raw codes stay in memory and the HTTPS approval request; they are not written to the journal, rentals, receipts, or activity logs.
3. Station durably reserves one charger and transaction before POST `/v1/barcode/authorize`. The installation bearer token authenticates the station.
   For a library client, the backend resolves the permanent item barcode allocated from that client's pool. An unassigned item cannot request a Sierra checkout.
4. Server selects the client's connector. Only an explicit approved response produces an expiring `vend` command bound to station, installation, provision ID, transaction, pricing, client, board, slot, and charger ID.
5. Station verifies that command immediately before sending the motor command. Barcode checkout never falls through to free Button checkout and never switches to another item after a failed release.
6. Confirmed dispense, definite failure, uncertain outcome, and confirmed physical return enter the durable backend outbox. Connectivity loss never triggers a second dispense or an automatic reversal of an uncertain loan.

## Client configuration

### Dashboard configuration

Client profiles → Station settings → Pricing is ordered **Online → Checkout → Pricing**. Checkout cards cover Credit card, Barcode, RFID, Phone, QR code and Button. Button is exclusive; all other selections may be combined. Selecting Barcode reveals **Add Sierra SIP2 integration** inside that card. The Sierra switch saves independently to `clientBarcodeIntegrations/{CLIENT_ID}` with an explicit `clientId`; Save Pricing saves checkout availability into the client defaults and eligible kiosks. Each kiosk retains `pricing.barcodeCheckout` and resolves the shared Sierra settings through its saved `info.client`. Location-specific pricing overrides are preserved when defaults change. Pricing fields are greyed out for Barcode/RFID/Button-only selections without clearing stored rates; approved RFID UIDs belong to the separate RFID card.

Selecting the integration adds a client-wide **Sierra SIP2** tab. Existing `library_sierra` configurations appear selected without migration. An administrator can configure the authenticated HTTPS connector endpoint and exact token audience, environment, Sierra host/port, TLS/server name, institution ID (AO), current location (AP), SIP2 login (CN), Secret Manager login/certificate references, and checkout station allowlist. Sierra's terminal password (AC) remains blank and checksum/error checking is required by its protocol. See the [official Sierra setup guide](https://documentation.iii.com/sierrahelp/Content/sgcir/sgcir_sip2_selfcheck.html).

Connection settings save to the existing private `clientBarcodeIntegrations/{CLIENT_ID}` document, with transport fields under `sip2`. **This dashboard addition stores setup; it does not implement, deploy or test the live SIP2 connector.** The connector must load these server settings and resolve the secret references using its own service identity. Raw passwords and certificate contents are not accepted by the dashboard or returned by its settings API. The existing private mock flow remains supported.

The tab displays available/assigned/imported counts and accepts up to 200 distinct item barcodes per batch, preserving leading zeroes. Client profile editors can import their own library-issued barcodes and confirm existing catalog records. Administrators configure automatic allocation and its station allowlist. The pool may be configured before it is filled. Imports reuse the existing transactional allocator, preserving permanent charger mappings and supporting test-to-ready promotion. Live checkout still requires confirmed Sierra catalog entries.

`librarySierra_settings` / `librarySierra_httpSettings` expose authenticated `read`, `select`, `save`, `pool`, and `import` actions. The `librarySierraSettings: 1` profile capability gates the UI. Connection and allocation saves compare independent version hashes; inventory consumption and imports do not invalidate allocation-settings versions. Station ownership is rechecked inside the settings transaction. Endpoint/environment changes are blocked while there are unclosed loans or pending deliveries; larger histories require an operator-managed migration.

Removing the integration checkbox stores `selected: false`: it stops new authorizations and allocations while retaining the pool, mappings, settings and enabled connector's return delivery. It does not delete an integration or recycle barcodes. Disabling the connector itself also pauses callback delivery. Authorization rechecks its configuration inside the loan transaction so a concurrent configuration change cannot create a loan using stale routing.

Private server configuration is in `clientBarcodeIntegrations/{CLIENT_ID}`. Supported adapter kinds are `library_sierra` and `webhook`, using the common HTTPS connector contract. Other client business rules live in their own connector, without an Android app change.

Fields: `kind`, `enabled`, `endpoint`, optional `audience`, optional `stationIds`. No provider URL, credentials or approval policy comes from a scanned code or kiosk payload. Server calls use a Google service identity token; the receiving connector must validate the token's issuer/audience and allow the expected calling service account. Keep provider secrets on the connector. Authentication reference: https://docs.cloud.google.com/run/docs/authenticating/service-to-service

Example **disabled** library configuration:

```json
{"kind":"library_sierra","enabled":false,"status":"awaiting_sierra_connection"}
```

The station can be provisioned with Barcode selected while the integration is disabled. Borrowing stays unavailable until the connector is enabled and reachable.

## Connector protocol (schemaVersion 1)

`authorize` contains `requestId`, `barcode`, `transactionId`, `installationId`, `stationId`, `provisionId`, `clientId`, `pricingVersion`, `board`, `slot`, and `chargerId`. For `library_sierra`, it also contains the server-resolved `itemBarcode`, which the connector must use as Sierra's item identifier. `barcode` is the patron card and `chargerId` remains the factory serial used for motor control. Preserve both barcodes as strings. Use `requestId` as a durable idempotency key. An approval means the client has authorized the **specific item** for release, not merely recognized the code.

Return exactly `{requestId, decision:"approved", authorizationId:"<opaque-provider-reference>"}` or `{requestId, decision:"declined"}`. An uncertain/malformed reply locks that request for reconciliation and is never automatically retried as a new checkout. A grant expires 30 seconds after approval and is never extended by replay.

Outbox calls contain `operation:"outcome"` with `outcome:"rental"|"failed"|"uncertain"`, the original authorization ID, provider authorization reference, transaction, charger, station, time, optional dispatch time and hardware attempts. Return calls contain `operation:"return"`, original authorization ID, transaction, charger, return station and confirmed return time. Returning at a different station still routes to the original client's connector.

Every callback uses its own stable `requestId` and must be idempotent. Reply `{ack:requestId,resolved:true}` only after the external operation is confirmed. A confirmed rental or failed release keeps the station's approval lock until that resolved acknowledgment arrives. The connector must reconcile an ambiguous library checkout before issuing any further loan. An `uncertain` dispense remains held until a physical inspection resolves it. A return acknowledgment must mean the external check-in is durable; temporary failures remain queued.

Library outcome/return callbacks include the original authorization's frozen `itemBarcode`. They retain it even if a charger moves stations or its current registry needs repair. Mock authorizations cannot deliver callbacks after the connector is switched to live mode; finish and verify test loans before changing environments.

Approval requests are in `barcodeCheckoutRequests`, station holds in `barcodeCheckoutStationLocks`, delivery jobs in `barcodeCheckoutOutbox`. The existing `localStation_reconcile` worker retries up to three due outbox deliveries after its normal billing and return work. The station refreshes server configuration every 30 seconds, so enabling a completed client connector does not require provisioning again. Do not manually delete a hold to retry a disputed release.

## Verification and limits

Build 127 / 0.9.76-hosted adds scanner checkout on the CTS18. App source is staged from the installed build 126 to avoid unrelated unpublished changes. Public installer promotion is separate.

The scanner is enumerated as CROWN Barcode KeyBorad FS, USB VID 0461 / PID 4d81. Input is accepted only on the customer barcode screen, with Enter/CR/LF framing and bounded length. Other HID scanners require a verified input-device profile.

This implements the station and approval contract. It does not implement Sierra SIP2 or establish PLS connectivity. Physical barcode-to-vend-to-return testing still requires provisioning, an enabled connector, a mapped test charger and a real charger in the cabinet.

## Automatic library item allocation — deployed for US6001, 2026-11-01

`libraryItemBarcodes.js` allocates from a centrally stored library pool when the authenticated station reports a complete, fresh online inventory. It does not depend on Sierra being enabled: stock can be registered while credentials are pending. The pool must be enabled separately and explicitly allow the reporting station.

- `libraryBarcodePools/{CLIENT_ID}` holds the available queue, assigned/imported counts, enabled state and station allowlist. Maximum available queue: 5,000 strings; import in batches of up to 200.
- `libraryItemBarcodes/{hash([clientId,itemBarcode])}` retains every imported barcode with `state: available|assigned` and `catalogState: test|ready`. Assignment removes the barcode from the available queue and marks this record assigned; records are retained for audit.
- `libraryChargerItems/{hash(chargerId)}` permanently binds the factory ID to one client's item barcode, with the first station, installation and assignment time.

Allocation and inventory projection share one Firestore transaction. Simultaneous detections cannot assign the same barcode twice; repeated scans and heartbeats reuse the existing mapping. Moving between stations, returning, disappearance and reimporting an assigned barcode never release or replace the mapping. A charger owned by another library is flagged for review and cannot consume a second barcode. Pool exhaustion leaves new chargers `awaiting_barcode` and preserves existing mappings. A later refill is picked up on the next fresh inventory report. No motor action is triggered by assignment.

The dashboard inventory projection includes server-resolved `libraryItemBarcode` / `libraryItemBarcodeState` on slots, plus `libraryBarcodeInventory` counts, low-pool flag (fewer than 20 available), waiting chargers and ownership conflicts. The Sierra SIP2 profile tab adds pool management and a visible low-stock notice; automatic low-pool notifications remain separate.

Import only library-issued numbers reserved for chargers. Valid-looking numbers alone do not create Sierra records. Entries default to test-only and are accepted only with a server connector configured `mode: mock`. A confirmed existing Sierra item record is required before marking an entry `ready` for live checkout. Reimport with `--catalog-ready` promotes the same entry without changing its charger or returning it to the pool.

Operator tool (run from the dashboard repository; commands below are dry runs):

```bash
node functions/scripts/library-barcode-pool.js --action import --client SMCL --project node-red-alerts --actor george --file '/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/infrastructure/library-sierra/smcl-mock-item-barcodes.json'
node functions/scripts/library-barcode-pool.js --action enable --client SMCL --project node-red-alerts --actor george --stations US6001
node functions/scripts/library-barcode-pool.js --action status --client SMCL --project node-red-alerts
```

Mutations execute only with `--apply`. Import files are JSON arrays of exact strings, preserving leading zeroes. Import starts with automatic allocation disabled; enabling the pool does not enable borrowing or connect to Sierra. Use a library-confirmed production file and `--catalog-ready` for live catalog records. There is no automatic recycling or reassignment operation.

On 2026-11-01, the user authorized importing the supplied sheet and making US6001 ready for testing. All 60 unique item barcodes were imported as `catalogState: test`. The allocator is now deployed in API revision `localstationapi-00025-bos` and worker `localstation-reconcile-00015-xir`, with automatic allocation restricted to US6001. Its fresh inventory assigned charger `LC9609040162` to item `39041121576994`; 59 remain available and 1 is assigned.

SMCL's connector is enabled only for US6001 with `mode: mock`, endpoint `https://librarysierramock-hqnnmh3unq-uc.a.run.app/`, and the matching origin as audience. This authenticated private mock service is revision `librarysierramock-00002-kez`. It approves only test patron `00000006001001`; test patron `00000006001002` and all unknown codes are declined. The live station offer reports `barcodeReady: true`; a declined-card request passed through the real station API and connector with no vend command or outstanding hold. The actual station screen reached **Library card / Ready to scan**. A physical scan/ejection/return remains to be tested.

The complete import manifest is `/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/infrastructure/library-sierra/smcl-item-barcodes-from-vincent.json`; initial import readback is beside it in `pool-import-verification-20261101.json`. Current deployment evidence and scannable test cards are under `/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/output/us6001-library-mock-20261101/`. Connector behavior and lifecycle are documented in the infrastructure's `mock-connector/README.md`. Actual Sierra SIP2 connectivity and PLS catalog records remain pending.

No APK update is required for the existing complete inventory reports. Existing Firestore rules already prevent browser/station writes to these server-owned collections.

## Rental card library barcode tooltip

Confirmed library rentals freeze `barcodeProvider: library_sierra`, `libraryItemBarcode`, and `barcodeMode` on the existing rental document, using the original server approval binding. The rental card shows `Library barcode: <number>` when hovering over its charger SN only when `checkoutMethod: barcode` and `barcodeProvider: library_sierra` are present with a valid barcode string. The tooltip preserves leading zeroes and uses the loan snapshot after returns or station/client changes. Other barcode adapters and ordinary card rentals keep their existing charger SN tooltip and navigation.

The US6001 test rental was backfilled from its matching immutable approval after validating station, installation, transaction, pricing, client and charger. Its library item barcode is `39041121576994`. Frontend artifacts, guarded activation/rollback script, metadata backfill audit and backend release evidence are under `/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/output/library-rental-tooltip-20261101/`.

Published 2026-11-01: API revision `localstationapi-00026-ziw` saves the library fields on future rentals; the dashboard import map selects `RentalsPage-library-barcode-8a33eed27117.js`. Public artifact hashes and the existing rental's metadata were verified. The backend passed 129 tests; the desktop hover test covers linked/static charger SNs, English/French labels, preserved navigation, and exclusion of webhook/card rentals.

## Sold-out navigation and library rejection copy — 2026-11-01

Android build 131 / `0.9.80-hosted` keeps touchscreen stations on Start when stock is exhausted. Pressing Start opens the choices with a disabled red **Sold out** Rent button; Return stays available. A fresh transition to no stock returns an idle choice screen to Start, and inactivity still returns the choices to Start. Pending reservations, authorizations, payment and uncertain-release recovery retain their existing handling; direct-tap stations retain their existing sold-out screen.

API revision `localstationapi-00027-nen` is ACTIVE. A declined `library_sierra` request now returns `reason: library_ineligible` and **Client is not eligible. Please speak to a librarian.** Build 131 uses that explicit reason for its title and body. Other barcode providers retain their existing copy, and hardware failures never become eligibility rejections.

The signed build passed 760 unit tests, debug/release lint with zero errors, and emulator UI checks for Start, disabled red Sold out, Return, inactivity, and library-only rejection copy. The backend passed 130 tests. Artifacts are in `/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/output/us6001-soldout-library-copy-20261101/`. Build 131 was installed on US6001 through wireless ADB after verifying device serial 2512020467950 and the compatible signer. App data and enrollment were preserved. Package metadata and cloud inventory confirm version 131, controller ready, one charger present, no pending/uncertain release, and Start visible. Start, the Rent/Return choices and Cancel were checked on the station. Build 131 has not been promoted to the public installer.

### US6001 follow-up: build 132 / `0.9.81-hosted`

Build 132 is installed only on US6001. It retains build 131's UI changes and restores the earlier Lita return-retry correction missing from the CTS18 baseline: each physical return is recorded once per occupancy cycle, retries are ACKed without restarting the notice or creating reports, legacy receipts/proof are retained, and one-controller return ACKs target the gateway. Its 767 unit tests and release lint passed. Installed APK bytes match the signed tested artifact; original rental/return data and enrollment were verified through installation and reboot.

Automatic wireless ADB recovery is configured for the current Android-approved network. One intentional idle reboot recovered ADB automatically through `approved_network`, returned to Start and resumed the controller. This verifies recovery and the software correction; the original automatic cold-reset trigger remains unconfirmed. Retained diagnostics continue. Current source and verification are under `/Users/georgegazelian/Documents/ChatGPT/Library kiosk integration/output/us6001-return-recovery-20261101/`. No public installer, backend API or other station was changed by this follow-up.
