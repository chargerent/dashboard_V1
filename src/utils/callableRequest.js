import { app, auth, FUNCTIONS_REGION } from '../firebase-config';

const HTTP_FUNCTION_NAME_MAP = {
  qrCheckout_getProfile: 'qrCheckout_httpGetProfile',
  qrCheckout_saveProfile: 'qrCheckout_httpSaveProfile',
  librarySierra_settings: 'librarySierra_httpSettings',
  rentals_stripeRefund: 'rentals_httpStripeRefund',
  rentalSms_getClientPolicy: 'rentalSms_httpGetClientPolicy',
  rentalSms_saveClientPolicy: 'rentalSms_httpSaveClientPolicy',
  rentalSms_requestReminder: 'rentalSms_httpRequestReminder',
  kiosk_provisionLocalStation: 'kiosk_httpProvisionLocalStation',
  kiosk_localStationCommand: 'kiosk_httpLocalStationCommand',
  kiosk_localStationCommandStatus: 'kiosk_httpLocalStationCommandStatus',
  kiosk_canadaStationCommand: 'kiosk_httpCanadaStationCommand',
  admin_listUsers: 'admin_httpListUsers',
  admin_deleteUser: 'admin_httpDeleteUser',
  admin_upsertUserProfile: 'admin_httpUpsertUserProfile',
  admin_saveEventChargingAffiliate: 'admin_httpSaveEventChargingAffiliate',
  admin_createAuthUserAndProfile: 'admin_httpCreateAuthUserAndProfile',
  admin_workspaceStatus: 'admin_httpWorkspaceStatus',
  admin_workspaceCheckEmail: 'admin_httpWorkspaceCheckEmail',
  admin_retryWorkspaceMailbox: 'admin_httpRetryWorkspaceMailbox',
  admin_resendWorkspaceNotification: 'admin_httpResendWorkspaceNotification',
  admin_setUserPassword: 'admin_httpSetUserPassword',
  admin_sendLoginInvite: 'admin_httpSendLoginInvite',
  admin_unlockUser: 'admin_httpUnlockUser',
  support_updateTicket: 'support_httpUpdateTicket',
  support_addNote: 'support_httpAddNote',
  support_saveDraft: 'support_httpSaveDraft',
  support_sendReply: 'support_httpSendReply',
  payouts_generateMonthlyReports: 'payouts_httpGenerateMonthlyReports',
  payouts_listReports: 'payouts_httpListReports',
  payouts_approveAndSend: 'payouts_httpApproveAndSend',
  payouts_markPaid: 'payouts_httpMarkPaid',
  accounting_getOverview: 'accounting_httpGetOverview',
  accounting_createDraftInvoice: 'accounting_httpCreateDraftInvoice',
  auth_trackAttempt: 'auth_httpTrackAttempt',
  auth_syncOwnClaims: 'auth_httpSyncOwnClaims',
  kiosk_getClientStation: 'kiosk_httpGetClientStation',
  kiosk_getClientSettings: 'kiosk_httpGetClientSettings',
  kiosk_saveClientSettings: 'kiosk_httpSaveClientSettings',
  kiosk_saveStationPricing: 'kiosk_httpSaveStationPricing',
  kiosk_assignClient: 'kiosk_httpAssignClient',
  kiosk_updateSection: 'kiosk_httpUpdateSection',
  kiosk_updateSlotLock: 'kiosk_httpUpdateSlotLock',
  kiosk_ctf7Command: 'kiosk_httpCtf7Command',
  kiosk_ctf7CommandStatus: 'kiosk_httpCtf7CommandStatus',
  uiProfile_list: 'uiProfile_httpList',
  uiProfile_upsert: 'uiProfile_httpUpsert',
  uiProfile_delete: 'uiProfile_httpDelete',
  uiProfile_apply: 'uiProfile_httpApply',
  uiProfile_setStationBrand: 'uiProfile_httpSetStationBrand',
  apolloProfile_testStart: 'apolloProfile_httpTestStart',
  apolloProfile_testStatus: 'apolloProfile_httpTestStatus',
  media_listAssets: 'media_httpListAssets',
  media_createUploadUrl: 'media_httpCreateUploadUrl',
  media_finalizeUpload: 'media_httpFinalizeUpload',
  media_archiveAsset: 'media_httpArchiveAsset',
  media_deleteAsset: 'media_httpDeleteAsset',
  media_assignPlaylist: 'media_httpAssignPlaylist',
  firmware_createUploadUrl: 'firmware_httpCreateUploadUrl',
  firmware_finalizeUpload: 'firmware_httpFinalizeUpload',
  firmware_createUpdateSession: 'firmware_httpCreateUpdateSession',
  aiBooths_listEvents: 'aiBooths_httpListEvents',
  aiBooths_saveEvent: 'aiBooths_httpSaveEvent',
  aiBooths_saveInstall: 'aiBooths_httpSaveInstall',
  aiBooths_provisionPendingKiosk: 'aiBooths_httpProvisionPendingKiosk',
  aiBooths_listElevenLabsAgents: 'aiBooths_httpListElevenLabsAgents',
  aiBooths_listSlashGolfTournaments: 'aiBooths_httpListSlashGolfTournaments',
  aiBooths_listInstalls: 'aiBooths_httpListInstalls',
  aiBooths_listIntakeSubmissions: 'aiBooths_httpListIntakeSubmissions',
  aiBooths_createIntakeFileReadUrl: 'aiBooths_httpCreateIntakeFileReadUrl',
  aiBooths_updateIntakeSubmission: 'aiBooths_httpUpdateIntakeSubmission',
  aiBooths_deleteIntakeSubmission: 'aiBooths_httpDeleteIntakeSubmission',
  aiBooths_publishIntakeFile: 'aiBooths_httpPublishIntakeFile',
  aiBooths_unpublishIntakeFile: 'aiBooths_httpUnpublishIntakeFile',
  aiBooths_publishAgent: 'aiBooths_httpPublishAgent',
  aiBooths_publishInstall: 'aiBooths_httpPublishInstall',
  stationBinding_getNextStation: 'stationBinding_httpGetNextStation',
  stationBinding_listStationReservations: 'stationBinding_httpListStationReservations',
  stationBinding_setStationReservation: 'stationBinding_httpSetStationReservation',
  stationBinding_bindModule: 'stationBinding_httpBindModule',
  stationBinding_unbindModule: 'stationBinding_httpUnbindModule',
  stationBinding_moveModule: 'stationBinding_httpMoveModule',
  phoneControl_createEnrollment: 'phoneControl_httpCreateEnrollment',
  phoneControl_assignDevice: 'phoneControl_httpAssignDevice',
  phoneControl_unassignDevice: 'phoneControl_httpUnassignDevice',
  phoneControl_deleteDevice: 'phoneControl_httpDeleteDevice',
  phoneControl_listDevices: 'phoneControl_httpListDevices',
  phoneControl_setManualPhoneNumber: 'phoneControl_httpSetManualPhoneNumber',
  phoneControl_listCommands: 'phoneControl_httpListCommands',
  phoneControl_getScreen: 'phoneControl_httpGetScreen',
  phoneControl_getIceServers: 'phoneControl_httpGetIceServers',
  phoneControl_sendCommand: 'phoneControl_httpSendCommand',
  payter_sendCommand: 'payter_httpSendCommand',
  payter_saveUiConfig: 'payter_httpSaveUiConfig',
};

