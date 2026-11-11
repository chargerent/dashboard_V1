# YYZ V2 deposit remediation — October 28, 2026

The user authorized refunds for the thirteen audit cases and production repairs
to prevent on-time returns from becoming overdue captures and to reconcile the
dashboard with Stripe. Stripe confirmed thirteen CAD $35 refunds, CAD $455 total.
The two previously refunded audit exceptions were not refunded again.

Scope is CA8000, CA8001, CA8003, CA8004, CA8005, CA8006, CA8007, CA8008 and their
existing CAD $35, zero-price first-day lease offer. Original payment identity,
account, live mode and currency are checked. Local-station and FR8012 Amazon
checkout ownership are excluded. Valid purchases after the cutoff keep Purchased
status; a later physical return is recorded separately.

## Released behavior

- Amazon stores the physically confirmed dispensed charger/module/slot from
  Firestore rather than the stale checkout request. Unknown identity stays blank
  until reconciliation. Before matching YYZ returns, it refreshes active identities.
- MQTT return events always reach the return handler, even during an availability
  or vend request. Station-level waits serialize and reject mismatched actions or
  transaction identifiers rather than replacing another pending request.
- Amazon checks authoritative physical state before overdue capture and defers
  financial action if proof is unavailable or the charger identity is ambiguous.
  Inventory-recovered returns are imported into billing. Zero-price returns cancel
  authorizations; late returns use the original buy price. Stripe results are read
  back before SQL totals are finalized. YYZ billing errors retry.
- `yyzStripe_returnChanged` observes rental changes, `yyzStripe_reconcile` retries
  each minute, and `yyzStripe_billingProof` supplies HMAC-authenticated physical
  proof to Amazon. The bridge is read-only, accepts only the eight scoped stations,
  returns no guest contact/card details, and rejects unsigned or stale requests.
  `yyzStripe_events` verifies Stripe signatures, deduplicates event IDs and queues
  direct Stripe captures, cancellations and refund changes for observation. Queue
  generations preserve an event arriving during an existing reconciliation.
- The Google worker writes Stripe-confirmed captured, released, refunded and net
  amounts plus payment state into existing dashboard fields. It distinguishes
  authorization release from a cash refund and repairs stale financial overwrites.
  Returned authorizations are released. Newly erroneous captures after activation
  can be refunded using the existing durable refund service and per-payment locks.
  Historical captures outside the thirteen approved IDs remain review-only.

Stripe endpoint `we_1UVKtACUzeellHd04VQyDIwN` subscribes only to the five
required payment/refund event types on the original live account. Its signing
secret is stored as `STRIPE_YYZ_EVENTS_SECRET`; no secret values are in sources
or release evidence. Existing Stripe webhook endpoints were not modified.

The activation configuration is `accounting/yyzStripeSettlement`. Its
`enabledAt` records the approved remediation execution start. Disabling it stops
the new Google worker's financial actions; Amazon's missing-proof guards still
defer questionable YYZ captures. This is not permission to disable or bypass the
guards merely because an upstream service is unavailable.

## Deployment and rollback evidence

Four new Google Functions were deployed from a standalone, minimal release
package; unrelated dirty repository functions were not deployed. No frontend APK
or Node-RED flow was changed. The dashboard uses its existing financial/refund
fields, so no frontend bundle change was needed for corrected totals and badges.

Amazon changes are on `chargerent.online` (52.11.158.27), verified to be a different
host from the protected relay `chargerent.io` (54.200.50.181). The relay was not
modified. Only forever uid `0Dyr`, `/home/ubuntu/chargerent/server.js`, was restarted.

Original Amazon sources are backed up at:
`/home/ubuntu/chargerent/backups/yyz-deposit-20261028T002558Z`.

The exact Amazon source, original/final hashes, regression tests, deployment
results, case-level refund IDs and historical record repairs are saved under:
`/Users/georgegazelian/Projects/LitaPower integration/output/yyz-v2-fix-20261028`.
Seven historical incorrect charger identities and fifteen refund outcomes
(thirteen new plus two prior) were reconciled in Amazon. Original audit SQL
records and the repair result preserve the before/after evidence. Financial
refunds are not reversed by a code rollback.

## Validation

35 Google/refund regression tests and 14 Amazon regression tests passed. They cover
wrong charger correlation, concurrent MQTT requests, swallowed return events,
late purchases, expired holds, pending/duplicate refunds, original account/mode/
currency checks, durable retries and stale dashboard financial writes.

Live checks confirmed unsigned bridge requests receive 401, signed requests receive
the correct confirmed identities, the Google scheduled job is enabled, the Amazon
HTTP service is healthy, and availability requests for CA8004 and CA8007 complete
through the updated MQTT service. All 782 audited dashboard records were reconciled against Stripe. At final
verification, 770 were returned with zero net charge, 11 were captured purchases
(CAD $385 net), and one remained an active authorization. No reconciliation
issues or queued errors remained. Thirteen new refunds and two prior refunds
were confirmed; authorization releases were not counted as refunds. New YYZ
authorizations also start at zero SQL paid/revenue totals until actual capture.
Case-level evidence is saved in the release output folder.

No new live charge or physical dispense was created solely to test this release.
A fresh physical rental/return cycle is separate from the verified software and
processor results.

Reference contracts: [Stripe refunds](https://docs.stripe.com/api/refunds/create),
[Stripe idempotency](https://docs.stripe.com/api/idempotent_requests),
[Firestore triggers](https://firebase.google.com/docs/functions/firestore-events).

The Stripe webhook was verified using an operator-signed replay of a real
approved refund event: unsigned requests returned 400, signed and duplicate
requests returned 200, and one durable event receipt was stored. This test did
not create another refund or payment. Live Firestore rules were also checked: the
rental lifecycle collection is server-write-only, so clients cannot manufacture
return evidence to trigger financial actions.
