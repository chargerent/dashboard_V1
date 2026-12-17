// src/pages/AdminPage.jsx
import { useState, useMemo, useEffect, useCallback } from 'react';
import { BanknotesIcon, CalculatorIcon, CreditCardIcon, IdentificationIcon, PhotoIcon, SparklesIcon, UserGroupIcon } from '@heroicons/react/24/outline';
import ConfirmationModal from '../components/UI/ConfirmationModal.jsx';
import LoadingSpinner from '../components/UI/LoadingSpinner.jsx';
import ClientAdminCard from './ClientAdminCard.jsx';
import CreateClientForm from './CreateClientForm.jsx';
import WorkspaceMailboxPanel from '../components/WorkspaceMailboxPanel.jsx';
import CommandStatusToast from '../components/UI/CommandStatusToast.jsx';
import DashboardPageActions, { DashboardLanguageToggle } from '../components/UI/DashboardPageActions.jsx';
import { callFunctionWithAuth } from '../utils/callableRequest.js';
import { canAccessAccounting } from '../utils/accountingAccess.js';
import { receiptLogoUploadInput } from '../utils/receiptLogo.js';

import { auth, db } from '../firebase-config';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';

// permission keys
const featuresList = ['rentals', 'details', 'stationid', 'location', 'place', 'address', 'status', 'reporting', 'lease_revenue', 'rental_counts', 'rental_revenue', 'client_commission', 'rep_commission', 'search', 'media', 'campaign_manager', 'ui_editor', 'phone_control', 'demos', 'binding', 'testing'];
const commandsList = ['edit', 'lock', 'eject', 'eject_0e', 'eject_multiple', 'updates', 'connectivity', 'reboot', 'reload', 'audio', 'disable', 'refund', 'client edit'];
const paymentAdminEmails = {
  arthur: 'arthur@charge.rent',
  george: 'george@charge.rent',
};

const getContactEmail = (client) => String(client?.contact?.email || client?.contactEmail || '').trim();
const getCredentialsCcEmail = (client) => {
  const selectedAdmin = String(client?.paymentAdmin || 'george').trim().toLowerCase();
  const ccEmail = paymentAdminEmails[selectedAdmin] || paymentAdminEmails.george;
  return ccEmail.toLowerCase() === getContactEmail(client).toLowerCase() ? '' : ccEmail;
};