function shouldUseLocalFunctionProxy() {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return false;
  }

  return ['localhost', '127.0.0.1'].includes(window.location.hostname);
}

function getCallableUrl(functionName) {
  const resolvedName = HTTP_FUNCTION_NAME_MAP[functionName] || functionName;

  if (shouldUseLocalFunctionProxy()) {
    return `/__functions/${resolvedName}`;
  }

  const projectId = app?.options?.projectId;

  if (!projectId) {
    throw new Error('Missing Firebase project ID.');
  }

  return `https://${FUNCTIONS_REGION}-${projectId}.cloudfunctions.net/${resolvedName}`;
}

function getErrorMessage(payload, fallbackMessage) {
  if (!payload?.error) {
    return fallbackMessage;
  }

  return payload.error.message || payload.error.status || fallbackMessage;
}

export async function callFunctionWithAuth(functionName, data = {}, options = {}) {
  if (!auth.currentUser) {
    throw new Error('Not signed in');
  }

  const {
    timeoutMs = 0,
    timeoutMessage = '',
    abortController = null,
    abortMessage = '',
    forceRefreshToken = true,
  } = options;

  const url = getCallableUrl(functionName);

  const controller = abortController || (typeof AbortController !== 'undefined' ? new AbortController() : null);
  let didTimeout = false;
  let timeoutId = null;
  if (controller && Number(timeoutMs) > 0) {
    timeoutId = globalThis.setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, Number(timeoutMs));
  }

  let idToken = '';
  try {
    idToken = await auth.currentUser.getIdToken(forceRefreshToken);
  } catch (error) {
    if (timeoutId) {
      globalThis.clearTimeout(timeoutId);
    }
    throw error;
  }
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        data: {
          ...data,
          __authToken: idToken,
        },
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (error) {
    if (timeoutId) {
      globalThis.clearTimeout(timeoutId);
    }

    if (didTimeout) {
      throw new Error(timeoutMessage || `${functionName} timed out.`);
    }

    if (controller?.signal?.aborted) {
      throw new Error(abortMessage || 'Request canceled.');
    }

    throw error;
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (timeoutId) {
    globalThis.clearTimeout(timeoutId);
  }

  if (!response.ok || payload?.error) {
    const message = getErrorMessage(payload, `Request failed (${response.status})`);
    const error = new Error(message);
    error.status = response.status;
    error.functionName = functionName;
    error.url = url;
    error.payload = payload;
    throw error;
  }

  return payload?.result ?? payload?.data ?? payload ?? {};
}

export async function callFunctionPublic(functionName, data = {}) {
  const response = await fetch(getCallableUrl(functionName), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ data }),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.error) {
    const message = getErrorMessage(payload, `Request failed (${response.status})`);
    const error = new Error(message);
    error.status = response.status;
    error.functionName = functionName;
    error.url = getCallableUrl(functionName);
    error.payload = payload;
    throw error;
  }

  return payload?.result ?? payload?.data ?? payload ?? {};
}
