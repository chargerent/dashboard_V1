# Stripe rental refunds

The Rentals page uses a dedicated authenticated Firebase refund service for both
QR / online Stripe payments and the native Stripe Terminal / M2 path. These
requests do not go through the legacy MQTT refund command. Other processors keep
their existing refund route.

## Operator behavior

- Open a returned or purchased Stripe rental and choose Refund.
- The dialog reads captured, previously refunded and remaining amounts from
  Stripe. A full refund returns the remaining captured balance; a partial refund
  takes a positive amount in the payment's currency with up to two decimals.
- Previously completed partial refunds do not hide the next refund action.
- An administrator can refund; a client operator needs Rentals access and the
  new **Refund** command permission for the original rental's saved client ID.
  Eject permission does not grant financial access.
- An open rental, unfinished settlement, uncaptured authorization, pending
  refund, unknown account or conflicting payment identity blocks a new refund.
  Releasing an authorization is a separate operation.
- Legacy automatically captured initial online fees also require a verified
  completed `paymentSettlement` matching the observed Stripe totals. A returned
  Firestore record is insufficient when its external billing owner may still
  create a final charge. Manual-capture QR payments and completed local M2
  settlements follow their verified final payment paths.
- A timeout retains the request ID and exact amount in session storage. Check
  the refund status or retry that same request. A pending result remains pending
  until Stripe confirms it. Closing the dialog does not stop reconciliation.

## Payment routing and persistence

`functions/stripeRentalRefunds.js` resolves a unique original PaymentIntent from
the saved rental and, where present, its original interaction. Saved account and
test/live mode must agree. Older QR records without account metadata use read-only
discovery against configured sources; unavailable or ambiguous discovery fails
closed. Neither current station settings nor the displayed rental amount selects
the account or refund amount.

The configured sources are `STRIPE_TEST_SECRET_KEY`,
`STRIPE_US_LIVE_SECRET_KEY` and `STRIPE_FR_LIVE_SECRET_KEY`. Historical payments
made on another account need that account added as an explicitly mode-labelled
source before they can be refunded. Never substitute a current country's key.
Only USD, CAD and EUR, the supported two-decimal rental currencies, are accepted.

For locally billed M2 rentals, the original PaymentIntent and a separately saved
`finalPaymentIntentId` are verified and included. The final payment must carry the
matching rental ID and `billing_owner: local_station_v1`. Refunds allocate from
the final charge first. A released original hold is never counted as captured
money. Unrecorded/unlinked replacement charges require reconciliation rather
than guessing a payment by card number or amount.

`stripeRentalRefunds` holds durable operation/audit records. Per-payment locks in
`stripeRefundPaymentLocks` and the rental's `stripeRefund.activeRequestId` prevent
concurrent requests, including aliases of the same payment. Stripe calls use
fixed per-operation idempotency keys and request metadata. A lost response is
recovered by matching the refund metadata; unresolved requests are never blindly
replayed beyond 23 hours. `stripeRefundQueue` drives scheduled confirmation of
pending/ambiguous results. Server writes use the Admin SDK; client writes are
already denied by Firestore rules.

Only confirmed Stripe refunds reduce rental financial totals. Failed operations
keep an audit record; partial failures show the actually confirmed amounts.
Physical status, return time, frozen pricing and billing owner are preserved.
Receipts continue to read Stripe directly.

The local settlement worker skips an active manual refund. Once confirmed,
`manualRefundCents` preserves the credit if a delayed physical return changes the
original fee. The worker subtracts previously refunded money before issuing any
additional return adjustment, and never recharges a manually refunded customer
to restore a computed balance.

## Release scope

This implementation is local until an explicitly authorized production release.
Do not deploy the entire dirty working tree. Prepare a scoped release against
the deployed sources for:

- `rentals_stripeRefund` and `rentals_httpStripeRefund` (same handler for callable
  and authenticated HTTP / localhost proxy requests).
- `rentals_reconcileStripeRefunds` (every minute).
- The manual-refund guards/late-return adjustment in `localStationApi` and
  `localStation_reconcile`.
- The dashboard bundle with the new dialog, HTTP function-name mapping and
  operator refund permission control.

No APK or Node-RED edit is needed. Bind only the existing country/mode secrets;
never copy keys to the browser or APK. Verify deployed handlers reject unsigned
requests, confirm read-only previews for each enabled account/path, and use
explicitly approved test-mode payments for actual refund validation before any
separately authorized live refund. Follow the repository storage retention and
free-space checks before staging the dashboard on the backend VM.

Verification commands:

```sh
node --test functions/stripeRentalRefunds.test.js functions/localStationBackend.test.js functions/rentalReceipt.test.js functions/stripeReceiptClientResolver.test.js scripts/stripe-rental-refunds.test.mjs scripts/rental-refund-refresh.test.mjs
npx playwright test --config=playwright.resilience.config.js tests/e2e/stripe-refunds.spec.js --project=desktop-dashboard
npm run build
```

The browser fixture explicitly uses a simulated processor and never moves money.
Implementation follows [Stripe's refund API](https://docs.stripe.com/api/refunds/create)
and [idempotent request contract](https://docs.stripe.com/api/idempotent_requests).
