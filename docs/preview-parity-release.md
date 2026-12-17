# Native and dashboard card parity

The dashboard and Android app are separate renderers. Previously they could drift in wording, minimum card height, column geometry, text metrics and translated line wrapping while reporting the same screen-template revision.

`checkout-rendering.json` in Chargerent Media app owns the shared geometry and text policy. Its generator also exports Android's lease/borrow wording into the dashboard. Both renderers report a full contract fingerprint; the dashboard flags an older or different renderer using actual device telemetry.

FR8015 regression fixture: immutable app release `sbm-8`, CK24, 1080 × 1920, font scale 1, checkout height 0.18, opacity 92%, touch/lease/Stripe, English/French/Spanish. Native and browser fixtures contain identical profile and pricing data. Tests render 23 display states in all three languages, including design views disabled in navigation. They never start a payment or contact hardware.

Before packaging:

1. Run `generate-checkout-rendering.mjs --dashboard DASHBOARD_SOURCE` from the app repo after intentional native changes. Run `sync-checkout-preview.mjs DASHBOARD_SOURCE` to synchronize the browser renderer; `--check` rejects drift.
2. Build the debug APK and instrumentation APK. Run instrumentation suite `profile-parity` only on an unenrolled disposable emulator at the fixture's exact resolution and font scale.
3. Pull `files/profile-parity` to the evidence directory. Start the dashboard fixture server on port 4177, then run `node scripts/capture-profile-parity.mjs EVIDENCE` and `node scripts/compare-profile-parity.mjs EVIDENCE` from dashboard source.
4. Run `node scripts/verify-checkout-release.mjs DASHBOARD_SOURCE EVIDENCE` from app source. This checks all 69 cards, exact wording, type, card bounds, field/control geometry, renderer version, fixture equality and fingerprints of the tested native and dashboard source. Geometry tolerance is two pixels; the FR8015 build-157 verification was within one pixel.
5. Build the signed installer with `CHARGERENT_PREVIEW_DASHBOARD` and `CHARGERENT_PARITY_EVIDENCE` set. Packaging requires unit tests, release lint and the same parity gate. Production source changes require a fresh comparison.
6. Build UI Profiles with `scripts/build-preview-parity-release.mjs LIVE_SNAPSHOT OUTPUT`; this preserves the deployed dashboard module graph and replaces UI Profiles. Run `scripts/verify-preview-release.mjs EVIDENCE` against the compiled release, and verify the running site after deployment.

A successful emulator comparison does not prove that a physical station has installed that app version. Confirm the device version and rendering fingerprint after installation. Preserve the immutable fixture when a station profile is later edited; add a new explicit fixture instead of silently substituting a different station or screen.

## Fixed-fraction cards

For CK40 and CTS12, the dashboard uses the Android column weights, integer insets, button dimensions and Roboto line metrics in `nativeCardLayout.js`. The profile owns the wording, card height and overrides. Template rules are shared across stations and never write a profile.

Before publishing the UI Profiles module, run the matrix against the signed kiosk build. It covers the immutable FR8015, IAAPA CK40, WYNN CK40 and LITA CTS12 test configurations. Keep evidence in per-station subdirectories with `exact-fixture.json`, `native.json` and `browser.json`. The reader-only matrix checks its listening and setup screens. Map, terms and information controls are unavailable in that mode. Also save the signed Android build record as `build-info.json` and the local cross-profile test result as `profile-isolation.json`. Run `node scripts/verify-model-preview-parity.mjs EVIDENCE` from the dashboard checkout. The targeted dashboard build runs the same check and stops on a failed card comparison, stale browser source, a different Android build or failed isolation.
