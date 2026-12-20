# FR8015 profile text and Rent / Return alignment

Published profile labels are rendered verbatim after language, pricing-plan and touch-mode selection. Lease mode no longer changes an explicitly supplied “Rental terms” label to “Borrowing terms”. Variable substitution and neutral receipt fallbacks remain active. The dashboard preview and Android views use the same wording.

The CK24 touchscreen choices use aligned copy, help and action columns. All three utility positions remain reserved for Map, Terms and Information. The Map placeholder remains invisible when disabled. Leaving the choices restores the usual QR alignment on subsequent screens.

Source baseline: Android e93fa8e (published build 173), dashboard 9dcbd81 with an overlay built from the current deployed portal module graph. Branch: codex/fr8015-ui-publish in separate Android and dashboard worktrees. The portal overlay replaces only the CheckoutPanel function in the deployed UI Profiles module; other deployed module code is preserved.

Published Android: build 176 / 0.9.125-hosted. APK SHA-256: 235b6887f13e0441162780e99c574f4da464ff916824870da970a6884507730d. Signer matches FR8015's currently installed app. Backend publication and device installation are recorded separately; FR8015 reports remote installation blocked by its existing Device Owner requirement, so the local Support → Kiosk app update action is required.

Validation: 845 Android unit tests passed, Android release lint has no errors. 69 exact-profile Android/browser cases across English, French and Spanish match text, wrapping and field positions within 1.219 pixels. Android cases enter Rent / Return before subsequent pages to cover retained-view transitions. The compiled portal renderer also passed 69 comparisons. Eighteen focused dashboard policy tests passed. Three older integrated-return-flow assertions fail identically on the unchanged baseline (template defaults and a legacy CSS selector).

Production receipts: tmp/fr8015-ui-publish-20261220/publication.json and installer-publication-176.json in the primary dashboard checkout. Dashboard rollback entry point: /home/george/dashboard-backups/fr8015-ui-20261220-r1/index.html. Pre-task APK metadata rollback: the same directory's apk-current.json; prior APKs remain available. Changing served metadata does not downgrade an installed Android package.

Released before the Git commit. George subsequently authorized committing and pushing the app and dashboard changes on codex/fr8015-ui-publish.
