# Direct client changes — 2026-10-25

The local Client profiles page now has an administrator-only **Change client**
button on each V2 or verified app-controlled station card. It opens a destination
client selector for that station and freshly reviews its owner and assignment
version. Empty clients can receive stations. Cancellation performs no write;
concurrent changes require another review. Successful transfers immediately
update the client’s station cards and retain drafts for other settings.

The user explicitly approved the scoped production backend release in this chat.
The dashboard frontend remains local; no hosted dashboard, APK, profile, campaign,
commit or push is included. US8010 was still assigned to GARTNER, Place MACAW,
when the backend was enabled. A subsequent completed transfer to GARTNER2 was
observed and verified below.

## Production scope

- New callable/HTTP pairs: `kiosk_getClientStation` /
  `kiosk_httpGetClientStation` and `kiosk_assignClient` /
  `kiosk_httpAssignClient`.
- Updated callable/HTTP pairs: `uiProfile_list` / `uiProfile_httpList`,
  `uiProfile_apply` / `uiProfile_httpApply`, and `kiosk_updateSection` /
  `kiosk_httpUpdateSection`.
- Updated `kiosks_syncAccessScope` and `rentalReceiptApi`.
- Ownership-only changes rebased onto the active Firestore rules: private history
  and shared-settings documents, assignment-time bounds for client rental reads,
  and protection against exposing earlier rentals through aggregate documents.
- Media release `/opt/chargerent-media/builds/20261025-client-transfers`, rebased
  onto `/opt/chargerent-media/builds/20261021-reader-recovery-v112`. Runtime changes
  are limited to `lab/server.mjs`, `lab/campaigns.mjs`,
  `lab/firestore-station-source.mjs`, and
  `lab/firestore-client-profile-source.mjs`.
- Enable `server/clientStationWorkspace.mediaClientTransfers` and
  `rentalOwnershipRules` only after verifying these components.

Shared settings endpoints are outside this release. The deployed profile-list
function does not advertise their save capabilities. Current reciprocal device
bindings determine app eligibility. The device’s registered kind takes priority
over an older inventory report. Generic Info saves cannot change ownership.

The transfer transaction updates station ownership and its access projection
together, keeps former receipt context in a private history document, and removes
old app-publication pointers. Place, device binding, terminal identity and existing
rentals/payments stay intact. Explicitly saved destination shared sections, if
present, are applied as stated in the confirmation dialog. App content and
campaigns need separate operator publication; a transferred station receives a
neutral owner background until review. Offline physical adoption requires sync.

## Validation

- 20 desktop/mobile browser flows; 29 local workspace/access checks; build,
  targeted lint and whitespace checks passed.
- Exact staged functions passed 11 transfer tests, two Info ownership-guard tests,
  45 profile/publication checks and two receipt history/pinning checks.
- Three real Firestore emulator transaction/security checks passed against the
  exact staged ownership rules; the production rule compiler accepted them.
- All 37 media tests passed on the staged Google VM release before activation.
- Authenticated US8010 reads returned HTTP 200; a deliberately stale transfer
  returned HTTP 409 without writing. Anonymous requests returned HTTP 401 from
  the application. US8010’s pre/post activation manifest revision (559548779)
  and hash were identical. Readiness changed to `clientStationAssignment: 1`
  only after the tested rules and all 12 active function deployments were checked.
- After enablement, US8010 was transferred from GARTNER to GARTNER2 at
  `2026-10-25T11:56:04.188Z`, assignment version 1. Live reads verified Place
  MACAW, a matching GARTNER2 access projection, one private GARTNER history entry,
  and `contentReviewRequired: true`. The agent did not submit that transfer.
- In a fresh Chrome tab, US8010 appeared under GARTNER2 with an enabled
  **Change client** button. Opening the dialog read the current GARTNER2 owner
  and enabled its destination selector. It was cancelled without another move.
  The verification screenshot is
  `.codex-tmp/client-transfer-20261025/US8010-change-client-live.jpg`.

## Artifacts and rollback

Exact captured production function sources, active rules, metadata, scoped
deployment source, smoke-test baseline and diffs are in
`.codex-tmp/client-transfer-20261025/`. Changed media files and the previous release
path are backed up in
`/home/george/media-backups/20261025-client-transfers`. Unchanged media files use
hard links; replacement files were installed through new inodes. Storage dry-run
showed 13.52 GiB free and no cleanup candidates.

To stop new transfers, disable both readiness markers first. Once any transfer
has occurred, retain the ownership rules, history-aware receipt reader and media
guards; reverting those components could expose former-client data. Reverse an
assignment through the same reviewed transfer API rather than overwriting its
history or assignment version.
