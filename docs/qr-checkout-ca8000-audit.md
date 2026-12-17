# CA8000 QR checkout comparison

Read-only inspection on 2026-12-09. The reference is **CA8000** at
`https://chargerent.online/stations/qr?id=CA8000`, titled Rogers. No Amazon files,
services, processes, configuration or database records were changed.

## Active source and route

The running `/stations/` route in `/etc/nginx/sites-available/qr_site` proxies
`127.0.0.1:3003`. The active Node entry point is
`/home/ubuntu/chargerent/server.js`, with `views/kiosk.ejs`, `public/js/app.js`,
`routes/kiosk.js` and `routes/payments.js`. The older port-3000
`clients/chargerent/servers/webapp_server.js` is not the source of this route.
Existing Canada-to-ChargeDrops redirects (CA8027→CD0001, CA8023→CD0002,
CA8012→CD0003) were observed and left unchanged.

The served CA8000 configuration has customerForm disabled, English/French,
a 30,000 ms idle timeout and a Rogers redirect. Its CAD pricing and merchant
configuration are reference context only and are not copied into the US page.
Source-file SHA-256 and modification timestamps were unchanged at the end of
inspection. Local evidence is under
`output/us-qr-checkout/amazon-read-only-audit/active-port-3003/`.

## Feature comparison

| CA8000 checkout capability | New US implementation |
| --- | --- |
| Apple/Google wallet eligibility plus separate card payment | Independent policy switches and preview choices; live Stripe/device eligibility remains part of the US payment adapter. |
| Optional first/last name, email and international phone form before payment | Configurable form, required fields when enabled, no contact-data collection when off. Preview data stays in memory. |
| Required terms, separate optional marketing opt-in | Terms consent and current client-specific published terms included. Marketing opt-in is not enabled in this scope. |
| 30-second idle timer with activity resets, paused on form/payment | Configurable timeout, warning, destination and switch; same pause boundary; background elapsed time counts. Default US destination is charge.rent. |
| Help entry point and station context | New help page with explicit `source=qr_landing_page`, current station/client/language and US support selection. |
| English/French | English/Spanish selected for the US page. |
| Station availability, dispense, cancellation and error recovery | Truthful unavailable state until the verified US hardware/payment adapter is commissioned. |
| Thank-you, receipt, timed post-rental promotion redirect and email receipt (rate limited) | Still requires US rental/receipt integration. The new inactivity redirect is not a post-rental promotion redirect. |

## Help configuration evidence

The prior help-page chat is `01a2483a-a859-7ec3-8fcc-c214e05705fb`
(“look tru our chats for the qr code we created for customer service and show me
the url used”). It requires client-aware terms and distinct origin labels.
The owning Customer Service README and published
`help/releases/chargerent-chat-20261207-v12/help-page.js` both define the exact
entry point `qr_landing_page`. The help script reads `source`/`entryPoint` and
passes current `client`, `stationid` and `lang` to `/help/terms`.

The profile service resolves client context from current station ownership. It
sets the source even for a pasted Help URL with an absent or incorrect source;
the canonical Chargerent help destination also receives `brand=chargerent` and
`phone=US`. No support request or chat message was sent during verification.

## Validation

The focused suite passes 56 tests, including unauthorized API access, concurrent
saves, station transfers, all eight payment-switch combinations, form gating,
help attribution/client terms, migration, unsafe URLs and elapsed-time inactivity.
Local browser checks cover Google-only with the form, card-only without the form,
the saved Help context and the non-navigating idle preview. Dashboard/website
lint, typecheck and production builds are part of the local release checks.
Live payment, physical dispense and receipt delivery are not tested or enabled.
