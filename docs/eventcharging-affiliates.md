# EventCharging affiliate profiles

Published to the live portal and EventCharging on December 4, 2026 (Arizona time). Partner profile cards include a share link, commission percentage (20% by default), and an affiliate enable/pause control. Partners also see a read-only affiliate section on their own dashboard.

The admin save function is `admin_saveEventChargingAffiliate` with HTTP counterpart `admin_httpSaveEventChargingAffiliate`. Its input is `{uid, enabled, commissionPercent, revision}`. It uses existing admin/MFA authentication and stores only `users/<uid>.eventChargingAffiliate`, preserving station revenue share. General profile saves exclude this field. Rates accept 0–100% with up to two decimal places; concurrent changes require refreshing before saving.

Each link is `https://eventcharging.com/r/<uid>`, stable across client ID or company name changes. All active partner accounts receive a default link without a migration. The account UID in the link is an identifier, never an access credential. The companion route and referral handling are published from `/Users/georgegazelian/Projects/eventcharging-site`; active partner links are ready to share.

The site validates active partner status at click and submission, uses a 30-day latest-valid-link cookie, and records the partner/rate on new inquiries and orders. Staff preparing a private client order can paste a partner's referral link to record the commission. Commission applies to rental revenue after discounts, excluding tax and refundable deposit. Existing orders retain the recorded rate. Live paid commissions are displayed on the EventCharging staff order. Transfers, station payout reports, automatic inquiry-to-prepared-order conversion, and historical backfills are outside this implementation; review cancellations/refunds before paying commissions.

Validation commands:

```sh
node --test functions/eventChargingAffiliate.test.js
npm run build -- --outDir .codex-tmp/affiliate-build
```

The local UI fixture `tests/fixtures/eventcharging-affiliate.html` uses a simulated save transport for desktop/mobile review, with `?view=partner` for read-only partner view and `?fail=1` for a rejected save. It never saves production profile settings.

## Publication verification

Release `affiliates-20261204-r1` adds the collapsed affiliate section directly below Features with matching styling and shared accordion behavior. It patches the live Admin/App modules and preserves all 46 unrelated modules apart from consistent asset URL changes. The public index and all 52 assets match the manifest. Runtime changes were deployed only to the two new affiliate endpoints and the three existing profile-save endpoints, using their verified deployed source and unchanged dependencies.

Authenticated live UI verification saved the existing effective 20% affiliate rate on Wade’s profile, confirmed the revision and persistence, and retained his 15% station revenue share. All five active partner links were verified against the published EventCharging rollout `build-2026-12-05-001`. Payouts remain manual. No Node-RED restart, DNS change, payment, or payout occurred.

Rollback index: `/home/george/dashboard-backups/affiliates-20261204-r1/index.html`. Release manifest: `/home/george/dashboard-releases/affiliates-20261204-r1/release-manifest.json`. Local evidence and screenshot: `tmp/affiliate-release-20261204/`.
