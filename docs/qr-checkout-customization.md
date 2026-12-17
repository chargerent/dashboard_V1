# US QR checkout landing-page customization

The existing Checkout methods → QR code card now contains **Customize landing
page**. The shared client settings editor saves client defaults; a station's
pricing editor saves a station-only override. Presentation saves are independent
of Save Pricing and never enable a rental method or change prices.

The local YYZ revision adds **Rate presentation**. The YYZ / Rogers preset uses
the original free-rental presentation with the station's actual deposit and
non-return amount, plus its 24-hour deadline. It is valid only for a single free
24-hour tier and one-day authorization-only plan; other plans display their
actual rate table. Existing schema-3 profiles without this field retain the
rate-table presentation. The authenticated editor now returns public pricing
previews per station, and its station selector preserves individual overrides.
Prices are read when the editor loads and explicitly labeled as saved station
rates; reload to refresh. Neither the preview nor an appearance save edits prices.
The saved-preview route also uses the requested station's real prices.

The current permission rule requires the verified dashboard identity to be an
administrator whose saved username is `chargerent`. Clients, partners, other
administrators, disabled accounts and unauthenticated callers cannot read or save
these settings. This intentionally follows the owner's Chargerent-only request.
Both callable and HTTP handlers resolve the actual authenticated profile and MFA
policy before the service checks access. Browser-provided role flags have no effect.

Editable settings include the logo, colors, English/Spanish copy, offered/default
language, and visibility of the charger image, instructions and FAQ. Schema 2 adds
independent Apple Pay, Google Pay and credit-card-form switches, an optional
required customer-details form (first/last name, email, phone), editable HTTPS Help
URL, and an inactivity redirect switch, timeout, warning and destination. Existing
schema-1 profiles retain their branding and acquire the explicit new defaults.
All payment methods may be disabled; the page then shows payment unavailable.
Turning a method on cannot activate billing, guarantee wallet eligibility or
enable checkout by itself.

Pricing disclosures, terms consent and Help remain visible. Prices, holds,
availability, merchant selection and payment activation are outside this contract.
The customer form is before payment when enabled; when disabled it collects no
contact details. Preview data stays in component memory and is discarded when
the dialog closes. Preview card fields are disabled and never collect real cards.

## Storage and ownership

`qrCheckoutProfiles` is server-only, including for browser administrators.
`qrCheckout_getProfile`/`qrCheckout_httpGetProfile` and
`qrCheckout_saveProfile`/`qrCheckout_httpSaveProfile` enforce access, strict schema
validation, revision checks, inherited-default checks and current station/client
bindings. A transfer invalidates the station's previous owner-specific override.
Only presentation documents are written. Existing kiosk, pricing, rental,
payment and Canadian records are untouched.

`qrCheckout_publicPage` is a GET-only, no-store projection for a single US station.
It returns the effective profile and current valid USD pricing from the existing
rental pricing resolver, plus resolved support and terms URLs. The current client
ID is included in those URLs so the help service can select that client's terms.
It does not expose credentials, controller bindings or editor audit fields.
Unsupported/missing pricing stays unavailable.
The US service supplies fresh hardware availability independently of this public
projection. US8015 was the initial owner-approved live test. US8016–US8018 were added
for the New York venue rollout on December 9, 2026 (Pacific).

## Customer page

Website source: the `codex/us-qr-landing` worktree of `chargerent-site`, currently
at `/Users/georgegazelian/Projects/chargerent-us-qr-landing`.
`/r/US...` loads the projection from the existing US `node-red-alerts` project.
No Canadian API, database, merchant account or infrastructure is used.
The preview accepts validated draft messages only from the dashboard origin
(and loopback origins during development). Such messages can update only the
isolated design preview, never a real station page or saved document.

Help defaults to `https://chargerentstations.com/help/chargerent`. Every resolved
Help URL sets `source=qr_landing_page`, even if a pasted URL had no source or a
different source. Links to the published Chargerent help page also set
`stationid`, `lang`, `brand=chargerent`, `phone=US` and the current `client`. This
matches the help-page chat and the published help service's entry-point contract.
The guest page combines Terms & Help into this single link. The Help page provides
access to the current client terms.
Client identity is resolved server-side, not accepted from guest query strings.

The default idle policy is 30 seconds, with a 10-second warning and redirect to
`https://charge.rent/`. The editor allows 15–7200 seconds and a shorter 0–60 second
warning. Activity resets the clock; elapsed background time counts. Customer-form
and payment dialogs pause redirection. Preview mode displays the intended
destination when tested and never automatically navigates away. The server
validates public HTTPS destinations and supports `{stationId}`/`{language}`.

