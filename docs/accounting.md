# Accounting

As of November 29, 2026, the app also supports the separate Chargerent Inc. CAD
workspace for Chargerent and Wade. See [Canadian accounting](accounting-canada.md)
for current access, company separation and RBC setup. The original release history
below describes the Ocharge LLC workspace.

The Accounting page is available only to the verified `chargerent` admin account
in the existing Client Dashboard. It uses the server-only Firestore tree
`accounting/chargerent`. The company is Ocharge
LLC, currency USD, and invoice numbering starts at 1000. It is independent of
QuickBooks and does not synchronize or modify QuickBooks records.

## Implemented manual workflows

- Create and edit drafts; issue invoices into the ledger; void unpaid invoices
  with a reason and offsetting journal. Issued invoices are immutable.
- Optional sales tax per invoice, with three decimal places in the percentage
  (including 8.375%). Server calculations use integer cents and exact tax rounding.
- Download invoice PDFs. Issuing or downloading does not email the customer.
- Record payments already deposited in a selected bank account, including partial
  payments. No money movement is performed.
- Create bank accounts using a verified opening statement balance and date.
- Preview and import checking CSVs containing Date / Posting Date, Description,
  and signed Amount, or separate Debit and Credit columns.
- Review imported rows by category, apply a deposit to an invoice, match a deposit
  already recorded in the ledger (same bank, date, amount), or exclude a row with
  a reason. Imports do not automatically post to the ledger.
- Reconcile selected cleared entries against a statement ending balance. The
  server requires a zero-cent difference and no unreviewed rows through that date.
- View account balances, balanced journal entries, and export a general ledger CSV.

Journal entries, payment requests, invoice sequence allocation, statement locks,
and audit records are written atomically. Workspace requests bind the request ID
to its payload, making a retry safe and rejecting reuse with changed data.
Mutating operations read the company and bank account documents inside the same
Firestore transaction, so payments/imports serialize with statement closure.
Completed statements lock new journal activity through their end date; existing
uncleared entries can be selected on a later statement.

## Current boundaries

The accounting app is not a complete QuickBooks replacement. Complete historical
QuickBooks migration, payment reversals,
and bank transfers are not implemented. The Accounting tab provides accrual reports
for recorded app activity; historical QuickBooks transactions remain outside those
reports. Monthly recurring
lease invoices and their automatic PDF emails are supported through Recurring.
Manual invoices are still downloaded or issued without an automatic email. Opening balances cannot yet be edited. Complete a verified
opening balance and compare the first real statement before using this as the
accounting source of truth.

CSV uploads allow 1–100 rows and 500 KB. Rows are deduplicated by bank account,
posted date, description, signed cents, and occurrence within the file. Keep
identical same-day transactions together in one file: without a bank-issued unique
transaction ID, separate identical rows in separate files cannot be distinguished
reliably. Import results report skipped duplicates. Review and reconcile against
the source bank statement.

Workspace reads currently fail explicitly above 2,000 records per collection;
they never silently truncate balances. Statement completion accepts at most 200
cleared entries. Larger-volume pagination/import and correction workflows are
required before expanding beyond these limits. No raw bank credentials are stored.

## Development and verification

Run `npm run test:accounting` for CSV parsing, authorization wiring, exact tax,
invoice lifecycle, concurrent/duplicate payments, import deduplication, matching,
and statement-lock tests. The transactional memory adapter enforces Firestore's
read-before-write rule and rolls back rejected operations; it does not replace a
Firestore emulator or a real statement acceptance test.

`npm run dev:accounting` starts a local-only sample workspace at
`http://127.0.0.1:5186/portal/?page=accounting-preview`. It uses the actual accounting
services with an in-memory test store, binds to loopback, requires same-origin JSON
requests, and resets on restart. It never initializes Firebase Admin or connects
to production. The production build removes the local preview API branch.

On 2026-11-26, read-only production inspection found the original page and four
accounting endpoints already deployed, with zero accounting records. The first
manual release passed 27 automated tests, targeted lint, a production bundle build
(excluding the existing PWA generation toolchain issue), a module import/render
check, a browser sample fee/payment/reconciliation workflow, and PDF visual review.

## Release isolation

`scripts/build-accounting-release.mjs SNAPSHOT OUTPUT` builds Accounting against
the observed live React and App module exports. It fails if those bindings change.
It adds Accounting utilities CSS without a reset and preserves existing modules'
code except for new asset URLs. The 2026-11-26 package verified all 41 other reachable
module bodies unchanged after reversing those URLs.

