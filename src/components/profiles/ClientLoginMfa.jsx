import { useState } from 'react';
import { callFunctionWithAuth } from '../../utils/callableRequest';
import { loginMfaMethods } from '../../utils/loginMfa';

export default function ClientLoginMfa({ client, onUpdate }) {
  const [saved, setSaved] = useState(client.loginMfa || {});
  const [methods, setMethods] = useState(saved.methods || {});
  const [email, setEmail] = useState(saved.email || client.contact?.email || '');
  const [phone, setPhone] = useState(saved.phone || '');
  const [result, setResult] = useState({});
  const [busy, setBusy] = useState(false);
  const usingApp = saved.methods?.google || saved.methods?.microsoft;

  async function save(options = {}) {
    setBusy(true);
    setResult({});
    try {
      const response = await callFunctionWithAuth('admin_httpDashboardMfa', {
        uid: client.uid, methods, email, phone, ...options,
      }, { timeoutMs: 20000 });
      setSaved(response.policy);
      setMethods(response.policy.methods);
      setResult({
        setupCode: response.setupCode,
        setupImage: response.setupImage,
        setupKey: response.setupKey,
        message: response.setupImage ? 'Authenticator QR code generated. It expires in 30 minutes.' : 'Two-factor settings saved.',
      });
      onUpdate?.(response.policy);
    } catch (error) {
      setResult({ error: error.message || 'Unable to save two-factor settings.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="border-b border-gray-200 p-4 text-sm">
      <summary className="cursor-pointer font-medium text-gray-800">
        Two-factor authentication <span className="font-normal text-gray-500">· {saved.required ? 'Required' : 'Off'}</span>
      </summary>
      <fieldset disabled={busy} className="mt-3 space-y-2">
        <legend className="sr-only">Allowed verification methods</legend>
        {Object.entries(loginMfaMethods).map(([method, label]) => (
          <label key={method} className="flex items-center gap-2">
            <input type="checkbox" checked={methods[method] === true}
              onChange={event => setMethods(previous => ({ ...previous, [method]: event.target.checked }))} />
            {label}
          </label>
        ))}
        {methods.email && <label className="block">
          Verification email
          <input className="mt-1 w-full rounded border p-2" type="email" value={email}
            onChange={event => setEmail(event.target.value)} />
        </label>}
        {methods.phone && <label className="block">
          Verification phone
          <input className="mt-1 w-full rounded border p-2" type="tel" placeholder="+14155550123" value={phone}
            onChange={event => setPhone(event.target.value)} />
        </label>}
        <p className="text-xs text-gray-600">Select one or more methods to require verification at sign-in. Both authenticator apps use the same enrollment.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded bg-blue-600 px-3 py-1.5 text-white" onClick={() => save()}>
            {busy ? 'Saving…' : 'Save two-factor settings'}
          </button>
          {usingApp && <button type="button" className="rounded border px-3 py-1.5" onClick={() => {
            if (saved.enrolled && !window.confirm('Reset this authenticator and require enrollment again?')) return;
            save(saved.enrolled ? { reset: true } : { newSetupCode: true });
          }}>{saved.enrolled ? 'Reset authenticator' : 'Generate enrollment code'}</button>}
          {usingApp && !saved.enrolled && <button type="button" className="rounded border px-3 py-1.5"
            onClick={() => save({ showQr: true })}>Generate authenticator QR</button>}
        </div>
      </fieldset>
      {usingApp && <p className="mt-2 text-xs text-gray-600">{saved.enrolled ? 'Authenticator enrolled' : 'Authenticator setup pending'}</p>}
      {result.error && <p role="alert" className="mt-2 text-red-600">{result.error}</p>}
      {result.message && <p role="status" className="mt-2">{result.message}</p>}
      {result.setupCode && <div className="mt-2 rounded bg-amber-50 p-2">
        <p>Share this dashboard enrollment code with the verified account holder. They enter it in the dashboard after signing in to reveal their authenticator QR code and key. It expires in 30 minutes.</p>
        <code className="select-all break-all">{result.setupCode}</code>
        <button className="ml-2 underline" type="button" onClick={() => setResult({})}>Hide code</button>
      </div>}
      {result.setupImage && <div className="mt-2 space-y-2 rounded bg-blue-50 p-3">
        <p>Have the account holder scan this QR code in their authenticator app, then sign in to the dashboard and enter the app’s six-digit code to finish enrollment.</p>
        <img src={result.setupImage} alt="Authenticator enrollment QR code" className="mx-auto w-48" />
        <details>
          <summary>Authenticator key for manual entry</summary>
          <code className="select-all break-all">{result.setupKey}</code>
        </details>
        <button className="underline" type="button" onClick={() => setResult({})}>Hide QR code</button>
      </div>}
    </details>
  );
}
