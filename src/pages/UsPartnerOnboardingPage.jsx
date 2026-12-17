import {useCallback, useEffect, useState} from 'react';
import {callFunctionPublic} from '../utils/callableRequest.js';

const FIELDS = [
  ['legalName', 'Legal company name'], ['telephone', 'Business telephone'],
  ['businessAddress', 'Business address'], ['city', 'City'], ['state', 'US state (two letters)'],
  ['postalCode', 'ZIP code'], ['signerName', 'Authorized signer full name'], ['signerTitle', 'Authorized signer title'],
];
const CONFIRMATIONS = [
  ['reviewedDocument', 'I have reviewed the complete agreement, including Schedule A.'],
  ['authorizedSigner', 'I am authorized to sign for this legal entity.'],
  ['consentElectronic', 'I consent to electronic records and signatures.'],
  ['intentToSign', 'I intend my electronic signature to bind this entity to the agreement.'],
];
const button = 'mt-4 rounded-xl bg-violet-600 px-5 py-3 font-bold text-white disabled:opacity-50';
const secondary = 'mt-4 rounded-xl border border-slate-300 px-5 py-3 font-semibold disabled:opacity-50';
const section = 'rounded-2xl border border-slate-200 bg-white p-6';

export default function UsPartnerOnboardingPage({token, initialStatus}) {
  const [status, setStatus] = useState(initialStatus);
  const [profile, setProfile] = useState(initialStatus.profile || {});
  const [editing, setEditing] = useState(false);
  const [signature, setSignature] = useState({code: ''});
  const [openedHash, setOpenedHash] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const newAgreement = status.flow === 'us_new_agreement_v1';
  const agreementComplete = status.agreement.status === 'fully_executed';
  const awaitingSignature = status.agreement.status === 'awaiting_signature';
  const awaitingCompany = status.agreement.status === 'partner_signed';
  const profileComplete = status.profileStatus === 'complete';
  const active = status.activation?.status === 'active';
  const payoutReady = status.payout?.ready === true;
  const refresh = useCallback(async () => {
    setBusy('refresh'); setError('');
    try { setStatus(await callFunctionPublic('partnerOnboarding_status', {token, refreshPayout: true})); }
    catch (err) { setError(err?.message || 'Your status could not be refreshed.'); }
    finally { setBusy(''); }
  }, [token]);
  const openPayout = useCallback(async () => {
    setBusy('payout'); setError('');
    try {
      const result = await callFunctionPublic('partnerOnboarding_usPayoutLink', {token});
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.hostname !== 'connect.stripe.com') throw new Error('The payout link could not be verified.');
      window.location.assign(url.toString());
    } catch (err) { setError(err?.message || 'Payout setup could not be opened.'); setBusy(''); }
  }, [token]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const payout = url.searchParams.get('payout');
    if (!payout) return;
    url.searchParams.delete('payout'); window.history.replaceState(null, '', url);
    if (payout === 'refresh') void openPayout(); else void refresh();
  }, [openPayout, refresh]);
  useEffect(() => {if (!editing && status.profileStatus === "complete") setProfile(status.profile);}, [editing, status.profile, status.profileStatus]);
  useEffect(() => {setSignature({code: ''}); setOpenedHash('');}, [status.agreement.sha256]);
  useEffect(() => {
    if (!awaitingCompany || busy) return undefined;
    const timer = setInterval(() => void refresh(), 30000);
    return () => clearInterval(timer);
  }, [awaitingCompany, busy, refresh]);
  const saveProfile = async (event) => {
    event.preventDefault(); setBusy('profile'); setError(''); setMessage('');
    try {
      const result = await callFunctionPublic('partnerOnboarding_submitProfile', {token, ...profile}, {timeoutMs: 120000});
      setStatus(result); setProfile(result.profile); setEditing(false);
      setMessage(newAgreement ? 'Your agreement is ready. Open the PDF and review it before signing.' : 'Your business details were saved. Continue to secure payout setup.');
    } catch (err) { setError(err?.message || 'Your details could not be saved.'); }
    finally { setBusy(''); }
  };
  const requestCode = async () => {
    setBusy('code'); setError(''); setMessage('');
    try {
      const result = await callFunctionPublic('partnerOnboarding_requestAgreementCode', {token});
      setMessage(`Verification code emailed to ${result.emailMasked}. It expires in 10 minutes.`);
    } catch (err) {setError(err?.message || 'The code could not be sent.');}
    finally {setBusy('');}
  };
  const sign = async (event) => {
    event.preventDefault(); setBusy('sign'); setError(''); setMessage('');
    try {
      setStatus(await callFunctionPublic('partnerOnboarding_signAgreement', {token, ...signature, signerName: profile.signerName, signerTitle: profile.signerTitle, reviewedHash: status.agreement.sha256}, {timeoutMs: 120000}));
      setMessage('Your signature was recorded. Chargerent will review and countersign the agreement.');
    } catch (err) {setError(err?.message || 'The agreement could not be signed.');}
    finally {setBusy('');}
  };
  const payoutLabels = {not_started: 'Not started', in_progress: 'In progress', requirements_due: 'More information needed', verification_pending: 'Stripe verification pending', complete: 'Ready for payouts'};
  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white"><div className="mx-auto max-w-5xl px-4 py-6 sm:px-6"><p className="text-xs font-bold uppercase tracking-widest text-violet-600">Chargerent · Ocharge LLC</p><h1 className="mt-1 text-2xl font-bold">US Partner Onboarding</h1></div></header>
      <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6">
        {status.testMode && <p className="rounded-xl bg-amber-100 p-4 text-amber-900">Test invitation</p>}
        {error && <p role="alert" className="rounded-xl bg-rose-100 p-4 text-rose-900">{error}</p>}
        {message && <p role="status" className="rounded-xl bg-emerald-100 p-4 text-emerald-900">{message}</p>}
        <section className="rounded-2xl bg-slate-900 p-6 text-white"><p className="text-violet-200">Welcome, {status.contactName}</p><h2 className="mt-2 text-2xl font-bold">{status.partnerName || profile.legalName}</h2><p className="mt-2 text-sm text-slate-300">{status.territory}</p><p className="mt-3 text-lg font-semibold">{status.commissionTerms ? `${status.commissionTerms.poolPercent}% of gross revenue minus the venue percentage` : `${status.commissionPercent}% commission`} · USD</p>{status.commissionTerms && <p className="mt-2 text-base text-violet-100">{status.commissionTerms.referralDescription}</p>}<p className="mt-1 text-sm text-slate-300">{newAgreement ? 'Your agreed commission and territory are included in the agreement below.' : 'Your commission and account scope remain governed by your executed agreement.'}</p></section>
        {status.existingAccount && <p className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm text-violet-900">Use your existing dashboard login. The new commission terms take effect after both parties sign; earlier commissions stay unchanged.</p>}<div className="grid gap-2 sm:grid-cols-4">{(newAgreement ? [['Business details', profileComplete], ['Agreement', agreementComplete], ['Payout setup', payoutReady], ['Dashboard access', active]] : [['Agreement', true], ['Business details', profileComplete], ['Payout setup', payoutReady], ['Dashboard access', active]]).map(([label, complete], i) => <div key={label} className={`rounded-xl border p-4 text-sm font-semibold ${complete ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600'}`}>{complete ? '✓' : `${i + 1}.`} {label}</div>)}</div>
        {(!profileComplete || editing) && <section className={section}><h2 className="text-lg font-bold">{newAgreement ? 'Enter your business details' : 'Confirm your business details'}</h2><p className="mt-2 text-sm text-slate-600">{newAgreement ? 'These details will appear in your agreement. Review them carefully before signing.' : 'Please use the company named in your agreement.'} Stripe collects tax, identity, and bank information separately.</p><form onSubmit={saveProfile} className="mt-5 grid gap-4 sm:grid-cols-2">{FIELDS.map(([key, label]) => <label key={key} className={key === 'businessAddress' ? 'sm:col-span-2' : ''}><span className="text-sm font-semibold">{label}</span><input required readOnly={key === 'legalName' && !newAgreement} maxLength={key === 'state' ? 2 : 300} value={profile[key] || ''} onChange={(e) => setProfile((old) => ({...old, [key]: e.target.value}))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 read-only:bg-slate-50" /></label>)}<button disabled={Boolean(busy)} className={`${button} sm:col-span-2`}>{busy === 'profile' ? 'Preparing…' : newAgreement ? 'Save details and prepare agreement' : 'Save business details'}</button>{editing && <button type="button" onClick={() => {setProfile(status.profile); setEditing(false);}} className={secondary}>Cancel changes</button>}</form></section>}
        {status.agreement.agreementUrl && !editing && <section className={section}>
          <h2 className="text-lg font-bold">{agreementComplete ? 'Your executed agreement' : awaitingCompany ? 'Awaiting Chargerent countersignature' : 'Review and sign your agreement'}</h2>
          <p className="mt-2 text-sm text-slate-600">{agreementComplete ? newAgreement ? status.agreement.emailStatus === 'sent' ? 'Both parties have signed. Your executed copy is available here and was emailed to your contact address.' : 'Both parties have signed. Download your executed copy here. Contact Chargerent if your email copy has not arrived.' : 'A copy signed by both parties is attached to your invitation email. You do not need to sign another agreement during setup.' : awaitingCompany ? 'Your signature is saved. Chargerent will review and countersign before you can continue to payouts. This page checks for updates automatically.' : 'Open the complete PDF, including Schedule A. You can correct your business details before signing. Signing locks those details.'}</p>
          <a href={status.agreement.agreementUrl} onClick={() => setOpenedHash(status.agreement.sha256)} target="_blank" rel="noreferrer" className="mt-4 inline-block font-semibold text-violet-700 underline">{agreementComplete ? 'View executed agreement PDF' : 'Open agreement PDF'}</a>
          {newAgreement && awaitingSignature && <>
            <button type="button" disabled={Boolean(busy)} onClick={refresh} className={`${secondary} ml-3`}>Refresh PDF link and status</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => setEditing(true)} className={`${secondary} ml-3`}>Edit business details</button>
            <form onSubmit={sign} className="mt-5 space-y-4 border-t border-slate-200 pt-5">
              <p className="text-sm font-semibold">Signing as {profile.signerName}, {profile.signerTitle}, for {profile.legalName}</p>
              {CONFIRMATIONS.map(([key, label]) => <label key={key} className="flex items-start gap-3 text-sm"><input required type="checkbox" checked={Boolean(signature[key])} onChange={(e) => setSignature((old) => ({...old, [key]: e.target.checked}))} className="mt-1" />{label}</label>)}
              <div className="flex flex-wrap items-end gap-3"><button type="button" onClick={requestCode} disabled={Boolean(busy) || openedHash !== status.agreement.sha256} className={secondary}>{busy === 'code' ? 'Sending…' : 'Email verification code'}</button><label><span className="block text-sm font-semibold">Six-digit email code</span><input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={signature.code} onChange={(e) => setSignature((old) => ({...old, code: e.target.value}))} className="mt-1 w-40 rounded-lg border border-slate-300 px-3 py-3" /></label></div>
              {openedHash !== status.agreement.sha256 && <p className="text-sm text-slate-600">Open the agreement PDF above before requesting your code.</p>}
              <button disabled={Boolean(busy) || openedHash !== status.agreement.sha256} className={button}>{busy === 'sign' ? 'Signing…' : 'Sign agreement'}</button>
            </form>
          </>}
          {awaitingCompany && <button disabled={Boolean(busy)} onClick={refresh} className={`${secondary} ml-3`}>Refresh status</button>}
        </section>}
        {profileComplete && agreementComplete && !active && <section className={section}><h2 className="text-lg font-bold">Commission payouts</h2><p className="mt-2 font-semibold text-slate-700">{payoutLabels[status.payout.status] || 'In progress'}</p><p className="mt-2 text-sm text-slate-600">Complete your identity, tax, and bank details securely with Stripe. Setting up your payout account does not initiate a payment.</p>{!payoutReady && <button type="button" disabled={Boolean(busy)} onClick={openPayout} className={button}>{busy === 'payout' ? 'Opening Stripe…' : status.payout.status === 'not_started' ? 'Set up payouts with Stripe' : 'Continue payout setup'}</button>}<button type="button" disabled={Boolean(busy)} onClick={refresh} className={`${secondary} ml-3`}>{busy === 'refresh' ? 'Checking…' : 'Refresh status'}</button></section>}
        {profileComplete && agreementComplete && payoutReady && !active && <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6"><h2 className="text-lg font-bold text-emerald-900">Ready for Chargerent review</h2><p className="mt-2 text-sm text-emerald-800">Your business details, agreement and payout setup are complete. A Chargerent administrator will review your setup. {status.existingAccount ? 'Keep using your existing dashboard login.' : 'You will receive a password-setup link when your dashboard is approved.'}</p></section>}
        {active && <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6"><h2 className="text-lg font-bold text-emerald-900">Your dashboard is ready</h2><p className="mt-2 text-sm text-emerald-800">{status.existingAccount ? 'Keep using your existing dashboard login.' : status.activation.emailStatus === 'sent' ? 'Check your email for your password-setup link.' : 'Your dashboard was approved. Contact Chargerent if your password-setup email has not arrived.'} Your username is <strong>{status.username}</strong>.</p><a href="/portal/" className="mt-4 inline-block rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white">Open Chargerent dashboard</a><a href="/portal/partner-password.html" className="mt-4 block font-semibold text-emerald-900 underline">Password link expired or already used? Request a fresh one.</a></section>}
      </main>
    </div>
  );
}
