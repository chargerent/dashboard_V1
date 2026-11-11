# Kiosk app profile backend — 2026-10-20

Deployed the backend support for checkout visibility, Touch / no touch, and
publishing a client's app profile to individual or selected kiosks.

## Production changes

- Updated `uiProfile_list`, `uiProfile_httpList`, `uiProfile_upsert`,
  `uiProfile_httpUpsert`, `uiProfile_apply`, and `uiProfile_httpApply`.
- Updated `rentalReceiptApi` to resolve receipt branding from the station's
  immutable app profile release.
- Activated media release
  `/opt/chargerent-media/builds/20261020-kiosk-profile-publications`, changing only
  `lab/server.mjs` and `lab/firestore-client-profile-source.mjs` from the previous
  active release. Legacy client/campaign presentation is retained until an
  operator publishes a scoped profile to a kiosk.
- Profile snapshots compare Firestore maps without depending on field order.
  Republishing an existing version cannot replace its immutable contents.

The six profile functions were built from their current deployed source package,
with only the profile list/apply handlers and checkout schema changed. The receipt
function was built from its own current deployed package, changing only its
pinned-profile lookup. Other local receipt, setup, payment and rental work was
excluded. No dashboard release, APK release, device installation, client profile
publication, or station setting change was performed.

A concurrent receipt API rollout replaced the first scoped receipt lookup during
verification. The final receipt deployment rebases only that lookup onto the
newest live package, preserving its reference-handling changes. Its pre-patch
source is retained as `receipt-final.zip` in the deployment artifacts below.

## Verification

- The exact staged profile handlers passed 18 tests; scoped receipt lookups
  passed two tests. Thirty media profile/hosted-service checks passed.
- The deployed apply function's source matches the tested staged files.
- Authenticated `uiProfile_httpList` returns HTTP 200 and
  `chargerentAppKioskPublishing: 1`.
- Authenticated US8012 manifest reads return HTTP 200. Its existing profile,
  touch setting, and manifest revision were unchanged across deployment.
- The live apply endpoint rejects a deliberately stale version before writes.
- Media health is HTTP 200, service restarts are zero after activation, and the
  storage timer remains active. Approximately 15.3 GiB was free before staging.

Reload Client profiles to load the new capability. Save any unrelated draft
edits before reloading. New kiosk publications require the operator's selected
targets; physical kiosk adoption remains a separate verification step.

## Rollback

Previous media release:
`/opt/chargerent-media/builds/20261019-unique-reference-v103`.
Changed-file and state backup:
`/home/george/media-backups/20261020-kiosk-profile-publications`.

Pre-deployment Cloud Function source archives/generations and the exact scoped
deployment packages are retained under
`.codex-tmp/scoped-app-deploy-20261020/`. Once scoped profiles have been published,
retain the scoped media reader and release documents when planning a rollback;
reverting to the legacy reader would discard per-kiosk publication isolation.