`functions/qrCheckoutProfile.mjs` is the canonical presentation contract. The
website keeps a byte-identical portable copy via its
`scripts/sync-qr-checkout-contract.mjs <dashboard-path> [--check]` script.

## Local review and verification

1. Run `node scripts/qr-checkout-preview.mjs` (loopback port 4320).
2. Run the website on 4318. Its ignored `.env.local` points only development
   requests at the local fixture API; production always uses the US project.
3. Run Vite on 4321 and open
   `/portal/tests/fixtures/qr-checkout-customizer.html`.
4. Choose Pricing → QR code → Customize landing page. The Account selector
   demonstrates the UI permission boundary; backend unit tests independently
   verify denied direct reads/writes.
5. **Open saved preview** opens `/r/preview?station=US0000` using the saved local
   fixture profile. The embedded preview follows unsaved valid drafts instead.

The fixture uses the real profile service with an in-memory sample station and
does not authenticate against Firebase or access real customers, hardware or
payments. Sample saves last only for that fixture service's lifetime.

Focused checks: `node --test functions/qrCheckoutProfiles.test.js
scripts/checkout-methods.test.mjs scripts/client-station-workspace.test.mjs`.
Dashboard build, relevant lint, website typecheck/build and browser interaction
checks complete the validation. The dedicated Functions, server-only Firestore
rules, scoped dashboard graph and website are published as of December 8, 2026
(Pacific). Existing QR redirects are
unchanged by this implementation.

See [the CA8000 comparison](qr-checkout-ca8000-audit.md) for the read-only Amazon
inspection and the remaining US rental/receipt integration boundary.

## US8015 test-station release

Published December 8, 2026 (Pacific): the guest page and public projection API are
live, and the QR collection's browser-deny rules were applied as an exact patch
to the current production rules. The dashboard customizer and authenticated
read/save handlers are still local and require their own scoped release.

The owner requested CA8019 become US8015 and its old screen assignment be removed.
`kiosks/id-9987807816` now has station ID US8015 and the original CT3 module ID
`100049231111490591`. Hardware, provision ID, pricing and all 43 historical rental
documents were preserved; one rental remained open under its original CA8019
billing identity. The old screen is unassigned and its two active test
installations were revoked without deleting historical installation records.
CA8019 is reserved as the retired QR alias; US8015 is reserved for this test kiosk.

Both legacy URLs on `chargerent.online/stations/qr` with `id=CA8019` or `id=US8015`
now return 302 to `https://charge.rent/r/US8015`. The owner-requested redirect
changed only the checkout host's Nginx QR rule and reloaded Nginx; its Node app was
not restarted. The protected `chargerent.io` relay was untouched. Existing three
ChargeDrops aliases and CA8000 were verified after the change. No new Canadian
foundation infrastructure was changed.

Online payment is disabled. The existing test pricing has a $1 cap and later
tiers above $1, so the public resolver correctly omits pricing. Rates were not
silently repaired. A reviewed test offer and commissioned US rental adapter are
required before payment or dispensing tests. No payment, refund or physical vend
was performed by this release.

The website build used the live source plus the QR files, preserving the current
quote/contact implementation and public build configuration. Compilation moved
locally because the website VM has about 1 GB RAM. Website release/rollback files
are at `/home/george/charge.rent-releases/us-qr-us8015-r1`; the previous build is
`.next-release-form-20261129`, and the active build is
`.next-release-us-qr-us8015-r1`. The temporary standby server was stopped and PM2
state saved. Amazon's original QR config is backed up under
`/home/ubuntu/chargerent/backups/us8015-qr-test-r1`.

The isolated public Function release uses supported Gen1 Node.js 22, not the
workspace's unrelated runtime/package changes. Local operational evidence is in
`output/us8015-test-station/`; files marked `.private.json` must not be printed or
included in releases.


## Published live test: December 8, 2026 (Pacific)

- Station: US8015, provision `id-9987807816`, module `100049231111490591`.
  Its actual provisioned MQTT topic remains CA8019. A fresh inventory query
  verified board 16 / three slots; no motor command was issued in verification.
- Separate Cloud Run service: `chargerent-us-qr-checkout`, separate service
  identity and `usQr*` sessions, contacts, returns and receipt journals. Canada
  and the ChargeDrops service were not changed. Shared rental/reservation records
  preserve the existing single billing owner and conflict checks.
- US live Stripe account `acct_1BGtrxCUzeellHd0`: manual $1 hold, $1 cap.
  Existing first 24 hours remain free; later tiers were capped at $1. charge.rent
  is registered for Apple Pay/Google Pay. Availability still depends on the device.
