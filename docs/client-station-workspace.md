# Client station workspace

The client-transfer subset is deployed as described in
`releases/2026-10-25-client-transfers.md`. Shared fleet settings and their save
endpoints remain local. No station was transferred as part of that release.

Client profiles contains a **Station settings** tab for V2 stations and stations
with a verified integrated Chargerent app assignment. The dashboard edit shortcut
opens the selected client/station here. V1 keeps its existing dashboard editor.

The left column lists every assigned station across profile sections. Each
eligible card shows Place as text with a pencil icon. The icon opens a focused
popup with Save, Cancel and Escape support; Place changes never rename Location. A matching edit pencil beside each kiosk address opens that kiosk's address override editor and returns keyboard focus to the icon when closed.
Info (account, partner and address settings), Hardware, Pricing, Forms, Marketing and Analytics are client defaults for eligible stations. Info includes Location, Address, City, State, postal code, Country, coordinates, Auto-Geocode and Location Type. Each kiosk can override these address fields in **Location & pricing** or restore the latest client address defaults. Place and Wi-Fi remain station-specific. The same dialog supports a full pricing override. Selecting another card does not change the client-default draft. V1 stations remain excluded.

Development: V2 module Wi-Fi changes now start from the icon-only Wi-Fi button inside the dashboard’s module-details card, to the left of the SSID. **Apply to all modules on this station** is unchecked by default, targeting only the module whose button was clicked. Checking it targets the entire station. Confirmation requires fresh SSID telemetry and a heartbeat from each selected module plus the matching command result; unrelated modules need not reconnect. A saved SSID or acknowledgement alone cannot show success. The operation times out after three minutes, rejects changed station/module assignments, and requires the selected modules online. Credentials stay in memory and are cleared from the form after sending; the popup does not write Wi-Fi settings directly. This change is local and has not been deployed.

The existing backend `wifichange` handler always publishes to all station modules. Single-module requests on multi-module stations therefore first send a credential-free `wificapabilities` probe and require `wifiScopeVersion: 1` plus `moduleScope: true` before using the distinct `modulewifichange` action. Older servers receive no scoped credentials or fallback station-wide command. All-module changes and stations with just one module remain compatible with `wifichange`.

`scripts/build-module-wifi-scope.cjs` stages the matching Node-RED routing, target validation and per-module persistence without deploying. The local candidate in `tmp/module-wifi-20261213/scoped-flow-candidate.private.json` was prepared from the saved-flow comparison, because the live editor API returned HTTP 401 during the audit. Before any future backend release, regenerate it from a fresh authenticated live runtime export, back up the active flow and use the current deployment revision. The backend update has not been activated. Single-module confirmation writes only that module’s `moduleWifi` settings; common station Wi-Fi defaults change only when every module was targeted.

`kiosk_getClientSettings` reads the client's current fleet and saved shared values.
Before the first save, values come from the first eligible station in station-ID
order; existing differences are shown in the editor. A save through
`kiosk_saveClientSettings` writes that section to every eligible station and to
server-only `clientStationSettings/{clientId}` in one transaction. Pricing defaults preserve any `kiosk.clientSettingsOverrides.pricing` snapshot. Address defaults preserve `kiosk.clientSettingsOverrides.location`; a null location override follows client Info. On the first Info save, differing existing kiosk addresses become overrides, while matching or unset locations follow the default. The default editor shows client address/pricing defaults even when its first station has an override. `locationDefaultsVersion: 1` marks actively saved client address defaults; older Info/Wi-Fi templates cannot overwrite station locations or network credentials during assignment. A station with an existing physical address retains it as an override when assigned to a client with active address defaults; a station without a location inherits those defaults. Device IDs,
provision IDs, module inventory, terminal serials and payment-account bindings are
preserved. These are device identities rather than shared form settings. The
client-wide settings document is not directly readable or writable by clients,
partners or admins; access goes through authenticated, permission-checked APIs.

The client read response advertises `locationDefaults: 1`; older services show address defaults disabled. Station reads include the current client address defaults, a defaults hash and a location override hash. Location-only edits and resets use `kiosk_updateSection` / `kiosk_httpUpdateSection` with `locationOnly: true`, preserving assignment, owner, partner, Place, Wi-Fi and pricing. Stale defaults, metadata-only override changes and transfers cannot silently replace an address. Client address geocoding runs once before fleet writes; custom kiosk coordinates remain unchanged. Restoring address defaults clears only the address override and uses the latest client Info.

