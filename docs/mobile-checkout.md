# ChargeDrops mobile checkout

The first customer URL is `https://chargedrops.com/r/CD0001`. Three- and four-digit
CD station numbers are supported. The public frontend is in
the ChargeDrops repository. `mobileCheckoutServer.js` runs separately on Cloud Run
in `node-red-alerts`, with Direct VPC egress to the existing Besiter broker at
`10.128.0.5:1883`. There is no CSTA or Node-RED checkout dependency and no Android
app change. Existing station software must implement the verified Besiter MQTT
contract.

## Dashboard integration

`kiosks/{provisionId}` remains the source for station identity, enabled state,
module/slot locks, battery threshold, pricing profile, currency, rate tiers,
authorization option, tax, maximum price and non-return deadline. Checkout freezes
an immutable snapshot; a price, owner or binding change before dispatch cancels
the payment instead of vending under changed terms.

Physically confirmed rentals are written to the existing `rentals/{paymentIntentId}`
collection, with the existing station, client, payment, vend proof, return and
settlement fields. Standard `kioskTerminalInteractions` and charger reservations
are also written. The billing owner is `mobile_checkout_v1`. This service alone
settles these rentals. Do not add CD stations to the legacy Amazon billing/import
allowlist. `amazonRentalExport.js` includes an explicit mobile-owner exclusion for
its next focused deployment.

Mobile records deliberately use the canonical string `chargerid` and omit legacy
`sn`. The inspected legacy Node-RED numeric-SN return query and inventory sweep
must not take ownership of mobile billing. The dashboard rental list supports
`chargerid`; the source detail view now includes that fallback too. No new
Node-RED flow is required.

## Commissioning

The initial station is the existing CA8027 provision record renamed to CD0001 and
assigned to The Hudson Eatery & Bar at 1601 E Apache Blvd, Tempe, Arizona. Its
original CA8027 MQTT topic identity remains separate from its new display ID.
The verified US Stripe account is selected by the CHARGEDROPS pricing profile.
Dashboard rates are USD $3/hour, capped at $35. CD0001 currently uses a $1 manual
authorization for owner-requested physical testing. The
existing 30-day non-return deadline is preserved. CD0001's battery threshold was
lowered to 20% at the owner's request for rental testing. The
public venue remains marked coming soon while installation is planned.
General customer activation requires physical dispensing and return tests.
Never mark the verification fields true from fixture tests alone. For the first
owner-requested physical rental, server-only `accounting/mobileCheckout` can
record an explicit approval in `physicalTestApprovals.<stationId>` with
`mode: physical_test`, exact `stationId` and `provisionId`, `authorizedAt`, and
`authorizedBy`. An approval with `revokedAt` is rejected. Both normal enable
switches, live inventory, reservations, Stripe validation, and dispatch/return
proof still apply. Approval is rechecked before dispatch. This allows the first
physical test while retaining truthful, unverified commissioning fields.

For a separate manual authorization amount, set the station's
`mobileCheckout.authorizationSource` to `dashboard_authamount`. The hold then
uses its dashboard `pricing.authamount`; rental tiers and `pricing.buyprice`
remain the final-charge calculation and cap. Other stations keep the existing
full-cap authorization default. CD0001 uses a $1 hold for testing. If the final
fee exceeds the hold, the disclosed saved-card payment collects that fee and
releases the original hold. The accepted offer includes the authorization amount.

CD0001 uses the dashboard `PURCHASE - HOURLY` structure with `hourlyprice: 3`,
`authamount: 1`, and `buyprice: 35`. The existing `rate` array remains the billing
source; dashboard saves regenerate the same hourly tiers through the cap.
Changing Auth Amount does not change the hourly rate. Hourly controls are shown
for stations with hourly pricing configured; existing daily plans retain their
formulas. The scoped portal release preserves the independently deployed support
page and existing portal index customizations.

Server-only `accounting/mobileCheckout` selects an existing Stripe credential by
the station's exact `pricing.profile`. It contains no prices or secret values:

```json
{
  "enabled": false,
  "profiles": {
    "EXACT_DASHBOARD_PROFILE": {
      "mode": "test",
      "country": "US",
      "accountId": "acct_VERIFIED_ACCOUNT_ID",
      "secretName": "STRIPE_TEST_SECRET_KEY"
    }
  }
}
```

The Stripe account ID, country and key mode are verified against Stripe before
creating Checkout. `CD` is a brand/station prefix, not a country. Existing allowed
credential references include the test key, US live key, and original Connect key;
the runtime service account has access only to named required secrets.

