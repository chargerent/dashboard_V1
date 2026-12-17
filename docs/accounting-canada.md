# Chargerent Inc. accounting

Canadian workspace: https://chargerentstations.com/portal/?page=accounting&company=chargerent-inc

Chargerent Inc. has an independent CAD ledger under the server-only Firestore
root `accounting/chargerent-inc`. The verified Chargerent administrator can switch
between Ocharge LLC and Chargerent Inc. The existing `wade` partner login can
access Chargerent Inc. and cannot access Ocharge LLC accounting. Wade receives
no general administrator privileges. Normal dashboard authentication and MFA
continue to apply. Company selection is resolved against a server allowlist
before any accounting operation; each service independently checks company access.

Both companies use the same invoice, quote, client, catalog, monthly recurring
billing, PDF, payment recording, banking review, reconciliation, ledger, CSV export
and accrual-report code. Each company has its own numbering, request deduplication,
books, statement locks, catalog, clients, schedules, bank customers, connection
settings and audit records. Canadian numbering starts at 1000. CAD values cannot
be submitted as USD or vice versa. Canadian recurring billing starts at 9 AM in
America/Toronto; US billing retains America/Phoenix. The established
`solutions@charge.rent` billing sender remains in use; Canadian PDF and email
content identifies Chargerent Inc. and CAD.

Provisioning creates the same 16 catalog items with all Canadian rates unset.
US clients, invoices, schedules, transactions, opening balances and bank credentials
are not copied. Enter Canadian prices and company/customer tax details before
issuing real invoices. The existing optional per-invoice tax rate is available;
there is no automatic Canadian tax determination or filing integration.

## RBC Online Banking for Business

The confirmed bank login type is **RBC Online Banking for Business**, not RBC
Express. Automatic syncing is prepared but remains unconnected. No RBC login,
account balance or bank authorization has been supplied.

1. Request Canadian Financial Connections enablement from the Stripe account
   team for the existing approved bank-data Stripe account. Ask them to confirm
   **RBC Online Banking for Business transaction-data coverage**, CAD support and
   the standalone, transactions-only Financial Connections Sessions integration.
   Stripe's Canadian access requires enablement, and supported data varies by bank.
2. Once Stripe confirms access, confirm Canadian enablement in the Canadian
   workspace's Banking setup. The server requests Canadian checking/savings
   accounts with `transactions` permission only. Canadian settings and the Stripe
   account-holder customer are separate from the US Chase connection. No payment
   method, debit or transfer permission is requested.
3. Use Connect bank to authorize RBC. Confirm that the actual business account
   appears and returns CAD transactions. An RBC personal account's availability
   does not establish business-account coverage.
4. Supply a verified statement ending date and balance before creating the ledger
   bank account and setting the sync cutoff. Downloaded rows enter review before
   posting. Verify the first sync and reconcile against the RBC statement.

If Stripe cannot support this RBC business login, RBC advertises a direct
**Balance and Transactions API**. Ask the company's RBC Advisor about eligibility,
pricing and onboarding for an internal accounting integration. Provider credentials,
connection requirements and the contracted API specification are needed before
building that adapter; it is not a public self-service API connection that can be
activated from the dashboard today.

Meanwhile, Banking can import RBC CAD CSV exports with Transaction Date,
Description 1 / Description 2, and CAD$ columns. USD$ rows are rejected in the CAD
workspace. Existing 100-row/500 KB limits and statement review safeguards apply.

References checked November 29, 2026:

- https://docs.stripe.com/financial-connections/acss-direct-debit-payments
- https://docs.stripe.com/financial-connections/transactions
- https://docs.stripe.com/financial-connections/supported-institutions
- https://www.rbcroyalbank.com/business/api/index.html

## Release and verification

Backend release: `accounting-20261129-r11`. Frontend release: `accounting-20261129-r12`. Staged source, production-source backup,
frontend snapshot, manifests, activation script and test logs are under
`tmp/accounting-canada-20261129/` in the existing dashboard checkout. Nine accounting
functions are selected; unrelated functions and Node-RED/kiosk services are not
part of the release. Frontend activation verifies the observed index and module
hashes and atomically swaps the index, retaining previous assets and a rollback
index under `/home/george/dashboard-backups/accounting-20261129-r11/`.

Validation before release: 107 accounting tests; 81 tests against the staged
production backend source; targeted lint; isolated production build and JavaScript
syntax verification. Forty-four other module bodies are preserved; only the App
and AdminPage accounting access policies are updated. Browser preview verified
Canadian identity, CAD fields, recurring billing, banking setup and all tabs.

Production activation completed November 29, 2026, at 18:04 UTC. All nine selected
function deployments succeeded; all 58 published files match the release hashes,
and all seven user-facing APIs return HTTP 401 without authentication. The live
Canadian workspace contains 16 products with every rate unset, no invoices, no
clients, no recurring leases, no ledger entries and no connected bank. The actual
Wade profile passed the Canadian service access check and was denied the US
workspace. Hashes of the eight existing US bookkeeping collections are unchanged.

The frontend follow-up release was activated at 18:07 UTC. All 55 current public
files match the release hashes. A normal saved Chargerent sign-in loaded the CAD
workspace; switching to Ocharge LLC loaded USD, and a fresh sign-in from the
Canadian link returned directly to Chargerent Inc. without requiring a reload.
The Canadian banking view leaves Connect bank disabled pending setup.
The current frontend rollback index is under
`/home/george/dashboard-backups/accounting-20261129-r12/`.

Live screenshot: `/Users/georgegazelian/Documents/ChatGPT/Quickbooks accounting/output/chargerent-inc-accounting-live.jpg`.
The final browser review confirmed Canadian setup is awaiting enablement, with
Connect bank disabled and no bank account or transactions added.
