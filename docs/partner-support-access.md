# Partner customer service access

In Admin, edit a partner profile and use **Customer service access** to select
Canada, the United States, both, or neither. Save the profile to apply changes.
The card also shows the saved country assignment. The individual-number control
preserves other support lines and accepts comma-separated international numbers.

The selection writes the existing `users/{uid}.supportPhoneNumbers` field. A
partner with an explicit empty array has no support activity or incoming support
calls. Administrators retain their existing access to all support lines.

Country follows the support line used by the customer, independently of their
phone's country code, visitor location, or language. The current public lines are
Canada `+13655443855` and US `+19179939355`. The named country choices in
`src/utils/supportAccess.js` match `supportTelephonyConfig/lines`, the customer
Help page, and the native Support app; update them when adding a public line.

The deployed backend already reads the partner profile on each authenticated
request and when selecting call recipients. Its scope covers calls, cases,
chat/text conversations, direct case and message reads, replies, rental actions,
notifications, badges, and case claims. The profile assignment overrides legacy
staff subscriptions without changing availability. Existing cached app content
refreshes on the next inbox reload. Reopen the app to refresh it immediately.

## December 19, 2026 release

- WADE's live profile was assigned only to the Canadian line.
- Authenticated WADE checks returned only Canadian chat conversations and denied
  direct US message-thread and case access. The call/case lists contained no
  active Canadian records during verification.
- Read-only checks using the deployed voice-routing module confirmed that WADE
  is eligible for the Canadian line and excluded from the US line.
- The country controls passed desktop/mobile browser checks for saving,
  reopening, cancellation, multiple countries, and removing all access.
- Customer-support tests, additional chat/notification tests, targeted lint, the
  production build, and a Chrome check of the compiled release passed.
- The portal release changes the Admin page controls and summary. It uses the
  live module graph, publishes immutable asset names, verifies the baseline
  before activation, and backs up the previous entry point. No backend function
  or native app release is needed. No physical incoming call was placed in QA.

Local verification receipts are under
`output/support-partner-isolation-20261219/`. The published entry-point backup is
`/home/george/dashboard-backups/support-access-20261219-r1/index.html` on
`chargerent-monitoring-iap`.