Each dashboard station additionally needs this verified routing configuration:

```json
{
  "mobileCheckout": {
    "enabled": false,
    "protocolVerified": false,
    "returnPathVerified": false,
    "exclusiveControlVerified": false,
    "mqttModules": [{
      "productKey": "ORIGINAL_PROVISIONED_PRODUCT_KEY",
      "clientId": "ORIGINAL_TOPIC_CLIENT_ID",
      "moduleId": "EXACT_DASHBOARD_MODULE_ID",
      "topicVersion": "user",
      "slotCount": 12
    }]
  }
}
```

The topic identity must come from provisioning, independently of the printed CD
label. Its module and slot count must match `kiosks.modules`. CD0001 additionally
uses explicit `boardIds: [16]`, verified from its live CT3 inventory header. The
adapter otherwise retains sequential board IDs by default. Inventory verification
does not prove ejection or physical return behavior. `pricing.webapp` or
the dashboard QR checkout method must also be enabled. Preserve existing prices.

Before activation, verify a complete live inventory, low-charge exclusion,
disabled station/module/slot behavior, one sandbox rental, physical ejection and
absence, return at the same and another participating station, dashboard records,
final Stripe amounts, an opted-in return text and a second rental. Verify the
vendor's cache refresh behavior: `check_all` returns its cache, rather than
initiating a UART query. Test disconnection/reconnection and persistent MQTT
session replay before accepting customers.

An active service needs continuous CPU and at least one instance to receive
returns without a browser being open. Keep customer checkout disabled and the
service minimum at zero while awaiting the first station. Set minimum instances
to one before activation; maximum instances stays one. Drain old revisions during
updates because the persistent MQTT subscriber uses a stable client ID. Firestore
leases and durable dispatch ownership guard operations during handover.

## Payment and return behavior

Availability and an exclusive charger reservation precede Stripe Checkout. The
hosted Stripe page collects Apple Pay, Google Pay and card details. Only eligible
wallets appear. Browser closure does not prevent backend reconciliation. The
reservation expires after ten minutes; later authorization is safely canceled.

The irreversible motor command uses nonretained QoS 0 because the vendor command
contains no transaction ID or deduplication key. It is never automatically
repeated after an ambiguous result. A matching serial/board acknowledgement and
subsequent complete inventory absence are required for success. Uncertain results
remain blocked for physical inspection.

Successful return packets are durably persisted before MQTT PUBACK, with a local
spool as an additional fallback. Billing ends independently of payment settlement.
A missed return recovered from later inventory is reconciled before re-rental;
its unknown time holds payment settlement for review until exact evidence is available. Unresolved return evidence
or an offline participating return station defers non-return capture.

Final capture/additional payment/refund operations are idempotent. An immutable
additional-payment operation is saved before contacting Stripe, so response loss
followed by a changed return total cannot create a second charge. Final totals
use the shared processor-backed receipt observer, including succeeded-refund
verification. Inferred values never become a claimed Stripe settlement.
Definitive failed ejections retain a cleanup state until cancellation/refund is
confirmed. Settled non-return purchases stop polling; a subsequent physical return
reopens reconciliation against its recorded return time.

Optional SMS consent and the number live in server-only `mobileCheckoutContacts`.
One final text is queued only after both physical return and verified settlement.
Ambiguous provider acceptance is marked for review rather than blindly resent.
No live SMS is sent by the preview or automated tests. Signed receipt keys travel
in URL fragments and an API header, avoiding server request-URL logs.

## Source, tests and release

`scripts/package-mobile-checkout.py` in ChargeDrops packages only the backend's
required source modules and pinned dependencies, excluding credentials and
unrelated dashboard work. Cloud Run uses
`chargedrops-mobile-checkout@node-red-alerts.iam.gserviceaccount.com` with Firestore
user access and secret access on the required individual secrets. No service
account key was created and the monitoring VM's OAuth scopes were not changed.

Run focused tests in `client-dashboard/functions`:

```sh
node --test mobileCheckout.test.js mobileBesiterGateway.test.js mobileCheckoutServer.test.js rentalReceipt.test.js stripeReceiptClientResolver.test.js amazonRentalExport.test.js
```

Run ChargeDrops `npm test` and `npm run lint`. The development-only
`scripts/mobile-checkout-preview.mjs` provides in-memory available/sold-out/offline
fixtures; it never accesses Stripe, Firestore or hardware. Production builds use
the deployed Cloud Run API unless explicitly overridden for a development build.