The backend release is staged from the deployed accounting function's source
archive with only `accounting.js`, `accountingWorkspace.js`, and the new authorized
workspace endpoint added. Only the two draft-creation endpoints and the new
`accounting_httpWorkspace` endpoint are selected for deployment. Existing Firestore
server-only rules are retained. Static frontend activation uses an index hash guard
and an atomic index swap; previous assets and an index rollback copy are retained.
No Node-RED restart or kiosk deployment is needed.

Release `accounting-20261126-r1` was activated on 2026-11-26 at 18:19 UTC.
The three selected function deployments completed successfully. Public index,
Accounting entry, stylesheet, and page implementation returned HTTP 200 with the
expected SHA-256 hashes. The workspace endpoint returned HTTP 401 without a user
token. A normal saved admin sign-in then loaded Accounting successfully through
Admin Tools, returned the empty production workspace, and displayed the new page
without a preview banner or error. No production accounting records were created.

The final UI uses the existing dashboard's blue primary buttons, gray background,
compact white header, shared navigation component, gray secondary buttons, and
card/table treatment. The current invoice PDF uses the May 2026 Chargerent brand guide: Midnight Navy,
Lavender, Lilac Border, and the official transparent horizontal logo.

The index rollback copy is
`/home/george/dashboard-backups/accounting-20261126-r1/index.html` on the Google
backend. Previous assets remain available. Deployment evidence and the staged
source are under `tmp/accounting-release-20261126/` in the local dashboard checkout.


## Product catalog and invoice branding (2026-11-26)

Release `accounting-20261126-r2` was activated at 19:02 UTC. The three accounting
functions were updated, and the approved 16-product catalog was seeded atomically.
The nine station SKUs are CT3, CT12, CTS6, CTS12, CTS18, CK24, CK40, CK48, and
CK100. The seven retained items are the 100W power bank, 600W/512Wh portable power
station, delivery/setup/branding, shipping, card fee, consulting, and partner fee.
Legacy station products were not imported, and QuickBooks was read only.

Products have nullable one-time, monthly lease, and one flat event price covering
events lasting 1–7 days. Blank means unset, while an explicit zero means free.
The event rate is charged per quantity, independent of duration. Only
unambiguous QuickBooks prices were carried forward: the $56 power bank, $295
portable power station, $6,000 event-services default, and the $3,000 CK48 package
amount. George clarified that the event package covers 1–7 days; historical
QuickBooks wording covered 3–7 days. Other rates require entry. The partner item's historical 20% share is
not treated as a $20 fee.

The invoice product dropdown prefills descriptions and the selected rate. Its
“Add new product…” option opens an accessible popup and selects the newly saved
product without discarding invoice fields. The Products tab can edit rates and
archive products. SKU uniqueness and optimistic versions prevent duplicate or
stale updates. Invoices keep product and price snapshots so later catalog edits
do not change existing invoices; custom invoice price overrides remain available.
Equipment sales and services post to their respective income accounts.

The invoice PDF takes its layout from the supplied Genesis invoice, with separate
product and description columns, bill/ship panels, terms, PO, notes, and totals.
Brand colors and the unmodified official logo come from the May 2026 style guide.
No reference customer, bank, or routing details are copied into the template.
One-page and multi-page output were rendered and visually reviewed.

Validation: 36 accounting tests passed, targeted lint passed, and the isolated
production build and shared-module render check passed. All 46 other reachable
module bodies were verified unchanged apart from asset URLs. Public index and
Accounting JS/CSS/PDF assets match release hashes; unauthenticated workspace
requests return HTTP 401. Production verification found exactly the 16 approved
active SKUs. No sample invoices or test products were written to production.

The rollback index is
`/home/george/dashboard-backups/accounting-20261126-r2/index.html` on the Google
backend, with previous assets retained. Staged backend source, static bundle,
hashes, and activation script are under
`tmp/accounting-catalog-release-20261126-r2/`. Re-run the catalog seed script with
`--apply` only to add missing approved items; it never overwrites existing edits.


## Flat event pricing correction

George clarified on 2026-11-26 that an event lasting from one to seven days has
one flat price. Products therefore store a single nullable `eventPriceCents`,
and both the catalog table and product popup show “Event (1–7 days)”. Invoice
pricing uses the same rate with no duration selector or day multiplier. Quantity
still represents the number of stations; invoice descriptions identify the
1–7 day package. Historical invoice amounts and duration metadata are preserved.

The backend can read unambiguous legacy per-day fields and returns an identical
per-day compatibility view for cached clients. Conflicting legacy prices require
an explicit flat price rather than an arbitrary choice. Product edits remove the
old stored fields. `scripts/migrate-accounting-event-price.mjs` is dry-run by
default; `--apply` atomically converts up to 200 products, preserves other prices,
adds audit entries, and saves the before-values under the local release directory.
The migration is idempotent and does not touch invoices or ledger entries.

