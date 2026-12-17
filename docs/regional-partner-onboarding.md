# Regional partner onboarding

## US partners who complete and sign during onboarding (deployed December 9)

The US form defaults to **New agreement · Partner fills details and signs online**.
George enters the partner business name, contact, username/ID, territory and agreed
commission. Territory is required; no worldwide scope or rate is assumed. The
partner cannot change those terms. Choose **Existing agreement** to keep using an
already executed PDF, including the existing CynVoe path.

The new `us_new_agreement_v1` sequence is:

1. An administrator creates the invitation. US Stripe platform, recipient and
   hosted-link preflight still run before invitation mail. OTP configuration is
   also required. The dashboard Auth user stays disabled.
2. The partner enters the full legal entity, US address, telephone and authorized
   signer's name/title. The server generates the populated US PDF using Ocharge
   LLC, USD, the selected rate and territory, and the reviewed MSC draft terms.
   This is the Representative's own share of Gross Revenue, not a Canadian pool.
3. The partner opens the PDF, confirms signing authority, document review,
   electronic consent and intent, and verifies the stored contact email with a
   six-digit code. Codes expire in ten minutes, allow five attempts, have a
   one-minute resend cooldown and at most five email requests per hour. Codes are
   HMAC-protected and bound to both the invitation and exact document hash.
4. The partner signature is appended with identity, date, source/review hashes and
   evidence. Business details lock. Chargerent reviews the partner-signed PDF in
   the pipeline and explicitly enters its own signer name/title and consent.
   Countersigning is a separate authenticated administrator action. No existing
   signature or prior countersignature authorization is reused.
5. The executed PDF preserves the source pages and partner signature, adds the
   company signature record, and is emailed to the stored partner contact. It is
   also available from the onboarding page. Failed delivery can be retried with
   **View agreement → Resend executed copy** without signing again.
6. Stripe payout setup unlocks only after both signatures. Dashboard activation
   additionally requires Stripe-confirmed readiness and explicit admin approval.
   Password setup and the permanent expired-link recovery page follow approval.

Before signing, **Edit business details** creates a new PDF and invalidates old
codes/hashes. Signed details cannot be silently changed. Concurrent signing and
countersigning transactions reject stale documents and duplicate signatures.
Fresh onboarding links preserve the agreement/profile/Stripe account, revoke the
old link, and require a fresh verification code when still unsigned. Executed
agreements are reattached when renewing a fully signed invitation.

Files are content-addressed under `regional-partners/us-agreements/<uid>/` and
remain private; downloads are short-lived signed URLs. Invitation and signature
challenge records remain in the existing server-only collections. Bank/tax/SSN
information is collected on Stripe, never in this profile or agreement form.
Characters the server's PDF font cannot represent produce an actionable error
requiring manual preparation, rather than being silently changed or omitted.

New admin functions: `admin_reviewUsPartnerAgreement`,
`admin_countersignUsPartnerAgreement`, and `admin_resendUsPartnerExecutedAgreement`.
The existing public agreement code/signature functions dispatch by invite flow.
`admin_createRegionalPartnerInvite` now also binds
`CHARGEDROPS_AGREEMENT_OTP_SECRET`; code/signature functions retain that binding.
The Stripe webhook must include the new US flow marker. Release the relevant
functions and frontend together; do not enable the new form against the older
backend. Local regression tests use fake Auth/Stripe/mail and a demo Firestore emulator.
Production verification on December 9 confirmed the live profile-to-PDF round
trip, exact NYC/40% terms and PDF hash, authenticated admin review and premature
signature/payout gates. The temporary test account, records and PDFs were removed.

MSC's local setup draft selects `agreementMode: new`, business name MSC and 40%.
The partner enters its legal name/address/title. George selected **New York City** and authorized deployment and sending. The
production MSC account and US payout recipient were created, the actual invitation
was checked in desktop/mobile browsers, and George's Gmail sent the onboarding
email to `Natasha.peri@mscnewyork.com` (message `1a25e152b6d62aa5`). Its recipient,
exact invitation link, 40% rate and NYC scope were reread in Sent. No executed
agreement was attached yet: Natasha enters the legal details and signs first,
then George explicitly countersigns. Auth stays disabled until completion and
approval. No commission transfer or bank payout was made.

Validation:

```bash
node --test functions/usPartnerAgreementFlow.test.js functions/usPartnerOnboarding.test.js functions/regionalPartnerOnboarding.test.js functions/regionalPartnerOnboarding.e2e.test.js functions/canadianRegionalPartnerAgreementTemplate.test.js functions/chargeDropsStripeConnect.test.js
# With the task's demo emulator running on 127.0.0.1:8189 only:
FIRESTORE_EMULATOR_HOST=127.0.0.1:8189 node --test functions/usPartnerAgreementFlow.emulator.test.js
node scripts/us-partner-agreement-ui.mjs
node scripts/us-partner-onboarding-admin-ui.mjs
```

## US partners with an existing executed agreement

Select **United States → Existing agreement** to upload a contract already
signed by both parties. The form now defaults to the new-agreement path described
below. This path uses Ocharge LLC, USD, and the commission in the existing
agreement. It does not generate the Canadian agreement or a 40% pool.

Before creating a US invitation, upload the exact executed PDF and confirm both
the company and partner signatures. The backend verifies the stored PDF hash,
attaches those same bytes to the invitation email, and exposes a short-lived
download in the onboarding page. A partner-only signature is insufficient.

The partner confirms their legal company, address, state, ZIP code, telephone,
and contact. Bank details, tax identifiers, and identity documents are collected
only on Stripe's hosted Express onboarding. The legal company cannot be changed
to a different entity through the invitation link. Stripe readiness is checked
again before administrator activation; a return redirect alone is insufficient.
Dashboard activation requires the executed agreement, completed profile, and
Stripe-confirmed payout readiness. The password-setup link is emailed separately
after approval. Account setup does not transfer commission funds.

US invitations have `flow: us_existing_agreement_v1` in the existing server-only
invitation collection. They cannot enter the Canadian profile/signature APIs.
The existing verified Stripe webhook routes these recipients by their flow and
account ownership metadata. Canadian invitations retain their existing behavior.

Live US onboarding remains locked unless
`systemConfig/usRegionalPartnerPayouts.connectOnboardingEnabled` and
`businessRiskApproved` are both boolean `true`. Record the approving administrator
and approval date with that configuration. This is separate from the ChargeDrops
activation flag. Confirm platform identity/review readiness and obtain explicit
business approval for Express platform fee and negative-balance responsibility
before enabling the US flag. Test invitations require a test-mode Connect key;
they must never use the live key.

Validation on December 4, 2026: US service tests, existing Canadian and ChargeDrops
regressions, and local desktop/mobile browser checks passed. A real Ocharge
Stripe sandbox recipient and hosted onboarding link were created with the US
recipient configuration. That check created no live Firebase users, wrote no live
Firestore records, sent no emails, and did not submit bank details or make a
payout. George explicitly approved the live US Express configuration on December
4. His approved electronic countersignature was added to the partner-signed
agreement, preserving the original content and Cynamon's signature. The executed
PDF and production invitation were sent to `support@cynvoe.com` in the existing
Signed Agreement thread. The live public invitation and agreement download were
verified, and the sent attachment's SHA-256 matched the stored executed PDF.
At that release, the account remained disabled pending business/payout completion
and admin approval. See the December 7 completion below for the current status.

### Production blocker found December 6, 2026

Cynamon's business profile saved successfully, but Stripe rejected the live
Accounts v2 recipient creation with `account_create_activation_required`.
At that point, US platform `acct_1BGtrxCUzeellHd0` required Arthur Khatchatourian's
identity-document verification in **Connect → Set up Connect → Activate your
Stripe Account**, followed by **Confirm final details** and Stripe's review.
The general account-onboarding page says existing products are enabled; that
does not establish Connect live-account readiness. Active payment/payout or
transfer flags and a successful sandbox flow are also insufficient evidence.

The payout endpoint now maps that provider error to a clear message that
Chargerent must finish activation and that the partner's business details remain
saved. Logs retain only the Stripe error code/type/request ID. This message fix
does not activate Stripe or unblock live recipient creation. After the platform
verification and review are complete, verify creation of the intended live US
recipient and its hosted onboarding link before reporting payout setup ready.
The existing partner invitation remains valid; no replacement agreement or
business-profile submission is required.

```bash
node --test functions/usPartnerOnboarding.test.js functions/regionalPartnerOnboarding.test.js functions/regionalPartnerOnboarding.e2e.test.js functions/canadianRegionalPartnerAgreementTemplate.test.js functions/chargeDropsStripeConnect.test.js
node scripts/us-partner-onboarding-ui.mjs
```

