# Disable and enable rentals on app-controlled stations

The dashboard's existing **Disable** / **Enable** button saves rental availability
for stations with `hardware.checkoutExecution: local`. The existing Android app
reads these flags, so an APK update is not required. Legacy stations keep their
existing command route.

After confirmation, `kiosk_localStationCommand` (or its HTTP equivalent) atomically
saves `enabled: false, disabled: true` for Disable, and `enabled: true,
disabled: false` for Enable. The response updates the button and dashboard stock
count. Only an administrator or a scoped client/partner with the `disable`
command permission can change this setting. Request records retain the operator
and timestamps; retrying an old request cannot reverse a newer setting.

The confirmation reports that the setting is saved, not that the physical station
has already applied it. The app refreshes configuration roughly every 30 seconds
while online. An offline unit must reconnect to receive a change. An existing
checkout may finish. The station uses its existing unavailable/sold-out template;
the exact screen wording depends on its installed app and published profile.

Availability can be saved while the unit is offline or busy. This does not clear
a reservation, cancel a payment, deactivate a station, revoke its installation,
alter its inventory, or enqueue a motor command. Return reports and settlement
continue. Re-enabling rentals retains all normal reader, inventory and payment
readiness checks.

The two backend handlers were released on **2026-10-23**, following explicit
approval. The updated dashboard remains local; its localhost proxy now reaches
the new handlers. The hosted dashboard, `localStationApi` and APK were not
released for this change.

- `kiosk_httpLocalStationCommand`: `kiosk-httplocalstationcommand-00008-qor`.
- `kiosk_localStationCommand`: `kiosk-localstationcommand-00008-hek`.

Each release was based on that handler's deployed source and changed only
`localStationCommands.js`. All 79 uploaded files per handler matched the prepared
package. Environment variables, secret bindings, runtime and service settings
were verified unchanged after deployment.

An authenticated **Enable** request for already-enabled US8011 returned HTTP 200
and `state: completed` through the localhost HTTP proxy. Repeating the same
request through the callable handler also returned the saved availability state.
US8011 remained enabled and no device command was queued. Both routes rejected
unauthenticated requests with HTTP 401. This verifies the live command path;
physical unavailable-screen adoption still needs an actual Disable and screen
observation.

Release packages, rollback source archives, configuration fingerprints and
verification results are under
`.codex-tmp/rental-availability-release-20261023/`.

Validation:

- `node --test functions/localStationBackend.test.js scripts/kiosk-rental-availability.test.mjs`
- `npx playwright test --config=playwright.resilience.config.js tests/e2e/dashboard-resilience.spec.js --project=mobile-dashboard --grep 'rental Disable|offline local station'`
- ESLint on the changed JavaScript/JSX files and `npm run build`.
