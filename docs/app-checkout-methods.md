# App checkout method cards

The checkout method cards save browser drafts. The Sierra integration checkbox
inside the Barcode card in **Station settings → Pricing → Checkout** saves separately through the authenticated library settings API.
Actual checkout methods are selected in the Pricing cards and saved with **Save
Pricing**. See `docs/barcode-checkout.md` for the client-wide
Sierra tab, connection setup and barcode pool. App publication remains separate.

The Chargerent app tab has six selectable planning cards: Credit card, Barcode, RFID, Phone,
QR code and Button. RFID UID configuration is in the saved Pricing form. Their layout follows the title/description cards in
`/Users/georgegazelian/Projects/eventcharging-site/app/page.tsx` and
`app/globals.css`; EventCharging source was read only.

Credit card, Barcode, RFID, Phone and QR code may be combined. Button replaces every
other method; choosing another card replaces Button. At least one remains selected.
QR means guests scan the code displayed on the kiosk with their phone. Barcode
means a guest presents an approved barcode to the kiosk scanner.

Phone contains the rental-reminder toggle and 2, 6 and 24 hour checkboxes. Reminders
default to on with 2 hours selected. Multiple times may be selected, with at least
one retained. Deselecting Phone disables all reminder controls; turning reminders
off disables the timing checkboxes. Both actions preserve the configured times.
The separate Rental text messages section has been removed from the app tab.

Selections save automatically in browser local storage, scoped by user and client
profile. They survive reload and client switching. Preview selections have their
own storage scope. An unavailable or invalid local draft shows an error; a current
selection can still be edited in memory. Before a local selection exists, the
cards show the first matching app kiosk's current card/barcode/phone/button settings.
Earlier local drafts without reminder settings receive the 2-hour default. The
new reminder choices also stay in browser storage and make no SMS service calls.

The selection is separate from the app profile and is never sent through draft
save or publication requests. Selecting a card does not change Touch, pricing,
gateways, device configuration or rental behavior. The dashboard labels it as a
local draft until backend integration is implemented later. No mobile checkout
destination or barcode verification service has been invented.

Local tests cover every permitted combination, Button exclusivity, keyboard
controls, minimum selection, local storage failure, reload, client isolation and
exclusion from all profile service requests. See `scripts/checkout-methods.test.mjs`
and `tests/e2e/app-profile-publishing.spec.js`.