- PaymentIntents plus Stripe Elements let the owner disable the customer form.
  Every payment switch is checked again before the motor boundary. A changed
  offer/policy cancels before dispensing. Ambiguous motor responses never trigger
  an automatic second motor command.
- Main page has no venue/address, round English/Spanish flag SVGs copied from
  ChargeDrops, URL/local language selection, left-aligned FAQ title, and one
  Terms & Help link with `source=qr_landing_page`, station/client/language context.
- Editor: Checkout → QR code → Customize landing page. Both the callable and
  HTTP read/save endpoints verify identity/profile/MFA and then Chargerent-only
  ownership. The live portal preserves all 51 prior JS modules; the release adds
  the QR bridge and editor without deploying unrelated local dashboard changes.
- Website build: `.next-release-us8015-live-r1`. Rollback:
  `.next-release-ads-conversions-20261208`. Build ran locally to avoid the 1 GB
  VM memory limit. Current marketing, quote/contact source and GTM/Turnstile public
  settings were preserved. Only the Chargerent PM2 process restarted.
- Validation: 33 focused backend tests; website lint/typecheck/build; all 54 live
  portal assets/index verified against hashes; live hardware stock; live Apple
  Pay and card Elements rendered; required form and form-off paths; language,
  FAQ, legacy CA8019 redirect and idle redirect. Three unconfirmed live payment
  intents were canceled: $0 received, no charge and no dispense. Temporary
  form-off override was restored exactly; the saved customer form is on.
- Physical dispense, return and real payment settlement remain unperformed.
  `returnPathVerified` and `exclusiveControlVerified` remain false; an explicit
  owner-approved, station/provision-bound physical-test admission permits this
  first test without claiming those checks have passed.

Release evidence and private backups: `output/us8015-full-checkout/` (ignored).
The portal rollback index is in
`/home/george/dashboard-releases/us-qr-checkout-r1/index-before.html`.
No Amazon server changes were made during this payment/customizer release.


## New York venue migration: December 9, 2026 (Pacific)

| Old printed QR | New station | Backend location/address |
| --- | --- | --- |
| CA8025 | US8016 | Crown Shy — 70 Pine St, New York, NY 10005 |
| CA8026 | US8017 | TAO Downtown — 92 Ninth Ave, New York, NY 10011 |
| CA8028 | US8018 | Port Sa’id — 88 King St, New York, NY 10014 |

The next available IDs were checked against live kiosks and station reservations.
Their existing provision/module identities and provisioned CA MQTT roots remain.
Both old printed CA URLs and new US URLs redirect to the corresponding
`https://charge.rent/r/US...` page, including the trailing-slash QR route.

Each station uses USD $6 for the first 24 hours and $45 total if not returned
within 24 hours, backed by a $45 manual hold. The stored plan is Purchase Simple
Daily, one overdue day and one tier `{time:1440, price:6}`, with buyprice 45.
Pricing/location overrides preserve these settings against shared client defaults.
No customer payment or dispense was performed during setup. The dashboard retains the business address and exact-address map coordinates.
A December 9 follow-up shows the saved location name beside the station ID in
the guest footer; the street address remains off the guest page.

Partner `info.rep=WADE` and the access projections were set on all three. Wade's
existing active partner profile, Country=all filter and 15% station share were
preserved; no partner terms or unrelated accounts changed.

Fresh inventory confirmed three-slot board-16 controllers on all three; each was
empty. US checkout API reports sold_out and disables starting payment without
stock. Physical vend/return/exclusive-control verification remains pending and
its flags are false; owner-requested first physical checkout admission is bound
to each station/provision ID. All three are on the separate US service allowlist.
The Canadian foundation and ChargeDrops service were not modified.

Evidence and private backups: `output/nyc-us-qr-migration/`. The live Node-RED flow
API required authentication; its saved flow was used only for comparison during
a stale gateway-field check. No Node-RED flow edit/restart was performed. The
Amazon change is confined to chargerent.online Nginx QR maps and reload;
chargerent.io relay remains untouched.


## Footer location and installation readiness: December 9, 2026 (Pacific)

The public projection now returns the saved `info.location` name (trimmed and
limited to 200 characters), and the page footer shows `Chargerent · US8016 ·
Crown Shy`. Missing names omit the extra separator. Backend addresses are not
included in the projection. US8016, US8017 and US8018 were changed from PENDING
to provisioned at the owner’s request, matching US8015’s existing status. This
clears the Pending badge without claiming physical dispense/return checks have
passed. Release evidence: `output/qr-footer-location/`.


## US topic recovery: December 9, 2026 (Pacific)

