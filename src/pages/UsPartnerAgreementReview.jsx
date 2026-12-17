import {useState} from 'react';
import {callFunctionWithAuth} from '../utils/callableRequest.js';

export default function UsPartnerAgreementReview({invite, onUpdated, disabled}) {
  const [review, setReview] = useState(null);
  const [signer, setSigner] = useState({signerName: '', signerTitle: ''});
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = async () => {
    setBusy(true); setMessage('');
    try {setReview(await callFunctionWithAuth('admin_reviewUsPartnerAgreement', {inviteId: invite.id})); setOpened(false);}
    catch (error) {setMessage(error.message || 'The agreement could not be loaded.');}
    finally {setBusy(false);}
  };
  const countersign = async (event) => {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const result = await callFunctionWithAuth('admin_countersignUsPartnerAgreement', {inviteId: invite.id, ...signer, reviewedHash: review.agreement.sha256}, {timeoutMs: 120000});
      setMessage(result.emailStatus === 'sent' ? 'Countersigned and executed copy emailed.' : 'Countersigned. Email delivery needs attention; use Resend executed copy.');
      setReview(null); await onUpdated();
    } catch (error) {setMessage(error.message || 'The agreement could not be countersigned.');}
    finally {setBusy(false);}
  };
  const resend = async () => {
    setBusy(true); setMessage('');
    try {
      const result = await callFunctionWithAuth('admin_resendUsPartnerExecutedAgreement', {inviteId: invite.id});
      setMessage(result.emailStatus === 'sent' ? 'Executed copy emailed.' : 'Email delivery could not be confirmed. The PDF remains available.');
    } catch (error) {setMessage(error.message || 'The executed copy could not be emailed.');}
    finally {setBusy(false);}
  };
  const needsSignature = invite.agreementStatus === 'partner_signed';
  return <div className="mt-3 space-y-3">
    <button disabled={busy || disabled} onClick={load} className="w-full rounded-lg border border-violet-300 px-4 py-2 text-sm font-semibold text-violet-800 disabled:opacity-50">{busy ? 'Working…' : needsSignature ? 'Review and countersign agreement' : 'View agreement'}</button>
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
    {review && <div className="rounded-xl bg-violet-50 p-4 text-sm">
      <p className="font-bold">{review.profile.legalName} · {review.commissionTerms ? `${review.commissionTerms.poolPercent}% of gross revenue minus venue percentage` : `${review.commissionPercent}%`} · USD</p>
      {review.commissionTerms && <p className="text-sm">{review.commissionTerms.referralDescription}</p>}
      <p className="mt-1">{review.territory}</p>
      <p className="mt-1">{review.profile.businessAddress}, {review.profile.city}, {review.profile.state} {review.profile.postalCode}</p>
      <p className="mt-1">Partner signer: {review.profile.signerName}, {review.profile.signerTitle}</p>
      <a href={review.agreement.agreementUrl} onClick={() => setOpened(true)} target="_blank" rel="noreferrer" className="mt-3 inline-block font-semibold text-violet-800 underline">Open current agreement PDF</a>
      {review.agreement.status === 'partner_signed' && <form onSubmit={countersign} className="mt-4 grid gap-3 sm:grid-cols-2">
        {[['signerName', 'Your full name'], ['signerTitle', 'Your company title']].map(([key, label]) => <label key={key}><span>{label}</span><input required value={signer[key]} maxLength={300} onChange={(e) => setSigner((old) => ({...old, [key]: e.target.value}))} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2" /></label>)}
        {[['reviewedDocument', 'I reviewed the complete partner-signed PDF, business identity, territory and commission.'], ['authorizedSigner', 'I am authorized to sign for Ocharge LLC.'], ['consentElectronic', 'I consent to electronic records and signatures.'], ['intentToSign', 'I intend to bind Ocharge LLC to this agreement with my electronic signature.']].map(([key, label]) => <label key={key} className="flex items-start gap-2 sm:col-span-2"><input required type="checkbox" checked={Boolean(signer[key])} onChange={(e) => setSigner((old) => ({...old, [key]: e.target.checked}))} className="mt-1" />{label}</label>)}
        {!opened && <p className="text-slate-600 sm:col-span-2">Open the current PDF before countersigning.</p>}
        <button disabled={busy || disabled || !opened} className="rounded-lg bg-violet-700 px-4 py-3 font-bold text-white disabled:opacity-50 sm:col-span-2">Countersign and email executed copy</button>
      </form>}
      {review.agreement.status === 'fully_executed' && <button disabled={busy || disabled} onClick={resend} className="mt-3 block rounded-lg border border-violet-300 px-4 py-2 font-semibold disabled:opacity-50">Resend executed copy</button>}
      <button onClick={() => setReview(null)} className="mt-3 block text-slate-600 underline">Close review</button>
    </div>}
  </div>;
}