All 40 accounting tests and targeted lint passed, including flat pricing with
quantity, historical invoice preservation, migration retries, and conflict rollback.
Release artifacts are under `tmp/accounting-event-price-release-20261126-r3/`.

Release `accounting-20261126-r3` was activated at 19:13 UTC on 2026-11-26. All
three accounting endpoint updates succeeded; 16 products were migrated with
before-values saved locally. The public index and updated Accounting assets match
the release hashes, and unauthenticated requests return HTTP 401. Signed-in
browser verification confirmed one event column, one event input, and a CK48
event invoice line prefilled at $3,000 total for quantity one, without a duration
selector. The unsaved test invoice was closed. The rollback index is
`/home/george/dashboard-backups/accounting-20261126-r3/index.html`; previous assets
are retained. All 51 other module bodies were preserved apart from asset URLs.


## Access restricted to the Chargerent admin account

Accounting is restricted to the existing `chargerent` Firebase account, verified
on 2026-11-26. Backend checks require its exact Firebase UID, administrator
authorization, and the trusted profile username. Other admin accounts are denied
even if they supply `chargerent` in request data or change their profile username.
The verified UID is pinned in `functions/accountingAccess.js` and the matching
frontend policy in `src/utils/accountingAccess.js`; replacing the account requires
an explicit policy update in both places.

The shared guard runs before accounting reads or transactions in overview, draft
creation, and every workspace action. All five HTTP/callable Accounting APIs use
these services. Denials retain `permission-denied` / HTTP 403 through the API error
mapper. General dashboard admin permissions are unchanged. Direct Firestore
client access remains denied for everyone.

The App route, navigation callback, and Admin Tools button use the matching
account policy. Isolated releases also apply and verify these two narrow changes
in the observed live App and AdminPage bundles, avoiding unrelated local changes.
The workspace header identifies access as “Chargerent admin only”.

Validation: 46 accounting tests passed, including every read/write action, all
five exported APIs, UID/username spoofing attempts by another admin, and both live
bundle guards. The staged backend passed 31 tests. Targeted lint and bundle syntax
checks passed; 54 other module bodies are unchanged apart from asset URLs.
Release files are under `tmp/accounting-access-release-20261126-r4/`.

Release `accounting-20261126-r4` was activated at 19:36 UTC on 2026-11-26. All five
Accounting function deployments completed successfully. The public index, App,
AdminPage, and Accounting assets match the release hashes; all five APIs return
HTTP 401 when unauthenticated. A normal saved Chargerent sign-in displayed the
restricted navigation button and successfully loaded the live workspace with
“Chargerent admin only” in its header. Other-admin HTTP 403 denials were verified
through all five exported API handlers in automated tests. No accounting data was
changed during live verification. The rollback index is
`/home/george/dashboard-backups/accounting-20261126-r4/index.html`.

## Current user-entered catalog rates

On 2026-11-26, George set these USD rates in the live catalog. Event pricing is
one flat price per station for an event lasting 1–7 days.

| SKU | Monthly lease | Event (1–7 days) |
| --- | ---: | ---: |
| CTS12 | $200 | $695 |
| CK24 | $400 | $2,000 |
| CK40 | $550 | $5,000 |
| CK48 | $550 | $3,000 |
| CT3 | Not set | $200 |

The eight requested rate fields were saved atomically with version increments
and an audit entry, then read back and verified. Other prices and all existing
invoices were preserved. The approved seed defaults match these rates. Change
evidence is under `tmp/accounting-product-rates-20261126/`.


## Monthly recurring invoices and automatic email

The Chargerent-only Recurring tab manages monthly leases with billing recipients
and CCs, bill/ship addresses, fixed agreed line prices, quantities, optional sales
tax, due terms, first/end dates, a monthly billing day, and pause/resume controls.
Existing contract items can retain legacy names without reintroducing them into
the product catalog. Catalog edits do not silently change existing leases.

The hourly `accounting_runRecurring` scheduler uses America/Phoenix and processes
billing after 9:00 AM local time. Month-end dates clamp to the shorter month's
last day and return to the original billing day in later months. Resuming skips
unbilled paused months. A lease can produce only one invoice per calendar month;
invoice, balanced ledger journal, number allocation, email outbox, schedule cursor,
and audit event are committed together. Closed accounting periods stop billing
and surface an error on the lease. Completed contracts still deliver their final
invoice. Pausing holds queued unsent email; voiding cancels it and is blocked while
an email is being prepared or sent.

