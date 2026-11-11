import { createRoot } from 'react-dom/client';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, db } from './firebase-config';
import { doc, onSnapshot } from 'firebase/firestore';
import DemosPage from './pages/DemosPage.jsx';
import './index.css';
const root = createRoot(document.getElementById('root'));
const home = () => { window.location.href = '/portal/'; };
const adminHome = () => { window.location.href = '/portal/?page=admin'; };
let unsubscribeProfile;
root.render(<p className="p-8 text-slate-500">Loading Demos…</p>);
onAuthStateChanged(auth, async user => {
  unsubscribeProfile?.();
  if (!user) { root.render(<div className="p-8"><h1 className="text-xl font-bold">Demos</h1><p className="mt-3">Sign in to the dashboard to manage client demos.</p><a className="mt-4 inline-block text-blue-700 underline" href="/portal/">Open dashboard</a></div>); return; }
  try {
    unsubscribeProfile = onSnapshot(doc(db, 'users', user.uid), snapshot => {
      const profile = snapshot.exists() ? snapshot.data() : {};
      root.render(<DemosPage currentUser={{ ...profile, uid: user.uid }} onNavigateToDashboard={home} onNavigateToAdmin={adminHome} onLogout={() => signOut(auth).then(home)} t={key => key} />);
    }, () => root.render(<p className="p-8">Unable to load your demo permissions. <a href="/portal/">Return to dashboard</a></p>));
  } catch { root.render(<p className="p-8">Unable to load your dashboard session. <a href="/portal/">Return to dashboard</a></p>); }
});
