import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import LoginPage from '../../src/pages/LoginPage';
import ClientLoginMfa from '../../src/components/profiles/ClientLoginMfa';
import { callFunctionWithAuth } from '../../src/utils/callableRequest';
import { auth, db } from './dashboard-mfa-firebase';
import '../../src/index.css';

function Preview() {
  const [state, setState] = useState({});
  useEffect(() => onIdTokenChanged(auth, async user => {
    if (!user) {
      setState({});
      return;
    }
    try {
      const profile = (await getDocFromServer(doc(db, 'users', user.uid))).data();
      if (profile.role === 'admin') {
        const accounts = await getDocsFromServer(query(collection(db, 'users'), where('role', '==', 'user')));
        setState({ profile, accounts: accounts.docs.map(item => ({ uid: item.id, ...item.data() })) });
      } else {
        const kiosks = await getDocsFromServer(query(collection(db, 'kiosks'), where('info.client', '==', profile.clientId)));
        setState({ profile, kiosks: kiosks.docs.map(item => item.data().stationid) });
      }
    } catch (error) {
      if (error.code === 'permission-denied') {
        try {
          const mfa = await callFunctionWithAuth('auth_httpDashboardMfa', { action: 'status' }, { forceRefreshToken: false });
          if (mfa.required) {
            setState({ mfa });
            return;
          }
        } catch (error) {
          setState({ error: error.message });
          return;
        }
      }
      setState({ error: error.message });
    }
  }), []);
  const logout = () => signOut(auth);
  return <>
    <header className="bg-amber-100 p-3 text-center text-sm text-gray-900">
      Isolated MFA test · Accounts <strong>admin</strong>, <strong>disney</strong> or <strong>sample-client</strong> ·
      Test password <code>Dashboard-MFA-local-2026</code>
    </header>
    {state.error && <p role="alert" className="p-4 text-red-700">{state.error} <button onClick={logout}>Sign out</button></p>}
    {state.profile ? <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-lg font-semibold">Signed in as {state.profile.username}</h1>
      {state.accounts?.map(account => <section key={account.uid} className="rounded border">
        <h2 className="px-4 pt-3 font-medium">{account.username}</h2>
        <ClientLoginMfa client={account} />
      </section>)}
      {state.kiosks?.map(id => <p key={id}>Authorized station {id}</p>)}
      <button type="button" onClick={logout} className="rounded bg-gray-800 px-3 py-2 text-white">Sign out</button>
    </main> : <LoginPage onLogin={() => {}} mfa={state.mfa} onCancel={logout} />}
  </>;
}

createRoot(document.getElementById('root')).render(<Preview />);