Invoices are emailed as PDFs using the same branded template as manual downloads.
`scripts/build-accounting-pdf.mjs` bundles the shared frontend PDF generator for
Node without changing production dependencies. The bundle was tested outside the
project dependency tree and visually rendered. Billing mail uses the existing
GMAIL_APP_PASSWORD secret, sender solutions@charge.rent, and reply-to info@charge.rent.
The protected `accounting_httpRecurring` API checks the pinned Chargerent identity
before every operation, including the no-send SMTP readiness check.

Email is claimed with a lease and persisted sending marker. Preparation failures
can retry hourly up to three attempts. Unconfirmed or partial delivery stops for
review; it is never automatically resent. An explicit confirmed retry uses the
same invoice and can correct recipients. Expired preparation leases can recover;
expired sending leases become delivery-unknown. Stable message IDs aid mailbox
review; SMTP cannot provide an exactly-once delivery guarantee.

Capacity is 200 active leases, up to 20 items per lease, and at most 50 generated
invoices / attempted sends per hourly run, with a runtime budget. Queue capacity
is checked explicitly at 500 pending emails. No automated payments are taken.

On 2026-11-26, five active monthly QuickBooks templates were read and imported as
paused January 1, 2027 schedules: Peter Geriguis ($300), Children's Hospital New
($2,695), Bellagio ($200), Bay 101 ($1,059.73), and ARIA ($200). The inactive older
hospital template was excluded. Existing recipients, CCs, terms, items, quantities,
rates and totals were copied. Bay 101's source tax is $89.73 on $970; 9.25% reproduces
that total, but the connector did not return the underlying tax percentage.
The new leases cannot activate or bill until their QuickBooks cutover is marked
confirmed after ending the source templates. On George's explicit approval on
2026-11-26, all five source templates were updated and read back with end date
and calculated end date December 31, 2026. December's existing dates (December 3
for Bay 101; December 1 for the other four), recipients, line quantities/rates,
tax amounts and monthly totals were verified. QuickBooks refreshed some automatic
tax identifiers and default address metadata during its updates; monetary amounts
were unchanged. All five replacements were atomically activated for January 1,
2027, totaling $4,454.73 per month, with an audit record for each cutover.
Source records and the review/import evidence are under
`tmp/accounting-recurring-20261126/`.

Validation: 64 automated accounting tests passed, including overlapping runs,
month-end/leap dates, To/CC delivery, fixed contract rates, balanced posting,
locked periods, pause/end behavior, send uncertainty, controlled retries, void
races, and the six user-facing API authorization guards. The staged backend passed
47 tests, and 61 other frontend module bodies were preserved apart from asset URLs.
Release artifacts are under `tmp/accounting-recurring-release-20261126-r5/`.

Release `accounting-20261126-r5` was activated at 20:11 UTC on 2026-11-26.
All seven Accounting function deployments succeeded. All 69 public release
files match their recorded hashes, and all six user-facing APIs reject
unauthenticated requests with HTTP 401. The hourly Scheduler job is enabled
in America/Phoenix; its worker permits invocation only by the scheduler's
service account. An authenticated manual job run completed with zero invoices,
emails, errors, or review items while all five leases remained paused.
The signed-in Chargerent workspace displayed the five January 1 plans and
successfully verified the SMTP connection without sending mail. Production
still has no invoices or ledger entries from this setup. The rollback index is
`/home/george/dashboard-backups/accounting-20261126-r5/index.html`.

## Quotes, clients, and standard reports

Release `accounting-20261126-r6` adds Quotes, Clients, and Accounting tabs using
the existing dashboard layout and the shared navy/lavender PDF template and logo.
Quotes have independent Q-1000 numbering, validity dates, product/rate selection,
PDF downloads, manual sent/accepted/declined status tracking, and retained version
snapshots. Sending a quote is recorded manually after downloading its PDF.
Sent or declined quotes can reopen as drafts; accepted quotes preserve their terms.
Expired offers must be renewed before conversion unless previously accepted.

Convert to invoice carries over the quote's saved customer details, items, rates,
quantities, and tax into a draft invoice. Conversion allocates its invoice number
atomically, records links in both directions, and safely returns the existing
invoice on a repeat or overlapping request. Product or client edits/archiving do
not change an accepted quote's snapshot. A quote or converted draft creates no
receivable or journal until the invoice is explicitly issued.

Clients store To/CC lists, billing/shipping addresses, phone, payment terms, and
internal notes. The client selector prefills quotes, invoices, and recurring
leases. Historical documents retain their billing details; client notes are not
copied onto them. Creation deduplicates name/primary-email identities, edits check
versions, and clients can be archived without deleting history. The five existing
lease customers were created from the confirmed lease records and linked while
preserving their active January dates and amounts.

