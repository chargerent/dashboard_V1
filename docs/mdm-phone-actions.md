# MDM phone removal

Administrators can select a phone in Mobile Device Management and use the buttons below its station assignment:

- **Unassign** removes the station link and keeps the phone enrolled in Unassigned inventory. Agent receives the empty assignment on its next heartbeat.
- **Delete phone** removes the management record and station link. The phone must be enrolled again to restore remote access. This does not factory-reset the phone or uninstall its apps.

Both actions require confirmation. The server checks the displayed station again inside the removal transaction. Partners cannot use either action. Integrated kiosk apps use their existing management workflow.

Before removal, finish any assignment transition, checkout, phone command, or live screen session. For a phone running a payment terminal, turn off **Run Stripe terminal on this phone**, save, and wait for the device to confirm. Active payment installations and local terminal lockdown block removal.

Old enrollment grants are invalidated. Kiosk records, rental records, and completed command history are retained. Late screen and command reports cannot recreate a deleted phone record; manual phone-number updates require an existing record.

## Verification

```sh
node --test functions/phoneLifecycle.test.js functions/phoneControl.test.js functions/phoneAssignmentTransition.test.js functions/phoneControl.billingOwnership.test.js scripts/phone-control.test.mjs
node scripts/verify-mdm-phone-actions.mjs
```

The browser fixture uses in-memory phones and intercepts all callable requests. It checks confirmation, cancellation, assignment removal, deletion, backend refusal, admin visibility, pending transitions, and the mobile layout.

## December 17, 2026 release

Release tag: `mdm-phone-actions-20261217-r1`. The frontend builder uses a snapshot of the current deployed module graph, compiles only the new action component, and inserts it into the admin assignment panel. It adds the two authenticated HTTP mappings and preserves the other deployed pages. The release requires no Node-RED restart.

The backend deployment uses the verified deployed function source archive, with the new endpoints and narrowly scoped phone-report patches. Local `phoneControl.js` matched that deployed baseline before these patches. The working tree contains unrelated changes, and its existing `index.js` has a location-partner initialization before the `functions` declaration; using the deployed entry point avoids including or changing those unrelated features. Full local Functions lint also has a pre-existing unused variable in `partnerCommissionReports.js`. Changed files pass scoped lint.

Release evidence, source snapshots, browser screenshots, test output, and deployment receipts are under `tmp/mdm-phone-actions-20261217/`. The frontend publish script verifies the entire base snapshot, installs new assets before switching `index.html`, and saves the previous entry point under `/home/george/dashboard-backups/mdm-phone-actions-20261217-r1/` on `kiosk-monitoring`.