The three New York controllers subsequently adopted their US station names in
MQTT. Fresh board-16 inventory was observed on `/US8016/<module>/user/update`,
`/US8017/<module>/user/update`, and `/US8018/<module>/user/update`; the old CA
bindings therefore returned offline despite the service being healthy. Their
checkout productKey bindings were updated atomically to the verified US roots.
Module/provision IDs, printed CA QR redirects, prices, battery threshold and
partner assignments were preserved. The physical inventory contained two
chargers per station at 17–30%, below the configured 80% lending threshold.
No payment, dispense or return was initiated. Evidence and rollback snapshots:
`output/nyc-qr-availability-recovery/`.


## Installation tests and direct payment: December 9, 2026 (Pacific)

The owner explicitly selected a temporary 70% lending threshold for US8016,
US8017 and US8018 to allow installation checkout tests. Their normal threshold
was 80%; the original values are backed up and `mobileCheckout.installationTestBatteryOverride`
records the temporary setting for restoration after testing. This change does
not apply to US8015 or other stations.

The owner also requested wallets/card only. Station QR profile overrides now
set `customerForm.enabled=false` and keep Apple Pay, Google Pay and the card
form enabled. No separate first/last name, email or phone step is required.
The Terms & Help consent remains part of payment authorization. Saved branding,
pricing, client/partner assignments and the current US MQTT bindings are retained.
The US checkout API confirmed an eligible charger on each station after these
changes. Evidence and private rollback snapshots: `output/nyc-installation-checkout-test/`.

## Preloaded US payment form: December 9, 2026 (Pacific)

The US landing page now renders deferred Stripe Elements during its initial
availability/preparation step. Rent appears after the native card fields and
available wallet buttons have painted and settled. Tapping Rent reveals that
same form immediately; Back and reopen preserve its mounted fields. Scanning,
opening and closing the form create no checkout, PaymentIntent or reservation.
Only Pay prepares the existing guarded checkout, records consent, checks fresh
inventory/payment policy and confirms payment. Interrupted checkout restoration
continues to use its existing private session.

The station endpoint supplies only the public Stripe publishable key for this
preparation. No client secret or Stripe API action is included in that response.
Native wallet readiness can precede its actual button; the page waits for the
painted button and stable iframe dimensions rather than the early ready event.

Published website release: `.next-release-qr-preload-20261209`; rollback:
`.next-release-qr-circle-20261209`. US service revision:
`chargerent-us-qr-checkout-preload-config-r1`. Deployment preserved other live
website changes and did not modify Amazon infrastructure or kiosk settings.

Validation: production build/lint, 29 backend tests and 19 simulated browser
checkout/recovery scenarios passed. The published US8015 page passed nine
Rent/Back cycles across mobile Chrome at 390px/320px and iPhone WebKit emulation:
19–35ms from click to loaded form, unchanged iframe identity, stable dimensions,
and no extra checkout request on opening. Native browser checks left consent
unchecked and made zero financial writes; no live authorization or physical vend
was performed. Evidence: `output/qr-payment-preload/`.

## US8015 inventory address recovery

On December 14, 2026, checkout returned `availability=offline` while the service
was healthy and US8015 remained enabled. Its saved inventory was from December
13 at 18:32 UTC under `/CA8019/100049231111490591/user`. Two fresh inventory
replies confirmed that the same three-slot board-16 controller now uses
`/US8015/100049231111490591/user`, with three chargers at 100%.

Only US8015's `mobileCheckout.mqttModules[0].productKey` changed from `CA8019`
to `US8015`, after backing up the document and checking for active checkouts.
The running service picked up the mapping without a restart. Its API then
returned `available`, three eligible chargers, and fresh inventory. A live
mobile Chrome check passed three Rent/Back cycles with the preloaded fields
preserved. No payment authorization or motor command was performed. Evidence:
`output/us8015-unavailable-20261214/`.

## Other redirected US stations: December 14 verification

US8016, US8017 and US8018 already store their corresponding US MQTT product
keys; none retains US8015's stale Canadian binding. All 12 old/new station QR
URL variants, including trailing slashes, redirected to the correct landing
pages, and all three pages returned HTTP 200.

Live inventory requests on both the former CA and current US roots received no
controller replies. Broker lookups also found none of the three known controller
client IDs connected. US8016's checkout API returned `offline`; US8017 and US8018
remain explicitly paused from the earlier incident, independently of their
connection mappings. The audit did not change station configuration, lift pauses,
authorize payments or send motor commands. Full rental verification requires the
controllers to reconnect. Evidence: `output/us-qr-redirect-audit-20261214/`.