The Accounting tab runs profit and loss, balance sheet, trial balance, receivables
aging, sales by client, and general ledger reports with date filters and CSV
exports. All reports use posted double-entry journal amounts in integer cents.
Receivables aging reconstructs the as-of balance from invoice-linked entries,
including payments and reversals only through that date. Drafts, quotes, pending
bank imports, and future recurring plans do not count as posted activity. These
are accrual reports; they do not include unmigrated QuickBooks history. Balance
sheet and aging surface unclassified/unallocated amounts for review.

Validation: 79 accounting tests and 56 staged backend tests passed. Coverage includes
concurrent quote conversions, immutable pricing snapshots, client deduplication,
version checks, all new action authorization guards, exact report arithmetic,
as-of aging, date boundaries, and balanced statement totals. Local browser QA
created a temporary client and $695 event quote, recorded acceptance, converted it
to one draft, then issued it and verified the report totals and CSV download.
The shared quote PDF was rendered and visually checked. All sample transactions
remained in the local in-memory preview.

The r6 release was activated at 20:57 UTC on 2026-11-26. All seven Accounting
functions deployed successfully; 66 other frontend module bodies were preserved
apart from asset URLs. All 74 public release files match their hashes, and all six
user-facing Accounting APIs return HTTP 401 without authentication. The scheduled
worker remains private and hourly in America/Phoenix. Production verification
found five clients and five active January leases, with zero quotes, invoices,
journal entries, or invoice emails created during testing. Evidence is under
`tmp/accounting-quotes-release-20261126-r6/` and
`tmp/accounting-recurring-20261126/`. The rollback index is
`/home/george/dashboard-backups/accounting-20261126-r6/index.html`.

Signed-in live verification displayed all five client records and all five
January leases as Active. The live quote composer prefilled an existing client's
addresses/terms and the CTS12 $200 monthly rate; the unsaved form was cancelled.
The live Accounting tab loaded all six report choices and the expected empty
current-period report. The deployed SMTP check passed without sending mail, and
a manual scheduled run reported zero created/sent/errors/review items. No sample
quotes or invoices were saved to production during these checks.

## Stripe bank feeds

The Banking tab supports Stripe Financial Connections using the existing live
Ocharge Stripe platform, separate from ChargeDrops Connect payout onboarding.
Only the pinned Chargerent admin can configure, connect, map, sync, or disconnect
accounts. The server verifies the approved Stripe platform identity. Financial
Connections registration, acceptance of its transaction-data pricing, and the
account holder's bank authorization are prerequisites; installing the feature
does not activate data access or subscribe an account by itself.

Stripe sign-in requests only transaction permission for one US checking or savings
account per connection. No payment, ownership, or balance permission is requested.
The client secret is returned only over the authenticated no-store HTTP response,
never written to Firestore, logs, URLs, or browser storage. Browser session storage
retains only the temporary session ID. Provider account IDs and refresh checkpoints
remain server-only. Users choose an existing ledger bank account or supply a
verified opening bank-statement balance/date before downloads begin. Feed start
must follow opening/reconciled/imported history; overlapping later CSV uploads are
rejected. Disconnecting unsubscribes and revokes Stripe access while retaining
accounting history.

After assignment, Stripe's transaction subscription obtains available history
(up to 180 days, depending on the bank), then refreshes daily. The private hourly
worker checks at minute 15 in America/Phoenix. It skips while provider setup is
incomplete, waits for asynchronous refreshes, and requests only changes after the
last completed provider refresh. All pages are fetched before applying changes;
a refresh changing during pagination restarts from the previous checkpoint.
A per-connection lease prevents overlapping syncs. Deterministic provider IDs
retain distinct identical purchases and make retries safe after partial chunk
completion; checkpoints advance only after all chunks succeed.

Posted bank transactions enter the existing review queue without ledger posting.
Pending source rows wait until posted; source removals remove unreviewed rows.
Changes to already posted amounts/dates, source removals of posted rows, and late
rows in locked periods create visible ledger-review issues and block affected
reconciliation. Existing journal entries are preserved. Resolving those issues
currently requires a separately reviewed accounting correction; no automatic
rewrite or dismiss-without-adjustment control is provided. The existing explicit
2,000-record workspace capacity limit also applies to feeds; high-volume
pagination is still required before exceeding it. Credit-card feeds, non-USD
accounts, transfers, payment reversals, and older QuickBooks history are outside
this release; earlier statement activity can be imported by CSV before the feed's
start date.