Release evidence lives in ChargeDrops `output/mobile-checkout-20261122`. Its
baseline comparison verifies that the existing site's source assets were already
live before adding the checkout routes. No real card payment or physical rental
was created during this release.

## Customer-page improvements — 2026-11-23

The mobile checkout now provides English and Spanish text, compact hourly/cap
pricing with expandable exact tiers, return-location links and instructions,
station-configured cables, an FAQ, and SMS-only support at +1 (818) 996-9991.
CD0001's confirmed cable configuration is USB-C and Lightning.

`/r/:stationId/terms` and `/r/:stationId/privacy` use the public
`GET /v1/stations/:stationId/info` endpoint, which remains available while paid
checkout is disabled. They describe this mobile rental and do not reuse the
EVENT_SIMPLE agreement. Current consent version is
`chargedrops-mobile-2026-11-23-v1`; checkout saves the accepted version, time and
language. Update the version when changing the agreement. Detailed billing
authorization appears before the agreement checkbox and in hosted Stripe Checkout.

Private receipts display the bank ID, masked card, dates, station/return station,
and processor-backed final amounts. They offer download, browser print/save-PDF,
private-link sharing, and customer-requested email/resend after verified settlement.
Email support is not offered. Automated receipts use the established
`solutions@charge.rent` sender via Gmail SMTP and `GMAIL_APP_PASSWORD`; the mobile
service has access to that individual secret. Nodemailer is pinned to 10.6.1 in
the isolated release, rather than changing the dashboard's dependencies.

Receipt emails embed the official ChargeDrops PNG as an inline MIME image in
both languages and for both automatic confirmations and requested copies. The
asset is `functions/assets/chargedrops-receipt-logo.png`; the isolated packager
copies it with the required backend modules. It does not rely on an external
image URL or inline SVG support in the recipient's email client.

`mobileReceiptMailer.js` keeps SMTP authentication fixed to the existing
Solutions mailbox. Once `receipts@chargedrops.com` is a verified send-as alias
on that mailbox, set the Cloud Run environment variable
`MOBILE_RECEIPT_FROM_EMAIL=receipts@chargedrops.com` to select the branded From
address. Only that address and the existing Solutions sender are accepted.
Until the ChargeDrops domain and sender alias are verified, leave the variable
unset so existing receipt delivery continues through the authenticated sender.

Receipt email requires the signed capability, an allowed browser origin and
settled physical-rental proof. Destination hashes, request IDs, cooldowns and daily
limits prevent duplicate/spam sends. Plain email addresses are not persisted in
the delivery journal. Ambiguous acceptance is marked for review. SMTP transport
authentication was verified with zero real messages sent; browser and automated
email tests use fixtures. Payment activation is unchanged.

Language selection now uses React Router location state. Explicit EN/ES URL
choices are restored on Back/Forward navigation, while browser storage supplies
the preference for links without a language. Rental session URLs and Stripe
return URLs preserve the chosen language alongside the private rental capability.
The Back-navigation regression was reproduced and verified fixed on the live
terms/privacy pages.

## Transaction-aware Help

Checkout status and private receipt responses now include `supportUrl`. The checkout
link is available as soon as its unique `R` reference is allocated, before payment
or dispensing. Checkout, FAQ and receipt Help links open chat/call support and carry
that reference, station, charger, selected language and US/Canada support line.
The common page accepts `brand=chargedrops` while retaining Chargerent's QR route.

`supportHelpLinks.js` places the public reference in `ref` and an authenticated,
encrypted matching proof in `#support`. It uses a purpose-specific key derived
from the existing receipt signing secret. The proof expires after 30 days; reopening
a valid private receipt issues a fresh Help link. Never put the proof or the receipt
key into analytics, server request URLs or log output. A manually typed reference
alone is a search hint and cannot authorize automatic linking.

The first chat message creates a shared `supportTickets` case. Validated links
attach the canonical rental immediately; `support_matchReferenceCases` also attaches
rentals that arrive after a checkout chat starts. Existing manual selections are
preserved. Public chat responses do not expose the linked rental or private proof.
The staff app can load the latest ten station/charger transactions or search by
last four, tie a result to the case, and request refunds through the established
Stripe refund service. Closing a rental with accrued collection is a separate
billing integration and is not enabled by this Help release.

December 5 release evidence is in ChargeDrops `output/support-help-20261205/` and
Customer Service `output/chargerent-support-rentals-20261205/`. The live automatic
match was verified with a clearly labelled QA case, then that case was resolved.
No refund or rental close was performed during verification.