The duplicate Gateway selector is removed from client Pricing. The Credit card terminal choice sets `hardware.gateway`; **Payment mode** sits at the top of the Pricing section above Currency and controls `hardware.gatewayoptions`. Apollo's Scanner only control appears with Barcode when applicable. These settings remain
stored in `hardware.gateway`, `hardware.gatewayoptions`, `hardware.scannerOnly`.
Saving Pricing commits its pricing values and gateway controls atomically; saving
Hardware does not commit a gateway draft. Existing gateway mappings, rate formulas
and local checkout validation are retained. Kiosk/backend consumers need no field
migration. The V1 editor retains its original placement.

The Pricing tab is ordered **Online → Checkout → Pricing**. Online has its own indigo panel, describes operating with or without internet, and saves the existing `pricing.online` flag. Text is presented as compact pricing structure cards with tier examples calculated from the current amounts. Selecting a card saves the existing `pricing.text` plan code and regenerates its rates. Event Comp remains available only for local checkout. Checkout has six selectable cards: Credit card, Barcode, RFID, Phone, QR code and Button. At least one remains selected. Button is exclusive; selecting another card clears Button. `pricing.checkoutMethods` is saved alongside consistent `cardCheckout`, `barcodeCheckout`, `rfidCheckout`, `phoneCheckout`, `qrCheckout` and `offline` flags. Sierra selection appears inside Barcode and remains client-scoped.

The existing `pricing.uids` inputs are inside RFID, preserving leading zeroes, legacy indexed objects and previously saved entries. Selecting only Button, Barcode, RFID, or a Barcode/RFID combination disables and greys out the pricing fields. Rates are retained for future paid checkout. Adding Card, Phone or QR enables pricing again. Online, checkout selection, Sierra setup and RFID UIDs remain editable independently of the grey pricing fields. The same behavior applies to kiosk override forms.

Pricing examples explain each structure's variables and show actual return charges, including tax, rather than just listing tier endpoints. The variable hints cover Auth Amount, Daily Price, Buy Price, Lease Amount, Tax Rate, Initial Period and Overdue in client and station override forms. Single-day structures switch to Buy Price after the last 24h tier even if Overdue is later. Mixed structures replace the initial tier price rather than adding it to the daily total. Event Simple explicitly identifies its shared time-based billing with Lease daily and its separate end-of-day display instruction; Event Comp shows zero settlement even for a late or missing return. Lease Amount is identified as lease/commission reporting, not a guest rental charge. Payment mode explains which amount is held or collected. Blank-field examples are marked as samples and never populate the form. The examples are checked against the existing V2 return-charge function; they do not change charging behavior.

QR and RFID choices are stored, but the native direct-control checkout still requires their respective mobile/reader integrations. QR-only and RFID-only native configurations fail closed instead of falling through to a free release. An explicit Button-only configuration uses payment-free checkout even when an inactive Event Comp tariff is retained; legacy Event Comp card checkout remains unchanged.

The Credit card card contains one radio group: **P68**, **APO**, **Stripe M2**, **Stripe Wisepad** and **Nayax micro**. One model is saved as `pricing.cardTerminal` (`p68`, `apollo`, `stripe_m2`, `bbpos_wisepad3` or `nayax_micro`) and projected to `hardware.cardTerminal` / `hardware.gateway`. Terminal serials, reader registrations, Stripe accounts and other payment bindings remain specific to each kiosk. Choosing the model records configuration; pairing and payment activation still use the station's existing setup flow.

Selecting M2 or Wisepad immediately shows Touch and Stripe offline card payment switches below that terminal, without an additional dropdown or explanatory paragraphs. Offline limits appear when enabled; offline collection remains available only for local billing and is disabled for Event Comp. Methods requiring Touch keep that switch on. The same controls appear in station pricing overrides. The grey-pricing explanatory note is removed while the disabling behavior remains.

Touch now saves in Pricing, rather than through the app profile's former interaction selector. New app edits drop the legacy `checkout.touch` value. Preview and publication respect a terminal-aware `pricing.touch` or explicit kiosk override before considering older app-profile values. Legacy app Touch remains a fallback for stations not yet saved through the terminal editor.

