import { useState } from 'react';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../firebase-config';
import { callFunctionWithAuth, callFunctionPublic } from '../utils/callableRequest';
import { isAuthenticatorApp, loginMfaMethods } from '../utils/loginMfa';

export default function LoginMfaForm({ mfa, onLogin, onCancel }) {
  const [method, setMethod] = useState(mfa.methods[0] || '');
  const [challenge, setChallenge] = useState(null);
  const [setupCode, setSetupCode] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requiresSetup = isAuthenticatorApp(method) && !mfa.enrolled && !mfa.prepared;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await callFunctionWithAuth('auth_httpDashboardMfa', challenge
        ? { action: 'verify', method, challengeId: challenge.challengeId, code }
        : { action: 'start', method, setupCode }, { timeoutMs: 45000, forceRefreshToken: false });
      if (challenge) {
        const username = auth.currentUser?.email?.split('@')[0];
        await signInWithCustomToken(auth, result.token);
        if (username) callFunctionPublic('auth_trackAttempt', { username, success: true }).catch(() => {});
        onLogin();
      } else {
        setChallenge(result);
        setSetupCode('');
      }
    } catch (error) {
      setError(error.message || 'Verification failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-4 rounded-lg bg-white p-6 shadow-lg">
      <h3 className="text-lg font-semibold text-gray-900">Two-factor authentication</h3>
      <fieldset disabled={busy} className="space-y-4">
        {mfa.prepared && isAuthenticatorApp(method) && (
          <p className="text-sm text-gray-700">Use the authenticator you added with your administrator’s QR code.</p>
        )}
        {mfa.methods.length > 1 && <label className="block text-sm">
          Verification method
          <select value={method} onChange={event => {
            setMethod(event.target.value);
            setChallenge(null);
            setCode('');
            setSetupCode('');
            setError('');
          }} className="mt-1 block w-full rounded border border-gray-300 p-2">
            {mfa.methods.map(value => <option key={value} value={value}>{loginMfaMethods[value]}</option>)}
          </select>
        </label>}
        {challenge?.setupImage && <div className="space-y-2 text-sm text-gray-700">
          <p>Scan this QR code in {loginMfaMethods[method]}, then enter the six-digit code from the app.</p>
          <img src={challenge.setupImage} alt="Authenticator setup QR code" className="mx-auto w-48" />
          <details>
            <summary>Authenticator key for manual entry</summary>
            <p>Enter this key as a time-based account in {loginMfaMethods[method]}.</p>
            <code className="select-all break-all">{challenge.setupKey}</code>
          </details>
        </div>}
        {!challenge && requiresSetup && <label className="block text-sm">
          Dashboard enrollment code
          <input autoComplete="off" value={setupCode} onChange={event => setSetupCode(event.target.value)} required
            className="mt-1 block w-full rounded border border-gray-300 p-2" />
          <span className="mt-1 block text-gray-500">Enter the enrollment code from your administrator here to reveal your authenticator QR code and key.</span>
        </label>}
        {challenge && <label className="block text-sm">
          Six-digit code
          <input inputMode="numeric" autoComplete="one-time-code" value={code}
            onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            pattern="[0-9]{6}" required className="mt-1 block w-full rounded border border-gray-300 p-2" />
        </label>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className="w-full rounded bg-blue-600 p-2 text-white disabled:opacity-60">
        {busy ? 'Checking…' : challenge ? 'Verify and sign in' : requiresSetup ? 'Set up authenticator'
          : isAuthenticatorApp(method) ? 'Use authenticator' : 'Send code'}
      </button>
      <div className="flex justify-between text-sm">
        <button type="button" onClick={onCancel} disabled={busy}>Cancel sign-in</button>
        {challenge && <button type="button" disabled={busy} onClick={() => {
          setChallenge(null);
          setCode('');
          setError('');
        }}>Start over</button>}
      </div>
    </form>
  );
}
