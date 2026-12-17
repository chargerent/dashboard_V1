# YYZ QR checkout parity

The original CA8000 page was inspected on December 17, 2026. Its active public
configuration is Rogers branding, English/French, customer form off, a 30-second
idle redirect to `https://www.rogers.com/`, and no active partner promotion.
Reference CSS, logo, full FAQ copy and screenshots are in
`output/qr-parity-20261217/`. No original server or kiosk was changed.

## Dashboard controls

Checkout → QR code → Customize landing page now has **Load YYZ / Rogers preset**.
Select Canada before opening a client-level draft. The preset is a draft until
Save landing page. It changes presentation only, never merchant, rates, station
activation, hardware ownership or the installed Android app.

- Original centered layout or existing landing layout; logo, brand colors, rates
  card, page text, station/location, verified stock, rates link and Quit controls.
- English, French and Spanish; a default language and editable localized page,
  thank-you, FAQ and promotion text. The YYZ preset includes the original full
  English/French FAQ. Full FAQ text replaces the three short FAQ entries.
- Independent Apple Pay, Google Pay and card switches, optional customer form,
  required rates/terms consent, separate terms URL and contextual support link.
- Idle redirect URL/timer/warning, optional receipt opening and delay, receipt
  button/email-status visibility, partner promotion and success redirect.
  Automatic receipt opening takes priority over a success redirect. Actual email
  delivery is still controlled by the rental service and its verified settlement.

No completion navigation is eligible for payment approval, dispatching, uncertain
vend or failure. Receipt navigation requires a real private receipt URL. Preview
buttons demonstrate these screens without submitting payments or dispensing.

Schema 1/2 saved profiles migrate to schema 3 with their original colors, copy,
languages, payment switches, form and idle settings. New appearance/completion
options default to the previous behavior. The existing US client document IDs
are retained. Canadian client defaults use a separate `client-CA-…` document;
station overrides still bind to their reviewed client ownership. A CA prefix
requires a matching Canadian country record. Canadian public pages can expose
CAD pricing but always leave the US rental adapter disabled for those stations.

## Verification

54 profile, authentication, payment-policy, receipt and checkout-method tests
pass. Browser verification covers Canadian save/read, US isolation, original FAQ,
English/French payment preview, consent with the form disabled, receipt preview,
mobile overflow and absence of Stripe/payment/hardware requests. The website
and dashboard production builds pass; TypeScript and focused lint pass.

Local preview servers:

```sh
# client-dashboard
node scripts/qr-checkout-preview.mjs
VITE_QR_CHECKOUT_SITE_ORIGIN=http://127.0.0.1:4318 npx vite --host 127.0.0.1 --port 4319
# chargerent-us-qr-landing
QR_CHECKOUT_DEV_API=http://127.0.0.1:4320/qrCheckout_publicPage npx next dev --hostname 127.0.0.1 --port 4318
# client-dashboard
node scripts/verify-qr-parity.mjs
```

Guest preview: `http://127.0.0.1:4318/r/preview?preset=yyz`.
Dashboard fixture: `http://127.0.0.1:4319/portal/tests/fixtures/qr-checkout-customizer.html`.
Fixture changes remain in memory. They do not save a production SDI profile.

## Coordinated release

These changes are local, not deployed. A schema-2 consumer rejects schema 3, so
update consumers before enabling the new API/editor:

1. Release the website and the US QR service with the new shared normalizer;
   both accept existing schema-1/2 profiles. Preserve the separate US billing,
   country, account, allowlist and hardware guards.
2. Release the QR profile read/save/public API, then the dashboard QR editor.
   Use an isolated editor bundle against a fresh live portal snapshot; do not
   deploy unrelated work from the dirty dashboard checkout.
3. Verify live US profile compatibility and authenticated Canadian draft saving,
   then save the reviewed YYZ preset for SDI's Canadian scope.

Canadian Stripe activation/secrets, public Canadian routing, and the payment to
Android dispense/return integration remain separate commissioning work. This
presentation release does not establish a live Canadian rental, a physical vend
or successful return settlement.