Every kiosk can override the client terminal choice in its own pricing dialog. Defaults are resolved first; saved kiosk overrides are applied last. Client default saves and profile publication preserve kiosk overrides, including prices, terminal choice and an explicitly overridden Touch setting. Publication rechecks the current station record in the transaction rather than trusting an earlier browser snapshot. Client publication can still update UI/content while the kiosk retains its own checkout configuration.

`kiosk_getClientStation` includes the current client defaults and separate hashes for station pricing and client defaults. `kiosk_saveStationPricing` / `kiosk_httpSaveStationPricing` save a full custom pricing snapshot on one authorized station, or restore the latest client defaults. Save client Pricing once before adding overrides. Stale station/default changes and client transfers require reload and never silently overwrite a draft. Transferring a station clears the former client's override metadata. Its address, Place, coordinates and Wi-Fi stay with the station.

Station geographic edits use the existing update endpoint with `locationOnly: true`. Only location fields are accepted; owner, partner and accounting fields cannot be changed through that path. Existing geocoding runs only for the edited station. Wi-Fi uses the station-scoped Wi-Fi save. These controls are gated by `clientStationLocations: 1` and `clientStationPricingOverrides: 1` so older services cannot accept unguarded writes.

Station owner branding has its own Brand tab beside Campaigns. One client-wide choice
replaces the station-card selectors and the Hardware control. Existing kiosks with
different owner brands require an explicit shared choice. The selection is a local
browser draft scoped to the user and client; it also updates the app screen
previews for every matching kiosk. It stays separate from station records, shared
Hardware saves and app profile publication. Future assigned kiosks use the same
client draft. Backend integration is deferred, so changing this tab makes no
station-brand API calls and does not change kiosk backgrounds or wallpapers live.

Shared app/profile drafts, individual/selected/all publication and campaigns keep
their existing controls. Settings work on mobile. Station editors retain access
without gaining profile publication or station transfer permission. Drafts persist
across client and section selection; leaving the workspace warns before loss.
When the connected service does not advertise `clientStationSettings: 1`, the
shared layout is available for preview with saves disabled. This also makes the
local dev layout reviewable before deploying its matching function changes.


## Screen tabs and publication targets

Both **Kiosk screen** and **Chargerent app** remain available. Visibility comes
only from the stations currently assigned to the selected client:

- Existing V2/legacy screen software uses **Kiosk screen**.
- A currently bound integrated kiosk uses **Chargerent app**, even when it also
  has a `hardware.screen` value. It does not receive legacy screen or access-PIN
  publications. Separate Apollo/P68 terminal editors retain their gateway rules.
- Mixed clients see both editors; an empty client sees neither. A saved app draft
  alone does not keep the app tab visible after its final app station moves away.

The dashboard uses the current `integratedKioskStationIds` index to replace stale
station capability flags. `uiProfile_list` now builds that index from reciprocal
`phoneKioskAssignments` and `phoneDevices` links, with the registered device kind
taking precedence over older inventory reports. Missing, moved, mismatched or
managed-phone bindings do not qualify as integrated kiosks.

The same section-target predicate drives tab visibility, individual publish
buttons, selected publish lists and Publish all. The scoped publication function
rechecks client ownership and current bindings inside its Firestore transaction.
A station converted to the integrated app after the page loaded cannot receive a
stale legacy screen publication. Invalid mixed target lists fail before any
profile/kiosk writes or commands. App publications continue through app releases;
legacy screen publications continue through their existing `uichange` path.

These dashboard and Functions changes are local only. Release `uiProfile_list`
and `uiProfile_apply` (callable and HTTP wrappers) with the dashboard when a
production release is authorized. No backend function or station was changed
live for this update.

## Assignment and concurrency

Only admins see **+ Add station** and **Change client** on each eligible station
card. **Change client** opens the station directly, reads its current assignment,
and lets the administrator choose an existing destination client, including an
empty client. Cancel and Escape do not write. A concurrent move requires a fresh
review before retrying. The card leaves its old client after a successful move;
the success message names the actual destination client.

An existing assignment is read freshly and
displayed in the switch-client dialog before confirmation. The assignment API:

- checks unique station/provision identity, V2 or current integrated-app eligibility,
  destination-client existence, reviewed owner and assignment revision;
- commits the kiosk owner and `kioskAccess` projection together;
- applies the destination client's explicitly saved shared sections, including
  pricing/gateway values, as described in the confirmation popup;
