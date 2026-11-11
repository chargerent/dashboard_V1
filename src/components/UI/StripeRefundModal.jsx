import { useEffect, useRef, useState } from 'react';
import { callFunctionWithAuth } from '../../utils/callableRequest.js';
import { refundAmountCents, refundOperationDone } from '../../utils/stripeRentalRefunds.js';

const request = data => callFunctionWithAuth('rentals_stripeRefund', data, {timeoutMs: 90_000,
    timeoutMessage: 'The refund response timed out. Check its status or retry the same request.'});
const storageKey = id => `stripe-rental-refund:${id}`;
const readAttempt = id => {
    try { return JSON.parse(sessionStorage.getItem(storageKey(id)) || 'null'); } catch { return null; }
};
const saveAttempt = (id, attempt) => {
    try {
        if (attempt) sessionStorage.setItem(storageKey(id), JSON.stringify(attempt));
        else sessionStorage.removeItem(storageKey(id));
    } catch { /* The in-memory identity still protects retries when storage is disabled. */ }
};

export default function StripeRefundModal({ rental, onClose, onResult, api = request, language = 'en' }) {
    const rentalId = rental?.documentId;
    const [quote, setQuote] = useState(null);
    const [amount, setAmount] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState(null);
    const [attempt, setAttempt] = useState(() => readAttempt(rentalId));
    const submitting = useRef(false);
    const requestId = useRef(crypto.randomUUID());
    const callback = useRef(onResult);
    const dialog = useRef(null);
    useEffect(() => { callback.current = onResult; }, [onResult]);
    useEffect(() => { dialog.current?.focus(); }, []);
    const fr = language === 'fr';
    const label = (en, french) => fr ? french : en;
    const money = value => new Intl.NumberFormat(fr ? 'fr-CA' : 'en-US', {
        style: 'currency', currency: quote?.currency || result?.currency || 'USD',
    }).format(value / 100);

    const refresh = async () => {
        setError(''); setQuote(null);
        if (!rentalId) { setError(label('Reload this rental before refunding it.', 'Rechargez cette location avant de la rembourser.')); return; }
        setBusy(true);
        try {
            const next = await api({action: 'preview', rentalId}); setQuote(next);
            if (next.activeRequestId) {
                const existing = await api({action: 'status', rentalId, requestId: next.activeRequestId});
                setResult(existing);
            }
        } catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
    };
    useEffect(() => { refresh(); }, [rentalId]);

    const acceptResult = value => {
        setResult(value); callback.current?.(value);
        if (Number.isSafeInteger(value.remainingCents)) setQuote(previous => previous && ({...previous,
            remainingCents: value.remainingCents, refundedCents: value.totalRefundedCents}));
        if (refundOperationDone(value.state)) { saveAttempt(rentalId, null); setAttempt(null); }
    };
    useEffect(() => {
        if (!result || refundOperationDone(result.state) || result.state === 'needs_review') return undefined;
        let canceled = false;
        const timer = setTimeout(async () => {
            try {
                const value = await api({action: 'status', rentalId, requestId: result.requestId});
                if (!canceled) { acceptResult(value); setError(''); }
            } catch (failure) { if (!canceled) setError(failure.message); }
        }, 5000);
        return () => { canceled = true; clearTimeout(timer); };
    }, [result, rentalId, api]);

    const submit = async full => {
        if (submitting.current || !quote) return;
        const amountCents = refundAmountCents(amount);
        if (!full && (amountCents === null || amountCents > quote.remainingCents)) {
            setError(label('Enter a positive amount within the remaining balance, with at most two decimals.',
                'Entrez un montant positif ne dépassant pas le solde, avec au plus deux décimales.')); return;
        }
        const payload = {action: 'refund', rentalId, requestId: requestId.current, quoteVersion: quote.quoteVersion,
            ...(full ? {amount: 'full'} : {amountCents})};
        setAttempt(payload); saveAttempt(rentalId, payload);
        await send(payload);
    };
    const send = async payload => {
        submitting.current = true; setBusy(true); setError('');
        try { acceptResult(await api(payload)); }
        catch (failure) {
            setError(failure.message);
            const code = String(failure.payload?.error?.status || '').toLowerCase().replaceAll('_', '-');
            if (['aborted', 'invalid-argument', 'failed-precondition', 'permission-denied', 'not-found', 'unauthenticated'].includes(code)) {
                saveAttempt(rentalId, null); setAttempt(null); setQuote(null); requestId.current = crypto.randomUUID();
            }
        }
        finally { submitting.current = false; setBusy(false); }
    };
    const check = async () => {
        if (submitting.current) return;
        submitting.current = true; setBusy(true); setError('');
        try { acceptResult(await api({action: 'status', rentalId, requestId: result?.requestId || attempt?.requestId})); }
        catch (failure) { setError(failure.message); }
        finally { submitting.current = false; setBusy(false); }
    };
    const done = result && refundOperationDone(result.state);
    const disabled = busy || !quote || quote.blocked || !quote.remainingCents || Boolean(attempt) || Boolean(result);
    return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="stripe-refund-title"
            onKeyDown={event => {
                if (event.key === 'Escape' && !busy) onClose();
                if (event.key === 'Tab') {
                    const controls = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
                    const first = controls[0], last = controls.at(-1);
                    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
                        event.preventDefault(); last?.focus();
                    } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                }
            }} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-white p-6 shadow-xl focus:outline-none">
            <h3 id="stripe-refund-title" className="text-lg font-bold text-gray-900">{label('Refund Stripe payment', 'Rembourser le paiement Stripe')}</h3>
            <p className="mt-2 text-sm text-gray-600">{label('Refund captured payments to the original payment method. The rental and return history are preserved.',
                'Remboursez les paiements encaissés vers le moyen de paiement initial. L’historique de location et de retour est conservé.')}</p>
            {!quote && busy && <p role="status" className="mt-4 text-sm">{label('Checking the Stripe balance…', 'Vérification du solde Stripe…')}</p>}
            {quote && <dl className="my-4 grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-3 text-sm">
                <dt>{label('Payment type', 'Type de paiement')}</dt><dd>{quote.channel === 'reader' ? 'Stripe Terminal / M2' : label('QR / online', 'QR / en ligne')}</dd>
                <dt>{label('Captured', 'Encaissé')}</dt><dd>{money(quote.capturedCents)}</dd>
                <dt>{label('Already refunded', 'Déjà remboursé')}</dt><dd>{money(quote.refundedCents)}</dd>
                <dt className="font-semibold">{label('Available to refund', 'Solde remboursable')}</dt><dd className="font-semibold" data-testid="refundable-balance">{money(quote.remainingCents)}</dd>
            </dl>}
            {quote?.blocked && !result && <p className="my-3 text-sm text-amber-800">{label('An earlier refund is still processing. Wait for its confirmation.', 'Un remboursement est en cours. Attendez sa confirmation.')}</p>}
            {quote && quote.capturedCents === 0 && <p className="my-3 text-sm text-gray-700">{label('No captured funds are available. A released authorization is not a refund.', 'Aucun montant encaissé n’est disponible. Une autorisation libérée n’est pas un remboursement.')}</p>}
            {result && <p role="status" className={`my-3 rounded-lg p-3 text-sm ${result.state === 'succeeded' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
                {result.state === 'succeeded' ? label(`Stripe confirmed ${money(result.refundedCents)} refunded.`, `Stripe a confirmé le remboursement de ${money(result.refundedCents)}.`) : result.message}
            </p>}
            {error && <p role="alert" className="my-3 text-sm text-red-700">{error}</p>}
            {!done && <div className="my-4">
                <label htmlFor="stripe-refund-amount" className="block text-sm font-medium">{label('Partial refund amount', 'Montant du remboursement partiel')} {quote && `(${quote.currency.toUpperCase()})`}</label>
                <input id="stripe-refund-amount" type="text" inputMode="decimal" value={amount} onChange={event => { setAmount(event.target.value); setError(''); }}
                    disabled={disabled} placeholder="0.00" className="mt-1 w-full rounded-md border border-gray-300 p-2 disabled:bg-gray-100" />
            </div>}
            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={onClose} disabled={busy} className="rounded-md bg-gray-100 px-3 py-2 text-sm">{label('Close', 'Fermer')}</button>
                {!quote && !busy && <button type="button" onClick={refresh} className="rounded-md bg-blue-600 px-3 py-2 text-sm text-white">{label('Retry balance check', 'Revérifier le solde')}</button>}
                {result && !done && <button type="button" onClick={check} disabled={busy} className="rounded-md bg-gray-200 px-3 py-2 text-sm">{label('Check refund status', 'Vérifier le remboursement')}</button>}
                {attempt && !result && <>
                    <button type="button" onClick={check} disabled={busy} className="rounded-md bg-gray-200 px-3 py-2 text-sm">{label('Check refund status', 'Vérifier le remboursement')}</button>
                    <button type="button" onClick={() => send(attempt)} disabled={busy} className="rounded-md bg-blue-600 px-3 py-2 text-sm text-white">{label('Retry same request', 'Réessayer la même demande')}</button>
                </>}
                {!done && !attempt && !result && <>
                    <button type="button" disabled={disabled} onClick={() => submit(false)} className="rounded-md bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-40">{label('Partial refund', 'Remboursement partiel')}</button>
                    <button type="button" disabled={disabled} onClick={() => submit(true)} className="rounded-md bg-amber-500 px-3 py-2 text-sm font-semibold disabled:opacity-40">{label('Full refund', 'Remboursement complet')}</button>
                </>}
            </div>
        </section>
    </div>;
}
