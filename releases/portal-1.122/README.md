# Dashboard 1.122 recovery baseline

Captured December 17, 2026 from the portal served at commit 3fefb77. The archive contains the three entry pages, reachable bundles including the previous App used by the profile editor, styles, static resources, workers and provisioning descriptors. It excludes unrelated old bundles, server data and APKs. The separate installer inventory is checksums only. Keep the deploy script's mdm/*.apk exclusion; never delete the server installer archive during a frontend deploy.

Extract portal.tar.gz into an empty staging directory, not over production. Verify the entry point against SHA-256 093d76c9511dbb16802018ee3273a53db4b17c349dd405e558538bef41c419af. Restore assets before switching entry pages. Preserve the installed mdm files. This snapshot is not a Firebase or Node-RED backup.

Run npm run build before release. The postbuild check catches missing feature markers, not behavioral equivalence. Test a multi-partner account, effective-date rental history, reporting, per-station Wi-Fi and QR settings with authorized test data before replacing this baseline. Never deploy all backend functions from this archive. Commission payout generation still uses separate staging scripts; verify parity with the live per-function sources before a backend release.
