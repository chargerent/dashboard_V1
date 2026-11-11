# Rental process logs

`src/utils/rentalLogNormalization.js` adapts the persisted kiosk schemas for display.
`src/utils/rentalProcessLog.js` builds the timeline and counts its errors.
The rendered badge and Rentals error filter use that same count.

## Display contract

- Show recorded events in timestamp order. Use lifecycle phase only to break ties or order events with no recorded time. Show seconds and explicitly label missing timestamps.
- Recognize legacy numeric dispense results, V1/V2 attempts, local Besiter/Lita `status: succeeded`, and CTF7 `state: dispensed`. An explicit unsuccessful numeric hardware result takes precedence over generic success text.
- Pending and queued attempts stay pending. Recovery warnings remain visible, successful retries retain their own charger identity, and final failure summaries do not count the same failed attempts twice.
- Normalize underscore/hyphen event names. Merge `processLog`, `rentalEvents`, and nested audit process logs, deduplicating the same event while retaining hardware diagnostics.
- Merge a successful physical result with its repeated audit projection only when the recorded charger, location, response timestamp or event identity agree. Preserve the physical attempt number and diagnostics. Separate command identities, different physical attempt numbers, different times, and missing recorded times must not be mistaken for duplicates.
- Display station, module, dashboard slot, and charger consistently. Local controller board/slot coordinates are separate. Infer a mapped slot only from the matching persisted audit event or the final recorded charger location; never calculate an unverified offset.
- Show recorded returns, purchases, refunds, releases, and settlement failures. Treat an unconfirmed asynchronous payment response as pending/uncertain unless failure is recorded. Never manufacture missing dispense or payment history from a closed rental status alone.
- This is a read-only projection. It does not rewrite rentals or change payment/control behavior. Only explicitly selected technical/payment summary fields enter the displayed details; raw payment payloads are not rendered.

## Validation

Run `npm run test:rental-process-log`, `npm run test:rental-query-filters`, and
`npx playwright test --config=playwright.resilience.config.js tests/e2e/rental-process-log.spec.js`.

The October 16, 2026 audit replayed 448 records from 51 kiosks, including all 33
US8012 records available in that snapshot and seven US6000 local-controller
records. Forty false error flags became successful dispenses; three records
with actual failed vend/payment events remained flagged. All replayed logs had
ordered timestamps and matching badge/filter decisions. This was sampled
production-data verification of a local dashboard change, not a full historical
fleet scan or a production deployment. CTF7 compatibility was verified with
synthetic fixtures because it was not present in the live sample.