### Live activation recovery verified December 7, 2026

Stripe confirmed Arthur's identity document. George approved the final US
Connect configuration (buyers purchase from Ocharge; payout splitting;
on-demand services), and the final configuration was submitted in Stripe.
The production `partnerOnboarding_usPayoutLink` then returned HTTP 200 for
Cynamon's existing invitation, created the live recipient
`acct_1UjzHbCqiMyduUny`, and returned a secure `connect.stripe.com` onboarding
page. That hosted page also returned HTTP 200. The prior
`account_create_activation_required` error is no longer blocking this flow.

Her original invitation, completed business profile, fully executed agreement,
and 20% commission remained unchanged. At this verification, Stripe still reported
required recipient information, so her dashboard remained inactive pending
hosted requirements, Stripe-confirmed readiness, and administrator approval. No transfer, bank payout, replacement invitation, or new client
email was sent as part of this infrastructure verification.

For Accounts v2 management events, the correct event-destination scope is
`@self` (**Your account**), not `@accounts`. A live event for this recipient has
`context: null` and the recipient ID in `related_object.id`, consistent with
[Stripe's Accounts v2 webhook documentation](https://docs.stripe.com/connect/webhooks.md?accounts-namespace=v2).
The receiver must verify the signing secret belonging to that exact destination.

A real `v2.core.account.updated` event for Cynamon's live recipient reached the
production webhook and refreshed her Firestore payout-readiness record. The
original `@self` destination remains enabled; the temporary `@accounts`
destination used during investigation is disabled. The receiver now binds
`STRIPE_CONNECT_WEBHOOK_SECRET` version 8, containing the original destination's
matching signing secret. A valid signed probe returned HTTP 200 and an invalid
signature returned HTTP 400. The deployed source archive is byte-for-byte
unchanged. This verifies account-status synchronization, not a transfer or bank
payout.

### Partner setup completion and recovery controls, December 7, 2026

Cynamon's live Stripe recipient now reports payout/transfer readiness with no
currently due requirements. Her business profile and fully executed agreement
were verified, her partner dashboard was approved and activated, and the
password-setup email was accepted for `support@cynvoe.com`. Her username is
`cynvoe`; she must choose her own password from that email. Her 20% agreement,
US/USD configuration, original invitation, and existing Stripe recipient remain
in place. Auth and profile access are restricted to partner `CYNVOE`; command
permissions are empty. This setup does not release commission funds.

For another US partner:

1. Open **Admin → Regional Partner Onboarding** and keep **United States** selected.
2. Enter the contact, a unique dashboard username and partner ID, the legal
   business, territory, and the exact agreed commission. The commission starts
   blank and must be entered deliberately.
3. Upload that partner's fully executed PDF, verify both signatures, and choose
   **Create and email invitation**. Before any invitation email, the service
   validates the agreement and creates the intended live US Stripe recipient
   plus its hosted onboarding link. Platform activation failure stops the email.
4. The partner confirms business details and completes Stripe's hosted payout
   requirements. Refresh the pipeline and approve only after payout readiness.
5. Approval enables the scoped account and sends the separate password-setup
   email. The partner chooses their own password.

The pipeline supports **Send fresh onboarding link** for inactive partners,
including expired links. This replaces the old link with a new 30-day link and
reattaches the executed agreement, preserving the profile, commission, Auth
account, and Stripe recipient. Active partners instead have **Resend
password-setup email**, with a one-minute cooldown. An unconfirmed delivery is
shown as needing attention; SMTP acceptance does not establish inbox delivery.

Duplicate email addresses, usernames, and partner IDs are rejected. Exact-form
retries can recover a partially created account without creating a second Stripe
recipient; changed terms cannot adopt that account. Repeated/concurrent approval
does not resend credentials, revoked/test invitations cannot activate production
access, and webhook payout updates preserve the latest activation/profile state.
Creating a second invitation resets the agreement file selection as well as the
form, preventing the previous partner's PDF from appearing selected.

Validation: 64 relevant service, Canadian regression, Stripe, and access-scope
tests passed. Live checks confirmed Cynamon's complete/active status, unchanged
activation/email records on repeated approval, blocked active-invitation renewal,
and blocked unauthenticated resend actions. All 55 portal release files matched
the deployment manifest; the webhook retained signing-secret version 8.
Isolated desktop/mobile checks covered the public partner screens,
two sequential partner invitations with different commissions, expired-link
renewal, access-email resend, and approval. Fixtures created no live partner
accounts or email. These checks do not replace partner identity verification,
review of each executed agreement, administrator approval, or the partner's
password choice.

### US password-link recovery, December 7, 2026

Cynamon reported that the Firebase-hosted password link was expired or already
used, with no password-recovery option. The earlier release verified payout
readiness, account activation, and email acceptance, but did not prove the
recipient's password-save and password-sign-in path. These are separate checks.

US access emails now link to `/portal/partner-password.html` with the single-use
code in the URL fragment. The page verifies the code, lets the partner choose a
password, and offers a fresh-link request when a code is invalid, expired, or
already used. It also handles opening another email link in the same browser
tab. Codes are removed from the address bar and are not consumed by a page load;
only saving a new password completes the reset. The login screen and the active
onboarding screen both link to the recovery page.

`partnerOnboarding_requestAccessEmail` accepts a dashboard username and its
matching saved contact email. It sends only to the stored address for an active,
approved US partner with matching Auth scope. Responses do not reveal whether
an account exists. Requests share a one-minute email cooldown and are capped at
five per account per hour. Recovery does not change account scope, agreement,
commission, business details, or payout setup. Passwords still belong to Firebase
Auth; they are not saved in Firestore, logs, or email.

Verification included 68 relevant regression checks plus a temporary real
Firebase partner account tested against the staged release and then the live
production portal: generate a reset code, save a password in the browser,
reject reuse of that code with an actionable recovery form, sign in with the
new password, and complete scoped dashboard profile loading. The temporary Auth
account, profile, and login-attempt records were removed. This proves the tested
path; Cynamon's own successful sign-in remains a separate user outcome. All 56
deployed portal files were verified against the tested release hashes.
Cynamon's fresh password email was accepted for delivery to `support@cynvoe.com`
at 22:06 Pacific on December 7. The saved activation time, 20% agreement, partner
permissions, and Stripe recipient were rechecked after the request. Her Auth
record still had no successful sign-in at that verification.

## Multiple partners at a location

Local implementation, updated December 10, 2026: open **Admin → select the
partner → Location revenue share**. Review the partner's assigned locations,
choose a location, enter that partner's agreed percentage, then **Save revenue
share**. Other partners' saved allocations are preserved. To add another partner
at the same location, open that partner's Admin record and choose the location.
The main dashboard has no partner-management cards. One list applies to every kiosk with the same country, client and
location, including kiosks added there later. Removing a partner removes its
access to those stations. Changes to the country/client/location identity use
the destination location's allocation; review shares when moving a kiosk.

Percentages are independent shares of the existing revenue basis. For example,
on $100 of revenue a 20% partner gets $20 and a 5% partner gets $5. Lease kiosks
retain the lease-revenue basis. Each partner sees its own percentage and reports;
administrators see the combined total. An explicit 0% stays zero. The client and
partner allocations may not exceed 100% combined, and report generation checks
the budget again if the client percentage changes. Fractional-cent allocations
are reconciled so rounding cannot create more payout than revenue.

`locationPartnerShares` holds the authoritative, server-only location list.
`kioskAccess` projects `repIds` and the location shares for scoped dashboard and
rental reads. Kiosk heartbeat replacement cannot erase the assignment. Existing
single-rep records remain readable and keep the legacy profile-percentage
fallback until an administrator explicitly saves the new location list. Station
settings show the legacy representative fields as read-only; use each partner's
Admin revenue-share settings to change the allocation. This is separate from EventCharging referral
commissions and does not amend executed agreements or initiate payments.
The legacy managing representative and its explicit operational command grants
are separate from this revenue list; adding a revenue partner does not grant
station control.

The portal, Functions and Firestore rule changes are local until an approved
release. Before switching partner dashboards to the new scope query, use the
updated `functions/scripts/backfill-kiosk-access.js` in dry-run mode, review any
duplicate station IDs, then run its explicit `--apply` mode during the authorized
release. It re-reads each live kiosk and its location allocation transactionally.
Release the access trigger, location APIs, payout generators, rules and portal
as one coordinated change. Do not deploy the entire unrelated local worktree.

Verification covers independent rental/lease reports, zero and fractional
percentages, combined budgets and penny rounding, concurrent saves, stale kiosk
membership, inheritance by new kiosks, heartbeat replacement, removal and moved
locations. Firestore emulator tests exercise both partners, unrelated-location
denials, private configuration, and subscription revocation. Browser fixtures
check add/save/reload/remove and desktop/mobile layout without live assignments
or payments.

## Canadian partner flow

1. A Chargerent administrator opens **Regional Partner Onboarding** and creates
   an invitation for a Canadian territory, selecting **Company or organization**
   or **Individual** as the partner type.
2. The backend creates a disabled partner Auth account and inactive dashboard
   profile. No password or login credentials are sent at this stage.
3. The contact receives a 30-day one-time onboarding link. Firestore stores only
   its SHA-256 hash.
4. A company enters its legal business and authorized-signer information. An
   individual enters their legal name, address, and telephone and signs for
   themselves.
5. The backend freezes those values into the Chargerent Inc Canadian Regional
   Representative Agreement. The English agreement uses CAD, Ontario law, and a
   40% partner-controlled revenue-share pool.
6. The partner reviews the complete PDF and signs with an emailed six-digit code.
   The agreement snapshot and signature evidence preserve the selected partner
   type.
7. An administrator reviews the signed agreement and approves activation. The
   account is enabled and a Firebase password-setup link is sent.

Quebec invitations are deliberately blocked until the French agreement and
Quebec-specific legal review are approved.

The administrator form defaults to **Test invitation**. Production invitations
are enabled in the deployed service and require the administrator to clear the
test checkbox deliberately. Test invitations are identified in the portal and
notification emails, but the agreement PDF does not contain a draft watermark
or first-page legal-review disclaimer. Signed agreements receive a
Chargerent-branded Canadian electronic-signature certificate.

## Required secrets

The existing `GMAIL_APP_PASSWORD` and
`CHARGEDROPS_AGREEMENT_OTP_SECRET` secrets are used for notification and
signature verification. No Canadian Stripe secrets or account are required for
the current onboarding flow.

## Production invitation control

Selecting **Canada** defaults to a visibly marked test invitation. Clear its
test checkbox only for a real Canadian partner. Both US paths default to production and require live Stripe preflight. The
existing-agreement path additionally requires an executed PDF; the new path
collects details and both signatures during onboarding. Quebec remains blocked until an approved French
agreement is available.

## Deferred payout setup

Canadian payout collection is intentionally outside this version because the
Chargerent Inc Canadian Stripe account has not been created. The partner can be
invited, sign the agreement, receive dashboard access, and begin operating
without a Stripe dependency. Do not collect Canadian bank information in
Firestore or email. Add a separate Stripe-hosted payout step after the Canadian
platform account and payout process are ready.

## Collections

- `regionalPartnerOnboardingInvites`
- `regionalPartnerAgreements`
- `regionalPartnerAgreementChallenges`
- `users`

All onboarding collections are server-only in Firestore rules. The public page
uses token-validated Cloud Functions.

## Release gate

Before sending a real invitation:

- confirm the approved Canadian agreement version is still current;
- deploy Functions and Firestore rules together;
- complete one test flow through agreement signature, administrator approval,
  password setup, and scoped partner dashboard access.

No Canadian payout method is configured by this onboarding feature. Before
automating partner payments, create the Canadian platform account and prove a
test bank payout, refund handling, and monthly-statement reconciliation.

### December 9 US new-agreement production release

Release `us-agreement-20261209-r1` patches the current serving graph, preserving
unrelated dashboard modules and the existing password recovery page. All 57
release files were verified by SHA-256. The backend source was taken from the
current password-recovery release and only six onboarding-related files changed.
Fourteen relevant functions are ACTIVE; their entry points and runtime targets
were verified. Existing Stripe webhook secret version 8 is retained.

Live QA caught inherited runtime `FUNCTION_TARGET` values on the three new admin
functions. They were corrected to their own names before the successful live
admin review/gate tests and before the MSC invitation was emailed. Production
frontend rollback index and manifest are at
`/home/george/dashboard-backups/us-agreement-20261209-r1`. Release evidence is in
`tmp/msc-onboarding-deploy-20261209/`; the actual invite link is a private file
there, and should never be copied into logs or public documentation.