- preserves Place, terminal identity, payment-account/device bindings and rentals;
  sections with no saved destination values retain their existing configuration;
- removes old UI publication references and records an ownership boundary;
- retains former station/receipt context in server-only `kioskClientAssignments`;
- rejects stale sessions, including a station moved away and later moved back.

Normal info saves cannot change the client. Non-admins cannot change the managing
partner. Settings saves compare a server-issued section hash and reviewed owner/
revision for Place edits. Shared saves also verify the complete fleet membership,
assignment versions and the section baseline across every station. They require
edit access to the entire eligible fleet and fail atomically if any station's
settings or eligibility changed. The atomic limit is 240 stations; larger clients
fail without a partial write. Saving one section does not refresh another dirty
section's reviewed baseline. A failed save retains the draft; **Reload shared
settings** explicitly discards it and reloads the baseline. Ownership projection triggers re-read the current
kiosk transactionally, so delayed events cannot restore old access.

Current-client rental queries start at the assignment boundary; Firestore rules
enforce the same constraint. Mixed-owner historical summary documents are not
read by the new client; its dashboard uses bounded raw records instead. Admin and
managing-partner history remains available. Undated legacy failures are excluded
from a transferred client's scope because their owner cannot be proven. Existing
rentals/payment records are not moved or repriced. Legacy receipt context resolves
the station/client/publication as of the rental time.

## Companion media service and release gate

Matching local changes are in:
`/Users/georgegazelian/Documents/ChatGPT/Chargerent Media app/lab/`.

Ownership checks bypass the status cache, and app-profile cache entries include
the assignment epoch. After a transfer the media reader returns a neutral station
owner background rather than the previous client's campaign. Legacy client-wide
app publications are not adopted automatically. A new station-specific app
publication and an explicit new-client campaign publication are separate actions.
Retired foreign campaign assignments cannot block that new publication or expose
the former client's media in its editor. Offline devices require a later sync;
server completion does not prove physical adoption.

Transfers fail closed until `server/clientStationWorkspace` has both
`mediaClientTransfers: 1` and `rentalOwnershipRules: 1`. `uiProfile_list` advertises
`clientStationAssignment: 1` only with that gate. These markers must be set only
after the companion media reader, ownership rules, receipt/assignment functions
and their deployment checks have been verified. No readiness markers were written
to production during the original local work. The approved transfer-only release
now enables these markers after its scoped deployment checks; see the release
note above. Place editing uses `stationSettings: 1`;
shared settings use the separate `clientStationSettings: 1` capability. Deploy
both callable and HTTP versions of the two shared-settings functions with the
private-document rules before enabling shared saves. No deployment was performed.

## Local validation

- `npm run test:client-station-workspace`
- `npx playwright test --config=playwright.resilience.config.js tests/e2e/client-station-workspace.spec.js tests/e2e/app-profile-publishing.spec.js tests/e2e/client-campaigns.spec.js`
- `scripts/client-station-rules.test.mjs` and `scripts/client-station-emulator.test.mjs`
  run against a local Firestore emulator with project ID
  `demo-client-station-workspace`; they skip without `FIRESTORE_EMULATOR_HOST`.
- Companion media tests include `lab/test/client-station-transfer.test.mjs`,
  `firestore-client-profile-source.test.mjs`, `firestore-station-source.test.mjs`
  and existing campaign tests.

The Vite-only sample fixture is
`/portal/tests/fixtures/client-station-workspace.html`. It uses local in-memory
sample data and cannot modify Firebase, send commands or move a real kiosk.

## Verification result

The shared-settings update passed 229 dashboard/backend unit checks, including
gateway and pricing compatibility checks, 26 browser flows, and three real
Firestore transaction/security checks. These cover fleet-wide section saves,
Place popup save/cancel/stale edits, gateway storage and independent drafts,
concurrent writers, assignments, original rental ownership and private settings.
Targeted lint and a production build also pass. The earlier broader dashboard
suite has one existing reset-label mismatch ("Reload transaction flow" versus
"Reload UI"), reproduced before the workspace changes and left unchanged.

The subsequent tab-targeting update passed 246 unit checks and the tab/client/
publishing browser flows. The broader browser checks also cover branding and
app drafts. A standalone panel-height test still reports 307 px at a 15% setting
where it expects 288 px; its 39 local dependencies include none of the modules
changed for tab targeting. That separate sizing behavior was left unchanged.
