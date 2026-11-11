import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import StripeRefundModal from '../../src/components/UI/StripeRefundModal.jsx';
import {RentalCard} from '../../src/pages/RentalsPage.jsx';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const scenario = new URLSearchParams(location.search).get('scenario') || 'qr';
const calls = [], operations = new Map();
let remaining = 2500, refunded = 500, sends = 0;
const rental = {documentId: 'pi_FIXTURE', gateway: 'STRIPE', orderid: 'pi_FIXTURE', rawid: 'pi_FIXTURE',
    status: 'returned', rentalStationid: 'US9001', rentalTime: '2026-10-26T08:00:00Z',
    returnTime: '2026-10-26T09:00:00Z', totalCharged: 25, symbol: '$', card_last4: '4242'};
async function api(input) {
    calls.push(input); window.__refundCalls = calls;
    await new Promise(resolve => setTimeout(resolve, 30));
    if (input.action === 'preview') {
        if (scenario === 'unavailable') throw new Error('The original Stripe account is unavailable or ambiguous.');
        return {rentalId: rental.documentId, channel: scenario === 'm2' ? 'reader' : 'online', currency: 'usd',
            capturedCents: 3000, refundedCents: refunded, remainingCents: remaining, pendingCents: 0,
            quoteVersion: 'quote-v1', blocked: false};
    }
    if (input.action === 'status') return operations.get(input.requestId);
    if (!operations.has(input.requestId)) {
        sends++;
        const amount = input.amount === 'full' ? remaining : input.amountCents;
        const pending = scenario === 'pending';
        if (!pending) {remaining -= amount; refunded += amount;}
        operations.set(input.requestId, {requestId: input.requestId, rentalId: rental.documentId,
            amountCents: amount, refundedCents: pending ? 0 : amount, remainingCents: remaining,
            totalRefundedCents: refunded, currency: 'usd', state: pending ? 'pending' : 'succeeded',
            message: pending ? 'The refund is pending Stripe confirmation.' : 'Stripe confirmed the refund.'});
    }
    window.__refundWrites = sends;
    if (scenario === 'timeout' && calls.filter(c => c.action === 'refund').length === 1) throw new Error('The refund response timed out.');
    return operations.get(input.requestId);
}
function App() {
    const [open, setOpen] = useState(false), [result, setResult] = useState(null);
    const t = key => translations.en[key] || key;
    return <main className="mx-auto max-w-xl p-6">
        <p className="mb-4">Verification fixture · simulated processor · no real payments</p>
        <RentalCard rental={{...rental, ...(scenario === 'partial-card' ? {refundStatus: 'partially-refunded', refundAmount: 5} : {})}}
            t={t} onRefund={() => setOpen(true)} />
        {result && <p data-testid="last-result">{result.state}</p>}
        {open && <StripeRefundModal rental={rental} api={api} onClose={() => setOpen(false)} onResult={setResult} />}
    </main>;
}
createRoot(document.getElementById('root')).render(<App />);