function AdminPage({
  onNavigateToDashboard,
  onLogout,
  t,
  onNavigateToProvisionPage,
  onNavigateToAgreement,
  onNavigateToTemplates,
  onNavigateToMedia,
  onNavigateToUiProfiles,
  onNavigateToAiBooths,
  onNavigateToPayouts,
  onNavigateToAccounting,
  onNavigateToPayter,
  onNavigateToDemos,
  onNavigateToChargeDropsClientSetup,
  onNavigateToRegionalPartnerOnboarding,
  currentUser,
  allStationsData = [],
  language,
  setLanguage,
}) {
  const [clients, setClients] = useState([]);
  const [originalClients, setOriginalClients] = useState([]);
  const [loginAttempts, setLoginAttempts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveStatus, setSaveStatus] = useState(null);

  const [showCreateClientForm, setShowCreateClientForm] = useState(false);
  const [creatingClient, setCreatingClient] = useState(false);
  const [workspaceStatus, setWorkspaceStatus] = useState({loading: true, configured: false, domain: 'charge.rent'});
  const [workspaceResult, setWorkspaceResult] = useState(null);
  const [workspaceBusyUid, setWorkspaceBusyUid] = useState(null);
  const [notificationBusyUid, setNotificationBusyUid] = useState(null);

  const [editingClientUid, setEditingClientUid] = useState(null);
  const [editedClientData, setEditedClientData] = useState(null);
  const [receiptLogoFile, setReceiptLogoFile] = useState(null);
  const [savingClient, setSavingClient] = useState(false);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [clientToDelete, setClientToDelete] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(auth.currentUser || null);
  const [inviteBusyUid, setInviteBusyUid] = useState(null);
  const [credentialsClient, setCredentialsClient] = useState(null);
  const [credentialsPassword, setCredentialsPassword] = useState('');
  const [credentialsIncludePartnerKit, setCredentialsIncludePartnerKit] = useState(false);
  const [credentialsError, setCredentialsError] = useState('');

  const isAdmin = currentUser?.role === 'admin' || currentUser?.username === 'chargerent';
  const canAccessDemos = isAdmin || currentUser?.features?.demos === true;
  const canManageClients = isAdmin || currentUser?.commands?.['client edit'] === true;
  const canAccessMedia = isAdmin || currentUser?.features?.media === true;
  const isPartner = currentUser?.partner === true || currentUser?.role === 'partner';
  const canAccessCampaignManager = isAdmin || (isPartner && currentUser?.features?.campaign_manager === true);
  const canAccessMediaControl = canAccessMedia || canAccessCampaignManager;
  const canAccessUiProfiles = canAccessCampaignManager || isAdmin || currentUser?.features?.ui_editor === true || currentUser?.commands?.['client edit'] === true;
  const canUseAiBooths = canManageClients || canAccessMedia;
  const canUseProvisionTools = isAdmin || currentUser?.commands?.edit === true || canManageClients;
  const canViewTemplates = currentUser?.username === 'chargerent';

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user || null);
    });
    return () => unsubscribe();
  }, []);

  const ensureSignedIn = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Not signed in');
    }

    await auth.currentUser.getIdToken(true);
    return auth.currentUser;
  }, []);

  const fetchClients = useCallback(async () => {
    if (!canManageClients) {
      setClients([]);
      setOriginalClients([]);
      setLoginAttempts({});
      setError('');
      setLoading(false);
      return;
    }

    if (!firebaseUser) {
      setLoginAttempts({});
      setLoading(false);
      setError('Not signed in');
      return;
    }

    try {
      setLoading(true);
      setError('');

      await ensureSignedIn();
      const [res, attemptsSnap] = await Promise.all([
        callFunctionWithAuth('admin_listUsers'),
        getDocs(collection(db, 'loginAttempts')),
      ]);
      const data = (res?.users || []).map(normalizeBindingClient);
      const attemptsMap = {};
      attemptsSnap.forEach((docSnap) => {
        attemptsMap[docSnap.id] = docSnap.data();
      });

      // Normalize for your existing UI components:
      // Each client object includes uid + profile fields.
      setClients(data);
      setOriginalClients(JSON.parse(JSON.stringify(data)));
      setLoginAttempts(attemptsMap);
    } catch (e) {
      console.error(e);
      setError(e?.message || 'Failed to fetch clients (permission denied or backend not deployed).');
    } finally {
      setLoading(false);
    }
  }, [canManageClients, ensureSignedIn, firebaseUser]);

  useEffect(() => {
    if (!canManageClients) { setLoading(false); return; }
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    fetchClients();
  }, [canManageClients, fetchClients, firebaseUser]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser) {
      setWorkspaceStatus({configured: false, domain: 'charge.rent', message: 'Company email creation is available to authorized administrators.'});
      return;
    }
    let canceled = false;
    callFunctionWithAuth('admin_workspaceStatus', {}, {timeoutMs: 15000})
      .then(result => { if (!canceled) setWorkspaceStatus({...result, loading: false}); })
      .catch(() => {
        if (!canceled) setWorkspaceStatus({loading: false, configured: false, domain: 'charge.rent', message: 'Company email creation is not connected yet. You can still create a dashboard account.'});
      });
    return () => { canceled = true; };
  }, [isAdmin, firebaseUser]);

  const hasChanges = useMemo(() => JSON.stringify(clients) !== JSON.stringify(originalClients), [clients, originalClients]);

  // ---- edit mode ----
  const handleEditClick = (uid) => {
    if (savingClient) return;
    setReceiptLogoFile(null);
    setEditingClientUid(uid);
    const clientToEdit = clients.find(c => c.uid === uid);
    if (!clientToEdit) return;

    const copy = normalizeBindingClient(clientToEdit);
    if (!copy.contact) copy.contact = { name: '', email: '' };
    if (!copy.features) copy.features = {};
    if (!copy.features.defaultlanguage) copy.features.defaultlanguage = 'en';
    if (!copy.commands) copy.commands = {};
    setEditedClientData(copy);
  };

  const handleCancelEdit = () => {
    if (savingClient) return;
    setEditingClientUid(null);
    setEditedClientData(null);
    setReceiptLogoFile(null);
  };

  const handleClientDataChange = (key, value) => {
    setEditedClientData(prev => {
      const next = { ...prev };
      if (key.includes('.')) {
        const [parent, child] = key.split('.');
        next[parent] = { ...next[parent], [child]: value };
      } else {
        next[key] = value;
      }
      return next;
    });
  };

  const handleUpdateClient = async () => {
    if (!editedClientData || !canManageClients || savingClient) return;

    // Keep clientId uppercase
    const finalData = { ...editedClientData };
    if (finalData.clientId) finalData.clientId = String(finalData.clientId).trim().toUpperCase();
    finalData.supportPhoneNumbers = normalizeSupportPhoneNumbers(finalData.supportPhoneNumbers);
    const nextPassword = String(finalData.password || '').trim();
    if (nextPassword && nextPassword.length < 12) {
      setSaveStatus({ state: 'error', message: 'Password must be at least 12 characters.' });
      return;
    }

    setSavingClient(true);
    setSaveStatus({ state: 'sending', message: 'Updating client...' });

    try {
      await ensureSignedIn();
      if (receiptLogoFile) {
        setSaveStatus({ state: 'sending', message: 'Uploading receipt logo...' });
        finalData.receiptLogo = await callFunctionWithAuth('admin_uploadReceiptLogo',
          await receiptLogoUploadInput(receiptLogoFile, finalData.uid), {timeoutMs: 60000});
      }
      await callFunctionWithAuth('admin_upsertUserProfile', {
        uid: finalData.uid,
        profile: stripUnsafeFields(finalData),
      });
      if (nextPassword) {
        setSaveStatus({ state: 'sending', message: 'Sending login credentials...' });
        await callFunctionWithAuth('admin_sendLoginInvite', {
          uid: finalData.uid,
          password: nextPassword,
        });
      }
      setSaveStatus({
        state: 'success',
        message: nextPassword ? 'Client updated and login credentials sent.' : t('update_success'),
      });
      setEditingClientUid(null);
      setEditedClientData(null);
      setReceiptLogoFile(null);
      await fetchClients(); // refresh from source of truth
    } catch (e) {
      console.error(e);
      setSaveStatus({ state: 'error', message: e?.message || t('update_failed') });
    } finally {
      setSavingClient(false);
    }
  };

  // ---- create ----
  const handleCreateClient = async ({ username, password, clientId, profile, receiptLogoFile: newReceiptLogoFile, sendCredentials, includePartnerKit, workspaceMailbox }) => {
    if (!canManageClients || creatingClient) return {ok: false, message: 'Account creation is unavailable.'};
    setSaveStatus(null);

    // avoid dup username in current list
    const uname = (profile?.username || '').toLowerCase();
    if (clients.some(c => (c.username || '').toLowerCase() === uname)) {
      setSaveStatus({ state: 'error', message: t('username_already_exists') });
      return {ok: false, message: t('username_already_exists')};
    }

    setSaveStatus({ state: 'sending', message: 'Creating client...' });
    setCreatingClient(true);
    try {
      await ensureSignedIn();
      const savedProfile = stripUnsafeFields(profile);
      if (newReceiptLogoFile) {
        setSaveStatus({ state: 'sending', message: 'Uploading receipt logo...' });
        savedProfile.receiptLogo = await callFunctionWithAuth('admin_uploadReceiptLogo',
          await receiptLogoUploadInput(newReceiptLogoFile), {timeoutMs: 60000});
      }
      const result = await callFunctionWithAuth('admin_createAuthUserAndProfile', {
        username,
        password,
        clientId,
        profile: savedProfile,
        sendCredentials: sendCredentials === true,
        includePartnerKit: profile?.role === 'partner' && includePartnerKit === true,
        ...(workspaceMailbox ? {workspaceMailbox} : {}),
      }, {timeoutMs: 190000});
      setShowCreateClientForm(false);
      if (result?.workspaceMailbox) {
        setWorkspaceResult({uid: result.uid, mailbox: result.workspaceMailbox});
      }
      if (result?.credentialsEmailError) {
        setSaveStatus({state: 'error', message: result.credentialsEmailError});
      } else if (result?.credentialsEmailSent) {
        setSaveStatus({ state: 'success', message: result?.credentialsPartnerKitIncluded
          ? 'Client created; dashboard login details and partner kit sent.'
          : 'Client created and login credentials sent.' });
      } else {
        setSaveStatus({ state: 'success', message: t('create_success') });
      }
      await fetchClients();
      return {ok: true};
    } catch (e) {
      setSaveStatus({ state: 'error', message: e?.message || t('update_failed') });
      return {ok: false, message: e?.message || t('update_failed')};
    } finally {
      setCreatingClient(false);
    }
  };

  const handleCheckWorkspaceEmail = (localPart) => callFunctionWithAuth('admin_workspaceCheckEmail', {localPart}, {timeoutMs: 60000});

  const handleRetryWorkspaceMailbox = async (uid) => {
    if (workspaceBusyUid || notificationBusyUid || !workspaceStatus.configured) return;
    setWorkspaceBusyUid(uid);
    try {
      const result = await callFunctionWithAuth('admin_retryWorkspaceMailbox', {uid}, {timeoutMs: 190000});
      setWorkspaceResult(previous => ({uid, mailbox: {
        ...result.workspaceMailbox,
        ...(previous?.uid === uid && previous.mailbox?.temporaryPassword ? {temporaryPassword: previous.mailbox.temporaryPassword} : {}),
      }}));
      await fetchClients();
    } catch (e) {
      setSaveStatus({state: 'error', message: e?.message || 'Could not check company email.'});
    } finally {
      setWorkspaceBusyUid(null);
    }
  };

  const handleRetryWorkspaceNotification = async (uid, {resendUnknown = false} = {}) => {
    if (workspaceBusyUid || notificationBusyUid || !workspaceStatus.configured) return;
    setNotificationBusyUid(uid);
    try {
      const result = await callFunctionWithAuth('admin_resendWorkspaceNotification', {uid, resendUnknown}, {timeoutMs: 130000});
      setWorkspaceResult(previous => ({uid, mailbox: {
        ...result.workspaceMailbox,
        ...(previous?.uid === uid && previous.mailbox?.temporaryPassword ? {temporaryPassword: previous.mailbox.temporaryPassword} : {}),
      }}));
      await fetchClients();
    } catch (e) {
      setSaveStatus({state: 'error', message: e?.message || 'Could not check the partner notification.'});
    } finally {
      setNotificationBusyUid(null);
    }
  };

  // ---- delete ----
  const handleDeleteClick = (uid) => {
    setClientToDelete(uid);
    setDeleteModalOpen(true);
  };

  const cancelDelete = () => {
    setDeleteModalOpen(false);
    setClientToDelete(null);
  };

  const confirmDelete = async () => {
    if (!clientToDelete || !canManageClients) return;
    setSaveStatus({ state: 'sending', message: 'Deleting client...' });

    try {
      await ensureSignedIn();
      await callFunctionWithAuth('admin_deleteUser', { uid: clientToDelete });
      setSaveStatus({ state: 'success', message: t('update_success') });
      setDeleteModalOpen(false);
      setClientToDelete(null);
      await fetchClients();
    } catch (e) {
      console.error(e);
      setSaveStatus({ state: 'error', message: e?.message || 'Failed to delete client' });
      setDeleteModalOpen(false);
    }
  };

  // Keep your “save permissions” button, but make it a no-op since we save immediately on changes.
  const handleSave = async () => {
    setSaveStatus({ state: 'success', message: 'Changes are saved instantly now.' });
  };

  // If your ClientAdminCard calls onPermissionChange, keep it:
  const handlePermissionChange = async (uid, type, key, value) => {
    if (!canManageClients) return;
    const updated = clients.find(c => c.uid === uid);
    if (!updated) return;

    const next = JSON.parse(JSON.stringify(updated));
    if (key === undefined) {
      next[type] = value;
    } else {
      next[type] = { ...(next[type] || {}), [key]: value };
    }

    // optimistic
    setClients(prev => prev.map(c => (c.uid === uid ? next : c)));

    try {
      await ensureSignedIn();
      await callFunctionWithAuth('admin_upsertUserProfile', {
        uid,
        profile: stripUnsafeFields(next),
      });
    } catch (e) {
      console.error(e);
      setSaveStatus({ state: 'error', message: e?.message || t('update_failed') });
      await fetchClients();
    }
  };

  const handleUnlockUser = async (username) => {
    if (!canManageClients) return;

    setSaveStatus({ state: 'sending', message: 'Unlocking user...' });
    try {
      await ensureSignedIn();
      await callFunctionWithAuth('admin_unlockUser', { username });
      setSaveStatus({ state: 'success', message: 'User unlocked.' });
      await fetchClients();
    } catch (e) {
      console.error(e);
      setSaveStatus({ state: 'error', message: e?.message || 'Failed to unlock user' });
    }
  };

  const openInviteDraft = (email) => {
    const params = new URLSearchParams({
      subject: email.subject || 'Your Chargerent dashboard access',
      body: email.body || '',
    });
    window.open(`mailto:${encodeURIComponent(email.to)}?${params.toString()}`, '_self');
  };

  const openCredentialsModal = (client) => {
    if (!client?.uid || !canManageClients) return;
    setCredentialsClient(client);
    setCredentialsPassword('');
    setCredentialsIncludePartnerKit(false);
    setCredentialsError('');
  };

  const closeCredentialsModal = () => {
    setCredentialsClient(null);
    setCredentialsPassword('');
    setCredentialsIncludePartnerKit(false);
    setCredentialsError('');
  };

  const handleSendLoginInvite = async () => {
    if (!credentialsClient?.uid || !canManageClients || inviteBusyUid) return;

    const nextPassword = credentialsPassword.trim();
    if (nextPassword.length < 12) {
      setCredentialsError('Password must be at least 12 characters.');
      return;
    }

    const includePartnerKit = credentialsClient.role === 'partner' && credentialsIncludePartnerKit;
    setInviteBusyUid(credentialsClient.uid);
    setSaveStatus({ state: 'sending', message: includePartnerKit
      ? 'Setting password and sending login details with the partner kit...'
      : 'Setting password and sending credentials...' });

    try {
      await ensureSignedIn();
      const result = await callFunctionWithAuth('admin_sendLoginInvite', {
        uid: credentialsClient.uid,
        password: nextPassword,
        includePartnerKit,
      });
      if (result?.delivery === 'mailto' && result?.email?.to) {
        openInviteDraft(result.email);
      }
      closeCredentialsModal();
      setSaveStatus({
        state: 'success',
        message: result?.delivery === 'mailto' ? 'Login credentials email draft opened.' : (result?.partnerKitIncluded
          ? 'Password set; dashboard login details and partner kit sent from solutions@charge.rent.'
          : 'Password set and sent from solutions@charge.rent.'),
      });
      await fetchClients();
    } catch (e) {
      console.error(e);
      setSaveStatus({ state: 'error', message: e?.message || 'Failed to send login credentials.' });
    } finally {
      setInviteBusyUid(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100">
      <ConfirmationModal
        isOpen={deleteModalOpen}
        onClose={cancelDelete}
        onConfirm={confirmDelete}
        details={{
          title: t('delete_client_title'),
          confirmationText: `${t('delete_client_confirmation')} ${clientToDelete}?`,
        }}
        t={t}
      />

      <CommandStatusToast status={saveStatus} onDismiss={() => setSaveStatus(null)} />

      {credentialsClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-gray-900">Set and send password</h2>
            <p className="mt-2 text-sm text-gray-600">
              Enter the password for {credentialsClient.username}. This will set their Firebase login password and email it to their contact email.
            </p>
            <div className="mt-4 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
              <p><span className="font-semibold">To:</span> {getContactEmail(credentialsClient) || 'No contact email'}</p>
              <p><span className="font-semibold">CC:</span> {getCredentialsCcEmail(credentialsClient) || 'None'}</p>
            </div>
            <label className="mt-4 block text-sm font-medium text-gray-700">Password</label>
            <input
              className="mt-1 block w-full rounded-md border border-gray-300 p-2 shadow-sm"
              minLength={12}
              onChange={(event) => {
                setCredentialsPassword(event.target.value);
                setCredentialsError('');
              }}
              type="text"
              value={credentialsPassword}
            />
            <p className="mt-1 text-xs text-gray-500">Minimum 12 characters.</p>
            {credentialsClient.role === 'partner' && (
              <div className="mt-4 rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
                <label className="flex items-center gap-3 text-sm font-medium text-gray-700">
                  <input
                    type="checkbox"
                    checked={credentialsIncludePartnerKit}
                    disabled={inviteBusyUid === credentialsClient.uid}
                    onChange={(event) => setCredentialsIncludePartnerKit(event.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  Include partner kit with login details
                </label>
                <p className="mt-1 pl-7 text-xs text-gray-500">Attach the partner launch kit PDF to the same email as their dashboard login details.</p>
              </div>
            )}
            {credentialsError && <p className="mt-2 text-sm text-red-600">{credentialsError}</p>}
            <div className="mt-6 flex justify-end gap-2">
              <button
                className="rounded-md bg-gray-200 px-4 py-2 font-semibold text-gray-800 hover:bg-gray-300"
                onClick={closeCredentialsModal}
                type="button"
              >
                Cancel
              </button>
              <button
                className="rounded-md bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                disabled={inviteBusyUid === credentialsClient.uid}
                onClick={handleSendLoginInvite}
                type="button"
              >
                Send credentials
              </button>
            </div>
          </div>
        </div>
      )}

      <header className="bg-white shadow-sm" data-admin-page-header>
        <div className="max-w-7xl mx-auto py-4 px-4 sm:px-6 lg:px-8 flex flex-wrap justify-between items-center gap-3">
          <DashboardLanguageToggle language={language} setLanguage={setLanguage} />

          <div className="flex flex-wrap items-center justify-end gap-2">
            {canUseProvisionTools && (
              <button onClick={onNavigateToProvisionPage} className="p-2 rounded-md bg-blue-100 text-blue-700 hover:bg-blue-200" title={t('provision_kiosk')}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
              </button>
            )}

            {canManageClients && (
              <button onClick={onNavigateToAgreement} className="p-2 rounded-md bg-purple-100 text-purple-700 hover:bg-purple-200" title={t('create_agreement')}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
                </svg>
              </button>
            )}

            {isAdmin && (
              <button
                onClick={onNavigateToChargeDropsClientSetup}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-200 bg-white shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50"
                title="ChargeDrops client setup"
                type="button"
              >
                <img src={`${import.meta.env.BASE_URL}chargedrops-drop.svg`} alt="ChargeDrops client setup" className="h-7 w-5" />
              </button>
            )}

            {isAdmin && (
              <button
                onClick={onNavigateToRegionalPartnerOnboarding}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-200 bg-violet-50 text-violet-700 shadow-sm transition hover:border-violet-300 hover:bg-violet-100"
                title="Regional partner onboarding"
                type="button"
              >
                <UserGroupIcon className="h-6 w-6" />
              </button>
            )}

            {isAdmin && (
              <button onClick={onNavigateToPayouts} className="p-2 rounded-md bg-emerald-100 text-emerald-700 hover:bg-emerald-200" title="Payouts">
                <BanknotesIcon className="h-6 w-6" />
              </button>
            )}

            {canAccessAccounting(currentUser) && (
              <button onClick={onNavigateToAccounting} className="p-2 rounded-md bg-violet-100 text-violet-700 hover:bg-violet-200" title="Accounting">
                <CalculatorIcon className="h-6 w-6" />
              </button>
            )}

            {canAccessDemos && onNavigateToDemos && <button data-demos-link onClick={onNavigateToDemos} className="rounded-md bg-blue-100 px-3 py-2 font-semibold text-blue-800 hover:bg-blue-200" type="button">Demos</button>}

            {isAdmin && (
              <button onClick={onNavigateToPayter} className="p-2 rounded-md bg-cyan-100 text-cyan-800 hover:bg-cyan-200" title="Payter terminals">
                <CreditCardIcon className="h-6 w-6" />
              </button>
            )}

            {canViewTemplates && (
              <button onClick={onNavigateToTemplates} className="p-2 rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200" title={t('template_gallery')}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm9 0a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2h-3a2 2 0 01-2-2V5zM4 16a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2H6a2 2 0 01-2-2v-3zm9 0a2 2 0 012-2h3a2 2 0 012 2v3a2 2 0 01-2 2h-3a2 2 0 01-2-2v-3z" />
                </svg>
              </button>
            )}

            {canAccessMediaControl && (
              <button
                type="button"
                onClick={onNavigateToMedia}
                className="rounded-md bg-violet-100 p-2 text-violet-700 hover:bg-violet-200"
                title="Media Control"
              >
                <PhotoIcon className="h-6 w-6" />
              </button>
            )}

            {canAccessUiProfiles && (
              <button onClick={onNavigateToUiProfiles} className="inline-flex rounded-md bg-sky-100 p-2 text-sky-700 hover:bg-sky-200" title="Client profiles">
                <IdentificationIcon className="h-6 w-6" aria-hidden="true" />
              </button>
            )}

            {canUseAiBooths && (
              <button onClick={onNavigateToAiBooths} className="p-2 rounded-md bg-cyan-100 text-cyan-800 hover:bg-cyan-200" title="AI Booths">
                <SparklesIcon className="h-6 w-6" />
              </button>
            )}

            <DashboardPageActions
              onNavigateToDashboard={onNavigateToDashboard}
              onLogout={onLogout}
              t={t}
            />
          </div>
        </div>
      </header>

      <main className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
        {workspaceResult && (
          <div className="mb-6">
            <WorkspaceMailboxPanel mailbox={workspaceResult.mailbox}
              onRetry={workspaceStatus.configured ? () => handleRetryWorkspaceMailbox(workspaceResult.uid) : undefined}
              onRetryNotification={workspaceStatus.configured ? options => handleRetryWorkspaceNotification(workspaceResult.uid, options) : undefined}
              notificationBusy={notificationBusyUid === workspaceResult.uid}
              busy={workspaceBusyUid === workspaceResult.uid} onDismiss={() => setWorkspaceResult(null)} />
          </div>
        )}
        {loading ? (
          <div className="flex justify-center items-center h-64">
            <LoadingSpinner t={t} />
          </div>
        ) : error ? (
          <p className="bg-red-100 text-red-700 p-3 rounded-md mb-4">{error}</p>
        ) : (
          <>
            {canManageClients && (
              <>
                {showCreateClientForm ? (
                  <div className="mb-6">
                    <CreateClientForm
                      clients={clients}
                      onCreate={handleCreateClient}
                      onCancel={() => { if (!creatingClient) setShowCreateClientForm(false); }}
                      creating={creatingClient}
                      workspaceStatus={workspaceStatus}
                      onCheckWorkspaceEmail={handleCheckWorkspaceEmail}
                      t={t}
                      featuresList={featuresList}
                      commandsList={commandsList}
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                    {clients
                      .filter(client => client && client.username !== undefined)
                      .map(client => {
                        const usernameKey = String(client.username || '').trim().toLowerCase();
                        return (
                        <ClientAdminCard
                          onAffiliateUpdate={settings => {
                            const update = values => values.map(value => value.uid === client.uid ? { ...value, eventChargingAffiliate: settings } : value);
                            setClients(update);
                            setOriginalClients(update);
                          }}
                          key={client.uid}
                          client={client}
                          allStationsData={allStationsData}
                          onLoginMfaUpdate={loginMfa => {
                            const update = list => list.map(account => account.uid === client.uid ? { ...account, loginMfa } : account);
                            setClients(update);
                            setOriginalClients(update);
                          }}
                          onPermissionChange={(uid, type, key, value) => handlePermissionChange(uid, type, key, value)}
                          isEditing={editingClientUid === client.uid}
                          editedData={editedClientData}
                          onEdit={() => handleEditClick(client.uid)}
                          onCancel={handleCancelEdit}
                          onSave={handleUpdateClient}
                          onDataChange={handleClientDataChange}
                          receiptLogoFile={editingClientUid === client.uid ? receiptLogoFile : null}
                          onReceiptLogoFileChange={setReceiptLogoFile}
                          saving={savingClient}
                          onDelete={() => handleDeleteClick(client.uid)}
                          featuresList={featuresList}
                          currentUser={currentUser}
                          commandsList={commandsList}
                          lockoutData={loginAttempts[usernameKey] || loginAttempts[client.username] || null}
                          onUnlock={() => handleUnlockUser(client.username)}
                          onSendLoginInvite={() => openCredentialsModal(client)}
                          inviteBusy={inviteBusyUid === client.uid}
                          workspaceStatusContent={client.workspaceMailbox && (
                            <WorkspaceMailboxPanel mailbox={client.workspaceMailbox}
                              onRetry={workspaceStatus.configured ? () => handleRetryWorkspaceMailbox(client.uid) : undefined}
                              onRetryNotification={workspaceStatus.configured ? options => handleRetryWorkspaceNotification(client.uid, options) : undefined}
                              notificationBusy={notificationBusyUid === client.uid}
                              busy={workspaceBusyUid === client.uid} />
                          )}
                          t={t}
                        />
                        );
                      })}

                    <div
                      className="flex min-h-[180px] cursor-pointer items-center justify-center rounded-lg bg-white p-6 shadow-md transition-colors duration-200 hover:bg-gray-50"
                      onClick={() => setShowCreateClientForm(true)}
                    >
                      <div className="text-center text-gray-400">
                        <svg className="mx-auto h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1" d="M12 4v16m8-8H4" />
                        </svg>
                        <p className="mt-2 text-lg font-medium">{t('add_new_client')}</p>
                      </div>
                    </div>
                  </div>
                )}

                {!showCreateClientForm && (
                  <div className="mt-8 flex justify-end">
                    <button
                      onClick={handleSave}
                      disabled={!hasChanges}
                      className="rounded-lg bg-blue-600 px-8 py-3 font-bold text-white shadow-md transition-all duration-200 hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400"
                    >
                      {t('save_permissions')}
                    </button>
                  </div>
                )}
              </>
            )}

            {!canManageClients && canAccessDemos && !canAccessMediaControl && !canAccessUiProfiles && (
              <p className="mx-auto max-w-2xl rounded-xl bg-white p-8 text-gray-700 shadow-md">Demos are enabled for this account. Open Demos from the header to manage your client station experiences.</p>
            )}

            {!canManageClients && canAccessMediaControl && (
              <div className="mx-auto max-w-2xl rounded-xl bg-white p-8 shadow-md">
                <h2 className="text-xl font-semibold text-gray-900">Media tools are enabled for this account.</h2>
                <p className="mt-2 text-sm text-gray-600">
                  Open Media Control to use the media tools granted to this account.
                </p>
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={onNavigateToMedia}
                    className="rounded-lg bg-violet-600 px-5 py-3 font-semibold text-white hover:bg-violet-700"
                  >
                    Open Media Control
                  </button>
                </div>
              </div>
            )}

            {!canManageClients && !canAccessMediaControl && canAccessUiProfiles && (
              <div className="mx-auto hidden max-w-2xl rounded-xl bg-white p-8 shadow-md lg:block">
                <h2 className="text-xl font-semibold text-gray-900">Kiosk UI profiles are enabled for this account.</h2>
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={onNavigateToUiProfiles}
                    className="rounded-lg bg-sky-600 px-5 py-3 font-semibold text-white hover:bg-sky-700"
                  >
                    Open UI Profiles
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

// Strip anything we NEVER want in Firestore profiles from the browser
function stripUnsafeFields(client) {
  const c = normalizeBindingClient(client);
  delete c.password;
  delete c.Email;
  delete c.email;
  delete c.token;
  delete c.workspaceMailbox;
  delete c.serverFlowVersion;
  delete c.serverUiVersion;
  return c;
}

function hasBindingAccess(profile) {
  return profile?.features?.binding === true || profile?.commands?.binding === true;
}

function normalizeSupportPhoneNumbers(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[\n,;]+/);
  return [...new Set(entries.map((entry) => String(entry || '').trim()).filter(Boolean))];
}

function normalizeBindingClient(client) {
  const copy = JSON.parse(JSON.stringify(client || {}));

  if (!copy.features) copy.features = {};
  if (hasBindingAccess(copy)) {
    copy.features.binding = true;
  }

  if (copy.commands && Object.prototype.hasOwnProperty.call(copy.commands, 'binding')) {
    delete copy.commands.binding;
  }

  return copy;
}

export default AdminPage;