Provider behavior follows Stripe's transaction and data-connection documentation:
https://docs.stripe.com/financial-connections/transactions
https://docs.stripe.com/financial-connections/other-data-powered-products?platform=web

Local verification passed 94 accounting tests and 71 tests against the staged
owning production source. Coverage includes account/session ownership, no stored
client secrets, daily refresh waiting, consent expiry, pagination, provider-error
redaction, duplicate downloads, posted corrections, overlapping manual/worker
syncs, CSV cutoff guards, and interrupted-chunk recovery. Local browser review
verified the setup panel and existing transaction-review layout. Release artifacts
are under `tmp/accounting-bank-release-20261126-r7/`.

Release `accounting-20261126-r7` was activated on 2026-11-26 at 21:57 UTC.
The workspace, bank HTTP endpoint, and private bank worker deployed successfully.
All 79 public release files match their hashes; 71 prior JavaScript module bodies
were preserved apart from asset URLs. All seven user-facing APIs reject missing
authentication, and bank HTTP responses carry `Cache-Control: no-store`. The
scheduler is enabled hourly at minute 15; its worker permits only the scheduler
service account. A manual scheduled invocation returned configured false, synced
zero, errors zero. Read-only data verification found no bank connections/accounts,
transactions, invoices, quotes, or journal entries, and preserved five clients and
five active leases with next invoice January 1, 2027. The provider activation
flag and publishable key remain unset. Stripe's live Financial Connections settings
show registration incomplete with the Register control disabled in this session;
provider activation and bank consent remain pending. Rollback index:
`/home/george/dashboard-backups/accounting-20261126-r7/index.html`.

The first signed-in bank status request reached a transient Cloud Run authorization
propagation error immediately after creation. A later normal Check setup request
succeeded with the expected inactive-provider setup form, without changing IAM or
relaxing application authorization. No provider activation was submitted.

A bank-return browser test also found that the dashboard's original URL selector
did not recognize `page=accounting`. Frontend release `accounting-20261126-r8`,
activated at 22:01 UTC, adds that single initial-page selector while retaining the
existing pinned-user route guard. No other App behavior was changed; 75 other
module bodies were verified unchanged after reversing asset URLs. All 95 accounting
tests pass, including initial routes, preservation of the separate admin close
callback, idempotence, and fail-closed source binding checks. The r7 backend is
retained. Frontend artifacts and rollback evidence are in
`tmp/accounting-bank-return-20261126-r8/`; rollback index:
`/home/george/dashboard-backups/accounting-20261126-r8/index.html`.

Signed-in final verification of `?page=accounting&bankReturn=1` now loads the
Banking tab directly, with the inactive-provider setup form, disabled Connect bank
button, no errors, and the existing dashboard styles. All 84 r8 public files match
the release hashes. No provider setup checkbox was submitted and no bank sign-in
session was opened. Proof screenshot:
`/Users/georgegazelian/Documents/ChatGPT/Quickbooks accounting/output/accounting-bank-sync-live.jpg`.

On the November 27 activation attempt, the approved Stripe account's settings still
showed Register disabled. Stripe's documented `/financial-connections/application`
route redirected back to those settings. The account switcher identified the
signed-in user as George Gazelian, Developer. An Owner/Administrator sign-in is
needed to retry with full account permissions; the current UI did not expose a
specific disabled-state explanation. The existing live publishable key was read
from the same account's API keys screen and prepared in
`systemConfig/accountingBankFeed` with activationConfirmed false and setupStatus
awaiting_stripe_registration. No new key, bank connection, or transaction-data
subscription was created, and no registration terms were accepted.

The follow-up retry used normal Stripe/Google sign-in. George's personal Google
identity led to a new-account creation form, which was left without creating an
account. The original george@charge.rent session was restored successfully.
Read-only Stripe Account API inspection verified the approved account ID, US
country, Ocharge LLC legal name, and registered contact arthur@chargerent.net;
that contact is not proof of the current Owner role. Register remained disabled
after signing in again. The current UI did not disclose its exact reason.
Browser security rejected opening internal saved-password settings, so no
credential-store access or workaround was attempted. Activation remains false.

Checking the newer accounts found a separate US Chargerent account,
`acct_1UEdKlFSE6OZbgkE`. The same George business sign-in has Super Administrator
access there, and Financial Connections exposes an enabled Continue setup action.
That action opens initial live business verification (business structure,
business details, representative, products/services, public details, descriptor,
and review/submit). The registered-business form has been opened but not submitted.
The company identity and single-member versus multi-member LLC structure require
user confirmation; the older account's API returns Ocharge LLC with no structure.
Both currently configured US/Connect live secret references still belong to the
older `acct_1BGtrxCUzeellHd0` account. The accounting provider has not been switched,
and bank access remains inactive. Any bank-specific key/configuration for the
new account must be isolated from existing ChargeDrops payout integrations.

