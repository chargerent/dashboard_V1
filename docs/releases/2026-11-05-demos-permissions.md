# Demos permissions — November 5, 2026

Enable **Demos** under **Admin Tools → account → Edit → Features**. The default is off for client and partner accounts. Administrators keep access. The Demos button is in the Admin Tools header, including for accounts whose only tool is Demos.

Clients can manage demos assigned to their account. Partners can also manage their assigned clients’ demos. For existing published demos, an administrator can change the **Client** field, save the draft, and publish the assignment. Independent demos remain administrator-only. The demo service checks current permissions on every management request; the public version does not expose the account association.

The `demosAccess` Firebase function verifies the session and reads the current profile. Explicit regional partner assignments take precedence over the legacy station representative mapping. The Sites worker uses this scope for listing, editing, previewing, publishing, and disabling demos. Public demo links continue to use the same host and data.

The portal release preserves its existing index and import-map repairs. It redirects only the App, Admin, and ChargeDrops portal chunks to narrowly patched assets, removes the old global Demos navigation script, and updates the standalone demo editor. The function deployment was filtered to `demosAccess`; no Node-RED deployment or restart was required. The existing demo Site published version 14, source commit `44f7b403a29b9288f0e3248b4c5ac3a39d051750`.

Rollback copies of the portal index and demo entry are under `/home/george/dashboard-backups/20261105-demos-permissions` on `kiosk-monitoring`. The release manifest and asset hashes are under `/home/george/dashboard-releases/20261105-demos-permissions`.

Validation: client and partner permission controls on mobile and desktop, scope and revocation tests, built assets matched to the live portal, live administrator access, live rejection for a client without the permission, and a working public demo from the backend VM. No client or partner grants were changed during the release.
