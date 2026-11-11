import {createRoot} from 'react-dom/client';
import RentalProcessLog from '../../src/components/Dashboard/RentalProcessLog.jsx';
import {RentalCard} from '../../src/pages/RentalsPage.jsx';
import {rentalHasLogError} from '../../src/utils/rentalQueryFilters.js';
import {translations} from '../../src/utils/translations.js';
import {rentalLogSamples} from './rental-log-samples.js';
import '../../src/index.css';
const lang = new URLSearchParams(location.search).get('lang') || 'en';
const t = key => translations[lang]?.[key] || translations.en[key] || key;
createRoot(document.getElementById('root')).render(
    <main className="mx-auto max-w-5xl bg-gray-50 p-4 text-gray-900">
        <h1 className="mb-4 text-xl font-bold">Rental process log verification</h1>
        <section data-testid="reference-rental-card" className="mb-4">
            <RentalCard rental={{...rentalLogSamples['Besiter local'], customerReference: 'R0000435',
                orderid: 'pi_sample_reference_rental', transactionid: 'pi_sample_reference_rental', card_last4: '4242'}} t={t}/>
        </section>
        <section data-testid="legacy-rental-card" className="mb-4">
            <RentalCard rental={{...rentalLogSamples['Payter legacy'], orderid: 'legacy-order'}} t={t}/>
        </section>
        <section data-testid="yyz-refunded-purchase" className="mb-4">
            <RentalCard rental={{
                orderid: 'pi_sample_yyz_refund', rentalStationid: 'CA8000', rentalLocation: 'YYZ', rentalPlace: 'GATE D31',
                card_last4: '4242', chargerid: 40849801, rentalModuleid: '867652077262624', rentalSlotid: 2,
                status: 'purchased', gateway: 'STRIPE', symbol: '$', rentPower: 100,
                pricingAtStart: {kioskmode: 'LEASE', currency: 'CAN'},
                rentalTime: '2026-10-25T18:14:48.485Z', overdueTime: '2026-10-26T18:14:48.485Z',
                paymentCapturedAt: '2026-10-26T18:15:05.000Z', refundDate: '2026-11-03T23:24:40.380Z',
                refundStatus: 'refunded', refundAmount: 35, totalCharged: 0,
                stripeFinancials: {capturedCents: 3500, refundedCents: 3500},
                paymentSettlement: {status: 'completed', settledAt: '2026-10-28T00:25:56.704Z'},
                processLog: [
                    {event: 'vend_requested', timestamp: '2026-10-25T18:14:48.485Z'},
                    {event: 'reservation_created', timestamp: '2026-10-25T18:14:48.574Z'},
                    {event: 'vend_command_queued', timestamp: '2026-10-25T18:14:48.649Z'},
                    {event: 'vend_succeeded', timestamp: '2026-10-25T18:14:54.317Z'},
                    {event: 'purchase-verification-held', timestamp: '2026-10-26T18:19:24.261Z'},
                ],
            }} t={t}/>
        </section>
        {[
            ['library-linked', 'LCLIBRARY01', 'barcode', 'library_sierra', true],
            ['library-static', 'LCLIBRARY02', 'barcode', 'library_sierra', false],
            ['webhook-barcode', 'LCWEBHOOK01', 'barcode', 'webhook', true],
            ['ordinary-card', 'LCSTANDARD01', 'card', 'library_sierra', true],
        ].map(([name, sn, checkoutMethod, barcodeProvider, linked]) => (
            <section data-testid={name} className="mb-4" key={name}>
                <RentalCard rental={{...rentalLogSamples['Lita local'], sn, chargerid: sn, checkoutMethod, barcodeProvider,
                    libraryItemBarcode: '00000123456789', orderid: name}} t={t}
                onNavigateToChargers={linked ? id => {window.__lastCharger = id;} : undefined}/>
            </section>
        ))}
        {['STRIPE', 'PAYTERP68'].map(gateway => (
            <section data-testid={`late-purchase-${gateway}`} className="mb-4" key={gateway}>
                <RentalCard rental={{...rentalLogSamples['Payter legacy'], gateway,
                    status: 'returned', returnTime: '2026-10-17T11:00:00.000Z',
                    returnedAfterPurchaseCutoff: true, physicalReturnStatus: 'returned',
                    purchaseCharge: {state: 'captured', amountCents: 3500, gateway},
                    totalCharged: 35, buyprice: 35}} t={t}/>
            </section>
        ))}
        <div className="grid items-start gap-4 md:grid-cols-2">
            {Object.entries(rentalLogSamples).map(([name, rental]) => (
                <section data-testid={name} key={name} className="rounded-lg bg-white p-4 shadow">
                    <h2 className="font-semibold">{name}</h2>
                    <p className="text-xs text-gray-600">{rental.status} · Error filter: {rentalHasLogError(rental) ? 'yes' : 'no'}</p>
                    <RentalProcessLog rental={rental} t={t}/>
                </section>
            ))}
        </div>
    </main>
);