George approved Ocharge LLC for the newer US account on November 27. The 2024
final partnership return (Schedule B-1) lists George Gazelian and Arthur
Khatchatourian at 50% each; the June 11, 2026 W-9 identifies OCHARGE LLC with
partnership tax classification. Multi-member LLC was selected and saved in Stripe.
Business details, products/services, public support details, and the CHARGERENT
statement descriptor are also saved. The business/support address follows the
current W-9, and the phone matches the public charge.rent website. Category:
Other business services; description covers charging kiosks, event rentals,
monthly equipment leases, branding, installation, maintenance, and support.
Included Radar Lite was retained; optional Stripe Tax and Climate were skipped.

The review page shows tax details, representative identity, and ownership still
incomplete. The legal business name was entered on the tax form but not saved
because the EIN was left empty. No EIN, SSN digits, date of birth, private home
address, or verification document was transmitted. Specific consent was requested
before entering private tax/identity information. No agreement or activation was
submitted; Financial Connections and bank access remain inactive. No new bank
credential or production provider configuration was changed. The Stripe setup tab
is preserved pending consent. Screenshot:
`/Users/georgegazelian/Documents/ChatGPT/Quickbooks accounting/output/stripe-ocharge-setup-progress.jpg`.

George subsequently authorized using the existing records for Stripe tax and
owner verification. OCHARGE LLC and its EIN are now saved. George's representative
record contains the required name, business email, Managing Director title,
date of birth, home address, phone, and last four SSN digits. The tax return and
earlier merchant-onboarding identity record agree on his name/address. Both
George and Arthur are declared owners meeting Stripe's 25% threshold; George
also retains Account representative and Executive roles. Arthur's required name,
email, and home address are saved. The current form did not request Arthur's
date of birth or SSN digits, so those additional values were not transmitted.
No identity-document image was uploaded. Sensitive values are omitted here.

The review page now has no incomplete sections and an enabled Agree and submit
button. Included Radar Lite remains selected, with Tax and Climate off. Final
payment-account activation, acceptance of the Stripe Services Agreement/text
messages, and the certification/acquirer disclosure remain unsubmitted. The
completed form is preserved for George to perform the final financial-account
activation under the browser handoff policy. Financial Connections registration,
new bank-only credentials, provider switching, and bank linking remain pending;
the old provider activation flag and existing payment integrations are unchanged.
Proof: `output/stripe-ocharge-ready-to-submit.jpg` in the accounting workspace.

On November 27, George completed final payment-account submission. The next live
browser check showed “You’re now in your live account.” No sandbox data was copied.
Financial Connections registration was prepared for Build financial products →
Transactions → Financial management, Businesses, and internal accounting only.
George explicitly approved the US-only storage and security-program commitments,
Stripe terms/privacy, current Chargerent icon upload, and the published US price
of $0.30 per institution per account holder per month. Registration was submitted
and the settings page now shows Appearance, Financial Management usage, and the
Chargerent connection-flow preview instead of Register.

The approved bank-data privacy notice and current navy/lavender icon are live at
`https://chargerentstations.com/portal/accounting-bank-privacy.html` and
`/portal/accounting-bank-icon.png`. Both new files were created without changing
the dashboard index or other public files, and remote SHA-256 values match the
local files. Firestore location was freshly verified as `nam5` (United States).
The notice describes transaction-only internal use, US storage, service providers,
administrator access, review before posting, disconnection, and retained records.
Proof screenshots: `output/stripe-financial-connections-active.jpg` and
`output/accounting-bank-privacy-live.jpg` in the accounting workspace.

George also approved a dedicated bank-feed Stripe key and its storage in Google
Cloud Secret Manager for Accounting. The key form is prepared as “Chargerent
Accounting bank feed” with seven permissions in this account and zero permissions
in connected accounts: Accounts read, Customers write, Financial Connections
account retrieval and transactions read, sessions/subscriptions/disconnections
write. Stripe email-link verification completed through the requested ordinary
authentication flow. Stripe then required a six-digit SMS code sent to George’s
phone ending 0996. Key creation remains at that SMS challenge; no generated key
has been received or stored in Secret Manager. The key tab is preserved for George.

Local release preparation is under `tmp/accounting-bank-new-account-20261127-r9/`.
It adds a lazy, isolated live-key client accepting restricted keys, binds bank
activation/customer setup to `acct_1UEdKlFSE6OZbgkE`, and updates bank setup links
and the privacy link. Only the bank HTTP endpoint and sync worker use the new
`STRIPE_ACCOUNTING_BANK_SECRET_KEY`; existing ChargeDrops/payment references remain
separate. All 99 local accounting checks and 75 checks against the staged backend
pass. The backend overlay modifies only index.js, accountingStripeBank.js, and
the new accountingStripeClient.js; 111 baseline source files are identical.
The prepared frontend contains 89 files and preserves 81 existing module bodies
apart from asset URLs. Its index hash is
`0dbe981fb30ca78cb72a75a8a089634bdd66606adc2cf6414e6bafb79749641c`.
Neither this backend nor this frontend release has been deployed. Deployment,
new-account provider configuration, actual bank consent, and initial syncing
remain pending the SMS verification and usable key. Bank sync is not active.

George completed SMS verification and left the generated key screen open. The
restricted live key was captured without printing it, verified through Stripe's
Account API as US `acct_1UEdKlFSE6OZbgkE`, and stored as version 1 of
`STRIPE_ACCOUNTING_BANK_SECRET_KEY` in Secret Manager (us-central1). The stored
bytes were compared privately before the temporary transfer file was removed.
The key screen was closed without copying the key to the clipboard. Existing
payment/ChargeDrops keys were not changed.

The r9 backend deployed only accounting_httpBankFeed and accounting_syncBankFeeds
successfully on November 27. Both now bind the new secret's version 1. The worker
remains private: its Cloud Run invoker policy names only the scheduler's existing
compute service account. The HTTP API rejects missing authentication with 401 and
Cache-Control: no-store. The r9 frontend activated at 22:19 UTC; 89 release files
plus both privacy assets were verified over public HTTPS. The normal saved
Chargerent browser login restored the pinned administrator's Accounting access.
The approved new publishable key and activation confirmation were saved through
the Banking setup form, which then enabled Connect bank. The provider is now
bound to the new account, and setup metadata awaits bank authorization. Creating
the first session created the Ocharge account-holder customer, not a bank link.

The live bank-return route exposed a duplicate-dialog bug: an unstable callback
could trigger automatic resume after a manual start. Frontend release
`accounting-20261127-r10` adds a synchronous in-flight guard and marks the resume
attempt consumed before any asynchronous work. This prevents overlapping manual
and automatic bank sign-in. It activated at 22:23 UTC; all 94 public release files
match their hashes and 86 prior module bodies are preserved apart from asset URLs.
Index SHA-256:
`6298ffa4b57c77906ddf3dd6932735a661420d2fb3605a434fc7e195d8e396c2`.
Frontend rollback index:
`/home/george/dashboard-backups/accounting-20261127-r10/index.html`.
Artifacts: `tmp/accounting-bank-dialog-20261127-r10/`. Backend remains r9.

Live browser verification now shows one bank institution-selection dialog after
manual start on bankReturn=1, and supports cancellation followed by reopening.
No bank credentials or bank consent were submitted during these checks. The
institution chooser is preserved for George to select the bank, authenticate,
and authorize transaction sharing. The QuickBooks/Meridian connector currently
requires reauthentication, so no current bank institution or verified statement
balance was inferred from it. Actual bank authorization, ledger-account assignment
using a verified opening statement, and the first transaction download remain
pending. Do not describe the bank itself as connected until live completion is
verified.

### November 27: Chase authorized; transaction refresh started

George completed the bank authorization. Live Stripe verification confirms the
new Ocharge platform owns an active, live Chase BUS COMPLETE CHK account ending
7130 with the transactions permission. The dashboard recorded this authorization
and displays Setup Required because it has no ledger bank accounts yet.

The approved transaction subscription was enabled through Stripe's API on this
specific account. Its first bank refresh is pending; subsequent refreshes are
daily. Cloud Scheduler `firebase-schedule-accounting_syncBankFeeds-us-central1`
is enabled at minute 15 of each hour in America/Phoenix. It skips unassigned
connections, so dashboard imports remain pending a verified statement ending
date and balance. No opening balance, journal entry, or bank transaction was
invented or posted. The account creation form is prepared with the Chase label;
George has been asked for the statement details. Verification artifacts are in
`tmp/accounting-bank-first-sync-20261127/`.

At 22:38 UTC the first Stripe refresh succeeded. The live provider returned 751
transactions, including 737 posted transactions dated August 31 through November
25, 2026. These were validated in memory for feed readiness, with only counts
and date bounds saved to the verification artifact. Dashboard imports remain at
zero until George provides the statement opening date and ending balance. The
transaction subscription remains active; repeated verification did not create
another subscription or request another refresh.
