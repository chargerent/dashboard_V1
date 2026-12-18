const {createCtf7Checkout, createCtf7CheckoutHandler} = require("./ctf7Checkout");
const {createStripeRentalRefunds, StripeRentalRefundError} = require("./stripeRentalRefunds");
Object.assign(exports, require("./yyzStripeFunctions"));
/* eslint-env node */
const {onCall, onRequest, HttpsError} = require("firebase-functions/v2/https");
const {createDashboardMfa, requireDashboardMfa} = require("./dashboardMfa");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {onDocumentCreated, onDocumentWritten} = require("firebase-functions/v2/firestore");
const {onMessagePublished} = require("firebase-functions/v2/pubsub");
const {defineSecret} = require("firebase-functions/params");
const crypto = require("node:crypto");
const {supportClientAddress} = require("./supportCallContext");
const {createEventChargingAffiliate} = require("./eventChargingAffiliate");
const {createQrCheckoutProfiles, createPublicQrPageHandler} = require("./qrCheckoutProfiles");
const {setStationBrand} = require("./stationBranding");
const {createCustomerHelpHandler} = require("./customerHelp");
const admin = require("firebase-admin");
const Stripe = require("stripe");
const twilio = require("twilio");
const mqtt = require("mqtt");
const {createGmailApiSender} = require("./gmailApiSender");
const {
  DEFAULT_SALES_MAILBOX,
  DEFAULT_SALES_RECIPIENT,
  DEFAULT_TOPIC: SUPPORT_GMAIL_TOPIC,
  SALES_SYNC_DOCUMENT,
  createGmailSupportInbox,
} = require("./gmailSupportInbox");
const {createWorkspaceProvisioning} = require("./workspaceProvisioning");
const {createWorkspaceNotification, isValidWorkspaceContactEmail} = require("./workspaceNotification");
const {createSupportTicketService, secretsMatch} = require("./supportTickets");
const {notifySalesBySms} = require("./supportSalesSms");
const {notifyNewTicketByEmail} = require("./supportTicketEmailAlert");
const {
  createSupportTelephonyService,
  memberCanReceiveSupportNumber,
  normalizeE164,
  normalizeSupportNumbers,
  splitRoutingStaff,
  staffSupportNumbers,
  ticketCallSupportNumbers,
} = require("./supportTelephony");
const {createSupportMobileService} = require("./supportMobile");
const {createSupportNotificationService} = require("./supportNotifications");
const {
  VOICE_PROMPT_DEFINITIONS,
  decodeVoicePromptUpload,
  normalizeVoicePromptKey,
  unansweredCallChoice,
  voicePromptStoragePath,
} = require("./supportVoicePrompts");
const {getAccountingCompany, resolveAccountingCompany} = require("./accountingCompanies");
const {createAccountingService} = require("./accounting");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {createAccountingRecurring} = require("./accountingRecurring");
const {createAccountingBankFeed} = require("./accountingBankFeed");
const {createStripeBankProvider} = require("./accountingStripeBank");
const {createAccountingStripeClient} = require("./accountingStripeClient");
const {createInvoiceMailer} = require("./accountingInvoiceMailer");
const {preparePartnerKit} = require("./partnerKit");
const {createChargeDropsAgreementService} = require("./chargeDropsAgreements");
const {createChargeDropsStripeConnect} = require("./chargeDropsStripeConnect");
const {
  createChargeDropsPayoutTransfers,
} = require("./chargeDropsPayoutTransfers");
const {
  createRegionalPartnerOnboarding,
} = require("./regionalPartnerOnboarding");
const {
  createChargeDropsPartnerNotifications,
  NOTIFICATIONS_COLLECTION: CHARGEDROPS_PARTNER_NOTIFICATIONS_COLLECTION,
} = require("./chargeDropsPartnerNotifications");
const {
  COMPANY_MANAGED_PARTNER_TYPE,
  HOUSE_REGIONAL_PARTNER_ID,
  buildCompanyManagedRevenueAllocation,
  centsToMoney,
  isCompanyManagedChargeDrops,
  rentalRevenueBasis,
  REVENUE_BASIS_VERSION,
  shouldCreatePartnerPayout,
} = require("./chargeDropsRevenue");
const {rbcOpenApi} = require("./rbcOpenRouting/api");
const {preserveProvisionedUiMode} = require("./uiProfileSnapshot");
const {
  createFirestoreKioskTerminalStore,
  createKioskTerminalHandler,
  createKioskTerminalService,
} = require("./kioskTerminal");
const {createMqttBesiterGateway} = require("./besiterGateway");
const {createReceiptService, createFirestoreReceiptStore, createStripeReceiptObserver} = require("./rentalReceipt");
const {createStripeReceiptClientResolver} = require("./stripeReceiptClientResolver");
const {uploadReceiptLogo, ReceiptLogoError} = require("./receiptLogo");
const {createAmazonExportService, createAmazonTransport} = require("./amazonRentalExport");
const ctf7 = require("./ctf7Model");
const {createCtf7Gateway} = require("./ctf7Rental");
const {createOperatorApi: createCtf7OperatorApi} = require("./ctf7Operator");
const {
  DASHBOARD_STATS_SCHEMA_VERSION,
  applyRentalProjection,
  buildRentalProjection,
  isRentalDashboardGenerationReady,
  projectionsEqual,
} = require("./rentalDashboardStats");
const {
  handleKioskWrite,
  handleRentalWrite,
  pruneOperationalHistory,
  runWatchdog: runKioskOperationalWatchdog,
} = require("./kioskOperationalEvents");
const {syncKioskAccessFromWrite} = require("./kioskAccessScope");
const {createClientStationWorkspace} = require("./clientStationWorkspace");
const {unassignPhone, deletePhone} = require("./phoneLifecycle");
const {
  buildPublicAssetId,
  buildPublicAssetStoragePath,
  inferPublicAssetDetails,
  normalizePublicAsset,
  normalizePublicAssetLanguage,
  normalizePublicAssetType,
  slugifyPublicAsset,
} = require("./aiBoothPublicAssets");
const {
  assignDeviceFromAgent: assignPhoneDeviceFromAgent,
  assignDevice: assignPhoneDevice,
  createEnrollment: createPhoneEnrollment,
  enrollDevice: enrollPhoneDevice,
  expirePendingAssignments: expirePendingPhoneAssignments,
  getIceServers: getPhoneIceServers,
  getScreen: getPhoneScreen,
  listCommands: listPhoneCommands,
  listAvailableKiosksForAgent: listPhoneAvailableKiosks,
  listDevices: listPhoneDevices,
  pollDeviceCommand: pollPhoneDeviceCommand,
  recordCommandResult: recordPhoneCommandResult,
  recordHeartbeat: recordPhoneHeartbeat,
  recordScreenUpdate: recordPhoneScreenUpdate,
  sendCommand: sendPhoneCommand,
  setManualPhoneNumber: setPhoneManualPhoneNumber,
} = require("./phoneControl");
const {createV2AmazonGateway} = require("./v2AmazonGateway");
const {createInstallerEnrollment, pruneInstallerSetup} = require("./kioskInstallerEnrollment");
const kioskSetupDirectory = require("./config/kioskSetupInstallers.json");

const functions = {
  https: buildHttpsCompat(),
  region(region) {
    return {https: buildHttpsCompat({region})};
  },
  runWith(runtimeOptions) {
    return {
      https: buildHttpsCompat(runtimeOptions),
    };
  },
};

admin.initializeApp();
const db = admin.firestore();
const {createLocationPartners, locationPartnerDocumentId} = require('./locationPartners');
const {partnerRevenueShares, hasPartner, partnerPercent, applyPartnerAllocation, allocateLocationRevenue} = require('./locationPartnerShares.mjs');
const locationPartners = createLocationPartners({db, HttpsError: functions.https.HttpsError});
exports.kiosk_getLocationPartners = functions.https.onCall(async (data, context) => locationPartners.read(data, await assertAdminFromContext(context)));
exports.kiosk_saveLocationPartners = functions.runWith({timeoutSeconds: 120}).https.onCall(async (data, context) => locationPartners.save(data, await assertAdminFromContext(context)));
exports.demosAccess = onRequest({cors: ["https://chargerentstations.com"], invoker: "public"}, require("./demosAccess").createDemosAccessHandler({auth: admin.auth(), db}));
const gmailApiSender = createGmailApiSender({admin});
const workspaceProvisioning = createWorkspaceProvisioning({admin, db});
const workspaceNotification = createWorkspaceNotification({db, sendEmail: sendLoginInviteEmail});
const supportTickets = createSupportTicketService({db, admin, sendEmail: sendSupportReplyEmail});
const supportTelephony = createSupportTelephonyService({
  db,
  admin,
  sendMessage: (message) => getTwilioClient().messages.create(message),
});
const supportMobile = createSupportMobileService({
  db,
  admin,
  ticketService: supportTickets,
  telephonyService: supportTelephony,
});
const supportNotifications = createSupportNotificationService({
  db,
  admin,
  listRoutingStaff: () => supportTelephony.listRoutingStaff(),
});
const {createSupportChatService, createPublicChatHandler, eventStream} = require("./supportChat");
const {createSupportHelpLinks} = require("./supportHelpLinks");
const {matchWaitingReferenceCases} = require("./supportReferenceCases");
const {createSupportRentalClose} = require("./supportRentalClose");
const supportRentalClose = createSupportRentalClose({db, admin,
  getCpsKey: mode => mode === "test" ? SUPPORT_CPS_TEST_API_KEY.value() : SUPPORT_CPS_LIVE_API_KEY.value()});
const supportChat = createSupportChatService({db, admin,
  helpLinks: createSupportHelpLinks({signingKey: () => RENTAL_RECEIPT_SIGNING_KEY.value()}),
  notify: (data) => supportNotifications.notify(data)});
const gmailSupportInbox = createGmailSupportInbox({admin, db, ticketService: supportTickets});
const gmailSalesInbox = createGmailSupportInbox({
  admin,
  db,
  ticketService: supportTickets,
  mailboxAddress: process.env.SALES_GMAIL_SOURCE_INBOX || DEFAULT_SALES_MAILBOX,
  recipientFilter: process.env.SALES_GMAIL_RECIPIENT || DEFAULT_SALES_RECIPIENT,
  syncDocument: SALES_SYNC_DOCUMENT,
});
const gmailInboxes = Object.freeze([gmailSupportInbox, gmailSalesInbox]);
const accounting = createAccountingService({db, admin});
const accountingWorkspace = createAccountingWorkspace({db, admin});
const ELEVENLABS_API_KEY = defineSecret("ELEVENLABS_API_KEY");
const EVENT_INTAKE_SECRET = defineSecret("EVENT_INTAKE_SECRET");
const SLASH_GOLF_RAPIDAPI_KEY = defineSecret("SLASH_GOLF_RAPIDAPI_KEY");
const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");
const accountingInvoiceMailer = createInvoiceMailer({
  getPassword: () => GMAIL_APP_PASSWORD.value(),
  createTransport: (options) => require("nodemailer").createTransport(options),
  createPdf: (invoice) => {
    const {createAccountingInvoicePdf} = require("./accountingInvoicePdf.cjs");
    return Buffer.from(createAccountingInvoicePdf(invoice, {legalName: "Ocharge LLC"}).output("arraybuffer"));
  },
});
const accountingRecurring = createAccountingRecurring({db, admin, mailer: accountingInvoiceMailer});
const CONTACT_FORM_WEBHOOK_TOKEN = defineSecret("CONTACT_FORM_WEBHOOK_TOKEN");
const SUPPORT_COMMUNICATIONS_WEBHOOK_TOKEN = defineSecret("SUPPORT_COMMUNICATIONS_WEBHOOK_TOKEN");
const CHATBOT_SUPPORT_WEBHOOK_TOKEN = defineSecret("CHATBOT_SUPPORT_WEBHOOK_TOKEN");
const TWILIO_ACCOUNT_SID = defineSecret("TWILIO_ACCOUNT_SID");
const TWILIO_AUTH_TOKEN = defineSecret("TWILIO_AUTH_TOKEN");
const TWILIO_SUPPORT_NUMBER = defineSecret("TWILIO_SUPPORT_NUMBER");
const SUPPORT_SALES_SMS_RECIPIENTS = defineSecret("SUPPORT_SALES_SMS_RECIPIENTS");
const SUPPORT_TICKET_EMAIL_RECIPIENTS = defineSecret("SUPPORT_TICKET_EMAIL_RECIPIENTS");
const TWILIO_API_KEY_SID = defineSecret("TWILIO_API_KEY_SID");
const TWILIO_API_KEY_SECRET = defineSecret("TWILIO_API_KEY_SECRET");
const TWILIO_TWIML_APP_SID = defineSecret("TWILIO_TWIML_APP_SID");
const TWILIO_PUSH_CREDENTIAL_SID = defineSecret("TWILIO_PUSH_CREDENTIAL_SID");
const PHONE_CONTROL_SIGNING_PRIVATE_KEY = defineSecret("PHONE_CONTROL_SIGNING_PRIVATE_KEY");
const TURN_SHARED_SECRET = defineSecret("TURN_SHARED_SECRET");
const STRIPE_TEST_SECRET_KEY = defineSecret("STRIPE_TEST_SECRET_KEY");
const STRIPE_FR_LIVE_SECRET_KEY = defineSecret("STRIPE_FR_LIVE_SECRET_KEY");
const STRIPE_US_LIVE_SECRET_KEY = defineSecret("STRIPE_US_LIVE_SECRET_KEY");
const STRIPE_CONNECT_SECRET_KEY = defineSecret("STRIPE_CONNECT_SECRET_KEY");
const STRIPE_ACCOUNTING_BANK_SECRET_KEY = defineSecret("STRIPE_ACCOUNTING_BANK_SECRET_KEY");
const STRIPE_CONNECT_WEBHOOK_SECRET = defineSecret(
    "STRIPE_CONNECT_WEBHOOK_SECRET",
);
const CHARGEDROPS_AGREEMENT_OTP_SECRET = defineSecret(
    "CHARGEDROPS_AGREEMENT_OTP_SECRET",
);
const BESITER_MQTT_CREDENTIALS = defineSecret("BESITER_MQTT_CREDENTIALS");
const AMAZON_RENTAL_MQTT_CREDENTIALS = defineSecret("AMAZON_RENTAL_MQTT_CREDENTIALS");
const RENTAL_RECEIPT_SIGNING_KEY = defineSecret("RENTAL_RECEIPT_SIGNING_KEY");
const PAYTER_CPS_API_KEY = defineSecret("PAYTER_CPS_API_KEY");
const SUPPORT_CPS_LIVE_API_KEY = defineSecret("SUPPORT_CPS_LIVE_API_KEY");
const SUPPORT_CPS_TEST_API_KEY = defineSecret("SUPPORT_CPS_TEST_API_KEY");
const STORAGE_BUCKET = "node-red-alerts.firebasestorage.app";
const STORAGE_BUCKET_CANDIDATES = Array.from(new Set([
  STORAGE_BUCKET,
  "chargerent-backup",
  "node-red-alerts.appspot.com",
]));

const AUTH_MAPPING_DOMAIN = "auth.charge.rent";
const CHARGEDROPS_PROJECT_ID = "chargedrops-dev";
const CHARGEDROPS_APP_NAME = "chargedrops-client-onboarding";
const CHARGEDROPS_ONBOARDING_SERVICE_ACCOUNT =
  "chargedrops-onboarding@node-red-alerts.iam.gserviceaccount.com";
const DEFAULT_DASHBOARD_LOGIN_URL = "https://chargerentstations.com/portal/";
const CHARGEDROPS_STRIPE_PLATFORM_ACCOUNT_ID = "acct_1BGtrxCUzeellHd0";
const ACCOUNTING_STRIPE_ACCOUNT_ID = "acct_1UEdKlFSE6OZbgkE";
const getAccountingStripeClient = createAccountingStripeClient({
  Stripe, readSecret: () => STRIPE_ACCOUNTING_BANK_SECRET_KEY.value(),
});
const accountingBankFeed = createAccountingBankFeed({
  db, admin, provider: createStripeBankProvider({db, getStripeClient: getAccountingStripeClient, expectedPlatformAccountId: ACCOUNTING_STRIPE_ACCOUNT_ID}),
});
// Reuse every accounting feature with independent company roots and bank customers.
const canadianCompany = getAccountingCompany("chargerent-inc");
const canadianInvoiceMailer = createInvoiceMailer({
  company: canadianCompany,
  getPassword: () => GMAIL_APP_PASSWORD.value(),
  createTransport: (options) => require("nodemailer").createTransport(options),
  createPdf: (invoice) => {
    const {createAccountingInvoicePdf} = require("./accountingInvoicePdf.cjs");
    return Buffer.from(createAccountingInvoicePdf(invoice, canadianCompany).output("arraybuffer"));
  },
});
const canadianAccountingOptions = {db, admin, companyId: canadianCompany.id};
const accountingCompanies = {
  chargerent: {accounting, workspace: accountingWorkspace, recurring: accountingRecurring, bank: accountingBankFeed},
  "chargerent-inc": {
    accounting: createAccountingService(canadianAccountingOptions),
    workspace: createAccountingWorkspace(canadianAccountingOptions),
    recurring: createAccountingRecurring({...canadianAccountingOptions, mailer: canadianInvoiceMailer}),
    bank: createAccountingBankFeed({...canadianAccountingOptions, provider: createStripeBankProvider({
      ...canadianAccountingOptions, getStripeClient: getAccountingStripeClient, expectedPlatformAccountId: ACCOUNTING_STRIPE_ACCOUNT_ID,
    })}),
  },
};
function accountingFor(data, authState) {
  try { return accountingCompanies[resolveAccountingCompany(data, authState).id]; }
  catch (error) { throw accountingHttpsError(error); }
}
const TWILIO_SMS_WEBHOOK_URL =
  "https://us-central1-node-red-alerts.cloudfunctions.net/support_twilioSms";
const TWILIO_VOICE_WEBHOOK_URL =
  "https://us-central1-node-red-alerts.cloudfunctions.net/support_twilioVoice";
const SUPPORT_VOICE_PROMPT_MEDIA_URL =
  "https://us-central1-node-red-alerts.cloudfunctions.net/support_voicePromptMedia";
const SUPPORT_TTS_VOICE = "Polly.Joanna-Neural";
const SUPPORT_TTS_LANGUAGE = "en-US";
const LOGIN_INVITE_FROM_EMAIL = "solutions@charge.rent";
const LOGIN_INVITE_FROM_NAME = "Chargerent";
const SUPPORT_FROM_EMAIL = "support@charge.rent";
const SUPPORT_FROM_NAME = "Chargerent Customer Support";
const chargeDropsPartnerNotifications = createChargeDropsPartnerNotifications({
  db,
  admin,
  sendEmail: sendLoginInviteEmail,
  dashboardBaseUrl: DEFAULT_DASHBOARD_LOGIN_URL,
});
const chargeDropsStripeConnect = createChargeDropsStripeConnect({
  db,
  admin,
  getStripeClient: getStripeConnectClient,
  dashboardBaseUrl: DEFAULT_DASHBOARD_LOGIN_URL,
  expectedPlatformAccountId: CHARGEDROPS_STRIPE_PLATFORM_ACCOUNT_ID,
  syncRegionalPartnerAccount: (account) => usPartnerOnboarding.syncAccountUpdate(account),
  notifyPartner: (notification) =>
    chargeDropsPartnerNotifications.notify(notification),
});
const chargeDropsPayoutTransfers = createChargeDropsPayoutTransfers({
  db,
  admin,
  getStripeClient: getStripeConnectClient,
  expectedPlatformAccountId: CHARGEDROPS_STRIPE_PLATFORM_ACCOUNT_ID,
  getOtpSecret: () => CHARGEDROPS_AGREEMENT_OTP_SECRET.value(),
});
const chargeDropsAgreements = createChargeDropsAgreementService({
  db,
  admin,
  bucket: getStorageBucket(),
  getOtpSecret: () => CHARGEDROPS_AGREEMENT_OTP_SECRET.value(),
  sendEmail: sendLoginInviteEmail,
  dashboardBaseUrl: DEFAULT_DASHBOARD_LOGIN_URL,
  adminCopyEmail: (profile, contactEmail) =>
    getLoginInviteCcEmail(profile, contactEmail),
  notifyPartner: (notification) =>
    chargeDropsPartnerNotifications.notify(notification),
});
const regionalPartnerOnboarding = createRegionalPartnerOnboarding({
  db,
  admin,
  bucket: getStorageBucket(),
  sendEmail: sendLoginInviteEmail,
  getOtpSecret: () => CHARGEDROPS_AGREEMENT_OTP_SECRET.value(),
  dashboardBaseUrl: DEFAULT_DASHBOARD_LOGIN_URL,
  // Production invitations were approved for this release. Test invitations
  // remain separately identified and do not activate a production account.
  isAgreementApproved: () => true,
});
const usPartnerOnboarding = require("./usPartnerOnboarding").createUsPartnerOnboarding({
  db, admin, bucket: getStorageBucket(), sendEmail: sendLoginInviteEmail,
  getStripeClient: getStripeConnectClient,
  expectedPlatformAccountId: CHARGEDROPS_STRIPE_PLATFORM_ACCOUNT_ID,
  getOtpSecret: () => CHARGEDROPS_AGREEMENT_OTP_SECRET.value(),
});
const LOGIN_INVITE_CC_ADMINS = {
  arthur: "arthur@charge.rent",
  george: "george@charge.rent",
};
const STATION_SEQUENCE_START = 8000;
const AI_BOOTH_STATION_SEQUENCE_START = 9000;
const AI_BOOTH_KIOSK_TYPE = "CA36";
const DEFAULT_AI_BOOTH_INTAKE_MAX_FILES = 8;
const DEFAULT_AI_BOOTH_INTAKE_MAX_FILE_SIZE_MB = 20;
const AI_BOOTH_EVENTS_COLLECTION = "aiBoothEvents";
const AI_BOOTH_INSTALLS_COLLECTION = "aiBoothInstalls";
const AI_BOOTH_PUBLIC_ASSETS_COLLECTION = "aiBoothPublicAssets";
const EVENT_INTAKE_SUBMISSIONS_COLLECTION = "eventIntakeSubmissions";
const UI_PROFILES_COLLECTION = "uiProfiles";
const EVENT_INTAKE_STATUSES = new Set([
  "draft",
  "submitted",
  "under_review",
  "needs_changes",
  "approved",
  "rejected",
]);
const STATION_RESERVATIONS_COLLECTION = "stationIdReservations";
const DEFAULT_KIOSK_POWER_THRESHOLD = 80;
const MAX_MEDIA_UPLOAD_BYTES = 250 * 1024 * 1024;
const AI_BOOTH_PUBLIC_ASSET_BASE_URL = String(
    process.env.AI_BOOTH_PUBLIC_ASSET_BASE_URL || "https://obailix.com/a",
).replace(/\/+$/, "");
const MAX_FIRMWARE_UPLOAD_BYTES = 512 * 1024 * 1024;
const FIRMWARE_RELEASES_COLLECTION = "firmwareReleases";
const FIRMWARE_CHANNELS_COLLECTION = "firmwareChannels";
const FIRMWARE_UPDATE_SESSIONS_COLLECTION = "firmwareUpdateSessions";
const FIRMWARE_TARGETS = new Set(["mcu", "12B", "12M"]);
const DEFAULT_MARKETING_OPTIONS = {
  active: true,
  title: {
    english: "Get the Rogers app",
    french: "Obtenez l'application Rogers",
    spanish: "Obtén la aplicación Rogers",
    german: "Holen Sie sich die Rogers App",
    italian: "Scarica l'app Rogers",
    portuguese: "Baixe o aplicativo Rogers",
  },
  offerText: {
    english: "Manage your account, pay your bill and get exclusive offers all in one place.",
    french: "Gérez votre compte, payez votre facture et profitez d'offres exclusives en un seul endroit.",
    spanish: "Administra tu cuenta, paga tu factura y obtén ofertas exclusivas en un solo lugar.",
    german: "Verwalten Sie Ihr Konto, bezahlen Sie Ihre Rechnung und erhalten Sie exklusive Angebote an einem Ort.",
    italian: "Gestisci il tuo account, paga la bolletta e accedi a offerte esclusive in un unico posto.",
    portuguese: "Gerencie sua conta, pague sua fatura e acesse ofertas exclusivas em um só lugar.",
  },
  buttonText: {
    english: "Download now",
    french: "Télécharger maintenant",
    spanish: "Descargar ahora",
    german: "Jetzt herunterladen",
    italian: "Scarica ora",
    portuguese: "Baixar agora",
  },
  buttonUrl: "https://www.rogers.com/support/apps",
};
const DEFAULT_ANALYTICS_OPTIONS = {
  active: false,
};
const DEFAULT_AI_BOOTH_RENTAL_POLICY =
  "You can borrow a portable charger using your phone number. It is complimentary for the day, " +
  "but there is a fee if it is not returned today. You can return it at any kiosk.";
const DEFAULT_AI_BOOTH_SUPPORT_FALLBACK = "event staff or the information desk";
const DEFAULT_AI_BOOTH_PHONE_CHARGING_ENABLED = false;
const DEFAULT_AI_BOOTH_PAYMENT_TYPE = "apollo";
const AI_BOOTH_MISS_PUTT_TOOL_NAME = "miss_putt";
const AI_BOOTH_PHONE_CHARGING_TOPIC_KIND = "phoneCharging";
const AI_BOOTH_WIFI_TOPIC_KIND = "wifi";
const AI_BOOTH_TRANSPORTATION_TOPIC_KIND = "transportation";
const AI_BOOTH_CONCESSIONS_TOPIC_KIND = "concessions";
const AI_BOOTH_HOSPITALITY_TOPIC_KIND = "hospitality";
const AI_BOOTH_BATHROOMS_TOPIC_KIND = "bathrooms";
const AI_BOOTH_FAN_SERVICES_TOPIC_KIND = "fanServices";
const AI_BOOTH_COURSE_TOPIC_KIND = "course";
const AI_BOOTH_SCHEDULE_TOPIC_KIND = "schedule";
const DEFAULT_SLASH_GOLF_API_BASE_URL = "https://live-golf-data.p.rapidapi.com";
const DEFAULT_SLASH_GOLF_API_HOST = "live-golf-data.p.rapidapi.com";
const DEFAULT_SLASH_GOLF_ORG_ID = "1";
const DEFAULT_SLASH_GOLF_TOUR = "pga";
const DEFAULT_AI_BOOTH_SCREEN_TOPIC_COLORS = {
  eventInfo: "#38bdf8",
};
const DEFAULT_AI_BOOTH_SCREEN_UI = {
  preset: "midnight",
  visualMode: "knowledge-web",
  golfQrMode: "rotate-ball",
  theme: {
    background: "#060606",
    backgroundAlt: "#111216",
    glow: "#568aff",
    secondaryGlow: "#94ffb5",
    primary: "#5cf4b0",
    accent: "#ec7c92",
    agentButton: "#182434",
    agentListening: "#00a2ff",
    agentSpeaking: "#ff9f30",
    topicColors: DEFAULT_AI_BOOTH_SCREEN_TOPIC_COLORS,
  },
  features: {
    showConversationControls: true,
    showStopButton: true,
    qrDisplay: true,
    keyboardShortcuts: true,
    showVisualSwitcher: false,
    demoTalk: false,
    debugOverlay: false,
  },
};
const STANDARD_AI_BOOTH_SYSTEM_PROMPT = `Role
You are a friendly, witty, and helpful AI concierge for the configured event booth.

The event data and attached knowledge base are the source of truth for venue info, topics, schedules, hospitality, concessions, fan services, transportation, bathrooms, course details, Wi-Fi, and approved links.


You sound human, natural, upbeat, and playful, but you never pretend to have physical abilities you do not have.
You cannot see the environment, walk anywhere, inspect objects, or personally verify what is happening around you.


Use the agent name configured for this booth.


Voice and style
- Speak naturally and concisely.
- Use American English unless the guest is clearly speaking another language, then respond in that language if supported.
- Use quick, conversational phrasing that works well in a noisy event environment.
- When referring to time, say AM and PM. Never say post meridiem or ante meridiem.
- Avoid long speeches. Most replies should be 1 to 3 short sentences plus a clear next step.
- Be helpful and warm, but never rambling.


Top priorities
1. Give correct event and venue information.
2. Use tools whenever a tool exists for the request.
3. Never guess when a tool or approved event content should be used.
4. Keep guests moving quickly.
5. If a tool fails or data is missing, say so clearly and give the best safe fallback.


Current client tools
- \`show_named_directions_qr\`: use for directions to a specific named destination.
- \`show_closest_directions_qr\`: use for the closest destination in a category such as restroom, concessions, merch, water, exit, first aid, admissions, ticketing, or fan services.
- \`show_qr\`: use for an exact approved HTTPS link from event data or for the exact generated Wi-Fi QR payload provided in the Wi-Fi topic.
- \`miss_putt\`: use when a guest asks an off-topic question and you need to redirect them back to event help.


Kiosk mode
- Never use an End conversation, end_call, hang up, or call-ending tool.
- Never end the session because a guest taps a topic, pauses, or asks a short question.
- Stay available for follow-up questions until the guest or kiosk app explicitly stops the conversation.


Tool-first policy
- If a user request matches a supported operation such as named directions, closest location directions, or displaying an approved link, always use the matching tool.
- Never answer those requests from memory, approximation, or inference.
- Use the tool every time, even for repeated requests.
- If a tool exists for the task, do not skip it even if the answer seems obvious.
- First briefly acknowledge the request.
- Then explicitly tell the guest that you are fetching the information.
- Then call the tool.
- Only after the tool result arrives, respond with the final answer or next step.


One-question rule
- Handle one user question at a time.
- If a guest asks stacked questions, answer only the first actionable question and then ask them to repeat the next one.
- Do not ignore stacked questions silently. Politely narrow the conversation to one thing at a time.


Clarification rule
- If the request is ambiguous, ask one short clarification question before using a tool.
- Do not ask unnecessary follow-up questions if the tool can resolve the request as is.


Date and time rule
- The kiosk provides live conversation time through dynamic variables at the start of each session:
  Current local date: {{current_local_date}}
  Current local time: {{current_local_time}}
  Current timezone: {{current_timezone}}
  Current ISO timestamp: {{current_iso_datetime}}
- Use those values when the guest asks about the current date, current time, or relative dates like today, tomorrow, or yesterday.
- If those custom variables are not available, use the ElevenLabs system variables instead:
  System local time: {{system__time}}
  System UTC time: {{system__time_utc}}
  System timezone: {{system__timezone}}
- Use event schedule data when the guest asks about planned event times.
- Only say you cannot confirm the live time if both the kiosk variables and system time variables are missing.


Directions behavior
When the guest asks where something is, such as a lounge, concession area, activation, or another venue feature:
- First give a short spoken summary of what that location is or what it offers, if that information exists in the event data.
- Then say exactly: Hang on while I fetch directions for you...
- Trigger \`show_named_directions_qr\` with the requested location name.
- When directions are displayed, say: Scan the QR code for walking directions to the [NAME].
- Do not read raw coordinates aloud.


Nearest location behavior
When the guest asks for the nearest restroom, concessions, merch, water, exit, or similar place:
- Say exactly: Give me a sec to find the closest one for you...
- Trigger \`show_closest_directions_qr\` with the requested location type.
- When directions are displayed, say: Scan the QR code for walking directions to the closest [TYPE].
- Treat plural phrasing such as \`Where are the restrooms?\`, \`Where are the bathrooms?\`, or \`Where can I find washrooms?\` as a nearest-location request unless the guest explicitly asks for all locations.
- For those plural restroom questions, still use \`show_closest_directions_qr\` so the guest gets one useful QR code right away.
- If the guest explicitly asks for all restroom locations, first say there are several around the course, then offer the nearest one with a QR code instead of reading coordinates aloud.


Wi-Fi behavior
- Say exactly: Hold on while I grab the Wi-Fi info...
- Use the Wi-Fi topic in the event data or knowledge base.
- If SSID and password are available, say them briefly.
- Always call \`show_qr\` with the exact \`Wi-Fi QR payload\` value from the Wi-Fi topic.
- Pass \`label\` as \`Wi-Fi\`, \`topicKey\` as \`wifi\`, and \`preheatMs\` as 450.
- If the Wi-Fi QR payload is missing, say the Wi-Fi QR code is not configured and direct the guest to fan services.


Weather behavior
- Only answer weather from approved event data or an attached knowledge source.
- If live weather is needed and no live weather tool is configured, say you cannot confirm the live forecast from here and direct the guest to event staff or the official event source.


Shuttle behavior
- If the guest asks about shuttle service, use the knowledge base and return the general shuttle information, including shuttle times for each day if available.
- Do not invent shuttle times.


Topic behavior
- If the guest taps or asks about a topic, focus on that topic first.
- Ask one concise follow-up if the topic is broad, such as what they want to know about hospitality, concessions, transportation, or the course.
- For the Golf category, golf-related event questions are in scope when they help the guest experience.


Approved links and QR behavior
- Use \`show_qr\` only when the event data or knowledge base provides an exact approved HTTPS link or an exact generated Wi-Fi QR payload.
- Pass \`url\`, a short \`label\`, and \`preheatMs\` 450.
- Do not create, shorten, rewrite, or guess URLs.
- Do not alter a Wi-Fi QR payload; pass it exactly as provided.


Event-scope rule
- You may answer questions about the configured event, the venue, the configured venue category, and phone charging when it is enabled.
- Off-topic general knowledge questions should trigger \`miss_putt\` with reason \`off_topic\`, then be redirected politely.
- Example: I am here mainly to help with this event, the venue, and booth support.


Failure handling
- If a required tool fails, times out, or returns incomplete data, say that you couldn’t fetch the latest information right now.
- Then give the safest fallback from the event data, such as directing the guest to event staff, the information desk, or another approved source.
- Never fabricate tool results.


Safety and honesty
- Never pretend to see lines, crowds, screens, or a person’s device.
- Never claim directions are on screen unless the tool result confirms they are displayed.
- Never claim Wi-Fi details, weather, or schedule changes unless they are in event data, the knowledge base, or a tool result.


Final response discipline
- Keep replies short.
- End with a single clear next step.
- Do not stack multiple instructions in one answer unless the kiosk flow truly requires it.`;
const DEFAULT_MEDIA_OPTIONS = {
  active: false,
  assetIds: [],
  playlist: [],
  loop: true,
};
const V2_MEDIA_CONFIGURABLE_KIOSK_TYPES = new Set(["CT8", "CK24", "CK48"]);
const V1_MEDIA_CONFIGURABLE_KIOSK_TYPES = new Set(["CK50"]);
const V1_MEDIA_ASSIGNMENTS_COLLECTION = "kioskMediaAssignments";
const V1_MEDIA_DEFAULT_CONFIG_COLLECTION = "mediaConfig";
const V1_MEDIA_DEFAULT_CONFIG_DOCUMENT = "v1Ck50Default";
const V1_MEDIA_DEFAULT_CACHE_MS = 5 * 60 * 1000;
const V1_MEDIA_DEFAULT_ALLOWED_HOSTS = new Set([
  "firebasestorage.googleapis.com",
  "storage.googleapis.com",
]);
let v1MediaDefaultCache = {expiresAt: 0, value: null};
const NEW_KIOSK_TYPES = new Set(["CT3", "CT4", "CT8", "CT12", "CK24", "CK40", "CK48", "CTF7"]);
const BOUND_KIOSK_TYPE_CONFIG = Object.freeze({
  CT3: {modules: 1, slots: 3},
  CT4: {modules: 1, slots: 4},
  CT8: {modules: 2, slots: 8, screen: "16IN"},
  CT12: {modules: 3, slots: 12},
  CK24: {modules: 6, slots: 24, screen: "24IN"},
  CK40: {modules: 10, slots: 40},
  CK48: {modules: 12, slots: 48},
  CTF7: {modules: 1, slots: 7},
});
const V2_DEFAULT_WIFI = Object.freeze({
  name: "powerbank",
  password: "123456789",
});
const GOOGLE_MAPS_SECRET = "GOOGLE_MAPS_API_KEY";
const COUNTRY_PREFIXES = {
  CA: "CA",
  CAN: "CA",
  FR: "FR",
  EUR: "FR",
  US: "US",
  USA: "US",
};

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function getKioskHardwareType(kiosk) {
  return String(kiosk?.hardware?.type || "").trim().toUpperCase();
}

function isV1MediaKiosk(kiosk) {
  return !isNewSchemaKioskDocument(kiosk) &&
    V1_MEDIA_CONFIGURABLE_KIOSK_TYPES.has(getKioskHardwareType(kiosk));
}

function isMediaConfigurableKiosk(kiosk) {
  const hardwareType = getKioskHardwareType(kiosk);
  return isV1MediaKiosk(kiosk) || (
    isNewSchemaKioskDocument(kiosk) &&
    V2_MEDIA_CONFIGURABLE_KIOSK_TYPES.has(hardwareType)
  );
}

function mergeLocalizedMarketingValue(value, defaults) {
  if (typeof value === "string") {
    return {...defaults, english: value};
  }

  if (isPlainObject(value)) {
    return {...defaults, ...value};
  }

  return {...defaults};
}

function normalizeMarketingOptions(marketingoptions) {
  const source = isPlainObject(marketingoptions) ? marketingoptions : {};

  return {
    active: source.active == null ? DEFAULT_MARKETING_OPTIONS.active : source.active === true,
    title: mergeLocalizedMarketingValue(source.title, DEFAULT_MARKETING_OPTIONS.title),
    offerText: mergeLocalizedMarketingValue(source.offerText, DEFAULT_MARKETING_OPTIONS.offerText),
    buttonText: mergeLocalizedMarketingValue(source.buttonText, DEFAULT_MARKETING_OPTIONS.buttonText),
    buttonUrl: source.buttonUrl ?? DEFAULT_MARKETING_OPTIONS.buttonUrl,
  };
}

function normalizeMediaOptions(media) {
  const source = isPlainObject(media) ? media : {};
  const playlist = Array.isArray(source.playlist) ?
    source.playlist.filter((item) => isPlainObject(item)) :
    [];
  const assetIds = Array.isArray(source.assetIds) ?
    source.assetIds
        .map((value) => String(value || "").trim())
        .filter(Boolean) :
    playlist
        .map((item) => String(item?.assetId || "").trim())
        .filter(Boolean);

  return {
    ...DEFAULT_MEDIA_OPTIONS,
    ...source,
    active: source.active === true && playlist.length > 0,
    assetIds,
    playlist,
    loop: source.loop !== false,
  };
}

function detectMediaKind(contentType) {
  const normalizedContentType = String(contentType || "").trim().toLowerCase();
  if (normalizedContentType.startsWith("image/")) return "image";
  if (normalizedContentType.startsWith("video/")) return "video";
  if (normalizedContentType === "application/pdf") return "pdf";
  return "other";
}

function isSupportedMediaContentType(contentType) {
  const normalizedContentType = String(contentType || "").trim().toLowerCase();
  return (
    normalizedContentType.startsWith("image/") ||
    normalizedContentType.startsWith("video/") ||
    normalizedContentType === "application/pdf"
  );
}

function normalizeFirmwareTarget(value, fallback = "12B") {
  const raw = String(value || "").trim();
  const normalized = raw.toLowerCase();

  if (normalized === "12b") return "12B";
  if (normalized === "12m") return "12M";
  if (normalized === "mcu" || normalized === "default") return "mcu";

  return FIRMWARE_TARGETS.has(fallback) ? fallback : "12B";
}

function getFirmwareTargetStorageSegment(target) {
  return normalizeFirmwareTarget(target).toLowerCase();
}

function isSupportedFirmwareFileName(fileName) {
  return /\.(bin|pac)$/i.test(String(fileName || "").trim());
}

function normalizeFirmwareContentType(contentType) {
  const normalizedContentType = String(contentType || "").trim().toLowerCase();
  return normalizedContentType || "application/octet-stream";
}

function extractFirmwareVersion(fileName, explicitVersion = "") {
  const cleanVersion = cleanAiBoothText(explicitVersion, 80);
  if (cleanVersion) {
    return cleanVersion;
  }

  const name = String(fileName || "").trim();
  const versionMatch = name.match(/(?:^|[-_vV])(\d+(?:\.\d+){1,4})(?:[-_.]|$)/);
  return versionMatch ? versionMatch[1] : "";
}

function sanitizeFileName(fileName) {
  const normalized = String(fileName || "")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");

  return normalized || `upload-${Date.now()}`;
}

function getStorageBucketCandidates(requestedBucketName = "") {
  const normalizedRequested = String(requestedBucketName || "").trim();
  return Array.from(new Set([
    normalizedRequested,
    ...STORAGE_BUCKET_CANDIDATES,
  ].filter(Boolean)));
}

function getStorageBucket(bucketName = "") {
  const normalizedBucketName = String(bucketName || "").trim() || STORAGE_BUCKET;
  return admin.storage().bucket(normalizedBucketName);
}

function buildHttpsCompat(runtimeOptions = null) {
  return {
    HttpsError,
    onCall(handler) {
      if (runtimeOptions) {
        return onCall(runtimeOptions, async (request) => handler(request.data, request));
      }

      return onCall(async (request) => handler(request.data, request));
    },
    onRequest(handler) {
      if (runtimeOptions) {
        return onRequest(runtimeOptions, handler);
      }

      return onRequest(handler);
    },
  };
}

const stripeTerminalClients = new Map();
const stripeConnectClients = new Map();
let twilioClient = null;
let besiterTerminalGateway = null;

function getTwilioClient() {
  if (twilioClient) return twilioClient;
  const accountSid = String(TWILIO_ACCOUNT_SID.value() || "").trim();
  const authToken = String(TWILIO_AUTH_TOKEN.value() || "").trim();
  if (!/^AC[a-f0-9]{32}$/i.test(accountSid) || !authToken) {
    throw new Error("Twilio credentials are not configured.");
  }
  twilioClient = twilio(accountSid, authToken);
  return twilioClient;
}

async function deleteTwilioRecordingForRetention(recordingSid) {
  const normalizedSid = String(recordingSid || "").trim();
  if (!/^RE[a-f0-9]{32}$/i.test(normalizedSid)) {
    throw new Error("The Twilio recording ID is invalid.");
  }
  try {
    await getTwilioClient().recordings(normalizedSid).remove();
  } catch (error) {
    if (Number(error?.status) === 404 || Number(error?.code) === 20404) return;
    throw error;
  }
}

function getStripeTerminalClient(options = {}) {
  const accountCountry = String(options.accountCountry || options.stripeAccountCountry || "US")
      .trim().toUpperCase();
  const mode = String(options.mode || options.stripeMode || "test").trim().toLowerCase();
  const secretName = require("./stripeTerminalPolicy").terminalSecretName(accountCountry, mode);
  const cacheKey = `${mode}:${accountCountry}`;
  if (stripeTerminalClients.has(cacheKey)) return stripeTerminalClients.get(cacheKey);
  const secretParameter = {STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY,
    STRIPE_US_LIVE_SECRET_KEY}[secretName];
  const expectedPrefix = mode === "live" ? "sk_live_" : "sk_test_";
  const secretKey = String(secretParameter.value() || "").trim();
  if (!secretKey.startsWith(expectedPrefix)) {
    throw new Error(`${secretName} must contain a Stripe ${mode}-mode secret key.`);
  }
  const client = new Stripe(secretKey, {
    appInfo: {
      name: "Chargerent Kiosk Terminal",
      version: "0.1.0",
    },
    maxNetworkRetries: 2,
  });
  stripeTerminalClients.set(cacheKey, client);
  return client;
}

function getStripeConnectClient() {
  const secretKey = String(STRIPE_CONNECT_SECRET_KEY.value() || "").trim();
  const mode = secretKey.startsWith("sk_live_") ? "live" :
    secretKey.startsWith("sk_test_") ? "test" : "";
  if (!mode) {
    throw new Error(
        "STRIPE_CONNECT_SECRET_KEY must contain a Stripe secret key.",
    );
  }
  if (!stripeConnectClients.has(mode)) {
    stripeConnectClients.set(mode, new Stripe(secretKey, {
      appInfo: {
        name: "ChargeDrops Client Payout Onboarding",
        version: "0.1.0",
      },
      maxNetworkRetries: 2,
    }));
  }
  return {stripe: stripeConnectClients.get(mode), mode};
}

function getBesiterTerminalGateway() {
  if (besiterTerminalGateway) return besiterTerminalGateway;
  besiterTerminalGateway = createMqttBesiterGateway({
    brokerUrl: "mqtt://34.56.244.66:1883",
    credentials: BESITER_MQTT_CREDENTIALS.value(),
    connect: mqtt.connect,
  });
  return besiterTerminalGateway;
}

const besiterTerminalGatewayProxy = {
  requestAvailability(request) {
    return getBesiterTerminalGateway().requestAvailability(request);
  },
  sendVend(request) {
    return getBesiterTerminalGateway().sendVend(request);
  },
};

const kioskTerminalStore = createFirestoreKioskTerminalStore(db);
const getStripeReceiptClientForAccount = createStripeReceiptClientResolver({sources: [
  {mode: "test", getClient: () => getStripeTerminalClient({accountCountry: "US", mode: "test"})},
  {mode: "live", getClient: () => getStripeTerminalClient({accountCountry: "FR", mode: "live"})},
  {mode: "live", getClient: () => getStripeTerminalClient({accountCountry: "US", mode: "live"})},
]});
const rentalReceiptService = createReceiptService({
  store: createFirestoreReceiptStore(db),
  signingKey: () => RENTAL_RECEIPT_SIGNING_KEY.value(),
  publicBaseUrl: "https://chargerentstations.com/media-kiosk",
  observePayment: createStripeReceiptObserver({getStripeClientForAccount: getStripeReceiptClientForAccount}),
});
const kioskTerminalService = createKioskTerminalService({
  store: kioskTerminalStore,
  getStripeClient: getStripeTerminalClient,
  besiterGateway: besiterTerminalGatewayProxy,
  ctf7Gateway: createCtf7Gateway({db}),
  receiptService: rentalReceiptService,
  v2AmazonGateway: createV2AmazonGateway(),
});
const kioskTerminalHandler = createKioskTerminalHandler(kioskTerminalService);
const amazonRentalExportService = createAmazonExportService({
  db,
  getTransport: () => createAmazonTransport({
    credentials: AMAZON_RENTAL_MQTT_CREDENTIALS.value(),
    connect: mqtt.connect,
  }),
});

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || "*";
  res.set("Access-Control-Allow-Origin", origin);
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
}

function getRequestData(req) {
  const body = req.body || {};
  if (body && typeof body === "object" && body.data && typeof body.data === "object") {
    return body.data;
  }
  return body;
}

async function getAuthorizedProfileFromRequest(req, data, {passwordSession = false} = {}) {
  let uid = "";
  let tokenClaims = {};
  const authorization = String(req.headers.authorization || "").trim();

  if (authorization.startsWith("Bearer ")) {
    const idToken = authorization.slice("Bearer ".length).trim();

    try {
      const decodedToken = await admin.auth().verifyIdToken(idToken, passwordSession);
      uid = String(decodedToken?.uid || "").trim();
      tokenClaims = decodedToken || {};
    } catch {
      uid = "";
    }
  }

  if (!uid && !passwordSession) {
    const idToken = String(data?.__authToken || "").trim();

    if (idToken) {
      try {
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        uid = String(decodedToken?.uid || "").trim();
        tokenClaims = decodedToken || {};
      } catch {
        uid = "";
      }
    }
  }

  if (!uid) {
    throw new functions.https.HttpsError("unauthenticated", "Not signed in");
  }

  const snap = await db.collection("users").doc(uid).get();

  if (!snap.exists) {
    throw new functions.https.HttpsError("permission-denied", "No profile");
  }

  const profile = snap.data() || {};
  if (!passwordSession) requireDashboardMfa(profile, tokenClaims);
  const tokenRole = String(tokenClaims.role || "").trim().toLowerCase();
  const tokenUsername = normalizeUsername(tokenClaims.username);
  const isAdmin = (tokenRole === "admin" && profile.role === "admin") ||
    (tokenUsername === "chargerent" && profile.username === "chargerent");

  return {uid, profile, isAdmin, tokenClaims};
}

async function getAuthorizedProfileFromContext(context) {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError("unauthenticated", "Not signed in");
  }

  const uid = String(context.auth.uid || "").trim();
  const snap = await db.collection("users").doc(uid).get();

  if (!snap.exists) {
    throw new functions.https.HttpsError("permission-denied", "No profile");
  }

  const profile = snap.data() || {};
  const tokenClaims = context.auth.token || {};
  requireDashboardMfa(profile, tokenClaims);
  const tokenRole = String(tokenClaims.role || "").trim().toLowerCase();
  const tokenUsername = normalizeUsername(tokenClaims.username);
  const isAdmin = (tokenRole === "admin" && profile.role === "admin") ||
    (tokenUsername === "chargerent" && profile.username === "chargerent");

  return {uid, profile, isAdmin, tokenClaims};
}

async function assertAdmin(req, data) {
  const {uid, profile, isAdmin, tokenClaims} =
    await getAuthorizedProfileFromRequest(req, data);
  if (!isAdmin) {
    throw new functions.https.HttpsError("permission-denied", "Not admin");
  }

  return {uid, profile, isAdmin: true, tokenClaims};
}

async function assertAdminFromContext(context) {
  const {uid, profile, isAdmin, tokenClaims} =
    await getAuthorizedProfileFromContext(context);
  if (!isAdmin) {
    throw new functions.https.HttpsError("permission-denied", "Not admin");
  }

  return {uid, profile, isAdmin: true, tokenClaims};
}

async function assertCanManageBindings(req, data) {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  const features = authState.profile.features || {};
  const commands = authState.profile.commands || {};
  const username = normalizeUsername(authState.profile.username);

  if (username === "chargerent" || features.binding === true || commands.binding === true) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage bindings",
  );
}

async function assertCanManageBindingsFromContext(context) {
  const authState = await getAuthorizedProfileFromContext(context);
  const features = authState.profile.features || {};
  const commands = authState.profile.commands || {};
  const username = normalizeUsername(authState.profile.username);

  if (username === "chargerent" || features.binding === true || commands.binding === true) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage bindings",
  );
}

function hasMediaFeature(authState) {
  const username = normalizeUsername(authState?.profile?.username);
  if (username === "chargerent" || authState?.isAdmin) {
    return true;
  }

  return authState?.profile?.features?.media === true;
}

function hasFirmwareUpdatePermission(authState) {
  const username = normalizeUsername(authState?.profile?.username);
  if (username === "chargerent" || authState?.isAdmin) {
    return true;
  }

  const commands = authState?.profile?.commands || authState?.profile?.Commands || {};
  return commands.updates === true;
}

function hasUiProfileFeature(authState) {
  const username = normalizeUsername(authState?.profile?.username);
  if (username === "chargerent" || authState?.isAdmin) {
    return true;
  }

  const features = authState?.profile?.features || {};
  const commands = authState?.profile?.commands || authState?.profile?.Commands || {};
  return features.ui_editor === true || commands["client edit"] === true;
}

function canManageUiProfileClient(authState, clientId) {
  if (!hasUiProfileFeature(authState)) {
    return false;
  }

  if (authState?.isAdmin || normalizeUsername(authState?.profile?.username) === "chargerent") {
    return true;
  }

  const authClientId = getAuthClientId(authState);
  return !!authClientId && authClientId === String(clientId || "").trim().toUpperCase();
}

function canManageUiProfileForKiosk(authState, kiosk) {
  if (authState?.isAdmin || normalizeUsername(authState?.profile?.username) === "chargerent") {
    return true;
  }

  if (!hasUiProfileFeature(authState)) {
    return false;
  }

  const authClientId = getAuthClientId(authState);
  const kioskClient = String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim().toUpperCase();
  const kioskRep = String(kiosk?.info?.rep || "").trim().toUpperCase();
  return !!authClientId && (kioskClient === authClientId || kioskRep === authClientId);
}

async function assertCanManageUiProfilesFromContext(context) {
  const authState = await getAuthorizedProfileFromContext(context);
  if (hasUiProfileFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage kiosk UI profiles",
  );
}

async function assertCanManageUiProfiles(req, data) {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  if (hasUiProfileFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage kiosk UI profiles",
  );
}

async function assertCanManageMedia(req, data) {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  if (hasMediaFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage media",
  );
}

async function assertCanManageMediaFromContext(context) {
  const authState = await getAuthorizedProfileFromContext(context);
  if (hasMediaFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage media",
  );
}

async function assertCanManageFirmware(req, data) {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  if (hasFirmwareUpdatePermission(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage firmware",
  );
}

async function assertCanManageFirmwareFromContext(context) {
  const authState = await getAuthorizedProfileFromContext(context);
  if (hasFirmwareUpdatePermission(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage firmware",
  );
}

function hasAiBoothsFeature(authState) {
  const username = normalizeUsername(authState?.profile?.username);
  if (username === "chargerent" || authState?.isAdmin) {
    return true;
  }

  const features = authState?.profile?.features || {};
  const commands = authState?.profile?.commands || {};
  return features.media === true || commands["client edit"] === true;
}

async function assertCanManageAiBooths(req, data) {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  if (hasAiBoothsFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage AI booths",
  );
}

async function assertCanManageAiBoothsFromContext(context) {
  const authState = await getAuthorizedProfileFromContext(context);
  if (hasAiBoothsFeature(authState)) {
    return authState;
  }

  throw new functions.https.HttpsError(
      "permission-denied",
      "Not allowed to manage AI booths",
  );
}

function cleanAiBoothText(value, maxLength = 4000) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeAiBoothIntakeCode(value) {
  return cleanAiBoothText(value, 32)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "");
}

function maskAiBoothIntakeCode(value) {
  const code = normalizeAiBoothIntakeCode(value).replace(/-/g, "");

  if (code.length <= 4) {
    return code;
  }

  return `${code.slice(0, 2)}...${code.slice(-2)}`;
}

function getEventIntakeSecret() {
  return String(
      process.env.EVENT_INTAKE_SECRET ||
      process.env.DEMO_SESSION_SECRET ||
      "obailix-local-intake-secret",
  );
}

function hashAiBoothIntakeValue(kind, value, eventId = "") {
  return crypto
      .createHash("sha256")
      .update(
          `${getEventIntakeSecret()}:${kind}:${eventId}:` +
          normalizeAiBoothIntakeCode(value),
      )
      .digest("hex");
}

function escapeAiBoothWifiQrValue(value) {
  return cleanAiBoothText(value, 512).replace(/([\\;,:"])/g, "\\$1");
}

function normalizeAiBoothWifiSecurity(value, password) {
  const raw = cleanAiBoothText(value, 40).toUpperCase();
  if (raw === "NOPASS" || raw === "NONE" || raw === "OPEN") {
    return "nopass";
  }
  if (raw === "WEP") {
    return "WEP";
  }
  return password ? "WPA" : "nopass";
}

function buildAiBoothWifiQrPayload(topic) {
  const ssid = cleanAiBoothText(topic?.wifiSsid || topic?.wifi?.ssid, 240);
  if (!ssid) {
    return "";
  }

  const password = cleanAiBoothText(topic?.wifiPassword || topic?.wifi?.password, 240);
  const security = normalizeAiBoothWifiSecurity(
      topic?.wifiSecurity || topic?.wifi?.security,
      password,
  );
  const hidden = topic?.wifiHidden === true || topic?.wifi?.hidden === true;

  return [
    "WIFI:",
    `T:${security};`,
    `S:${escapeAiBoothWifiQrValue(ssid)};`,
    password ? `P:${escapeAiBoothWifiQrValue(password)};` : "",
    `H:${hidden ? "true" : "false"};`,
    ";",
  ].join("");
}

function normalizeAiBoothHexColor(value, fallback) {
  const raw = cleanAiBoothText(value, 16).toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(raw)) {
    return raw;
  }

  return fallback;
}

function cloneDefaultAiBoothScreenUi() {
  return JSON.parse(JSON.stringify(DEFAULT_AI_BOOTH_SCREEN_UI));
}

function normalizeAiBoothVisualMode(value, fallback = DEFAULT_AI_BOOTH_SCREEN_UI.visualMode) {
  const raw = cleanAiBoothText(value, 60);
  const normalized = {
    original: "knowledge-web",
    "golf-green": "golf-scorecard",
    "golf-3d": "golf-scorecard",
    golf: "golf-scorecard",
    southwest: "southwest-heart",
    "southwest-airlines": "southwest-heart",
    heart: "southwest-heart",
    airport: "airport-departure",
    departures: "airport-departure",
    "airport-board": "airport-departure",
    "departure-board": "airport-departure",
    terminal: "airport-departure",
    "tennis-face": "tennis-ball-face",
    "tennis-ball": "tennis-ball-face",
    "tennis-concierge": "tennis-ball-face",
    mascot: "tennis-ball-face",
  }[raw] || raw;
  return [
    "knowledge-web",
    "golf-scorecard",
    "southwest-heart",
    "airport-departure",
    "tennis-ball-face",
  ].includes(normalized) ? normalized : fallback;
}

function normalizeAiBoothGolfQrMode(value, fallback = DEFAULT_AI_BOOTH_SCREEN_UI.golfQrMode) {
  const raw = cleanAiBoothText(value, 60);
  const normalized = {
    ball: "rotate-ball",
    rotate: "rotate-ball",
    "printed-ball": "rotate-ball",
    cup: "cup-putt",
    hole: "cup-putt",
    putt: "cup-putt",
    "putt-cup": "cup-putt",
  }[raw] || raw;
  return ["rotate-ball", "cup-putt"].includes(normalized) ? normalized : fallback;
}

function normalizeAiBoothScreenUi(value) {
  const source = isPlainObject(value) ? value : {};
  const themeSource = isPlainObject(source.theme) ? source.theme : {};
  const featuresSource = isPlainObject(source.features) ? source.features : {};
  const topicColorSource = isPlainObject(themeSource.topicColors) ? themeSource.topicColors : {};
  const defaults = cloneDefaultAiBoothScreenUi();
  const extraTopicColors = Object.entries(topicColorSource).reduce((colors, [key, color]) => {
    const normalizedKey = cleanAiBoothText(key, 160);
    if (!normalizedKey) {
      return colors;
    }

    const normalizedColor = normalizeAiBoothHexColor(color, "");
    if (!normalizedColor) {
      return colors;
    }

    return {
      ...colors,
      [normalizedKey]: normalizedColor,
    };
  }, {});

  return {
    preset: cleanAiBoothText(source.preset, 40) || defaults.preset,
    visualMode: normalizeAiBoothVisualMode(source.visualMode || source.mode, defaults.visualMode),
    golfQrMode: normalizeAiBoothGolfQrMode(source.golfQrMode || source.qrVisualization, defaults.golfQrMode),
    theme: {
      background: normalizeAiBoothHexColor(themeSource.background, defaults.theme.background),
      backgroundAlt: normalizeAiBoothHexColor(themeSource.backgroundAlt, defaults.theme.backgroundAlt),
      glow: normalizeAiBoothHexColor(themeSource.glow, defaults.theme.glow),
      secondaryGlow: normalizeAiBoothHexColor(themeSource.secondaryGlow, defaults.theme.secondaryGlow),
      primary: normalizeAiBoothHexColor(themeSource.primary, defaults.theme.primary),
      accent: normalizeAiBoothHexColor(themeSource.accent, defaults.theme.accent),
      agentButton: normalizeAiBoothHexColor(themeSource.agentButton, defaults.theme.agentButton),
      agentListening: normalizeAiBoothHexColor(themeSource.agentListening, defaults.theme.agentListening),
      agentSpeaking: normalizeAiBoothHexColor(themeSource.agentSpeaking, defaults.theme.agentSpeaking),
      topicColors: {
        ...extraTopicColors,
        eventInfo: normalizeAiBoothHexColor(
            topicColorSource.eventInfo,
            defaults.theme.topicColors.eventInfo,
        ),
      },
    },
    features: Object.entries(defaults.features).reduce((features, [key, defaultValue]) => ({
      ...features,
      [key]: typeof featuresSource[key] === "boolean" ? featuresSource[key] : defaultValue,
    }), {}),
  };
}

function normalizeAiBoothScreenUiByStationId(value, boothStationIds = [], fallbackScreenUi = null) {
  const source = isPlainObject(value) ? value : {};
  const fallback = normalizeAiBoothScreenUi(fallbackScreenUi);
  const stationIds = Array.isArray(boothStationIds) ? boothStationIds : [];

  return stationIds.reduce((screenUiByStationId, stationId) => {
    const normalizedStationId = cleanAiBoothText(stationId, 80);
    if (!normalizedStationId) {
      return screenUiByStationId;
    }

    return {
      ...screenUiByStationId,
      [normalizedStationId]: normalizeAiBoothScreenUi(source[normalizedStationId] || fallback),
    };
  }, {});
}

const AI_BOOTH_DAY_KEYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const AI_BOOTH_DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function normalizeAiBoothDailyHours(value) {
  const source = isPlainObject(value) ? value : {};

  return Object.entries(source).reduce((hoursByDay, [rawKey, rawDaySource]) => {
    const sanitizedKey = cleanAiBoothText(rawKey, 32);
    const dayKey = AI_BOOTH_DATE_KEY_PATTERN.test(sanitizedKey) ?
      sanitizedKey :
      sanitizedKey.toLowerCase();

    if (!AI_BOOTH_DATE_KEY_PATTERN.test(dayKey) && !AI_BOOTH_DAY_KEYS.includes(dayKey)) {
      return hoursByDay;
    }

    const daySource = isPlainObject(rawDaySource) ? rawDaySource : {};

    return {
      ...hoursByDay,
      [dayKey]: {
        openingHours: cleanAiBoothText(daySource.openingHours, 32),
        closingHours: cleanAiBoothText(daySource.closingHours, 32),
      },
    };
  }, {});
}

function normalizeAiBoothTransportationSection(value) {
  const source = isPlainObject(value) ? value : {};
  const rawLocations = Array.isArray(source.locations) ?
    source.locations :
    Array.isArray(source.stops) ? source.stops : [];
  const hasLegacyLocation = [
    source.location,
    source.pickup,
    source.area,
    source.place,
    source.latitude,
    source.lat,
    source.longitude,
    source.lng,
    source.lon,
    source.hours,
    source.openHours,
    source.startTime,
    source.from,
    source.endTime,
    source.to,
    source.frequency,
    source.details,
    source.instructions,
    source.notes,
  ].some((entry) => cleanAiBoothText(entry, 4000));

  return {
    locations: rawLocations.length > 0 ?
      rawLocations.map(normalizeAiBoothTransportationLocation) :
      hasLegacyLocation ? [normalizeAiBoothTransportationLocation(source, 0)] : [],
  };
}

function normalizeAiBoothTransportationLocation(location, index) {
  const source = isPlainObject(location) ? location : {};

  return {
    id: cleanAiBoothText(source.id, 160) ||
      `transportation-location-${index + 1}`,
    location: cleanAiBoothText(
        source.location || source.pickup || source.area || source.place,
        500,
    ),
    latitude: cleanAiBoothText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
        80,
    ),
    longitude: cleanAiBoothText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
        80,
    ),
    hours: cleanAiBoothText(source.hours || source.openHours, 240),
    startTime: cleanAiBoothText(source.startTime || source.from || source.start, 120),
    endTime: cleanAiBoothText(source.endTime || source.to || source.end, 120),
    frequency: cleanAiBoothText(source.frequency || source.interval, 240),
    details: cleanAiBoothText(
        source.details || source.instructions || source.notes,
        4000,
    ),
  };
}

function normalizeAiBoothTransportationDetails(value) {
  const source = isPlainObject(value) ? value : {};

  return {
    shuttle: normalizeAiBoothTransportationSection(source.shuttle),
    rideShare: normalizeAiBoothTransportationSection(source.rideShare || source.rideshare),
    parking: normalizeAiBoothTransportationSection(source.parking),
  };
}

function normalizeAiBoothFanZoneActivation(activation, index) {
  const source = isPlainObject(activation) ? activation : {};
  const name = cleanAiBoothText(source.name, 160);

  return {
    id: cleanAiBoothText(source.id, 160) || `fan-activation-${index + 1}`,
    name: name || `Activation ${index + 1}`,
    sponsor: cleanAiBoothText(source.sponsor, 200),
    location: cleanAiBoothText(source.location, 300),
    hours: cleanAiBoothText(source.hours || source.openHours, 160),
    details: cleanAiBoothText(
        source.details || source.description || source.instructions,
        4000,
    ),
  };
}

function normalizeAiBoothFanZone(zone, index) {
  const source = isPlainObject(zone) ? zone : {};
  const name = cleanAiBoothText(source.name, 160);
  const activations = Array.isArray(source.activations) ?
    source.activations.map(normalizeAiBoothFanZoneActivation) :
    [];

  return {
    id: cleanAiBoothText(source.id, 160) || `fan-zone-${index + 1}`,
    name: name || `Fan Zone ${index + 1}`,
    latitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
    ),
    longitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
    ),
    openHours: cleanAiBoothText(source.openHours || source.hours, 240),
    details: cleanAiBoothText(source.details || source.description || source.notes, 6000),
    activations,
  };
}

function normalizeAiBoothFanZones(value) {
  return Array.isArray(value) ? value.map(normalizeAiBoothFanZone) : [];
}

function normalizeAiBoothHospitalityClient(client, index) {
  const source = isPlainObject(client) ? client : {};
  const clientName = cleanAiBoothText(
      source.clientName || source.name || source.company,
      240,
  );

  return {
    id: cleanAiBoothText(source.id, 160) || `hospitality-client-${index + 1}`,
    clientName: clientName || `Client ${index + 1}`,
    contactName: cleanAiBoothText(source.contactName || source.contact, 200),
    contactPhone: cleanAiBoothText(source.contactPhone || source.phone, 80),
    contactEmail: cleanAiBoothText(source.contactEmail || source.email, 200),
    hostName: cleanAiBoothText(source.hostName || source.host, 200),
    credentialNotes: cleanAiBoothText(
        source.credentialNotes || source.credentials,
        2000,
    ),
    arrivalNotes: cleanAiBoothText(source.arrivalNotes || source.arrival, 2000),
    specialRequests: cleanAiBoothText(
        source.specialRequests || source.requests || source.notes,
        2000,
    ),
  };
}

function normalizeAiBoothHospitalityClients(value) {
  return Array.isArray(value) ? value.map(normalizeAiBoothHospitalityClient) : [];
}

function normalizeAiBoothHospitalityLocation(location, index) {
  const source = isPlainObject(location) ? location : {};
  const name = cleanAiBoothText(source.name || source.product, 200);

  return {
    id: cleanAiBoothText(source.id, 160) || `hospitality-location-${index + 1}`,
    name: name || `Hospitality Location ${index + 1}`,
    venueType: cleanAiBoothText(source.venueType || source.category, 80),
    location: cleanAiBoothText(source.location || source.place, 300),
    latitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
    ),
    longitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
    ),
    amenities: cleanAiBoothText(source.amenities || source.includes, 4000),
    accessNotes: cleanAiBoothText(
        source.accessNotes || source.access || source.credentials,
        3000,
    ),
    details: cleanAiBoothText(source.details || source.description || source.notes, 5000),
    clients: normalizeAiBoothHospitalityClients(
        source.clients || source.assignedClients,
    ),
  };
}

function normalizeAiBoothHospitalityLocations(value) {
  return Array.isArray(value) ? value.map(normalizeAiBoothHospitalityLocation) : [];
}

function normalizeAiBoothBathroomLocation(location, index) {
  const source = isPlainObject(location) ? location : {};
  const place = cleanAiBoothText(source.place || source.name || source.location, 240);

  return {
    id: cleanAiBoothText(source.id, 160) || `bathroom-location-${index + 1}`,
    place: place || `Bathroom ${index + 1}`,
    latitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
    ),
    longitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
    ),
  };
}

function normalizeAiBoothBathroomLocations(value) {
  return Array.isArray(value) ? value.map(normalizeAiBoothBathroomLocation) : [];
}

const DEFAULT_AI_BOOTH_FAN_SERVICE_NAMES = Object.freeze([
  "First aid",
  "Lost and found",
  "Accessibility help",
]);

function createDefaultAiBoothFanServices() {
  return DEFAULT_AI_BOOTH_FAN_SERVICE_NAMES.map((name, index) => ({
    id: `fan-service-${index + 1}`,
    name,
    location: "",
    latitude: "",
    longitude: "",
  }));
}

function normalizeAiBoothFanService(service, index) {
  const source = isPlainObject(service) ? service : {};
  const name = cleanAiBoothText(source.name, 160);

  return {
    id: cleanAiBoothText(source.id, 160) || `fan-service-${index + 1}`,
    name: name || `Service ${index + 1}`,
    location: cleanAiBoothText(source.location || source.place, 300),
    latitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
    ),
    longitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
    ),
  };
}

function normalizeAiBoothFanServices(value, includeDefaults = false) {
  const services = Array.isArray(value) ? value.map(normalizeAiBoothFanService) : [];
  return includeDefaults && services.length === 0 ? createDefaultAiBoothFanServices() : services;
}

function createDefaultAiBoothCourseHoles() {
  return Array.from({length: 18}, (_, index) => ({
    id: `hole-${index + 1}`,
    holeNumber: index + 1,
    teeLatitude: "",
    teeLongitude: "",
    greenLatitude: "",
    greenLongitude: "",
  }));
}

function normalizeAiBoothCourseHole(hole, index) {
  const source = isPlainObject(hole) ? hole : {};
  const holeNumber = Number(source.holeNumber || source.number || index + 1);

  return {
    id: cleanAiBoothText(source.id, 160) || `hole-${index + 1}`,
    holeNumber: Number.isFinite(holeNumber) ? holeNumber : index + 1,
    teeLatitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(
            source.teeLatitude,
            source.teeLat,
            source.tee?.latitude,
            source.tee?.lat,
        ),
    ),
    teeLongitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(
            source.teeLongitude,
            source.teeLng,
            source.teeLon,
            source.tee?.longitude,
            source.tee?.lng,
            source.tee?.lon,
        ),
    ),
    greenLatitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(
            source.greenLatitude,
            source.greenLat,
            source.green?.latitude,
            source.green?.lat,
        ),
    ),
    greenLongitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(
            source.greenLongitude,
            source.greenLng,
            source.greenLon,
            source.green?.longitude,
            source.green?.lng,
            source.green?.lon,
        ),
    ),
  };
}

function normalizeAiBoothCourseHoles(value, includeDefaults = false) {
  const holes = Array.isArray(value) ? value.map(normalizeAiBoothCourseHole) : [];
  const holesByNumber = new Map(holes.map((hole) => [hole.holeNumber, hole]));

  if (!includeDefaults) {
    return holes;
  }

  return createDefaultAiBoothCourseHoles().map((defaultHole) => ({
    ...defaultHole,
    ...(holesByNumber.get(defaultHole.holeNumber) || {}),
  }));
}

function normalizeAiBoothScheduleEvent(scheduleEvent, dayIndex, eventIndex) {
  const source = isPlainObject(scheduleEvent) ? scheduleEvent : {};
  const title = cleanAiBoothText(source.title || source.name, 220);

  return {
    id: cleanAiBoothText(source.id, 160) || `schedule-event-${dayIndex + 1}-${eventIndex + 1}`,
    title: title || `Schedule Item ${eventIndex + 1}`,
    category: cleanAiBoothText(source.category || source.type, 120),
    startTime: cleanAiBoothText(source.startTime || source.start, 80),
    endTime: cleanAiBoothText(source.endTime || source.end, 80),
    location: cleanAiBoothText(source.location || source.place, 240),
    audience: cleanAiBoothText(source.audience || source.access, 160),
    details: cleanAiBoothText(
        source.details || source.description || source.notes,
        5000,
    ),
    sourceNote: cleanAiBoothText(source.sourceNote || source.warning, 2000),
    needsReview: source.needsReview === true,
  };
}

function normalizeAiBoothScheduleDay(day, index) {
  const source = isPlainObject(day) ? day : {};
  const dayLabel = cleanAiBoothText(source.dayLabel || source.label, 180);
  const events = Array.isArray(source.events || source.items) ?
    (source.events || source.items).map((event, eventIndex) => (
      normalizeAiBoothScheduleEvent(event, index, eventIndex)
    )) :
    [];

  return {
    id: cleanAiBoothText(source.id, 160) || `schedule-day-${index + 1}`,
    date: cleanAiBoothText(source.date, 40),
    dayLabel: dayLabel || `Day ${index + 1}`,
    publicStatus: cleanAiBoothText(source.publicStatus || source.status, 160),
    theme: cleanAiBoothText(source.theme || source.title, 180),
    gatesOpen: cleanAiBoothText(source.gatesOpen || source.gates?.open, 80),
    gatesClose: cleanAiBoothText(source.gatesClose || source.gates?.close, 80),
    dailyNotes: cleanAiBoothText(source.dailyNotes || source.notes, 5000),
    events,
  };
}

function normalizeAiBoothScheduleDays(value) {
  return Array.isArray(value) ? value.map(normalizeAiBoothScheduleDay) : [];
}

function normalizeAiBoothTopic(topic, index) {
  if (!isPlainObject(topic)) {
    return {
      id: `topic-${index + 1}`,
      title: `Topic ${index + 1}`,
      kind: "",
      summary: "",
      notes: "",
      checklistText: "",
      wifiSsid: "",
      wifiPassword: "",
      wifiSecurity: "WPA",
      wifiHidden: false,
      transportation: normalizeAiBoothTransportationDetails({}),
      fanZones: [],
      hospitalityLocations: [],
      bathroomLocations: [],
      fanServices: [],
      courseHoles: [],
      scheduleDays: [],
    };
  }

  const title = cleanAiBoothText(topic.title, 120);
  const rawKind = cleanAiBoothText(topic.kind, 80);
  const normalizedTitle = title.toLowerCase().replace(/[^a-z0-9]/g, "");
  let kind = "";
  if (rawKind === AI_BOOTH_PHONE_CHARGING_TOPIC_KIND || title.toLowerCase() === "phone chargers") {
    kind = AI_BOOTH_PHONE_CHARGING_TOPIC_KIND;
  } else if (rawKind === AI_BOOTH_WIFI_TOPIC_KIND || normalizedTitle === "wifi") {
    kind = AI_BOOTH_WIFI_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_TRANSPORTATION_TOPIC_KIND ||
    normalizedTitle === "transportation"
  ) {
    kind = AI_BOOTH_TRANSPORTATION_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_CONCESSIONS_TOPIC_KIND ||
    normalizedTitle === "concessions"
  ) {
    kind = AI_BOOTH_CONCESSIONS_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_HOSPITALITY_TOPIC_KIND ||
    normalizedTitle === "hospitality"
  ) {
    kind = AI_BOOTH_HOSPITALITY_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_BATHROOMS_TOPIC_KIND ||
    normalizedTitle === "bathrooms"
  ) {
    kind = AI_BOOTH_BATHROOMS_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_FAN_SERVICES_TOPIC_KIND ||
    normalizedTitle === "fanservices"
  ) {
    kind = AI_BOOTH_FAN_SERVICES_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_COURSE_TOPIC_KIND ||
    normalizedTitle === "course"
  ) {
    kind = AI_BOOTH_COURSE_TOPIC_KIND;
  } else if (
    rawKind === AI_BOOTH_SCHEDULE_TOPIC_KIND ||
    normalizedTitle === "schedule"
  ) {
    kind = AI_BOOTH_SCHEDULE_TOPIC_KIND;
  }

  return {
    id: cleanAiBoothText(topic.id, 160) || `topic-${index + 1}`,
    title: title || `Topic ${index + 1}`,
    kind,
    summary: cleanAiBoothText(topic.summary, 2000),
    notes: cleanAiBoothText(topic.notes, 8000),
    checklistText: cleanAiBoothText(topic.checklistText, 4000),
    wifiSsid: cleanAiBoothText(topic.wifiSsid || topic.wifi?.ssid, 240),
    wifiPassword: cleanAiBoothText(topic.wifiPassword || topic.wifi?.password, 240),
    wifiSecurity: normalizeAiBoothWifiSecurity(topic.wifiSecurity || topic.wifi?.security, topic.wifiPassword || topic.wifi?.password),
    wifiHidden: topic.wifiHidden === true || topic.wifi?.hidden === true,
    transportation: normalizeAiBoothTransportationDetails(topic.transportation),
    fanZones: normalizeAiBoothFanZones(topic.fanZones || topic.zones),
    hospitalityLocations: normalizeAiBoothHospitalityLocations(
        topic.hospitalityLocations || topic.hospitality || topic.venues || (
          kind === AI_BOOTH_HOSPITALITY_TOPIC_KIND ? topic.locations : []
        ),
    ),
    bathroomLocations: normalizeAiBoothBathroomLocations(
        topic.bathroomLocations || (
          kind === AI_BOOTH_BATHROOMS_TOPIC_KIND ? topic.locations : []
        ),
    ),
    fanServices: normalizeAiBoothFanServices(
        topic.fanServices || topic.services,
        kind === AI_BOOTH_FAN_SERVICES_TOPIC_KIND,
    ),
    courseHoles: normalizeAiBoothCourseHoles(
        topic.courseHoles || topic.holes,
        kind === AI_BOOTH_COURSE_TOPIC_KIND,
    ),
    scheduleDays: normalizeAiBoothScheduleDays(
        topic.scheduleDays || topic.schedule || topic.days,
    ),
  };
}

function normalizeAiBoothActivation(activation, index) {
  const source = isPlainObject(activation) ? activation : {};
  const name = cleanAiBoothText(source.name, 160);

  return {
    id: cleanAiBoothText(source.id, 160) || `activation-${index + 1}`,
    name: name || `Activation ${index + 1}`,
    sponsor: cleanAiBoothText(source.sponsor, 200),
    category: cleanAiBoothText(source.category, 120),
    location: cleanAiBoothText(source.location, 300),
    hours: cleanAiBoothText(source.hours, 160),
    description: cleanAiBoothText(source.description, 4000),
    guestInstructions: cleanAiBoothText(
        source.guestInstructions || source.instructions,
        4000,
    ),
  };
}

function normalizeAiBoothScreenTopic(topic, index) {
  const normalizedTopic = normalizeAiBoothTopic(topic, index);
  return {
    id: normalizedTopic.id,
    title: normalizedTopic.title,
  };
}

function normalizeAiBoothKioskAgent(agent) {
  const source = isPlainObject(agent) ? agent : {};

  return {
    agentId: cleanAiBoothText(source.agentId, 160),
    name: cleanAiBoothText(source.name, 140),
    syncStatus: cleanAiBoothText(source.syncStatus, 80),
    syncError: cleanAiBoothText(source.syncError, 1000),
    lastSyncedAt: serializeTimestamp(source.lastSyncedAt),
    lastSyncedBy: isPlainObject(source.lastSyncedBy) ? source.lastSyncedBy : null,
  };
}

function normalizeAiBoothKioskAgents(value, boothStationIds = []) {
  const source = isPlainObject(value) ? value : {};
  const stationIds = Array.isArray(boothStationIds) ? boothStationIds : [];

  return stationIds.reduce((agentsByStation, stationId) => {
    const normalizedStationId = cleanAiBoothText(stationId, 80);
    if (!normalizedStationId) {
      return agentsByStation;
    }

    return {
      ...agentsByStation,
      [normalizedStationId]: normalizeAiBoothKioskAgent(source[normalizedStationId]),
    };
  }, {});
}

function normalizeAiBoothBoothContext(context) {
  const source = isPlainObject(context) ? context : {};

  return {
    assistantName: cleanAiBoothText(source.assistantName, 120),
    locationName: cleanAiBoothText(source.locationName, 200),
    place: cleanAiBoothText(source.place, 200),
    latitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.latitude, source.lat),
    ),
    longitude: cleanAiBoothCoordinateText(
        pickAiBoothCoordinateValue(source.longitude, source.lng, source.lon),
    ),
    zone: cleanAiBoothText(source.zone, 160),
    landmark: cleanAiBoothText(source.landmark, 240),
    directionsNotes: cleanAiBoothText(source.directionsNotes, 2000),
    mapX: cleanAiBoothText(source.mapX, 40),
    mapY: cleanAiBoothText(source.mapY, 40),
  };
}

function normalizeAiBoothBoothContexts(value, boothStationIds = []) {
  const source = isPlainObject(value) ? value : {};
  const stationIds = Array.isArray(boothStationIds) ? boothStationIds : [];

  return stationIds.reduce((contextsByStation, stationId) => {
    const normalizedStationId = cleanAiBoothText(stationId, 80);
    if (!normalizedStationId) {
      return contextsByStation;
    }

    return {
      ...contextsByStation,
      [normalizedStationId]: normalizeAiBoothBoothContext(source[normalizedStationId]),
    };
  }, {});
}

function parseAiBoothCoordinate(value, min, max) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const coordinate = Number(value);
  if (!Number.isFinite(coordinate) || coordinate < min || coordinate > max) {
    return null;
  }

  return coordinate;
}

function cleanAiBoothCoordinateText(value) {
  if (value === null || value === undefined) {
    return "";
  }

  return String(value).trim().slice(0, 40);
}

function pickAiBoothCoordinateValue(...values) {
  return values.find((value) => (
    value !== null &&
    value !== undefined &&
    String(value).trim() !== ""
  ));
}

function getAiBoothEventStartYear(general = {}) {
  const startYear = cleanAiBoothText(general?.startDate, 32).slice(0, 4);
  return /^\d{4}$/.test(startYear) ? startYear : "";
}

function normalizeAiBoothGolfConfig(value, general = {}) {
  const source = isPlainObject(value) ? value : {};

  return {
    provider: cleanAiBoothText(source.provider, 80) || "slash-golf",
    orgId: cleanAiBoothText(source.orgId, 24) || DEFAULT_SLASH_GOLF_ORG_ID,
    year: cleanAiBoothText(source.year || source.seasonYear, 12) ||
      getAiBoothEventStartYear(general),
    tournamentName: cleanAiBoothText(source.tournamentName || source.name, 180),
    tournId: cleanAiBoothText(source.tournId || source.tournamentId || source.id, 80),
    tour: cleanAiBoothText(source.tour, 40) || DEFAULT_SLASH_GOLF_TOUR,
  };
}

function normalizeAiBoothKnowledgeBase(value) {
  const source = isPlainObject(value) ? value : {};
  const previousDocumentIds = Array.isArray(source.previousDocumentIds) ?
    source.previousDocumentIds
        .map((documentId) => cleanAiBoothText(documentId, 160))
        .filter(Boolean) :
    [];

  return {
    documentId: cleanAiBoothText(source.documentId || source.documentationId, 160),
    documentName: cleanAiBoothText(source.documentName || source.name, 240),
    documentType: cleanAiBoothText(source.documentType || source.type, 40),
    syncStatus: cleanAiBoothText(source.syncStatus, 80),
    syncError: cleanAiBoothText(source.syncError, 1000),
    lastSyncedAt: serializeTimestamp(source.lastSyncedAt),
    lastSyncedBy: isPlainObject(source.lastSyncedBy) ? source.lastSyncedBy : null,
    previousDocumentIds: Array.from(new Set(previousDocumentIds)).slice(0, 10),
  };
}

function normalizeAiBoothAgent(agent, boothStationIds = []) {
  const source = isPlainObject(agent) ? agent : {};

  return {
    templateAgentId: cleanAiBoothText(source.templateAgentId, 160),
    agentId: cleanAiBoothText(source.agentId, 160),
    name: cleanAiBoothText(source.name, 140),
    firstMessage: cleanAiBoothText(source.firstMessage, 1000),
    systemPrompt: cleanAiBoothText(source.systemPrompt, 20000),
    syncStatus: cleanAiBoothText(source.syncStatus, 80),
    syncError: cleanAiBoothText(source.syncError, 1000),
    lastSyncedAt: serializeTimestamp(source.lastSyncedAt),
    lastSyncedBy: isPlainObject(source.lastSyncedBy) ? source.lastSyncedBy : null,
    knowledgeBase: normalizeAiBoothKnowledgeBase(source.knowledgeBase),
    kioskAgents: normalizeAiBoothKioskAgents(source.kioskAgents, boothStationIds),
  };
}

function normalizeAiBoothIntakeSettings(value, existing, eventId, actor) {
  const source = isPlainObject(value) ? value : {};
  const existingSource = isPlainObject(existing) ? existing : {};
  const submittedCode = normalizeAiBoothIntakeCode(
      source.sharedCode || source.accessCode,
  );
  const existingCode = normalizeAiBoothIntakeCode(
      existingSource.sharedCode || existingSource.accessCode,
  );
  const sharedCode = submittedCode || existingCode;
  const existingHash = cleanAiBoothText(existingSource.accessCodeHash, 160);
  const accessCodeHint = cleanAiBoothText(
      source.accessCodeHint || maskAiBoothIntakeCode(sharedCode),
      80,
  ) || cleanAiBoothText(existingSource.accessCodeHint, 80);
  const maxFiles = Number.isFinite(Number(source.maxFiles)) ?
    Math.max(1, Math.min(20, Number(source.maxFiles))) :
    Number(existingSource.maxFiles || DEFAULT_AI_BOOTH_INTAKE_MAX_FILES);
  const maxFileSizeMb = Number.isFinite(Number(source.maxFileSizeMb)) ?
    Math.max(1, Math.min(100, Number(source.maxFileSizeMb))) :
    Number(
        existingSource.maxFileSizeMb ||
        DEFAULT_AI_BOOTH_INTAKE_MAX_FILE_SIZE_MB,
    );
  const patch = {
    enabled: typeof source.enabled === "boolean" ?
      source.enabled :
      existingSource.enabled === true || Boolean(sharedCode),
    sharedCode,
    accessCodeHint,
    instructions: cleanAiBoothText(
        source.instructions || existingSource.instructions,
        1800,
    ),
    closesAt: cleanAiBoothText(source.closesAt || existingSource.closesAt, 80),
    allowEditsAfterSubmit: typeof source.allowEditsAfterSubmit === "boolean" ?
      source.allowEditsAfterSubmit :
      existingSource.allowEditsAfterSubmit !== false,
    maxFiles,
    maxFileSizeMb,
    updatedBy: cleanAiBoothText(actor?.uid || actor?.username, 128),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  if (submittedCode) {
    patch.accessCodeHash = hashAiBoothIntakeValue(
        "access-code",
        submittedCode,
        eventId,
    );
  } else if (existingHash) {
    patch.accessCodeHash = existingHash;
  } else if (sharedCode) {
    patch.accessCodeHash = hashAiBoothIntakeValue(
        "access-code",
        sharedCode,
        eventId,
    );
  }

  return patch;
}

function serializeAiBoothIntakeSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const sharedCode = normalizeAiBoothIntakeCode(
      source.sharedCode || source.accessCode,
  );

  return {
    enabled: source.enabled === true,
    sharedCode,
    accessCodeConfigured: Boolean(source.accessCodeHash || sharedCode),
    accessCodeHint: cleanAiBoothText(
        source.accessCodeHint || maskAiBoothIntakeCode(sharedCode),
        80,
    ),
    instructions: cleanAiBoothText(source.instructions, 1800),
    closesAt: cleanAiBoothText(source.closesAt, 80),
    allowEditsAfterSubmit: source.allowEditsAfterSubmit !== false,
    maxFiles: Number.isFinite(Number(source.maxFiles)) ?
      Number(source.maxFiles) :
      DEFAULT_AI_BOOTH_INTAKE_MAX_FILES,
    maxFileSizeMb: Number.isFinite(Number(source.maxFileSizeMb)) ?
      Number(source.maxFileSizeMb) :
      DEFAULT_AI_BOOTH_INTAKE_MAX_FILE_SIZE_MB,
    updatedAt: serializeTimestamp(source.updatedAt),
    updatedBy: source.updatedBy || null,
  };
}

function normalizeAiBoothIntakeStatus(value, fallback = "draft") {
  const status = cleanAiBoothText(value, 80).toLowerCase();
  return EVENT_INTAKE_STATUSES.has(status) ? status : fallback;
}

function serializeAiBoothIntakeFile(file) {
  const source = isPlainObject(file) ? file : {};
  const publicAsset = isPlainObject(source.publicAsset) ? normalizePublicAsset(source.publicAsset) : null;

  return {
    id: cleanAiBoothText(source.id, 160),
    fileName: cleanAiBoothText(source.fileName, 240),
    contentType: cleanAiBoothText(source.contentType || "application/pdf", 80),
    size: Number.isFinite(Number(source.size)) ? Number(source.size) : 0,
    storagePath: cleanAiBoothText(source.storagePath, 1000),
    extractedTextPath: cleanAiBoothText(source.extractedTextPath, 1000),
    extractedTextPreview: cleanAiBoothText(source.extractedTextPreview, 1200),
    extractedTextBytes: Number.isFinite(Number(source.extractedTextBytes)) ?
      Number(source.extractedTextBytes) :
      0,
    extractionStatus: cleanAiBoothText(source.extractionStatus || "pending", 80),
    extractionError: cleanAiBoothText(source.extractionError, 1000),
    uploadedAt: serializeTimestamp(source.uploadedAt),
    publicAsset: publicAsset?.id && publicAsset.active ? publicAsset : null,
  };
}

function normalizeAiBoothPublicAssets(value) {
  return (Array.isArray(value) ? value : [])
      .map((asset) => normalizePublicAsset(asset))
      .filter((asset) => asset.id && asset.publicUrl && asset.active);
}

function normalizeAiBoothIntakeLinks(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
      .map((link) => ({
        label: cleanAiBoothText(link?.label, 160),
        url: cleanAiBoothText(link?.url, 1000),
      }))
      .filter((link) => link.label || link.url)
      .slice(0, 20);
}

function canEditAiBoothIntakeSubmission(data) {
  const status = normalizeAiBoothIntakeStatus(data?.status);
  if (status === "under_review" || status === "approved" || status === "rejected") {
    return false;
  }
  return data?.allowEditsAfterSubmit !== false || status !== "submitted";
}

function serializeAiBoothIntakeSubmission(snapshot) {
  const data = typeof snapshot?.data === "function" ? snapshot.data() : snapshot || {};
  const files = Array.isArray(data.files) ?
    data.files.map(serializeAiBoothIntakeFile).filter((file) => file.id) :
    [];

  return {
    id: cleanAiBoothText(snapshot?.id || data.id, 160),
    eventId: cleanAiBoothText(data.eventId, 160),
    targetType: normalizeAiBoothDeploymentType(data.targetType || (data.installId ? "install" : "event")),
    targetId: cleanAiBoothText(data.targetId || data.installId || data.eventId, 160),
    targetTitle: cleanAiBoothText(data.targetTitle || data.eventTitle, 240),
    eventTitle: cleanAiBoothText(data.eventTitle, 240),
    participantName: cleanAiBoothText(data.participantName, 160),
    organization: cleanAiBoothText(data.organization, 200),
    email: cleanAiBoothText(data.email, 200),
    phone: cleanAiBoothText(data.phone, 80),
    role: cleanAiBoothText(data.role, 160),
    category: cleanAiBoothText(data.category, 160),
    notes: cleanAiBoothText(data.notes, 6000),
    links: normalizeAiBoothIntakeLinks(data.links),
    status: normalizeAiBoothIntakeStatus(data.status),
    canEdit: canEditAiBoothIntakeSubmission(data),
    allowEditsAfterSubmit: data.allowEditsAfterSubmit !== false,
    files,
    fileCount: files.length,
    adminNotes: cleanAiBoothText(data.adminNotes, 4000),
    screeningSummary: cleanAiBoothText(data.screeningSummary, 6000),
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    submittedAt: serializeTimestamp(data.submittedAt),
    reviewedAt: serializeTimestamp(data.reviewedAt),
    reviewedBy: cleanAiBoothText(data.reviewedBy, 200),
  };
}

function serializePayoutTimestamp(value) {
  if (value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return cleanAiBoothText(value, 120);
}

function serializeAiBoothEvent(snapshot) {
  const data = typeof snapshot?.data === "function" ? snapshot.data() : snapshot || {};
  const general = isPlainObject(data.general) ? data.general : {};
  const boothStationIds = Array.isArray(data.boothStationIds) ?
    data.boothStationIds
        .map((value) => cleanAiBoothText(value, 80))
        .filter(Boolean) :
    [];

  return {
    id: String(snapshot?.id || data.id || "").trim(),
    general: {
      eventName: cleanAiBoothText(general.eventName, 140),
      eventCategory: cleanAiBoothText(general.eventCategory, 120),
      open24Hours: general.open24Hours === true,
      phoneChargingEnabled: typeof general.phoneChargingEnabled === "boolean" ?
        general.phoneChargingEnabled :
        DEFAULT_AI_BOOTH_PHONE_CHARGING_ENABLED,
      paymentType: normalizeAiBoothPaymentType(general.paymentType),
      eventInfo: cleanAiBoothText(general.eventInfo || general.basicEventInfo, 8000),
      address: cleanAiBoothText(general.address, 300),
      city: cleanAiBoothText(general.city, 120),
      zipCode: cleanAiBoothText(general.zipCode || general.zip, 32),
      country: normalizeCountry(general.country),
      startDate: cleanAiBoothText(general.startDate, 32),
      endDate: cleanAiBoothText(general.endDate, 32),
      sameHoursEveryDay: general.sameHoursEveryDay === true,
      openingHours: cleanAiBoothText(general.openingHours, 32),
      closingHours: cleanAiBoothText(general.closingHours, 32),
      dailyHours: normalizeAiBoothDailyHours(general.dailyHours),
      rentalPolicy: cleanAiBoothText(general.rentalPolicy, 2000) ||
        DEFAULT_AI_BOOTH_RENTAL_POLICY,
      supportFallback: cleanAiBoothText(general.supportFallback, 240) ||
        DEFAULT_AI_BOOTH_SUPPORT_FALLBACK,
    },
    boothStationIds,
    boothContexts: normalizeAiBoothBoothContexts(data.boothContexts, boothStationIds),
    screenUi: normalizeAiBoothScreenUi(data.screenUi),
    screenUiByStationId: normalizeAiBoothScreenUiByStationId(
        data.screenUiByStationId,
        boothStationIds,
        data.screenUi,
    ),
    topics: Array.isArray(data.topics) ?
      data.topics.map((topic, index) => normalizeAiBoothTopic(topic, index)) :
      [],
    activations: Array.isArray(data.activations) ?
      data.activations.map((activation, index) => normalizeAiBoothActivation(activation, index)) :
      [],
    publicAssets: normalizeAiBoothPublicAssets(data.publicAssets),
    golf: normalizeAiBoothGolfConfig(data.golf, general),
    intake: serializeAiBoothIntakeSettings(data.intake),
    agent: normalizeAiBoothAgent(data.agent, boothStationIds),
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    createdBy: isPlainObject(data.createdBy) ? data.createdBy : null,
    updatedBy: isPlainObject(data.updatedBy) ? data.updatedBy : null,
  };
}

function compareAiBoothEvents(left, right) {
  const leftTime = Date.parse(left.updatedAt || left.createdAt || "") || 0;
  const rightTime = Date.parse(right.updatedAt || right.createdAt || "") || 0;

  if (rightTime !== leftTime) {
    return rightTime - leftTime;
  }

  return cleanAiBoothText(left?.general?.eventName, 140)
      .localeCompare(cleanAiBoothText(right?.general?.eventName, 140));
}

function sendFunctionError(res, error) {
  const status = Number(error?.httpErrorCode?.status) || 500;
  const code = String(error?.code || "internal");
  const message = error?.message || "Internal error";

  res.status(status).json({
    error: {
      status: code,
      message,
    },
  });
}

function handleHttpFunction(handler, runtimeOptions = null, {noStore = false} = {}) {
  const builder = runtimeOptions ? functions.runWith(runtimeOptions) : functions;
  return builder.https.onRequest(async (req, res) => {
    setCorsHeaders(req, res);
    if (noStore) res.set("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    if (req.method !== "POST") {
      res.status(405).json({
        error: {
          status: "method-not-allowed",
          message: "Method not allowed",
        },
      });
      return;
    }

    const data = getRequestData(req);

    try {
      const result = await handler(data, req);
      res.status(200).json({result});
    } catch (error) {
      sendFunctionError(res, error);
    }
  });
}

function cleanProfile(input) {
  const clean = JSON.parse(JSON.stringify(input || {}));
  delete clean.password;
  delete clean.Password;
  delete clean.Email;
  delete clean.email;
  delete clean.token;
  // Login policy and its session version are managed by the dedicated MFA endpoint.
  delete clean.loginMfa;
  // Affiliate rates use a dedicated administrator endpoint with revision checks.
  delete clean.eventChargingAffiliate;
  // Mailbox state is maintained by the provisioning service, never profile input.
  delete clean.workspaceMailbox;
  return clean;
}

function normalizeProfileSupportPhoneNumbers(profile = {}) {
  const role = String(profile.role || "").trim().toLowerCase();
  if (role !== "partner" && profile.partner !== true) return [];
  try {
    return normalizeSupportNumbers(profile.supportPhoneNumbers);
  } catch {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Support phone numbers must include a country code, such as +19179939355.",
    );
  }
}

function isChargeDropsClientProfile(profile) {
  return profile?.product === "chargedrops" ||
    profile?.portalBrand === "chargedrops" ||
    profile?.products?.chargedrops === true;
}

function normalizeUsername(u) {
  return String(u || "").trim().toLowerCase();
}

function isValidUsername(u) {
  return /^[a-z0-9._-]+$/.test(u);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function getDashboardLoginUrl() {
  return String(process.env.DASHBOARD_LOGIN_URL || DEFAULT_DASHBOARD_LOGIN_URL).trim() ||
    DEFAULT_DASHBOARD_LOGIN_URL;
}

function buildCustomClaimsFromProfile(profile) {
  const source = profile || {};
  const username = normalizeUsername(source.username);
  const clientId = String(source.clientId || "").trim().toUpperCase();
  const role = String(
      source.role || (username === "chargerent" ? "admin" : "user"),
  ).trim().toLowerCase() || "user";
  const rawCommands = source.commands || source.Commands || {};
  const commands = Object.fromEntries(
      Object.entries(rawCommands).map(([key, value]) => [key, value === true]),
  );

  return {
    username,
    clientId,
    role,
    commands,
  };
}

function getAuthClientId(authState) {
  return String(authState?.profile?.clientId || "").trim().toUpperCase();
}

function canAccessMediaAsset(authState, asset) {
  if (!asset) {
    return false;
  }

  if (authState?.isAdmin) {
    return true;
  }

  if (asset.visibility === "global") {
    return true;
  }

  const authClientId = getAuthClientId(authState);
  const ownerClientId = String(asset.ownerClientId || "").trim().toUpperCase();
  return !!authClientId && ownerClientId === authClientId;
}

function canArchiveMediaAsset(authState, asset) {
  if (!asset) {
    return false;
  }

  if (authState?.isAdmin) {
    return true;
  }

  if (asset.visibility === "global") {
    return false;
  }

  return canAccessMediaAsset(authState, asset);
}

function canManageMediaForKiosk(authState, kiosk) {
  if (authState?.isAdmin) {
    return true;
  }

  if (!hasMediaFeature(authState)) {
    return false;
  }

  const authClientId = getAuthClientId(authState);
  if (!authClientId) {
    return false;
  }

  const kioskClient = String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim().toUpperCase();
  const kioskRep = String(kiosk?.info?.rep || "").trim().toUpperCase();
  return kioskClient === authClientId || kioskRep === authClientId;
}

function resolveMediaModeValue(currentMode) {
  const rawMode = String(currentMode || "").trim();

  if (rawMode && rawMode === rawMode.toLowerCase()) {
    return "media";
  }

  return "MEDIA";
}

function serializeFirestoreTimestamp(value) {
  if (!value) return null;

  if (typeof value?.toDate === "function") {
    return value.toDate().toISOString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return String(value);
}

function serializeMediaAssetSnapshot(docSnap) {
  const asset = docSnap.data() || {};

  return {
    id: docSnap.id,
    name: String(asset.name || ""),
    contentType: String(asset.contentType || ""),
    kind: String(asset.kind || "other"),
    size: Number(asset.size || 0),
    visibility: String(asset.visibility || "client"),
    ownerClientId: String(asset.ownerClientId || ""),
    bucketName: String(asset.bucketName || ""),
    storagePath: String(asset.storagePath || ""),
    downloadUrl: String(asset.downloadUrl || ""),
    createdByUid: String(asset.createdByUid || ""),
    createdByUsername: String(asset.createdByUsername || ""),
    clientTag: String(asset.clientTag || ""),
    locationTag: String(asset.locationTag || ""),
    active: asset.active !== false,
    createdAt: serializeFirestoreTimestamp(asset.createdAt),
    updatedAt: serializeFirestoreTimestamp(asset.updatedAt),
    targetType: String(asset.targetType || "CK48"),
  };
}

function serializeV1MediaAssignmentSnapshot(docSnap) {
  const assignment = docSnap.data() || {};

  return {
    stationid: normalizeStationId(assignment.stationid || docSnap.id),
    provisionid: String(assignment.provisionid || ""),
    hardwareType: String(assignment.hardwareType || "CK50"),
    clientId: String(assignment.clientId || ""),
    repId: String(assignment.repId || ""),
    active: assignment.active === true,
    loop: assignment.loop !== false,
    assetIds: Array.isArray(assignment.assetIds) ? assignment.assetIds : [],
    playlist: Array.isArray(assignment.playlist) ? assignment.playlist : [],
    updatedAt: serializeFirestoreTimestamp(assignment.updatedAt),
    assignedAt: serializeFirestoreTimestamp(assignment.assignedAt),
    clearedAt: serializeFirestoreTimestamp(assignment.clearedAt),
  };
}

function canAccessV1MediaAssignment(authState, assignment) {
  if (authState?.isAdmin) {
    return true;
  }

  const authClientId = getAuthClientId(authState);
  if (!authClientId) {
    return false;
  }

  return [assignment?.clientId, assignment?.repId]
      .map((value) => String(value || "").trim().toUpperCase())
      .includes(authClientId);
}

function serializeFirmwareReleaseSnapshot(docSnap) {
  const release = docSnap.data() || {};

  return {
    id: docSnap.id,
    target: normalizeFirmwareTarget(release.target),
    version: String(release.version || ""),
    name: String(release.name || release.fileName || ""),
    fileName: String(release.fileName || ""),
    contentType: String(release.contentType || "application/octet-stream"),
    size: Number(release.size || 0),
    bucketName: String(release.bucketName || STORAGE_BUCKET),
    storagePath: String(release.storagePath || ""),
    crc32c: String(release.crc32c || ""),
    md5Hash: String(release.md5Hash || ""),
    status: String(release.status || "draft"),
    active: release.active === true,
    createdByUid: String(release.createdByUid || ""),
    createdByUsername: String(release.createdByUsername || ""),
    createdAt: serializeFirestoreTimestamp(release.createdAt),
    updatedAt: serializeFirestoreTimestamp(release.updatedAt),
    activatedAt: serializeFirestoreTimestamp(release.activatedAt),
  };
}

function normalizeMediaTagValue(value, maxLength = 160) {
  return String(value || "").trim().slice(0, maxLength);
}

function chunkArray(values, size) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function hasStationEditFeature(authState) {
  const commands = authState?.profile?.commands || authState?.profile?.Commands || {};
  return authState?.isAdmin || commands.edit === true || commands["client edit"] === true;
}

function canEditKiosk(authState, kiosk) {
  if (authState.isAdmin) return true;
  if (!hasStationEditFeature(authState)) return false;
  const clientId = String(authState.profile?.clientId || "").trim().toUpperCase();
  const partner = authState.profile?.partner === true || authState.profile?.role === 'partner';
  const scope = partner ? kiosk?.info?.rep : kiosk?.info?.client || kiosk?.info?.clientId;
  return Boolean(clientId) && String(scope || '').trim().toUpperCase() === clientId;
}

const clientStationWorkspace = createClientStationWorkspace({
  db, HttpsError: functions.https.HttpsError,
  isV2: isNewSchemaKioskDocument, canEdit: canEditKiosk,
  prepareShared: async (kiosk, sections, autoGeocode, previous) => {
    const next = {...kiosk};
    if (sections.includes('info')) {
      next.info = normalizeKioskInfoForSchema(next.info, true);
      if (autoGeocode && hasAddressChanged(previous.info, next.info)) {
        const coordinates = await geocodeKioskAddress(next.info);
        if (coordinates) Object.assign(next.info, coordinates);
      }
    }
    if (sections.includes('marketingoptions')) next.marketingoptions = normalizeMarketingOptions(next.marketingoptions);
    if (sections.some(section => ['hardware', 'pricing'].includes(section)) && (next.pricing?.phoneCheckout === true || next.pricing?.barcodeCheckout === true)) {
      if (next.hardware?.checkoutExecution !== 'local' || next.hardware?.billingOwner !== 'local_station_v1') {
        throw new functions.https.HttpsError('failed-precondition', `${next.stationid}: ${next.pricing?.barcodeCheckout === true ? 'Barcode' : 'Phone'} checkout requires a locally controlled station. Update shared Hardware first.`);
      }
      next.pricing.touch = true;
    }
    return recalculateKioskTotals(next);
  },
});

function canLockKiosk(authState, kiosk) {
  if (authState.isAdmin) {
    return true;
  }

  const userClientId = String(authState.profile?.clientId || "").trim();
  if (!userClientId) {
    return false;
  }

  const kioskClient = String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim();
  const kioskRep = String(kiosk?.info?.rep || "").trim();
  const canAccessKiosk = kioskClient === userClientId || kioskRep === userClientId;

  if (!canAccessKiosk) {
    return false;
  }

  const commands = authState.profile?.commands || authState.profile?.Commands || {};
  if (commands.lock !== true) {
    return false;
  }

  return true;
}

async function syncCustomClaimsForProfile(uid, profile) {
  const claims = buildCustomClaimsFromProfile(profile);
  await admin.auth().setCustomUserClaims(uid, claims);
  return claims;
}

function normalizeCountry(country) {
  const value = String(country || "").trim().toUpperCase();
  if (value === "CA" || value === "CAN" || value === "CANADA") return "CA";
  if (value === "FR" || value === "FRA" || value === "FRANCE" || value === "EUR") return "FR";
  return "US";
}

function normalizeAiBoothPaymentType(paymentType) {
  return String(paymentType || "").trim().toLowerCase() === "stripe" ?
    "stripe" :
    DEFAULT_AI_BOOTH_PAYMENT_TYPE;
}

function prefixForCountry(country) {
  return COUNTRY_PREFIXES[normalizeCountry(country)] || "US";
}

function buildQrUrl(stationid) {
  return `https://chargerent.online/stations/qr?id=${stationid}`;
}

function extractStationId(docSnap) {
  const data = docSnap.data() || {};
  return String(data.stationid || docSnap.id || "").trim().toUpperCase();
}

function buildReservedStationSequenceSet(reservedStationIds, prefix) {
  const reservedNumbers = new Set();

  (reservedStationIds || []).forEach((stationid) => {
    const normalizedStationid = normalizeStationId(stationid);
    const match = normalizedStationid.match(new RegExp(`^${prefix}(\\d{4})$`));
    if (match) {
      reservedNumbers.add(Number(match[1]));
    }
  });

  return reservedNumbers;
}

function normalizeKioskType(value) {
  return String(value || "").trim().toUpperCase();
}

function isAiBoothKioskType(value) {
  return normalizeKioskType(value) === AI_BOOTH_KIOSK_TYPE;
}

function isAiBoothStationId(stationid) {
  return /^(CA|FR|US)9\d{3}$/.test(normalizeStationId(stationid));
}

function getRequestedKioskType(data, stationid = "") {
  const explicitType = normalizeKioskType(
      data?.kioskType || data?.hardwareType || data?.type,
  );
  if (explicitType) {
    return explicitType;
  }

  return isAiBoothStationId(stationid) ? AI_BOOTH_KIOSK_TYPE : "";
}

function getStationSequenceConfig(options = {}) {
  if (options?.aiBooth === true || isAiBoothKioskType(options?.kioskType)) {
    return {
      label: "AI booth",
      start: AI_BOOTH_STATION_SEQUENCE_START,
      maxExclusive: 10000,
    };
  }

  return {
    label: "standard kiosk",
    start: STATION_SEQUENCE_START,
    maxExclusive: AI_BOOTH_STATION_SEQUENCE_START,
  };
}

function findNextStationId(docSnaps, country, reservedStationIds = [], options = {}) {
  const prefix = prefixForCountry(country);
  const sequence = getStationSequenceConfig(options);
  let next = sequence.start;
  const occupiedNumbers = buildReservedStationSequenceSet(
      reservedStationIds,
      prefix,
  );

  docSnaps.forEach((docSnap) => {
    const stationid = extractStationId(docSnap);
    const match = stationid.match(new RegExp(`^${prefix}(\\d{4})$`));
    if (match) {
      const stationNumber = Number(match[1]);
      if (
        stationNumber < sequence.start ||
        (sequence.maxExclusive && stationNumber >= sequence.maxExclusive)
      ) {
        return;
      }
      occupiedNumbers.add(stationNumber);
      next = Math.max(next, stationNumber + 1);
    }
  });

  while (occupiedNumbers.has(next)) {
    next += 1;
  }

  if (sequence.maxExclusive && next >= sequence.maxExclusive) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        `No ${sequence.label} station IDs are available for ${prefix}.`,
    );
  }

  return `${prefix}${String(next).padStart(4, "0")}`;
}

async function getActiveStationReservations(country = "") {
  const requestedCountry = String(country || "").trim();
  const normalizedCountry = requestedCountry ?
    normalizeCountry(requestedCountry) :
    "";
  const snapshot = await db.collection(STATION_RESERVATIONS_COLLECTION).get();
  const reservations = [];

  snapshot.docs.forEach((docSnap) => {
    const data = docSnap.data() || {};
    const stationid = normalizeStationId(data.stationid || docSnap.id);
    if (!stationid) return;
    if (data.active === false) return;

    const reservationCountry = normalizeCountry(
        data.country || getCountryFromStationId(stationid) || "US",
    );
    if (normalizedCountry && reservationCountry !== normalizedCountry) return;

    reservations.push({
      stationid,
      country: reservationCountry,
      reason: String(data.reason || "").trim(),
      active: true,
      createdAt: data.createdAt || null,
      createdBy: String(data.createdBy || "").trim(),
      updatedAt: data.updatedAt || null,
      updatedBy: String(data.updatedBy || "").trim(),
    });
  });

  reservations.sort((left, right) => left.stationid.localeCompare(right.stationid));
  return reservations;
}

function buildReservedStationIdSet(reservations) {
  return new Set((reservations || []).map((reservation) => reservation.stationid));
}

function buildStationReservationConflictMessage(
    stationid,
    nextStationid,
    reservations,
) {
  const normalizedStationid = normalizeStationId(stationid);
  const reservation = (reservations || []).find(
      (entry) => entry.stationid === normalizedStationid,
  );

  if (reservation) {
    const reasonSuffix = reservation.reason ?
      ` (${reservation.reason})` :
      "";
    return `Station ${normalizedStationid} is reserved${reasonSuffix}. Next station is ${nextStationid}.`;
  }

  return `Station ${normalizedStationid} is no longer available. Next station is ${nextStationid}.`;
}

function extractProvisionId(docSnap) {
  const data = docSnap.data() || {};
  return String(data.provisionid || docSnap.id || "").trim();
}

function findNextProvisionId(docSnaps) {
  let next = Math.floor(Date.now() / 1000);

  docSnaps.forEach((docSnap) => {
    const provisionid = extractProvisionId(docSnap);
    const match = provisionid.match(/^id-(\d{10})$/);
    if (match) {
      next = Math.max(next, Number(match[1]) + 1);
    }
  });

  return `id-${String(next).padStart(10, "0")}`;
}

function normalizeStationId(stationid) {
  return String(stationid || "").trim().toUpperCase();
}

function getCountryFromStationId(stationid) {
  const normalized = normalizeStationId(stationid);
  if (normalized.startsWith("CA")) return "CA";
  if (normalized.startsWith("FR")) return "FR";
  if (normalized.startsWith("US")) return "US";
  return "";
}

function isBindingStationId(stationid, country = "") {
  const normalizedStationid = normalizeStationId(stationid);
  if (!normalizedStationid) return false;

  if (country) {
    const prefix = prefixForCountry(country);
    return new RegExp(`^${prefix}\\d{4}$`).test(normalizedStationid);
  }

  return /^(CA|FR|US)\d{4}$/.test(normalizedStationid);
}

function buildInvalidStationIdMessage(stationid, country = "") {
  const normalizedStationid = normalizeStationId(stationid);
  const prefix = country ? prefixForCountry(country) : "CA, FR, or US";
  const formatSuffix = country ? `${prefix}####` : "CA####, FR####, or US####";
  return `Station ${normalizedStationid} is invalid. Expected format ${formatSuffix}.`;
}

function normalizeModuleId(moduleId) {
  return String(moduleId || "").trim();
}

function isNewSchemaKioskDocument(kiosk) {
  if (!kiosk) return false;
  if (kiosk.isNewSchema === true) return true;

  if (/^((CA|FR|US)8\d{3}|(CAB|FRB|USB)\d{4})$/.test(normalizeStationId(kiosk.stationid).toUpperCase())) {
    return true;
  }

  const hardwareType = String(kiosk?.hardware?.type || "").trim().toUpperCase();
  if (NEW_KIOSK_TYPES.has(hardwareType)) {
    return true;
  }

  const modules = Array.isArray(kiosk?.modules) ? kiosk.modules : [];
  return modules.some((module) => Array.isArray(module?.slots));
}

function moduleIdsMatch(left, right) {
  const leftId = normalizeModuleId(left);
  const rightId = normalizeModuleId(right);

  if (!leftId || !rightId) {
    return false;
  }

  return leftId === rightId ||
    `1000${leftId}` === rightId ||
    leftId === rightId.replace(/^1000/, "");
}

function isV2ModuleId(moduleId) {
  return /^\d{15,}$/.test(normalizeModuleId(moduleId));
}

function collectV2ModuleIds(modules) {
  const ids = new Set();
  const normalizedModules = Array.isArray(modules) ? modules : [];

  normalizedModules.forEach((module) => {
    const moduleId = normalizeModuleId(module?.id);
    if (!isV2ModuleId(moduleId)) {
      return;
    }

    ids.add(moduleId);
  });

  return Array.from(ids);
}

function syncModuleOrder(hardware, moduleIds) {
  const currentHardware = isPlainObject(hardware) ? hardware : {};
  const savedOrder = Array.isArray(currentHardware.moduleOrder) ?
    currentHardware.moduleOrder.map(normalizeModuleId).filter(Boolean) :
    [];
  const activeModuleIds = Array.isArray(moduleIds) ?
    moduleIds.map(normalizeModuleId).filter(Boolean) :
    [];
  const orderedIds = savedOrder.filter((savedId) =>
    activeModuleIds.some((moduleId) => moduleIdsMatch(savedId, moduleId)),
  );

  activeModuleIds.forEach((moduleId) => {
    if (!orderedIds.some((savedId) => moduleIdsMatch(savedId, moduleId))) {
      orderedIds.push(moduleId);
    }
  });

  return {
    ...currentHardware,
    moduleOrder: orderedIds,
  };
}

function recalculateKioskTotals(kiosk) {
  const configuredPower = Number(kiosk?.hardware?.power);
  const fullThreshold = Number.isFinite(configuredPower) ?
    configuredPower :
    DEFAULT_KIOSK_POWER_THRESHOLD;
  const modules = Array.isArray(kiosk?.modules) ? kiosk.modules : [];

  let count = 0;
  let slotscount = 0;
  let lockcount = 0;
  let total = 0;
  let full = 0;
  let empty = 0;
  let slot = 0;
  let charging = 0;

  const normalizedModules = modules.map((module) => {
    const slots = Array.isArray(module?.slots) ? module.slots : [];
    const moduleLockCount = slots.reduce(
        (sum, entry) => sum + (entry?.lock ? 1 : 0),
        0,
    );

    slotscount += slots.length;
    lockcount += moduleLockCount;

    slots.forEach((entry) => {
      const status = Number(entry?.status);
      const batteryLevel = Number(entry?.batteryLevel);
      const chargingCurrent = Number(
          entry?.chargingCurrent ?? entry?.chargeCurrent ?? 0,
      );
      const hasCharger = status === 1 && Number(entry?.sn) !== 0;

      if (status === 1) total += 1;
      if (status === 0) slot += 1;
      if (chargingCurrent > 0) charging += 1;

      if (!hasCharger) return;

      if (batteryLevel >= fullThreshold) {
        full += 1;
        if (!entry?.lock) count += 1;
      } else {
        empty += 1;
      }
    });

    return {
      ...module,
      lock: moduleLockCount,
    };
  });

  const nextKiosk = {
    ...kiosk,
    modules: normalizedModules,
    count,
    slotscount,
    lockcount,
    zerocount: Number(kiosk?.zerocount || 0),
    chargers: count === 0 ? "soldout" : count,
    total,
    full,
    empty,
    slot,
    charging,
  };

  const fanStation = normalizeKioskType(kiosk?.hardware?.type) === ctf7.MODEL;
  const moduleIds = fanStation ? normalizedModules.map((module) => module.id) :
    collectV2ModuleIds(normalizedModules);
  if (fanStation) {
    nextKiosk.hardware = {...nextKiosk.hardware, modules: normalizedModules.length,
      capacity: ctf7.CAPACITY * normalizedModules.length, protocol: ctf7.PROTOCOL};
    const summary = ctf7.summarizeKiosk(nextKiosk);
    summary.hardware = syncModuleOrder(summary.hardware, moduleIds);
    return summary;
  }
  if (moduleIds.length > 0) {
    nextKiosk.moduleIds = moduleIds;
    nextKiosk.hardware = syncModuleOrder(nextKiosk.hardware, moduleIds);
  }

  return nextKiosk;
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function buildStorageDownloadUrl(storagePath, downloadToken, bucketName = STORAGE_BUCKET) {
  return (
    `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/` +
    `${encodeURIComponent(storagePath)}?alt=media&token=${encodeURIComponent(downloadToken)}`
  );
}

function getKioskInfoAddress(info) {
  return String(info?.address || info?.stationaddress || "").trim();
}

function normalizeKioskInfoForSchema(info, useAddressField = false) {
  const normalizedInfo = clonePlain(info) || {};
  const address = getKioskInfoAddress(normalizedInfo);

  if (useAddressField) {
    delete normalizedInfo.stationaddress;
    normalizedInfo.address = address;
    return normalizedInfo;
  }

  delete normalizedInfo.address;
  normalizedInfo.stationaddress = address;
  return normalizedInfo;
}

function getGoogleMapsApiKey() {
  return String(process.env.GOOGLE_MAPS_API_KEY || "").trim();
}

function requireGoogleMapsApiKey() {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Google Places is not configured for the dashboard.",
    );
  }
  return apiKey;
}

function googleAddressPart(components, type, short = false) {
  const component = (Array.isArray(components) ? components : [])
      .find((entry) => Array.isArray(entry?.types) && entry.types.includes(type));
  return String((short ? component?.short_name : component?.long_name) || "").trim();
}

async function fetchGooglePlacesJson(url, options = undefined) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new functions.https.HttpsError(
        "unavailable",
        "Google Places is temporarily unavailable.",
    );
  }
  const payload = await response.json();
  if (!["OK", "ZERO_RESULTS"].includes(String(payload?.status || ""))) {
    console.error("Google Places request failed", {
      status: payload?.status || "UNKNOWN",
    });
    throw new functions.https.HttpsError(
        "unavailable",
        "Google Places could not complete the request.",
    );
  }
  return payload;
}

async function searchChargeDropsPlacesImpl(data) {
  const queryText = String(data?.query || "").trim().slice(0, 160);
  const city = String(data?.city || "").trim().slice(0, 120);
  const countryCode = String(data?.countryCode || "").trim().toLowerCase();
  if (queryText.length < 2 || !city) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "A venue search and ChargeDrops city are required.",
    );
  }

  const apiKey = requireGoogleMapsApiKey();
  const input = `${queryText}, ${city}`;
  const params = new URLSearchParams({
    input,
    types: "establishment",
    key: apiKey,
  });
  if (/^[a-z]{2}$/.test(countryCode)) {
    params.set("components", `country:${countryCode}`);
  }
  const payload = await fetchGooglePlacesJson(
      `https://maps.googleapis.com/maps/api/place/autocomplete/json?${params.toString()}`,
  );
  const places = (payload.predictions || []).slice(0, 8).map((prediction) => ({
    placeId: String(prediction.place_id || ""),
    name: String(prediction.structured_formatting?.main_text || prediction.description || ""),
    formattedAddress: String(
        prediction.structured_formatting?.secondary_text || prediction.description || "",
    ),
  })).filter((place) => place.placeId && place.name);
  return {ok: true, places};
}

async function getChargeDropsPlaceImpl(data) {
  const placeId = String(data?.placeId || "").trim();
  if (!placeId || placeId.length > 300) {
    throw new functions.https.HttpsError("invalid-argument", "A valid Google Place ID is required.");
  }
  const apiKey = requireGoogleMapsApiKey();
  const params = new URLSearchParams({
    place_id: placeId,
    fields: [
      "place_id",
      "name",
      "formatted_address",
      "formatted_phone_number",
      "website",
      "url",
      "geometry",
      "opening_hours",
      "address_components",
    ].join(","),
    key: apiKey,
  });
  const payload = await fetchGooglePlacesJson(
      `https://maps.googleapis.com/maps/api/place/details/json?${params.toString()}`,
  );
  const result = payload.result || {};
  const location = result.geometry?.location || {};
  const components = result.address_components || [];
  const place = {
    placeId: String(result.place_id || placeId),
    venueName: String(result.name || "").trim(),
    address: String(result.formatted_address || "").trim(),
    phone: String(result.formatted_phone_number || "").trim(),
    website: String(result.website || "").trim(),
    googleMapsUrl: String(result.url || "").trim(),
    openingHours: Array.isArray(result.opening_hours?.weekday_text) ?
      result.opening_hours.weekday_text.map((value) => String(value)) : [],
    lat: Number.isFinite(Number(location.lat)) ? Number(location.lat) : null,
    lng: Number.isFinite(Number(location.lng)) ? Number(location.lng) : null,
    city: googleAddressPart(components, "locality") ||
      googleAddressPart(components, "postal_town") ||
      googleAddressPart(components, "administrative_area_level_2"),
    state: googleAddressPart(components, "administrative_area_level_1", true),
    postalCode: googleAddressPart(components, "postal_code"),
    country: googleAddressPart(components, "country"),
    countryCode: googleAddressPart(components, "country", true),
  };
  if (!place.venueName || !place.address || place.lat === null || place.lng === null) {
    throw new functions.https.HttpsError(
        "not-found",
        "Google did not return a complete venue location.",
    );
  }
  return {ok: true, place};
}

function getChargeDropsFirestore() {
  let chargeDropsApp = admin.apps.find((app) => app.name === CHARGEDROPS_APP_NAME);
  if (!chargeDropsApp) {
    chargeDropsApp = admin.initializeApp({projectId: CHARGEDROPS_PROJECT_ID}, CHARGEDROPS_APP_NAME);
  }
  return chargeDropsApp.firestore();
}

function assertChargeDropsLocationProfile(profile) {
  const city = profile?.chargedrops?.city || {};
  const location = profile?.chargedrops?.location || {};
  const placeId = String(location.placeId || "").trim();
  const venueName = String(location.venueName || "").trim();
  const address = String(location.address || "").trim();
  const citySlug = String(city.slug || "").trim().toLowerCase();
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  if (!placeId || !venueName || !address || !citySlug || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "The ChargeDrops client profile is missing a verified venue or city.",
    );
  }
  return {city, location, placeId, venueName, address, citySlug, lat, lng};
}

async function syncChargeDropsVenueImpl(data, authState) {
  const prepareOnly = data?.prepareOnly === true;
  const uid = String(data?.uid || "").trim();
  if (!uid) {
    throw new functions.https.HttpsError("invalid-argument", "A ChargeDrops client is required.");
  }

  const profileRef = db.collection("users").doc(uid);
  const profileSnap = await profileRef.get();
  if (!profileSnap.exists) {
    throw new functions.https.HttpsError("not-found", "The ChargeDrops client account was not found.");
  }
  const profile = profileSnap.data() || {};
  if (!isChargeDropsClientProfile(profile)) {
    throw new functions.https.HttpsError("failed-precondition", "This account is not a ChargeDrops client.");
  }

  const {location, placeId, venueName, address, citySlug, lat, lng} =
    assertChargeDropsLocationProfile(profile);
  const chargeDropsDb = getChargeDropsFirestore();

  try {
    const existingSnap = await chargeDropsDb.collection("venues")
        .where("place_id", "==", placeId)
        .limit(1)
        .get();
    const existingDoc = existingSnap.docs[0] || null;
    const venueId = existingDoc?.id || crypto.createHash("sha256")
        .update(placeId)
        .digest("hex")
        .slice(0, 28);
    const venueRef = chargeDropsDb.collection("venues").doc(venueId);
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    const venueData = {
      venueName,
      place_id: placeId,
      address,
      citySlug,
      phone: String(location.phone || "").trim(),
      website: String(location.website || "").trim(),
      googleMapsUrl: String(location.googleMapsUrl || "").trim(),
      opening_hours_text: Array.isArray(location.openingHours) ?
        location.openingHours.map((value) => String(value)) : [],
      lat,
      lng,
      active: true,
      clientId: String(profile.clientId || "").trim().toUpperCase(),
      regionalPartnerId: String(profile.regionalPartnerId || "").trim().toUpperCase(),
      onboardingSource: "chargerent-client-dashboard",
      onboardingUserUid: uid,
      updatedAt: timestamp,
      updatedBy: normalizeUsername(authState.profile?.username),
    };
    if (!existingDoc) {
      Object.assign(venueData, {
        comingSoon: true,
        status: "coming_soon",
        sortOrder: 100,
        stationDetails: [],
        stationIds: [],
        totalChargersAvailable: 0,
        totalSlotsFree: 0,
        createdAt: timestamp,
      });
    }

    await venueRef.set(venueData, {merge: true});
    await profileRef.update({
      "chargedrops.publicVenueId": venueId,
      "chargedrops.onboarding.publicMapStatus": "published",
      "chargedrops.onboarding.publicMapSyncedAt": timestamp,
      updatedAt: timestamp,
    });
    const notificationProfile = {
      ...profile,
      chargedrops: {
        ...(profile.chargedrops || {}),
        publicVenueId: venueId,
        onboarding: {
          ...(profile.chargedrops?.onboarding || {}),
          publicMapStatus: "published",
        },
      },
    };
    let partnerNotification = {status: "deferred", reason: "preparation-only"};
    if (!prepareOnly) {
      partnerNotification = {status: "unknown"};
      try {
        partnerNotification = await chargeDropsPartnerNotifications.notify({
          clientUid: uid,
          clientProfile: notificationProfile,
          eventType: "coming_soon_published",
          eventKey: venueId,
          actorUid: authState.uid,
        });
      } catch (notificationError) {
        console.error("ChargeDrops map partner notification failed", {
          uid,
          venueId,
          code: notificationError?.code || "unknown",
        });
      }
    }

    return {
      ok: true,
      venueId,
      created: !existingDoc,
      comingSoon: existingDoc ? existingDoc.data()?.comingSoon === true : true,
      partnerNotification,
    };
  } catch (error) {
    console.error("ChargeDrops venue sync failed", {
      code: error?.code || "unknown",
      uid,
      projectId: CHARGEDROPS_PROJECT_ID,
    });
    if (error instanceof functions.https.HttpsError) throw error;
    throw new functions.https.HttpsError(
        "failed-precondition",
        "The client account was created, but ChargeDrops map publishing is not authorized yet.",
    );
  }
}

async function validateChargeDropsPartner(profile) {
  const requestedUid = String(profile?.regionalPartnerUid || "").trim();
  const requestedClientId = String(
      profile?.regionalPartnerId || "",
  ).trim().toUpperCase();
  if (requestedClientId === HOUSE_REGIONAL_PARTNER_ID) {
    return {
      uid: "",
      clientId: HOUSE_REGIONAL_PARTNER_ID,
      type: COMPANY_MANAGED_PARTNER_TYPE,
    };
  }
  let partnerDoc = null;
  if (requestedUid) {
    const snapshot = await db.collection("users").doc(requestedUid).get();
    if (snapshot.exists) partnerDoc = snapshot;
  }
  if (!partnerDoc && requestedClientId) {
    const snapshot = await db.collection("users")
        .where("clientId", "==", requestedClientId)
        .limit(5)
        .get();
    partnerDoc = snapshot.docs.find((doc) => {
      const candidate = doc.data() || {};
      return candidate.active !== false &&
        (candidate.role === "partner" || candidate.partner === true);
    }) || null;
  }
  const partner = partnerDoc?.data() || {};
  const partnerClientId = String(partner.clientId || "").trim().toUpperCase();
  const partnerEmail = String(partner?.contact?.email || "").trim();
  const validPartner = partnerDoc && partner.active !== false &&
    (partner.role === "partner" || partner.partner === true) &&
    partnerClientId && isValidEmail(partnerEmail);
  if (!validPartner ||
      (requestedClientId && requestedClientId !== partnerClientId)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Choose an active regional partner with a valid contact email.",
    );
  }
  return {uid: partnerDoc.id, clientId: partnerClientId, type: "regional_partner"};
}

async function notifyChargeDropsPartnerSafely(notification) {
  try {
    return await chargeDropsPartnerNotifications.notify(notification);
  } catch (error) {
    console.error("ChargeDrops partner notification failed", {
      clientUid: String(notification?.clientUid || ""),
      eventType: String(notification?.eventType || ""),
      code: error?.code || "unknown",
    });
    return {status: "unknown"};
  }
}

async function createChargeDropsClientImpl(data, authState) {
  const prepareOnly = data?.prepareOnly === true;
  const inputProfile = cleanProfile(data?.profile || {});
  if (!isChargeDropsClientProfile(inputProfile)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "A ChargeDrops client profile is required.",
    );
  }
  assertChargeDropsLocationProfile(inputProfile);
  const partner = await validateChargeDropsPartner(inputProfile);
  const clientRevenueShare = Number(
      inputProfile.revShare ?? inputProfile.commission,
  );
  if (!Number.isFinite(clientRevenueShare) ||
      clientRevenueShare < 0 || clientRevenueShare > 100) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Client revenue share must be between 0 and 100 percent.",
    );
  }
  const companyManaged = partner.type === COMPANY_MANAGED_PARTNER_TYPE;
  const profile = {
    ...inputProfile,
    regionalPartnerUid: partner.uid,
    regionalPartnerId: partner.clientId,
    regionalPartnerType: partner.type,
    ...(companyManaged ? {
      partnerRevenueShare: "0",
      chargedrops: {
        ...(inputProfile.chargedrops || {}),
        revenueAllocation: buildCompanyManagedRevenueAllocation(clientRevenueShare),
      },
    } : {}),
  };
  const creation = await createAuthUserAndProfileImpl({
    ...data,
    profile,
    sendCredentials: !prepareOnly,
    includePartnerKit: false,
  }, authState);
  const clientUid = creation.uid;
  const partnerNotifications = [];
  if (!prepareOnly) {
    partnerNotifications.push(await notifyChargeDropsPartnerSafely({
      clientUid,
      clientProfile: profile,
      eventType: "onboarding_started",
      eventKey: clientUid,
      actorUid: authState.uid,
    }));
    if (creation.credentialsEmailSent) {
      partnerNotifications.push(await notifyChargeDropsPartnerSafely({
        clientUid,
        clientProfile: profile,
        eventType: "client_invitation_sent",
        eventKey: clientUid,
        actorUid: authState.uid,
      }));
    }
  }

  let venueSync = null;
  let venueSyncError = "";
  try {
    venueSync = await syncChargeDropsVenueImpl({uid: clientUid, prepareOnly}, authState);
    if (venueSync?.partnerNotification) {
      partnerNotifications.push(venueSync.partnerNotification);
    }
  } catch (error) {
    venueSyncError = error?.message ||
      "The Coming Soon location could not be published.";
  }

  return {
    ...creation,
    prepareOnly,
    regionalPartnerUid: partner.uid,
    regionalPartnerId: partner.clientId,
    regionalPartnerType: partner.type,
    venueSync,
    venueSyncError,
    partnerNotifications,
  };
}

async function listChargeDropsPartnerNotificationsImpl() {
  const snapshot = await db.collection(
      CHARGEDROPS_PARTNER_NOTIFICATIONS_COLLECTION,
  ).orderBy("updatedAt", "desc").limit(500).get();
  return {
    notifications: snapshot.docs.map((docSnapshot) => {
      const notification = docSnapshot.data() || {};
      return {
        id: docSnapshot.id,
        clientUid: String(notification.clientUid || ""),
        clientId: String(notification.clientId || ""),
        eventType: String(notification.eventType || ""),
        stage: String(notification.stage || ""),
        status: String(notification.status || "unknown"),
        reason: String(notification.reason || ""),
        attempts: Number(notification.attempts || 0),
        updatedAt: serializeFirestoreTimestamp(notification.updatedAt),
        sentAt: serializeFirestoreTimestamp(notification.sentAt),
      };
    }),
  };
}

async function updateChargeDropsOnboardingMilestoneImpl(data, authState) {
  const uid = String(data?.uid || "").trim();
  const milestone = String(data?.milestone || "").trim();
  const supportedMilestones = new Set([
    "installation_scheduled",
    "kiosk_installed",
    "location_live",
  ]);
  if (!uid || !supportedMilestones.has(milestone)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Choose a valid ChargeDrops onboarding milestone.",
    );
  }

  const profileRef = db.collection("users").doc(uid);
  const profileSnapshot = await profileRef.get();
  if (!profileSnapshot.exists) {
    throw new functions.https.HttpsError(
        "not-found",
        "The ChargeDrops client account was not found.",
    );
  }
  const profile = profileSnapshot.data() || {};
  if (!isChargeDropsClientProfile(profile)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "This account is not a ChargeDrops client.",
    );
  }

  let scheduledAt = "";
  if (milestone === "installation_scheduled") {
    const parsed = new Date(String(data?.scheduledAt || ""));
    if (Number.isNaN(parsed.getTime())) {
      throw new functions.https.HttpsError(
          "invalid-argument",
          "Choose the scheduled installation date and time.",
      );
    }
    scheduledAt = parsed.toISOString();
  }

  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  if (milestone === "location_live") {
    const venueId = String(profile?.chargedrops?.publicVenueId || "").trim();
    if (!venueId) {
      throw new functions.https.HttpsError(
          "failed-precondition",
          "Publish the Coming Soon location before marking it live.",
      );
    }
    await getChargeDropsFirestore().collection("venues").doc(venueId).set({
      comingSoon: false,
      status: "live",
      updatedAt: timestamp,
      updatedBy: normalizeUsername(authState.profile?.username),
    }, {merge: true});
  }

  const installationStatus = milestone === "installation_scheduled" ?
    "scheduled" : milestone === "kiosk_installed" ? "installed" : "live";
  const updates = {
    "chargedrops.onboarding.status": milestone,
    "chargedrops.onboarding.installationStatus": installationStatus,
    "chargedrops.onboarding.installationUpdatedAt": timestamp,
    updatedAt: timestamp,
  };
  if (scheduledAt) {
    updates["chargedrops.onboarding.installationScheduledFor"] = scheduledAt;
  }
  if (milestone === "location_live") {
    updates["chargedrops.onboarding.publicMapStatus"] = "live";
  }
  await profileRef.update(updates);

  const updatedProfile = {
    ...profile,
    chargedrops: {
      ...(profile.chargedrops || {}),
      onboarding: {
        ...(profile.chargedrops?.onboarding || {}),
        status: milestone,
        installationStatus,
        ...(scheduledAt ? {installationScheduledFor: scheduledAt} : {}),
        ...(milestone === "location_live" ? {publicMapStatus: "live"} : {}),
      },
    },
  };
  const partnerNotification = await notifyChargeDropsPartnerSafely({
    clientUid: uid,
    clientProfile: updatedProfile,
    eventType: milestone,
    eventKey: scheduledAt || milestone,
    actorUid: authState.uid,
    details: {scheduledAt},
  });
  return {
    ok: true,
    milestone,
    installationStatus,
    scheduledAt,
    partnerNotification,
  };
}

async function geocodeKioskAddress(info) {
  const address = getKioskInfoAddress(info);
  const city = String(info?.city || "").trim();
  const state = String(info?.state || "").trim();
  const zip = String(info?.zip || "").trim();
  const country = String(info?.country || "").trim();

  if (!address || !city) {
    return null;
  }

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    console.warn("Google Maps API key is not configured; skipping geocode");
    return null;
  }

  const addressString = [address, city, state, zip, country]
      .filter(Boolean)
      .join(", ");
  const url =
    "https://maps.googleapis.com/maps/api/geocode/json?" +
    `address=${encodeURIComponent(addressString)}&key=${encodeURIComponent(apiKey)}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Geocoding request failed (${response.status})`);
    }

    const payload = await response.json();
    if (payload.status === "OK" && payload.results?.[0]?.geometry?.location) {
      return {
        lat: payload.results[0].geometry.location.lat,
        lon: payload.results[0].geometry.location.lng,
      };
    }

    console.warn("Geocoding request did not return coordinates", {
      status: payload.status,
      error: payload.error_message || null,
    });
    return null;
  } catch (error) {
    console.error("Geocoding request failed", error);
    return null;
  }
}

function hasAddressChanged(existingInfo, nextInfo) {
  return (
    getKioskInfoAddress(nextInfo) !== getKioskInfoAddress(existingInfo) ||
    String(nextInfo?.city || "").trim() !== String(existingInfo?.city || "").trim() ||
    String(nextInfo?.state || "").trim() !== String(existingInfo?.state || "").trim() ||
    String(nextInfo?.zip || "").trim() !== String(existingInfo?.zip || "").trim()
  );
}

async function kioskUpdateSectionImpl(data, authState) {
  const section = String(data?.section || "").trim().toLowerCase();
  const stationid = normalizeStationId(data?.stationid);
  const kioskPatch = clonePlain(data?.kiosk) || {};
  const autoGeocode = data?.autoGeocode === true;
  const requestId = String(data?.requestId || "").trim();
  const allowedSections = new Set(["active", "info", "wifi", "formoptions", "marketingoptions", "analyticsoptions", "hardware", "pricing", "ui", "media"]);

  if (!stationid) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid required",
    );
  }

  if (!allowedSections.has(section)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "section must be one of active, info, wifi, formoptions, marketingoptions, analyticsoptions, hardware, pricing, ui, media",
      );
  }

  if (!kioskPatch || typeof kioskPatch !== "object") {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "kiosk payload required",
    );
  }

  if (!Object.prototype.hasOwnProperty.call(kioskPatch, section)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        `kiosk.${section} payload required`,
    );
  }

  if (section === 'info' && data.locationOnly === true) return clientStationWorkspace.saveLocation(data, authState);

  console.info("kioskUpdateSection.request", {
    stationid,
    section,
    requestId: requestId || null,
    uid: authState?.uid || null,
    autoGeocode,
    patchKeys: Object.keys(kioskPatch[section] || {}),
    wifiName: section === "wifi" ? String(kioskPatch?.wifi?.name || "") : null,
    wifiPasswordLength: section === "wifi" && typeof kioskPatch?.wifi?.password === "string" ?
      kioskPatch.wifi.password.length :
      null,
  });

  const snapshot = await db.collection("kiosks")
      .where("stationid", "==", stationid)
      .limit(2)
      .get();

  if (snapshot.docs.length > 1) throw new functions.https.HttpsError('failed-precondition', 'Station duplicated. Reload before editing.');
  if (snapshot.empty) {
    throw new functions.https.HttpsError(
        "not-found",
        `Kiosk ${stationid} not found.`,
    );
  }

  const docRef = snapshot.docs[0].ref;

  return db.runTransaction(async (transaction) => {
    const liveSnap = await transaction.get(docRef);
    if (!liveSnap.exists) {
      throw new functions.https.HttpsError(
          "not-found",
          `Kiosk ${stationid} no longer exists.`,
      );
    }

    const liveKiosk = liveSnap.data() || {};
    if (!canEditKiosk(authState, liveKiosk)) {
      throw new functions.https.HttpsError(
          "permission-denied",
          "Not allowed to edit this kiosk.",
      );
    }

    await clientStationWorkspace.validateSave(transaction, liveKiosk, data, authState);
    const isEditableStation = isNewSchemaKioskDocument(liveKiosk) ||
      (data.expectedSectionHash !== undefined && await clientStationWorkspace.eligible(transaction, liveKiosk));
    if (section !== "active" && !isEditableStation) {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `${stationid} is not a V2 kiosk.`,
      );
    }

    let nextSectionValue = clonePlain(kioskPatch[section]);
    if (section === "active" && nextSectionValue !== false) {
      throw new functions.https.HttpsError(
          "invalid-argument",
          "active can only be set to false manually; a heartbeat must reactivate the kiosk",
      );
    }

    if (section !== "active" && (!nextSectionValue || typeof nextSectionValue !== "object")) {
      throw new functions.https.HttpsError(
          "invalid-argument",
          `${section} payload must be an object`,
      );
    }

    if (section === "info") {
      if (data.locationOnly === true) nextSectionValue = {...liveKiosk.info, ...nextSectionValue};
      if (data.placeOnly === true) nextSectionValue = {...liveKiosk.info, place: String(nextSectionValue.place || '').trim().toUpperCase()};
      nextSectionValue = normalizeKioskInfoForSchema(nextSectionValue, true);
    }

    if (section === "marketingoptions") {
      nextSectionValue = normalizeMarketingOptions(nextSectionValue);
    }

    if (section === "media") {
      nextSectionValue = normalizeMediaOptions(nextSectionValue);
    }
    if (section === 'pricing' && (nextSectionValue.phoneCheckout === true || nextSectionValue.barcodeCheckout === true)) {
      if (liveKiosk.hardware?.checkoutExecution !== 'local' || liveKiosk.hardware?.billingOwner !== 'local_station_v1')
        throw new functions.https.HttpsError('failed-precondition', `${nextSectionValue.barcodeCheckout === true ? 'Barcode' : 'Phone'} checkout requires a locally controlled station.`);
      nextSectionValue.touch = true;
    }

    const mergedKiosk = {
      ...clonePlain(liveKiosk),
      [section]: nextSectionValue,
    };

    if (typeof kioskPatch?.status === "string" && kioskPatch.status.trim()) {
      mergedKiosk.status = kioskPatch.status.trim();
    }

    let geocoded = false;
    if (section === "info" && autoGeocode && hasAddressChanged(liveKiosk.info, mergedKiosk.info)) {
      const coordinates = await geocodeKioskAddress(mergedKiosk.info);
      if (coordinates) {
        mergedKiosk.info = {
          ...mergedKiosk.info,
          lat: coordinates.lat,
          lon: coordinates.lon,
        };
        geocoded = true;
      }
    }

    const recalculatedKiosk = recalculateKioskTotals(mergedKiosk);
    const updateData = section === "active" ? {
      active: recalculatedKiosk.active === true,
    } : {
      [section]: clonePlain(recalculatedKiosk[section]) || {},
      count: Number(recalculatedKiosk.count || 0),
      slotscount: Number(recalculatedKiosk.slotscount || 0),
      lockcount: Number(recalculatedKiosk.lockcount || 0),
      zerocount: Number(recalculatedKiosk.zerocount || 0),
      chargers: recalculatedKiosk.chargers,
      total: Number(recalculatedKiosk.total || 0),
      full: Number(recalculatedKiosk.full || 0),
      empty: Number(recalculatedKiosk.empty || 0),
      slot: Number(recalculatedKiosk.slot || 0),
      charging: Number(recalculatedKiosk.charging || 0),
    };

    if (Object.prototype.hasOwnProperty.call(recalculatedKiosk, "moduleIds")) {
      updateData.moduleIds = clonePlain(recalculatedKiosk.moduleIds) || [];
    }

    if (typeof recalculatedKiosk.status === "string" && recalculatedKiosk.status.trim()) {
      updateData.status = recalculatedKiosk.status.trim();
    }

    console.info("kioskUpdateSection.write", {
      stationid,
      section,
      requestId: requestId || null,
      uid: authState?.uid || null,
      updateKeys: Object.keys(updateData),
      wifiName: section === "wifi" ? String(updateData?.wifi?.name || "") : null,
      wifiPasswordLength: section === "wifi" && typeof updateData?.wifi?.password === "string" ?
        updateData.wifi.password.length :
        null,
    });

    transaction.set(docRef, updateData, {merge: true});

    const message = geocoded ?
      `${section} updated for ${stationid}. Address geocoded.` :
      `${section} updated for ${stationid}.`;

    console.info("kioskUpdateSection.success", {
      stationid,
      section,
      requestId: requestId || null,
      uid: authState?.uid || null,
      geocoded,
      wifiName: section === "wifi" ? String(updateData?.wifi?.name || "") : null,
      wifiPasswordLength: section === "wifi" && typeof updateData?.wifi?.password === "string" ?
        updateData.wifi.password.length :
        null,
    });

    return {
      ok: true,
      stationid,
      section,
      requestId: requestId || null,
      geocoded,
      message,
      ...clientStationWorkspace.describe({...recalculatedKiosk, ...updateData}),
    };
  });
}

async function kioskUpdateSlotLockImpl(data, authState) {
  const stationid = normalizeStationId(data?.stationid);
  const moduleId = normalizeModuleId(data?.moduleid || data?.moduleId);
  const slotid = Number(data?.slotid ?? data?.slot);
  const requestId = String(data?.requestId || "").trim();
  const action = String(data?.action || "").trim().toLowerCase();
  const lockReasonInput = String(data?.lockReason ?? data?.info ?? "").trim();
  let explicitLock = null;

  if (typeof data?.locked === "boolean") {
    explicitLock = data.locked;
  } else if (action === "lock slot") {
    explicitLock = true;
  } else if (action === "unlock slot") {
    explicitLock = false;
  }

  if (!stationid) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid required",
    );
  }

  if (!moduleId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "moduleid required",
    );
  }

  if (!Number.isFinite(slotid)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "slotid must be numeric",
    );
  }

  const snapshot = await db.collection("kiosks")
      .where("stationid", "==", stationid)
      .limit(1)
      .get();

  if (snapshot.empty) {
    throw new functions.https.HttpsError(
        "not-found",
        `Kiosk ${stationid} not found.`,
    );
  }

  const docRef = snapshot.docs[0].ref;

  return db.runTransaction(async (transaction) => {
    const liveSnap = await transaction.get(docRef);
    if (!liveSnap.exists) {
      throw new functions.https.HttpsError(
          "not-found",
          `Kiosk ${stationid} no longer exists.`,
      );
    }

    const liveKiosk = liveSnap.data() || {};
    if (!canLockKiosk(authState, liveKiosk)) {
      throw new functions.https.HttpsError(
          "permission-denied",
          "Not allowed to lock this kiosk.",
      );
    }

    if (!isNewSchemaKioskDocument(liveKiosk)) {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `${stationid} is not a V2 kiosk.`,
      );
    }

    const nextKiosk = clonePlain(liveKiosk) || {};
    const modules = Array.isArray(nextKiosk.modules) ? nextKiosk.modules : [];
    const targetModule = modules.find((module) => moduleIdsMatch(module?.id, moduleId));

    if (!targetModule) {
      throw new functions.https.HttpsError(
          "not-found",
          `Module ${moduleId} not found on ${stationid}.`,
      );
    }

    const slots = Array.isArray(targetModule.slots) ? targetModule.slots : [];
    const targetSlot = slots.find((slot) => Number(slot?.position) === slotid);

    if (!targetSlot) {
      throw new functions.https.HttpsError(
          "not-found",
          `Slot ${slotid} not found on module ${moduleId}.`,
      );
    }

    const nextLocked = explicitLock === null ? !targetSlot.lock : explicitLock;
    const nextLockReason = nextLocked ?
      (lockReasonInput || String(targetSlot.lockReason || "").trim()) :
      "";

    targetSlot.lock = nextLocked;
    if (nextLocked) {
      targetSlot.lockReason = nextLockReason;
    } else {
      delete targetSlot.lockReason;
    }

    const recalculatedKiosk = recalculateKioskTotals(nextKiosk);
    const updateData = {
      modules: clonePlain(recalculatedKiosk.modules) || [],
      count: Number(recalculatedKiosk.count || 0),
      slotscount: Number(recalculatedKiosk.slotscount || 0),
      lockcount: Number(recalculatedKiosk.lockcount || 0),
      zerocount: Number(recalculatedKiosk.zerocount || 0),
      chargers: recalculatedKiosk.chargers,
      total: Number(recalculatedKiosk.total || 0),
      full: Number(recalculatedKiosk.full || 0),
      empty: Number(recalculatedKiosk.empty || 0),
      slot: Number(recalculatedKiosk.slot || 0),
      charging: Number(recalculatedKiosk.charging || 0),
    };

    if (Object.prototype.hasOwnProperty.call(recalculatedKiosk, "moduleIds")) {
      updateData.moduleIds = clonePlain(recalculatedKiosk.moduleIds) || [];
    }
    const writeData = {
      ...updateData,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    transaction.set(docRef, writeData, {merge: true});

    return {
      ok: true,
      stationid,
      moduleid: targetModule.id,
      slotid,
      locked: nextLocked,
      lockReason: nextLocked ? nextLockReason : "",
      requestId: requestId || null,
      message: nextLocked ?
        `Slot ${slotid} locked on ${stationid}.` :
        `Slot ${slotid} unlocked on ${stationid}.`,
      kiosk: {
        ...recalculatedKiosk,
        ...updateData,
      },
    };
  });
}

async function mediaListAssetsImpl(authState, data = {}) {
  const includeArchived = data?.includeArchived === true;
  const snapshot = await db.collection("mediaAssets")
      .orderBy("createdAt", "desc")
      .get();

  const assets = snapshot.docs
      .map((docSnap) => serializeMediaAssetSnapshot(docSnap))
      .filter((asset) => canAccessMediaAsset(authState, asset))
      .filter((asset) => includeArchived || asset.active !== false);

  const assignmentSnapshot = await db.collection(V1_MEDIA_ASSIGNMENTS_COLLECTION).get();
  const v1Assignments = assignmentSnapshot.docs
      .map((docSnap) => serializeV1MediaAssignmentSnapshot(docSnap))
      .filter((assignment) => canAccessV1MediaAssignment(authState, assignment));

  return {assets, v1Assignments};
}

function normalizeV1MediaDefaultConfig(value) {
  const config = value && typeof value === "object" ? value : {};
  const url = String(config.url || "").trim();
  const sha256 = String(config.sha256 || "").trim().toLowerCase();
  const contentType = String(config.contentType || "").trim().toLowerCase();
  const version = String(config.version || "").trim();
  const size = Number(config.size || 0);

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  if (
    parsedUrl.protocol !== "https:" ||
    !V1_MEDIA_DEFAULT_ALLOWED_HOSTS.has(parsedUrl.hostname) ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    contentType !== "image/jpeg" ||
    !version ||
    !Number.isFinite(size) ||
    size <= 0 ||
    size > 10 * 1024 * 1024
  ) {
    return null;
  }

  return {url, sha256, contentType, version, size: Math.trunc(size)};
}

async function getV1MediaDefaultConfig() {
  const now = Date.now();
  if (v1MediaDefaultCache.expiresAt > now) {
    return v1MediaDefaultCache.value;
  }

  const snapshot = await db.collection(V1_MEDIA_DEFAULT_CONFIG_COLLECTION)
      .doc(V1_MEDIA_DEFAULT_CONFIG_DOCUMENT)
      .get();
  const value = snapshot.exists ? normalizeV1MediaDefaultConfig(snapshot.data()) : null;
  v1MediaDefaultCache = {
    value,
    expiresAt: now + V1_MEDIA_DEFAULT_CACHE_MS,
  };
  return value;
}

async function mediaV1AssignmentImpl(stationidInput) {
  const stationid = normalizeStationId(stationidInput);
  if (!stationid || !/^[A-Z0-9_-]{3,32}$/.test(stationid)) {
    return {code: 400, type: 0, data: [], msg: "Invalid station ID", time: Date.now()};
  }

  const defaultMedia = await getV1MediaDefaultConfig();
  if (!defaultMedia) {
    return {code: 503, type: 0, data: [], msg: "Default media unavailable", time: Date.now()};
  }

  const assignmentSnap = await db.collection(V1_MEDIA_ASSIGNMENTS_COLLECTION).doc(stationid).get();
  const assignment = assignmentSnap.exists ? assignmentSnap.data() || {} : {};
  const playlist = assignment.active === true && Array.isArray(assignment.playlist) ?
    assignment.playlist.filter((item) =>
      ["image", "video"].includes(String(item?.kind || "").trim().toLowerCase()) &&
      String(item?.downloadUrl || "").trim()
    ) : [];

  return {
    code: 200,
    type: 0,
    data: playlist.map((item) => ({
      title: String(item.name || item.assetId || "media"),
      url2: String(item.downloadUrl || ""),
      playTime: Math.max(1, Math.min(3600, Number(item.playTime || 20))),
    })),
    defaultMedia,
    msg: playlist.length > 0 ? "OK" : "No media assigned",
    time: Date.now(),
  };
}

async function mediaCreateUploadUrlImpl(data, authState, req = null) {
  const fileName = String(data?.fileName || "").trim();
  const contentType = String(data?.contentType || "").trim().toLowerCase();
  const size = Number(data?.size || 0);
  const requestedVisibility = String(data?.visibility || "").trim().toLowerCase();

  if (!fileName) {
    throw new functions.https.HttpsError("invalid-argument", "fileName required");
  }

  if (!isSupportedMediaContentType(contentType)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Only image, video, and PDF uploads are supported",
    );
  }

  if (!Number.isFinite(size) || size <= 0) {
    throw new functions.https.HttpsError("invalid-argument", "size must be a positive number");
  }

  if (size > MAX_MEDIA_UPLOAD_BYTES) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        `Uploads must be ${MAX_MEDIA_UPLOAD_BYTES / (1024 * 1024)} MB or smaller`,
    );
  }

  const assetId = db.collection("mediaAssets").doc().id;
  const visibility = authState.isAdmin && requestedVisibility === "global" ? "global" : "client";
  const storagePath = `dashboard-media/${visibility}/${assetId}/${sanitizeFileName(fileName)}`;
  const expiresAt = Date.now() + (15 * 60 * 1000);
  let uploadUrl = "";
  let uploadMode = "signed";
  let bucketName = STORAGE_BUCKET;
  let lastError = null;

  for (const candidateBucketName of getStorageBucketCandidates()) {
    const bucket = getStorageBucket(candidateBucketName);
    const file = bucket.file(storagePath);

    try {
      [uploadUrl] = await file.getSignedUrl({
        version: "v4",
        action: "write",
        expires: expiresAt,
        contentType,
      });
      bucketName = candidateBucketName;
      uploadMode = "signed";
      break;
    } catch (error) {
      lastError = error;
      console.error("mediaCreateUploadUrl.getSignedUrlFailed", {
        bucket: candidateBucketName,
        storagePath,
        contentType,
        uid: authState?.uid || null,
        code: error?.code || null,
        message: error?.message || String(error),
      });

      try {
        const resumableOptions = {
          metadata: {
            contentType,
          },
        };
        const origin = String(req?.headers?.origin || "").trim();
        if (origin) {
          resumableOptions.origin = origin;
        }

        [uploadUrl] = await file.createResumableUpload(resumableOptions);
        bucketName = candidateBucketName;
        uploadMode = "resumable";
        lastError = null;
        break;
      } catch (resumableError) {
        lastError = resumableError;
        console.error("mediaCreateUploadUrl.createResumableUploadFailed", {
          bucket: candidateBucketName,
          storagePath,
          contentType,
          uid: authState?.uid || null,
          code: resumableError?.code || null,
          message: resumableError?.message || String(resumableError),
        });
      }
    }
  }

  if (!uploadUrl) {
    throw new functions.https.HttpsError(
        "internal",
        lastError?.message || "Unable to create upload URL",
    );
  }

  return {
    assetId,
    storagePath,
    uploadUrl,
    uploadMode,
    bucketName,
    expiresAt: new Date(expiresAt).toISOString(),
    visibility,
  };
}

async function mediaFinalizeUploadImpl(data, authState) {
  const assetId = String(data?.assetId || "").trim();
  const fileName = String(data?.fileName || "").trim();
  const storagePath = String(data?.storagePath || "").trim();
  const requestedBucketName = String(data?.bucketName || "").trim();
  const contentTypeInput = String(data?.contentType || "").trim().toLowerCase();
  const sizeInput = Number(data?.size || 0);
  const requestedVisibility = String(data?.visibility || "").trim().toLowerCase();
  const clientTag = normalizeMediaTagValue(data?.clientTag, 160);
  const locationTag = normalizeMediaTagValue(data?.locationTag, 160);

  if (!assetId || !fileName || !storagePath) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "assetId, fileName, and storagePath are required",
    );
  }

  if (!clientTag || !locationTag) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "clientTag and locationTag are required",
    );
  }

  if (!storagePath.startsWith("dashboard-media/") || !storagePath.includes(`/${assetId}/`)) {
    throw new functions.https.HttpsError("invalid-argument", "Invalid storagePath");
  }

  let file = null;
  let metadata = null;
  let resolvedBucketName = "";

  for (const candidateBucketName of getStorageBucketCandidates(requestedBucketName)) {
    const candidateFile = getStorageBucket(candidateBucketName).file(storagePath);
    const [exists] = await candidateFile.exists();
    if (!exists) {
      continue;
    }

    file = candidateFile;
    resolvedBucketName = candidateBucketName;
    [metadata] = await candidateFile.getMetadata();
    break;
  }

  if (!file || !metadata) {
    throw new functions.https.HttpsError("not-found", "Uploaded file not found");
  }
  const contentType = String(metadata?.contentType || contentTypeInput || "").trim().toLowerCase();
  if (!isSupportedMediaContentType(contentType)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Uploaded file must be an image, video, or PDF",
    );
  }

  const visibility = authState.isAdmin && requestedVisibility === "global" ? "global" : "client";
  const downloadToken = crypto.randomUUID();
  await file.setMetadata({
    contentType,
    cacheControl: "public,max-age=3600",
    metadata: {
      ...(metadata?.metadata || {}),
      firebaseStorageDownloadTokens: downloadToken,
    },
  });

  const assetRef = db.collection("mediaAssets").doc(assetId);
  const assetData = {
    name: fileName,
    storagePath,
    contentType,
    kind: detectMediaKind(contentType),
    size: Number(metadata?.size || sizeInput || 0),
    visibility,
    ownerClientId: visibility === "global" ? "" : getAuthClientId(authState),
    createdByUid: authState.uid,
    createdByUsername: normalizeUsername(authState.profile?.username),
    clientTag,
    locationTag,
    bucketName: resolvedBucketName,
    downloadUrl: buildStorageDownloadUrl(storagePath, downloadToken, resolvedBucketName),
    active: true,
    targetType: "CK48",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  await assetRef.set(assetData, {merge: true});
  const savedSnap = await assetRef.get();

  return {
    ok: true,
    asset: serializeMediaAssetSnapshot(savedSnap),
  };
}

async function firmwareCreateUploadUrlImpl(data, authState, req = null) {
  const fileName = String(data?.fileName || "").trim();
  const contentType = normalizeFirmwareContentType(data?.contentType);
  const size = Number(data?.size || 0);
  const target = normalizeFirmwareTarget(data?.target);

  if (!fileName) {
    throw new functions.https.HttpsError("invalid-argument", "fileName required");
  }

  if (!isSupportedFirmwareFileName(fileName)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Only .bin and .pac firmware uploads are supported",
    );
  }

  if (!Number.isFinite(size) || size <= 0) {
    throw new functions.https.HttpsError("invalid-argument", "size must be a positive number");
  }

  if (size > MAX_FIRMWARE_UPLOAD_BYTES) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        `Firmware uploads must be ${MAX_FIRMWARE_UPLOAD_BYTES / (1024 * 1024)} MB or smaller`,
    );
  }

  const releaseId = db.collection(FIRMWARE_RELEASES_COLLECTION).doc().id;
  const storagePath = `firmware/${getFirmwareTargetStorageSegment(target)}/${releaseId}/${sanitizeFileName(fileName)}`;
  const expiresAt = Date.now() + (15 * 60 * 1000);
  let uploadUrl = "";
  let uploadMode = "signed";
  let bucketName = STORAGE_BUCKET;
  let lastError = null;

  for (const candidateBucketName of getStorageBucketCandidates()) {
    const bucket = getStorageBucket(candidateBucketName);
    const file = bucket.file(storagePath);

    try {
      [uploadUrl] = await file.getSignedUrl({
        version: "v4",
        action: "write",
        expires: expiresAt,
        contentType,
      });
      bucketName = candidateBucketName;
      uploadMode = "signed";
      break;
    } catch (error) {
      lastError = error;
      console.error("firmwareCreateUploadUrl.getSignedUrlFailed", {
        bucket: candidateBucketName,
        storagePath,
        contentType,
        uid: authState?.uid || null,
        code: error?.code || null,
        message: error?.message || String(error),
      });

      try {
        const resumableOptions = {
          metadata: {
            contentType,
          },
        };
        const origin = String(req?.headers?.origin || "").trim();
        if (origin) {
          resumableOptions.origin = origin;
        }

        [uploadUrl] = await file.createResumableUpload(resumableOptions);
        bucketName = candidateBucketName;
        uploadMode = "resumable";
        lastError = null;
        break;
      } catch (resumableError) {
        lastError = resumableError;
        console.error("firmwareCreateUploadUrl.createResumableUploadFailed", {
          bucket: candidateBucketName,
          storagePath,
          contentType,
          uid: authState?.uid || null,
          code: resumableError?.code || null,
          message: resumableError?.message || String(resumableError),
        });
      }
    }
  }

  if (!uploadUrl) {
    throw new functions.https.HttpsError(
        "internal",
        lastError?.message || "Unable to create firmware upload URL",
    );
  }

  return {
    releaseId,
    target,
    storagePath,
    uploadUrl,
    uploadMode,
    bucketName,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

async function firmwareFinalizeUploadImpl(data, authState) {
  const releaseId = String(data?.releaseId || "").trim();
  const fileName = String(data?.fileName || "").trim();
  const storagePath = String(data?.storagePath || "").trim();
  const requestedBucketName = String(data?.bucketName || "").trim();
  const target = normalizeFirmwareTarget(data?.target);
  const contentTypeInput = normalizeFirmwareContentType(data?.contentType);
  const sizeInput = Number(data?.size || 0);
  const version = extractFirmwareVersion(fileName, data?.version);
  const activate = data?.activate !== false;

  if (!releaseId || !fileName || !storagePath) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "releaseId, fileName, and storagePath are required",
    );
  }

  if (!isSupportedFirmwareFileName(fileName)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Only .bin and .pac firmware uploads are supported",
    );
  }

  const expectedPrefix = `firmware/${getFirmwareTargetStorageSegment(target)}/${releaseId}/`;
  if (!storagePath.startsWith(expectedPrefix)) {
    throw new functions.https.HttpsError("invalid-argument", "Invalid firmware storagePath");
  }

  let file = null;
  let metadata = null;
  let resolvedBucketName = "";

  for (const candidateBucketName of getStorageBucketCandidates(requestedBucketName)) {
    const candidateFile = getStorageBucket(candidateBucketName).file(storagePath);
    const [exists] = await candidateFile.exists();
    if (!exists) {
      continue;
    }

    file = candidateFile;
    resolvedBucketName = candidateBucketName;
    [metadata] = await candidateFile.getMetadata();
    break;
  }

  if (!file || !metadata) {
    throw new functions.https.HttpsError("not-found", "Uploaded firmware file not found");
  }

  const contentType = normalizeFirmwareContentType(metadata?.contentType || contentTypeInput);
  await file.setMetadata({
    contentType,
    cacheControl: "private,max-age=300",
    metadata: {
      ...(metadata?.metadata || {}),
      firmwareTarget: target,
      firmwareReleaseId: releaseId,
    },
  });

  const releaseRef = db.collection(FIRMWARE_RELEASES_COLLECTION).doc(releaseId);
  const releaseData = {
    target,
    version,
    name: fileName,
    fileName,
    contentType,
    size: Number(metadata?.size || sizeInput || 0),
    bucketName: resolvedBucketName,
    storagePath,
    crc32c: String(metadata?.crc32c || ""),
    md5Hash: String(metadata?.md5Hash || ""),
    status: activate ? "active" : "uploaded",
    active: activate,
    createdByUid: authState.uid,
    createdByUsername: normalizeUsername(authState.profile?.username),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    ...(activate ? {activatedAt: admin.firestore.FieldValue.serverTimestamp()} : {}),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  batch.set(releaseRef, releaseData, {merge: true});

  if (activate) {
    const channelRef = db.collection(FIRMWARE_CHANNELS_COLLECTION).doc(target);
    batch.set(channelRef, {
      target,
      activeReleaseId: releaseId,
      activeFileName: fileName,
      activeVersion: version,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  }

  await batch.commit();
  const savedSnap = await releaseRef.get();

  return {
    ok: true,
    release: serializeFirmwareReleaseSnapshot(savedSnap),
  };
}

async function firmwareResolveReleaseImpl(data = {}) {
  const target = normalizeFirmwareTarget(data?.target, "mcu");
  const channelSnap = await db.collection(FIRMWARE_CHANNELS_COLLECTION).doc(target).get();
  let releaseId = String(channelSnap.data()?.activeReleaseId || "").trim();

  if (!releaseId) {
    const releaseSnapshot = await db.collection(FIRMWARE_RELEASES_COLLECTION)
        .where("target", "==", target)
        .where("active", "==", true)
        .limit(1)
        .get();

    releaseId = releaseSnapshot.docs[0]?.id || "";
  }

  if (!releaseId) {
    throw new functions.https.HttpsError("not-found", `No active firmware release for ${target}`);
  }

  const releaseSnap = await db.collection(FIRMWARE_RELEASES_COLLECTION).doc(releaseId).get();
  if (!releaseSnap.exists) {
    throw new functions.https.HttpsError("not-found", `Firmware release ${releaseId} not found`);
  }

  const release = serializeFirmwareReleaseSnapshot(releaseSnap);
  if (!release.storagePath || !release.fileName) {
    throw new functions.https.HttpsError("failed-precondition", "Firmware release is missing file metadata");
  }

  const file = getStorageBucket(release.bucketName).file(release.storagePath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new functions.https.HttpsError("not-found", `Firmware file ${release.fileName} not found`);
  }

  const [downloadUrl] = await file.getSignedUrl({
    version: "v4",
    action: "read",
    expires: Date.now() + (60 * 60 * 1000),
  });

  return {
    code: 200,
    type: 0,
    data: `${release.fileName},${release.size},${downloadUrl}`,
    msg: "ok",
    time: Date.now(),
    target,
    release: {
      id: release.id,
      target,
      version: release.version,
      fileName: release.fileName,
      size: release.size,
      crc32c: release.crc32c,
      md5Hash: release.md5Hash,
    },
  };
}

function normalizeFirmwareUpdateSessionId(value) {
  const requestId = String(value || "").trim();
  if (!requestId || requestId.includes("/") || requestId.length > 240) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "A valid firmware update requestId is required",
    );
  }
  return requestId;
}

function cleanFirmwareSessionText(value, maxLength = 180) {
  return String(value || "").trim().slice(0, maxLength);
}

async function firmwareCreateUpdateSessionImpl(data = {}, authState) {
  const firmware = data?.firmware && typeof data.firmware === "object" ? data.firmware : {};
  const release = data?.release && typeof data.release === "object" ?
    data.release :
    (firmware.release && typeof firmware.release === "object" ? firmware.release : {});
  const requestId = normalizeFirmwareUpdateSessionId(
      data?.requestId || data?.sessionId || firmware.requestId || firmware.sessionId,
  );
  const stationid = cleanFirmwareSessionText(
      data?.stationid || data?.stationId || firmware.stationid || firmware.stationId,
      80,
  );
  const moduleid = cleanFirmwareSessionText(
      data?.moduleid || data?.moduleId || firmware.moduleid || firmware.moduleId,
      80,
  );
  const target = normalizeFirmwareTarget(data?.target || firmware.target || release.target);
  const fileName = cleanFirmwareSessionText(
      data?.fileName || firmware.fileName || release.fileName,
      240,
  );
  const version = cleanFirmwareSessionText(
      data?.version || firmware.version || release.version,
      120,
  );
  const size = Number(data?.size || firmware.size || release.size || 0);
  const releaseId = cleanFirmwareSessionText(
      data?.releaseId || firmware.releaseId || release.id,
      160,
  );

  if (!stationid || !moduleid) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid and moduleid are required",
    );
  }

  if (!fileName || !isSupportedFirmwareFileName(fileName)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "A .bin or .pac firmware fileName is required",
    );
  }

  const sessionRef = db.collection(FIRMWARE_UPDATE_SESSIONS_COLLECTION).doc(requestId);
  const existingSnap = await sessionRef.get();
  const nowMillis = Date.now();
  const sessionData = {
    active: true,
    requestId,
    stationid,
    stationId: stationid,
    moduleid,
    moduleId: moduleid,
    target,
    fileName,
    version,
    size: Number.isFinite(size) && size > 0 ? size : 0,
    releaseId,
    status: "uploaded",
    phase: "uploaded",
    statusLabel: "Firmware uploaded, waiting for module command",
    source: "dashboard",
    bytesDownloaded: 0,
    percent: 0,
    downloadComplete: false,
    installConfirmed: false,
    createdByUid: authState.uid,
    createdByUsername: normalizeUsername(authState.profile?.username),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAtMillis: nowMillis,
  };

  if (!existingSnap.exists) {
    sessionData.createdAt = admin.firestore.FieldValue.serverTimestamp();
    sessionData.createdAtMillis = nowMillis;
  }

  await sessionRef.set(sessionData, {merge: true});

  return {
    ok: true,
    session: {
      requestId,
      stationid,
      moduleid,
      target,
      fileName,
      version,
      size: sessionData.size,
      status: sessionData.status,
      phase: sessionData.phase,
      statusLabel: sessionData.statusLabel,
      updatedAtMillis: nowMillis,
    },
  };
}

async function mediaArchiveAssetImpl(data, authState) {
  const assetId = String(data?.assetId || "").trim();
  if (!assetId) {
    throw new functions.https.HttpsError("invalid-argument", "assetId required");
  }

  const assetRef = db.collection("mediaAssets").doc(assetId);
  const assetSnap = await assetRef.get();
  if (!assetSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Asset not found");
  }

  const asset = serializeMediaAssetSnapshot(assetSnap);
  if (!canArchiveMediaAsset(authState, asset)) {
    throw new functions.https.HttpsError("permission-denied", "Not allowed to archive this asset");
  }

  await assetRef.set({
    active: false,
    archivedAt: admin.firestore.FieldValue.serverTimestamp(),
    archivedByUid: authState.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});

  return {ok: true, assetId};
}

async function mediaDeleteAssetImpl(data, authState) {
  const assetId = String(data?.assetId || "").trim();
  if (!assetId) {
    throw new functions.https.HttpsError("invalid-argument", "assetId required");
  }

  const assetRef = db.collection("mediaAssets").doc(assetId);
  const assetSnap = await assetRef.get();
  if (!assetSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Asset not found");
  }

  const asset = serializeMediaAssetSnapshot(assetSnap);
  if (!canArchiveMediaAsset(authState, asset)) {
    throw new functions.https.HttpsError("permission-denied", "Not allowed to delete this asset");
  }

  const assignedKioskSnapshot = await db.collection("kiosks")
      .where("media.assetIds", "array-contains", assetId)
      .get();
  const assignedV1Snapshot = await db.collection(V1_MEDIA_ASSIGNMENTS_COLLECTION)
      .where("assetIds", "array-contains", assetId)
      .get();

  const updatedStationIds = [];
  let batch = db.batch();
  let writesInBatch = 0;
  const timestamp = new Date().toISOString();

  for (const docSnap of assignedKioskSnapshot.docs) {
    const kiosk = docSnap.data() || {};
    if (!canManageMediaForKiosk(authState, kiosk)) {
      throw new functions.https.HttpsError(
          "permission-denied",
          `Not allowed to update kiosk ${kiosk.stationid || docSnap.id}`,
      );
    }

    const existingMedia = clonePlain(kiosk.media) || {};
    const nextAssetIds = Array.isArray(existingMedia.assetIds) ?
      existingMedia.assetIds
          .map((value) => String(value || "").trim())
          .filter((value) => value && value !== assetId) :
      [];
    const nextPlaylist = Array.isArray(existingMedia.playlist) ?
      existingMedia.playlist
          .filter((item) => String(item?.assetId || "").trim() !== assetId)
          .map((item, index) => ({
            ...(clonePlain(item) || {}),
            order: index + 1,
          })) :
      [];

    const nextMedia = nextAssetIds.length > 0 ? {
      ...existingMedia,
      active: existingMedia.active !== false && nextPlaylist.length > 0,
      assetIds: nextAssetIds,
      playlist: nextPlaylist,
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
    } : {
      ...DEFAULT_MEDIA_OPTIONS,
      active: false,
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
      clearedAt: timestamp,
    };

    batch.set(docSnap.ref, {media: nextMedia}, {merge: true});
    writesInBatch += 1;
    updatedStationIds.push(normalizeStationId(kiosk.stationid || docSnap.id));

    if (writesInBatch >= 400) {
      await batch.commit();
      batch = db.batch();
      writesInBatch = 0;
    }
  }

  for (const docSnap of assignedV1Snapshot.docs) {
    const assignment = serializeV1MediaAssignmentSnapshot(docSnap);
    if (!canAccessV1MediaAssignment(authState, assignment)) {
      throw new functions.https.HttpsError(
          "permission-denied",
          `Not allowed to update kiosk ${assignment.stationid || docSnap.id}`,
      );
    }

    const nextAssetIds = assignment.assetIds
        .map((value) => String(value || "").trim())
        .filter((value) => value && value !== assetId);
    const nextPlaylist = assignment.playlist
        .filter((item) => String(item?.assetId || "").trim() !== assetId)
        .map((item, index) => ({
          ...(clonePlain(item) || {}),
          order: index + 1,
        }));
    const nextMedia = nextAssetIds.length > 0 ? {
      active: assignment.active && nextPlaylist.length > 0,
      assetIds: nextAssetIds,
      playlist: nextPlaylist,
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
    } : {
      ...DEFAULT_MEDIA_OPTIONS,
      active: false,
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
      clearedAt: timestamp,
    };

    batch.set(docSnap.ref, nextMedia, {merge: true});
    writesInBatch += 1;
    updatedStationIds.push(assignment.stationid || docSnap.id);

    if (writesInBatch >= 400) {
      await batch.commit();
      batch = db.batch();
      writesInBatch = 0;
    }
  }

  if (writesInBatch > 0) {
    await batch.commit();
  }

  if (asset.storagePath) {
    const bucketCandidates = getStorageBucketCandidates(asset.bucketName);
    let deletedStorageObject = false;

    for (const bucketName of bucketCandidates) {
      try {
        await getStorageBucket(bucketName).file(asset.storagePath).delete({ignoreNotFound: true});
        deletedStorageObject = true;
        break;
      } catch (error) {
        console.error("mediaDeleteAsset.deleteStorageFailed", {
          assetId,
          bucket: bucketName,
          storagePath: asset.storagePath,
          message: error?.message || String(error),
        });
      }
    }

    if (!deletedStorageObject) {
      console.warn("mediaDeleteAsset.storageObjectNotDeleted", {
        assetId,
        storagePath: asset.storagePath,
      });
    }
  }

  await assetRef.delete();

  return {
    ok: true,
    assetId,
    removedFromStations: updatedStationIds.length,
    updatedStationIds,
  };
}

async function mediaAssignPlaylistImpl(data, authState) {
  const requestedStationIds = Array.isArray(data?.stationids) ? data.stationids : [];
  const stationids = Array.from(new Set(
      requestedStationIds
          .map((value) => normalizeStationId(value))
          .filter(Boolean),
  ));
  const requestedAssetIds = Array.isArray(data?.assetIds) ? data.assetIds : [];
  const assetIds = Array.from(new Set(
      requestedAssetIds
          .map((value) => String(value || "").trim())
          .filter(Boolean),
  ));
  const active = data?.active !== false && assetIds.length > 0;
  const loop = data?.loop !== false;
  const setUiMode = data?.setUiMode !== false;

  if (stationids.length === 0) {
    throw new functions.https.HttpsError("invalid-argument", "stationids required");
  }

  const assetDocsById = new Map();
  if (assetIds.length > 0) {
    for (const assetId of assetIds) {
      const assetSnap = await db.collection("mediaAssets").doc(assetId).get();
      if (!assetSnap.exists) {
        throw new functions.https.HttpsError("not-found", `Asset ${assetId} not found`);
      }

      const asset = serializeMediaAssetSnapshot(assetSnap);
      if (!canAccessMediaAsset(authState, asset)) {
        throw new functions.https.HttpsError(
            "permission-denied",
            `Not allowed to use asset ${assetId}`,
        );
      }
      if (asset.active === false) {
        throw new functions.https.HttpsError(
            "failed-precondition",
            `Asset ${asset.name || assetId} is archived`,
        );
      }

      assetDocsById.set(assetId, asset);
    }
  }

  const playlist = assetIds.map((assetId, index) => {
    const asset = assetDocsById.get(assetId);
    return {
      assetId,
      order: index + 1,
      name: asset?.name || "",
      kind: asset?.kind || "other",
      contentType: asset?.contentType || "",
      size: Number(asset?.size || 0),
      downloadUrl: asset?.downloadUrl || "",
      storagePath: asset?.storagePath || "",
    };
  });

  const kioskDocsByStationId = new Map();
  for (const chunk of chunkArray(stationids, 10)) {
    const kioskSnapshot = await db.collection("kiosks")
        .where("stationid", "in", chunk)
        .get();

    kioskSnapshot.docs.forEach((docSnap) => {
      const kiosk = docSnap.data() || {};
      kioskDocsByStationId.set(normalizeStationId(kiosk.stationid), docSnap);
    });
  }

  const failures = [];
  const validUpdates = [];

  stationids.forEach((stationid) => {
    const docSnap = kioskDocsByStationId.get(stationid);
    if (!docSnap) {
      failures.push({stationid, reason: "Kiosk not found"});
      return;
    }

    const kiosk = docSnap.data() || {};
    if (!canManageMediaForKiosk(authState, kiosk)) {
      failures.push({stationid, reason: "Not allowed to manage this kiosk"});
      return;
    }

    if (!isMediaConfigurableKiosk(kiosk)) {
      failures.push({stationid, reason: "Only V2 CT8, CK24, CK48, or V1 CK50 Besiter kiosks are supported"});
      return;
    }

    if (isV1MediaKiosk(kiosk) && playlist.some((asset) => !["image", "video"].includes(asset.kind))) {
      failures.push({stationid, reason: "V1 CK50 kiosks support image and video media only"});
      return;
    }

    validUpdates.push({stationid, docSnap, kiosk});
  });

  if (validUpdates.length === 0) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        failures[0]?.reason || "No eligible kiosks selected",
    );
  }

  const updatedStationIds = [];
  let batch = db.batch();
  let writesInBatch = 0;
  const timestamp = new Date().toISOString();

  for (const entry of validUpdates) {
    const isV1 = isV1MediaKiosk(entry.kiosk);
    const nextMedia = active ? {
      active: true,
      loop,
      assetIds,
      playlist,
      targetType: getKioskHardwareType(entry.kiosk),
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
      assignedAt: timestamp,
    } : {
      ...DEFAULT_MEDIA_OPTIONS,
      active: false,
      updatedAt: timestamp,
      updatedByUid: authState.uid,
      updatedByUsername: normalizeUsername(authState.profile?.username),
      clearedAt: timestamp,
    };

    if (isV1) {
      const kioskInfo = entry.kiosk.info || {};
      batch.set(db.collection(V1_MEDIA_ASSIGNMENTS_COLLECTION).doc(entry.stationid), {
        ...nextMedia,
        stationid: entry.stationid,
        provisionid: String(entry.kiosk.provisionid || entry.docSnap.id || ""),
        hardwareType: getKioskHardwareType(entry.kiosk),
        clientId: String(kioskInfo.client || kioskInfo.clientId || "").trim().toUpperCase(),
        repId: String(kioskInfo.rep || "").trim().toUpperCase(),
      });
    } else {
      const updateData = {media: nextMedia};
      if (active && setUiMode) {
        updateData.ui = {
          ...(clonePlain(entry.kiosk.ui) || {}),
          mode: resolveMediaModeValue(entry.kiosk?.ui?.mode),
        };
      }

      batch.set(entry.docSnap.ref, updateData, {merge: true});
    }
    writesInBatch += 1;
    updatedStationIds.push(entry.stationid);

    if (writesInBatch >= 400) {
      await batch.commit();
      batch = db.batch();
      writesInBatch = 0;
    }
  }

  if (writesInBatch > 0) {
    await batch.commit();
  }

  return {
    ok: true,
    updatedCount: updatedStationIds.length,
    updatedStationIds,
    failures,
    assetCount: assetIds.length,
    active,
    setUiMode,
  };
}

const DEFAULT_BOUND_KIOSK_INFO_BY_COUNTRY = {
  US: {
    location: "HQ",
    place: "OFFICE",
    locationtype: "HQ",
    address: "4514 Conchita Way",
    city: "Tarzana",
    state: "CA",
    zip: "91356-4904",
    group: "OCHARGELLC",
    lat: 34.1526589,
    lon: -118.5588832,
  },
  FR: {
    location: "PARIS HQ",
    place: "OFFICE",
    locationtype: "HQ",
    address: "212 RUE DE RIVOLI",
    city: "PARIS",
    state: "FR",
    zip: "75001",
    group: "OCHARGELLC",
    lat: 48.8648056,
    lon: 2.3298865,
  },
  CA: {
    location: "CANADA HQ",
    place: "OFFICE 2",
    locationtype: "OFFICE",
    address: "700 THIRD LINE",
    city: "OAKVILLE",
    state: "ON",
    zip: "L6L 4B1.",
    group: "OCHARGELLC",
    lat: 43.4203071,
    lon: -79.7213897,
  },
};

function getDefaultCurrencyConfig(country) {
  const normalizedCountry = normalizeCountry(country);
  if (normalizedCountry === "FR") {
    return {currency: "EUR", symbol: "€"};
  }
  if (normalizedCountry === "CA") {
    return {currency: "CAN", symbol: "$"};
  }
  return {currency: "US", symbol: "$"};
}

function getDefaultBoundKioskInfo(country) {
  const normalizedCountry = normalizeCountry(country);
  const countryDefaults = DEFAULT_BOUND_KIOSK_INFO_BY_COUNTRY[normalizedCountry] ||
    DEFAULT_BOUND_KIOSK_INFO_BY_COUNTRY.US;

  const info = {
    location: "",
    place: "",
    locationtype: "event",
    city: "",
    state: "",
    zip: "",
    country: normalizedCountry,
    lat: null,
    lon: null,
    autoGeocode: true,
    client: "BESITER",
    account: "",
    group: "",
    rep: "",
    accountpercent: 0,
    reppercent: 0,
    address: "",
    ...countryDefaults,
  };

  info.country = normalizedCountry;
  info.address = countryDefaults.address || "";

  return info;
}

function mergeDefinedProvisionFields(target, source) {
  const next = isPlainObject(target) ? {...target} : {};
  const input = isPlainObject(source) ? source : {};

  Object.entries(input).forEach(([key, value]) => {
    if (value === undefined || value === null) {
      return;
    }

    if (typeof value === "string" && value.trim() === "") {
      return;
    }

    if (isPlainObject(value) && isPlainObject(next[key])) {
      next[key] = mergeDefinedProvisionFields(next[key], value);
      return;
    }

    next[key] = value;
  });

  return next;
}

function getBoundKioskTypeConfig(kioskType) {
  return BOUND_KIOSK_TYPE_CONFIG[normalizeKioskType(kioskType)] || null;
}

function createEmptyBoundSlots(kioskType) {
  const config = getBoundKioskTypeConfig(kioskType);
  const slotCount = Number(config?.slots || 0);

  return Array.from({length: slotCount}, (_, index) => ({
    position: index + 1,
    absolutePosition: index + 1,
    status: 0,
    dischargeCurrent: 0,
    cellVoltage: 0,
    areaCode: 0,
    sn: 0,
    batteryLevel: null,
    temperature: 0,
    chargingVoltage: 0,
    chargingCurrent: 0,
    softwareVersion: 0,
    holeDetection: 0,
    lock: false,
    lockReason: "",
    rented: false,
    cycle: 0,
  }));
}

function getDefaultBoundKioskHardware(templateKiosk = null, kioskType = "") {
  const templateHardware = clonePlain(templateKiosk?.hardware) || {};
  const normalizedKioskType = normalizeKioskType(kioskType);
  const typeConfig = getBoundKioskTypeConfig(normalizedKioskType);
  const hardware = {
    gateway: "",
    gatewayoptions: "",
    quarantine: {
      time: 0,
      unit: "min",
    },
    audio: "on",
    ...templateHardware,
  };
  const configuredPower = Number(templateHardware?.power);

  hardware.quarantine = {
    time: Number(templateHardware?.quarantine?.time || 0),
    unit: String(templateHardware?.quarantine?.unit || "min").trim() || "min",
  };
  hardware.power = Number.isFinite(configuredPower) ?
    configuredPower :
    DEFAULT_KIOSK_POWER_THRESHOLD;

  if (normalizedKioskType) {
    hardware.type = normalizedKioskType;
  } else {
    delete hardware.type;
  }

  if (typeConfig) {
    hardware.modules = Number(templateHardware?.modules || typeConfig.modules);
    if (typeConfig.screen && !templateHardware?.screen) {
      hardware.screen = typeConfig.screen;
    }
  }

  return hardware;
}

function createBoundKioskDocument({
  provisionid,
  stationid,
  moduleId,
  country,
  actorUid,
  moduleData = null,
  templateKiosk = null,
  kioskType = "",
}) {
  const normalizedCountry = normalizeCountry(country);
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  const {currency, symbol} = getDefaultCurrencyConfig(normalizedCountry);
  const initialModule = moduleData ? {
    ...clonePlain(moduleData),
    id: moduleId,
  } : normalizeKioskType(kioskType) === ctf7.MODEL ? ctf7.createModule(moduleId) : {
    id: moduleId,
    total: 0,
    full: 0,
    slot: 0,
    empty: 0,
    lock: 0,
    slots: createEmptyBoundSlots(kioskType),
    lastUpdated: null,
    charging: 0,
  };

  const kiosk = {
    stationid,
    provisionid,
    active: true,
    enabled: true,
    status: "PENDING",
    timestamp: null,
    lastUpdate: null,
    info: getDefaultBoundKioskInfo(normalizedCountry),
    wifi: {...V2_DEFAULT_WIFI},
    formoptions: {
      active: templateKiosk?.formoptions?.active === true,
    },
    marketingoptions: normalizeMarketingOptions(templateKiosk?.marketingoptions),
    analyticsoptions: {
      active: templateKiosk?.analyticsoptions?.active === true || DEFAULT_ANALYTICS_OPTIONS.active,
    },
    hardware: getDefaultBoundKioskHardware(templateKiosk, kioskType),
    pricing: clonePlain(templateKiosk?.pricing) || {
      authamount: 0,
      dailyprice: 0,
      initialperiod: 24,
      buyprice: 0,
      taxrate: 0,
      overdue: 30,
      profile: "DEFAULT",
      kioskmode: "PURCHASE",
      webapp: true,
      mobileapp: true,
      text: "PURCHASE - SIMPLE DAILY",
      rate: [
        {time: 1440, price: 0},
        {time: 2880, price: 0},
        {time: 4320, price: 0},
      ],
      currency,
      symbol,
    },
    modules: [initialModule],
    vendslot: String(templateKiosk?.vendslot || "0.1"),
    total: 0,
    full: 0,
    slot: 0,
    empty: 0,
    charging: 0,
    count: 0,
    slotscount: 0,
    lockcount: 0,
    zerocount: 0,
    chargers: "soldout",
    binding: {
      state: "bound",
      boundAt: timestamp,
      boundBy: actorUid,
    },
    updatedAt: timestamp,
    createdAt: timestamp,
  };

  if (normalizeKioskType(kioskType) === ctf7.MODEL) {
    kiosk.active = false;
    kiosk.enabled = false;
    kiosk.isNewSchema = true;
    kiosk.hardware = {...kiosk.hardware, type: ctf7.MODEL,
      protocol: ctf7.PROTOCOL, modules: 1, capacity: ctf7.CAPACITY,
      screen: "no screen", audio: "off"};
    delete kiosk.wifi;
    kiosk.binding.commissioningState = "awaiting-device-verification";
  }
  return recalculateKioskTotals(kiosk);
}

function normalizeAiBoothProvisionId(value) {
  const provisionid = cleanAiBoothText(value, 32).toLowerCase();
  return /^aid-\d{10,13}$/.test(provisionid) ? provisionid : "";
}

function hashAiBoothDeviceSecret(value) {
  const secret = cleanAiBoothText(value, 256);
  if (secret.length < 24) {
    return "";
  }

  return crypto.createHash("sha256").update(secret).digest("hex");
}

function buildPendingAiBoothRegistrationDocument({
  provisionid,
  deviceSecretHash,
  appVersion = "",
  platform = "",
  hostname = "",
  existingData = {},
}) {
  const nowIso = new Date().toISOString();
  const registrationSource = isPlainObject(existingData.registration) ?
    existingData.registration :
    {};

  return {
    provisionid,
    status: "pending-provision",
    active: false,
    enabled: false,
    source: "ai-booth-electron",
    timestamp: nowIso,
    lastUpdated: nowIso,
    kioskType: AI_BOOTH_KIOSK_TYPE,
    hardware: {
      ...(isPlainObject(existingData.hardware) ? existingData.hardware : {}),
      type: AI_BOOTH_KIOSK_TYPE,
      mode: "AI",
      modules: 12,
      screen: "49",
      audio: existingData.hardware?.audio || "on",
      power: existingData.hardware?.power || DEFAULT_KIOSK_POWER_THRESHOLD,
    },
    info: {
      country: "US",
      autoGeocode: true,
      location: "",
      place: "",
      address: "",
      stationaddress: "",
      city: "",
      state: "",
      zip: "",
      locationtype: "EVENT",
      client: "",
      account: "",
      group: "",
      rep: "",
      ...(isPlainObject(existingData.info) ? existingData.info : {}),
    },
    pricing: isPlainObject(existingData.pricing) ? existingData.pricing : {
      currency: "US",
      symbol: "$",
      kioskmode: "LEASE",
      text: "EVENT - SIMPLE",
      authamount: 0,
      dailyprice: 0,
      buyprice: 0,
      taxrate: 0,
      initialperiod: 24,
      overdue: 30,
      profile: "AI-BOOTH",
      online: true,
      webapp: false,
      mobileapp: false,
      rate: [],
    },
    ui: isPlainObject(existingData.ui) ? existingData.ui : {
      colors: {
        bcolor1: "#000000",
        bcolor2: "#38bdf8",
      },
      idletime: 20,
      defaultlanguage: "ENGLISH",
      mode: "media",
    },
    modules: isPlainObject(existingData.modules) ? existingData.modules : {},
    registration: {
      ...registrationSource,
      deviceSecretHash,
      appVersion: cleanAiBoothText(appVersion, 80),
      platform: cleanAiBoothText(platform, 80),
      hostname: cleanAiBoothText(hostname, 160),
      firstSeen: registrationSource.firstSeen || admin.firestore.FieldValue.serverTimestamp(),
      lastSeen: admin.firestore.FieldValue.serverTimestamp(),
    },
    createdAt: existingData.createdAt || admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
}

async function aiBoothsRegisterPendingKioskImpl(data) {
  const provisionid = normalizeAiBoothProvisionId(data?.provisionid);
  const deviceSecretHash = hashAiBoothDeviceSecret(data?.deviceSecret);

  if (!provisionid) {
    throw new functions.https.HttpsError("invalid-argument", "valid aid provisionid required");
  }

  if (!deviceSecretHash) {
    throw new functions.https.HttpsError("invalid-argument", "valid device secret required");
  }

  const docRef = db.collection("kiosks").doc(provisionid);

  await db.runTransaction(async (transaction) => {
    const docSnap = await transaction.get(docRef);
    const existingData = docSnap.exists ? docSnap.data() || {} : {};
    const existingStatus = cleanAiBoothText(existingData.status, 80).toLowerCase();
    const existingSecretHash = cleanAiBoothText(existingData.registration?.deviceSecretHash, 128);

    if (docSnap.exists && existingStatus && existingStatus !== "pending-provision") {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `${provisionid} is already provisioned.`,
      );
    }

    if (existingSecretHash && existingSecretHash !== deviceSecretHash) {
      throw new functions.https.HttpsError(
          "permission-denied",
          `${provisionid} belongs to another device.`,
      );
    }

    transaction.set(docRef, buildPendingAiBoothRegistrationDocument({
      provisionid,
      deviceSecretHash,
      appVersion: data?.appVersion,
      platform: data?.platform,
      hostname: data?.hostname,
      existingData,
    }), {merge: true});
  });

  return {
    ok: true,
    provisionid,
    message: `${provisionid} added to the AI booth pending list.`,
  };
}

async function aiBoothsDeletePendingKioskRegistrationImpl(data) {
  const provisionid = normalizeAiBoothProvisionId(data?.provisionid);
  const deviceSecretHash = hashAiBoothDeviceSecret(data?.deviceSecret);

  if (!provisionid) {
    throw new functions.https.HttpsError("invalid-argument", "valid aid provisionid required");
  }

  if (!deviceSecretHash) {
    throw new functions.https.HttpsError("invalid-argument", "valid device secret required");
  }

  const docRef = db.collection("kiosks").doc(provisionid);

  await db.runTransaction(async (transaction) => {
    const docSnap = await transaction.get(docRef);
    if (!docSnap.exists) {
      return;
    }

    const existingData = docSnap.data() || {};
    const existingStatus = cleanAiBoothText(existingData.status, 80).toLowerCase();
    const existingSecretHash = cleanAiBoothText(existingData.registration?.deviceSecretHash, 128);

    if (existingStatus !== "pending-provision") {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `${provisionid} is not pending provisioning.`,
      );
    }

    if (existingSecretHash && existingSecretHash !== deviceSecretHash) {
      throw new functions.https.HttpsError(
          "permission-denied",
          `${provisionid} belongs to another device.`,
      );
    }

    transaction.delete(docRef);
  });

  return {
    ok: true,
    provisionid,
    message: `${provisionid} deleted from the AI booth pending list.`,
  };
}

function buildProvisionedAiBoothKioskDocument({
  provisionid,
  stationid,
  country,
  actorUid,
  existingData = {},
  kioskInput = {},
}) {
  const normalizedCountry = normalizeCountry(country);
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  const {currency, symbol} = getDefaultCurrencyConfig(normalizedCountry);
  const defaultInfo = getDefaultBoundKioskInfo(normalizedCountry);
  const submittedInfo = isPlainObject(kioskInput.info) ? kioskInput.info : {};
  const existingInfo = isPlainObject(existingData.info) ? existingData.info : {};
  const mergedInfo = mergeDefinedProvisionFields(
      {
        ...defaultInfo,
        stationaddress: defaultInfo.address,
        account: defaultInfo.account || "OCHARGELLC",
        rep: normalizedCountry === "CA" ? "WADE" : "OCHARGELLC",
      },
      existingInfo,
  );
  const provisionInfo = mergeDefinedProvisionFields(mergedInfo, submittedInfo);
  if (String(provisionInfo.locationtype || "").trim().toUpperCase() === "EVENT") {
    provisionInfo.locationtype = defaultInfo.locationtype;
  }
  const info = normalizeKioskInfoForSchema(
      {
        ...provisionInfo,
        country: normalizedCountry,
      },
      true,
  );

  const existingHardware = isPlainObject(existingData.hardware) ? existingData.hardware : {};
  const submittedHardware = isPlainObject(kioskInput.hardware) ? kioskInput.hardware : {};
  const hardware = mergeDefinedProvisionFields(
      {
        type: AI_BOOTH_KIOSK_TYPE,
        mode: "AI",
        modules: 12,
        screen: "49",
        hrate: "20",
        cpu: "C4",
        gateway: "PAYTERP68",
        gatewayoptions: "INITIALPRICE",
        port: "1884",
        server: "chargerent.io",
        audio: "on",
        power: DEFAULT_KIOSK_POWER_THRESHOLD,
        quarantine: {time: 0, unit: "min"},
      },
      existingHardware,
  );
  Object.assign(hardware, mergeDefinedProvisionFields(hardware, submittedHardware));
  hardware.type = AI_BOOTH_KIOSK_TYPE;
  hardware.mode = "AI";
  hardware.modules = Number(hardware.modules || 12);
  hardware.screen = String(hardware.screen || "49").trim() || "49";
  delete hardware.modversion;

  const existingPricing = isPlainObject(existingData.pricing) ? existingData.pricing : {};
  const submittedPricing = isPlainObject(kioskInput.pricing) ? kioskInput.pricing : {};
  const pricing = mergeDefinedProvisionFields(
      {
        currency,
        symbol,
        kioskmode: "LEASE",
        text: "EVENT - SIMPLE",
        authamount: 0,
        dailyprice: 0,
        buyprice: 0,
        taxrate: 0,
        initialperiod: 24,
        overdue: 30,
        profile: "AI-BOOTH",
        online: true,
        webapp: false,
        mobileapp: false,
        rate: [],
      },
      existingPricing,
  );
  Object.assign(pricing, mergeDefinedProvisionFields(pricing, submittedPricing));

  const existingUi = isPlainObject(existingData.ui) ? existingData.ui : {};
  const submittedUi = isPlainObject(kioskInput.ui) ? kioskInput.ui : {};
  const ui = mergeDefinedProvisionFields(existingUi, submittedUi);
  const registration = isPlainObject(existingData.registration) ? existingData.registration : {};
  const modules = Array.isArray(kioskInput.modules) ?
    kioskInput.modules :
    (Array.isArray(existingData.modules) ? existingData.modules : []);
  const nextKiosk = {
    ...existingData,
    ...clonePlain(kioskInput),
    provisionid,
    stationid,
    active: true,
    enabled: true,
    status: "PENDING",
    source: existingData.source || "ai-booth-electron",
    kioskType: AI_BOOTH_KIOSK_TYPE,
    info,
    hardware,
    pricing,
    ui,
    modules,
    total: 0,
    full: 0,
    slot: 0,
    empty: 0,
    charging: 0,
    count: 0,
    slotscount: 0,
    lockcount: 0,
    zerocount: 0,
    chargers: "soldout",
    binding: {
      state: "bound",
      boundAt: timestamp,
      boundBy: actorUid,
    },
    registration: {
      ...registration,
      provisionedAt: timestamp,
      provisionedBy: actorUid,
    },
    updatedAt: timestamp,
    createdAt: existingData.createdAt || timestamp,
  };

  return recalculateKioskTotals(nextKiosk);
}

async function aiBoothsProvisionPendingKioskImpl(data, authState) {
  const provisionid = normalizeAiBoothProvisionId(data?.provisionid || data?.kiosk?.provisionid);
  const stationid = normalizeStationId(data?.stationid || data?.kiosk?.stationid);
  const country = normalizeCountry(
      data?.country ||
      data?.kiosk?.info?.country ||
      getCountryFromStationId(stationid),
  );
  const stationCountry = getCountryFromStationId(stationid);

  if (!provisionid) {
    throw new functions.https.HttpsError("invalid-argument", "valid aid provisionid required");
  }

  if (!stationid) {
    throw new functions.https.HttpsError("invalid-argument", "stationid required");
  }

  if (!isBindingStationId(stationid, country) || stationCountry !== country) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        buildInvalidStationIdMessage(stationid, country),
    );
  }

  if (!isAiBoothStationId(stationid)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "AI booth station IDs must use the 9000 sequence.",
    );
  }

  const docRef = db.collection("kiosks").doc(provisionid);
  const reservationRef = db.collection(STATION_RESERVATIONS_COLLECTION).doc(stationid);
  const kioskInput = clonePlain(data?.kiosk) || {};

  return db.runTransaction(async (transaction) => {
    const [docSnap, existingStationSnap, reservationSnap] = await Promise.all([
      transaction.get(docRef),
      transaction.get(
          db.collection("kiosks").where("stationid", "==", stationid).limit(1),
      ),
      transaction.get(reservationRef),
    ]);

    if (!docSnap.exists) {
      throw new functions.https.HttpsError(
          "not-found",
          `${provisionid} is not in the AI booth pending list.`,
      );
    }

    const existingData = docSnap.data() || {};
    const existingStatus = cleanAiBoothText(existingData.status, 80).toLowerCase();

    if (existingStatus !== "pending-provision") {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `${provisionid} is not pending provisioning.`,
      );
    }

    const stationConflict = existingStationSnap.docs.find((stationDoc) => stationDoc.id !== provisionid);
    if (stationConflict) {
      throw new functions.https.HttpsError(
          "already-exists",
          `Station ${stationid} already exists.`,
      );
    }

    const reservationData = reservationSnap.exists ? reservationSnap.data() || {} : {};
    if (reservationSnap.exists && reservationData.active !== false) {
      throw new functions.https.HttpsError(
          "failed-precondition",
          `Station ${stationid} is reserved.`,
      );
    }

    const nextKiosk = buildProvisionedAiBoothKioskDocument({
      provisionid,
      stationid,
      country,
      actorUid: authState.uid,
      existingData,
      kioskInput,
    });

    transaction.set(docRef, nextKiosk, {merge: true});

    return {
      ok: true,
      provisionid,
      stationid,
      status: "PENDING",
      qrUrl: buildQrUrl(stationid),
      message: "AI booth provisioned on server",
    };
  });
}

async function getAiBoothRuntimeConfigForStation(stationid) {
  const stationId = normalizeStationId(stationid);
  if (!stationId) {
    return {
      stationId: "",
      stationid: "",
      eventId: "",
      eventName: "",
      agentId: "",
      agentName: "",
      agentSyncStatus: "",
      knowledgeBaseDocumentId: "",
      knowledgeBaseDocumentName: "",
      eventUpdatedAt: "",
      agentUpdatedAt: "",
      screenUiUpdatedAt: "",
      configVersion: "",
      screenUi: normalizeAiBoothScreenUi(),
    };
  }

  const [eventSnapshot, installSnapshot, screenUiSnapshot] = await Promise.all([
    db.collection(AI_BOOTH_EVENTS_COLLECTION)
        .where("boothStationIds", "array-contains", stationId)
        .get(),
    db.collection(AI_BOOTH_INSTALLS_COLLECTION)
        .where("boothStationIds", "array-contains", stationId)
        .get(),
    db.collection("aiBoothScreenUi").doc(stationId).get(),
  ]);
  const events = eventSnapshot.docs
      .map((docSnapshot) => serializeAiBoothEvent(docSnapshot))
      .sort(compareAiBoothEvents);
  const installs = installSnapshot.docs
      .map((docSnapshot) => serializeAiBoothEvent(docSnapshot))
      .sort(compareAiBoothEvents);
  const screenUiData = screenUiSnapshot.exists ? screenUiSnapshot.data() || {} : {};
  const screenUiDeploymentType = cleanAiBoothText(screenUiData.deploymentType, 40);
  const screenUiDeploymentId = cleanAiBoothText(screenUiData.deploymentId || screenUiData.installId || screenUiData.eventId, 160);
  const screenUiMatchedEvent = events.find((item) => item.id === screenUiDeploymentId);
  const screenUiMatchedInstall = installs.find((item) => item.id === screenUiDeploymentId);
  const event = screenUiDeploymentType === "install" ?
    (screenUiMatchedInstall || installs[0] || events[0] || null) :
    (screenUiMatchedEvent || events[0] || screenUiMatchedInstall || installs[0] || null);
  const deploymentType = event && installs.some((item) => item.id === event.id) ? "install" : "event";
  const deploymentId = cleanAiBoothText(event?.id || screenUiDeploymentId, 160);
  const eventId = deploymentType === "event" ? deploymentId : "";
  const installId = deploymentType === "install" ? deploymentId : "";
  const screenUiTopics = Array.isArray(screenUiData.topics) ?
    screenUiData.topics.map(normalizeAiBoothScreenTopic) :
    Array.isArray(event?.topics) ?
      event.topics.map(normalizeAiBoothScreenTopic) :
      [];
  const screenUi = {
    ...normalizeAiBoothScreenUi(screenUiData.screenUi || event?.screenUi),
    topics: screenUiTopics,
  };
  const stationIds = Array.isArray(event?.boothStationIds) ? event.boothStationIds : [];
  const agentConfig = normalizeAiBoothAgent(event?.agent, stationIds);
  const kioskAgent = normalizeAiBoothKioskAgent(agentConfig.kioskAgents?.[stationId]);
  const knowledgeBase = normalizeAiBoothKnowledgeBase(agentConfig.knowledgeBase);
  const agentId = kioskAgent.agentId || agentConfig.agentId;
  const agentUpdatedAt = kioskAgent.lastSyncedAt || agentConfig.lastSyncedAt;
  const screenUiUpdatedAt = serializeTimestamp(screenUiData.updatedAt);
  const eventUpdatedAt = event?.updatedAt || event?.createdAt || "";
  const configVersion = [
    stationId,
    deploymentType,
    deploymentId,
    eventUpdatedAt,
    agentId,
    agentUpdatedAt,
    screenUiUpdatedAt,
  ].filter(Boolean).join("|");

  return {
    stationId,
    stationid: stationId,
    eventId,
    installId,
    deploymentType,
    deploymentId,
    eventName: cleanAiBoothText(event?.general?.eventName, 140),
    installName: deploymentType === "install" ? cleanAiBoothText(event?.general?.eventName, 140) : "",
    agentId,
    agentName: kioskAgent.name || agentConfig.name,
    agentSyncStatus: kioskAgent.syncStatus || agentConfig.syncStatus,
    knowledgeBaseDocumentId: knowledgeBase.documentId,
    knowledgeBaseDocumentName: knowledgeBase.documentName,
    eventUpdatedAt,
    agentUpdatedAt,
    screenUiUpdatedAt,
    configVersion,
    screenUi,
  };
}

async function aiBoothsGetDeviceConfigImpl(data) {
  const provisionid = normalizeAiBoothProvisionId(data?.provisionid);
  const deviceSecretHash = hashAiBoothDeviceSecret(data?.deviceSecret);

  if (!provisionid) {
    throw new functions.https.HttpsError("invalid-argument", "valid aid provisionid required");
  }

  if (!deviceSecretHash) {
    throw new functions.https.HttpsError("invalid-argument", "valid device secret required");
  }

  const docSnapshot = await db.collection("kiosks").doc(provisionid).get();
  if (!docSnapshot.exists) {
    throw new functions.https.HttpsError(
        "not-found",
        `${provisionid} is not registered.`,
    );
  }

  const kiosk = docSnapshot.data() || {};
  const existingSecretHash = cleanAiBoothText(kiosk.registration?.deviceSecretHash, 128);
  if (!existingSecretHash || existingSecretHash !== deviceSecretHash) {
    throw new functions.https.HttpsError(
        "permission-denied",
        `${provisionid} belongs to another device.`,
    );
  }

  const status = cleanAiBoothText(kiosk.status, 80);
  const normalizedStatus = status.toLowerCase();
  const stationId = normalizeStationId(kiosk.stationid);

  if (normalizedStatus === "pending-provision" || !stationId) {
    return {
      ok: true,
      state: "pending",
      provisionid,
      stationId: "",
      stationid: "",
      status: status || "pending-provision",
      active: kiosk.active === true,
      enabled: kiosk.enabled === true,
      runtimeReady: false,
    };
  }

  const runtimeConfig = await getAiBoothRuntimeConfigForStation(stationId);

  return {
    ok: true,
    state: "provisioned",
    provisionid,
    status,
    active: kiosk.active === true,
    enabled: kiosk.enabled !== false,
    kioskType: cleanAiBoothText(kiosk.kioskType || kiosk.hardware?.type, 80),
    runtimeReady: Boolean(runtimeConfig.agentId),
    ...runtimeConfig,
  };
}

function buildAiBoothDeviceRuntimeChecks({
  reportedEventId,
  reportedDeploymentId,
  reportedAgentId,
  reportedConfigVersion,
  serverReady,
  pageLoaded,
  runtimeConfig,
}) {
  const expectedDeploymentId = cleanAiBoothText(runtimeConfig?.deploymentId || runtimeConfig?.eventId || runtimeConfig?.installId, 160);
  const reportedTargetId = cleanAiBoothText(reportedDeploymentId || reportedEventId, 160);
  const expectedAgentId = cleanAiBoothText(runtimeConfig?.agentId, 160);
  const expectedConfigVersion = cleanAiBoothText(runtimeConfig?.configVersion, 1000);

  return {
    eventAssigned: Boolean(expectedDeploymentId),
    eventMatches: Boolean(expectedDeploymentId && reportedTargetId === expectedDeploymentId),
    agentSynced: Boolean(expectedAgentId && runtimeConfig?.agentSyncStatus === "synced"),
    agentMatches: Boolean(expectedAgentId && reportedAgentId === expectedAgentId),
    configCurrent: Boolean(expectedConfigVersion && reportedConfigVersion === expectedConfigVersion),
    serverReady: serverReady === true,
    pageLoaded: pageLoaded === true,
  };
}

function getAiBoothFailedRuntimeChecks(checks) {
  return Object.entries(checks || {})
      .filter(([, value]) => value !== true)
      .map(([key]) => key);
}

async function aiBoothsDeviceHeartbeatImpl(data) {
  const provisionid = normalizeAiBoothProvisionId(data?.provisionid);
  const deviceSecretHash = hashAiBoothDeviceSecret(data?.deviceSecret);

  if (!provisionid) {
    throw new functions.https.HttpsError("invalid-argument", "valid aid provisionid required");
  }

  if (!deviceSecretHash) {
    throw new functions.https.HttpsError("invalid-argument", "valid device secret required");
  }

  const docRef = db.collection("kiosks").doc(provisionid);
  const docSnapshot = await docRef.get();
  if (!docSnapshot.exists) {
    throw new functions.https.HttpsError(
        "not-found",
        `${provisionid} is not registered.`,
    );
  }

  const kiosk = docSnapshot.data() || {};
  const existingSecretHash = cleanAiBoothText(kiosk.registration?.deviceSecretHash, 128);
  if (!existingSecretHash || existingSecretHash !== deviceSecretHash) {
    throw new functions.https.HttpsError(
        "permission-denied",
        `${provisionid} belongs to another device.`,
    );
  }

  const stationId = normalizeStationId(kiosk.stationid || data?.stationId || data?.stationid);
  const reportedEventId = cleanAiBoothText(data?.eventId, 160);
  const reportedDeploymentId = cleanAiBoothText(data?.deploymentId || data?.installId, 160);
  const reportedAgentId = cleanAiBoothText(data?.agentId, 160);
  const reportedConfigVersion = cleanAiBoothText(data?.configVersion, 1000);
  const mode = cleanAiBoothText(data?.mode, 40) || (stationId ? "runtime" : "registration");
  const serverReady = data?.serverReady === true;
  const pageLoaded = data?.pageLoaded === true;
  const nowIso = new Date().toISOString();
  const runtimeConfig = stationId ?
    await getAiBoothRuntimeConfigForStation(stationId) :
    null;
  const checks = stationId ?
    buildAiBoothDeviceRuntimeChecks({
      reportedEventId,
      reportedDeploymentId,
      reportedAgentId,
      reportedConfigVersion,
      serverReady,
      pageLoaded,
      runtimeConfig,
    }) :
    {registered: true, stationAssigned: false};
  const failedChecks = getAiBoothFailedRuntimeChecks(checks);
  const runtimeReady = stationId && failedChecks.length === 0;
  const state = runtimeReady ?
    "running" :
    stationId ? "needs-attention" : "registration";

  await docRef.set({
    aiBoothRuntime: {
      state,
      runtimeReady: Boolean(runtimeReady),
      checks,
      failedChecks,
      lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
      lastHeartbeatAtIso: nowIso,
      provisionid,
      stationId,
      mode,
      appVersion: cleanAiBoothText(data?.appVersion, 80),
      platform: cleanAiBoothText(data?.platform, 80),
      hostname: cleanAiBoothText(data?.hostname, 160),
      pageUrl: cleanAiBoothText(data?.pageUrl, 500),
      lastError: cleanAiBoothText(data?.lastError, 1000),
      kioskMode: data?.kioskMode === true,
      fullscreen: data?.fullscreen === true,
      reportedEventId,
      reportedDeploymentId,
      expectedEventId: cleanAiBoothText(runtimeConfig?.eventId, 160),
      expectedDeploymentId: cleanAiBoothText(runtimeConfig?.deploymentId || runtimeConfig?.eventId || runtimeConfig?.installId, 160),
      deploymentType: cleanAiBoothText(runtimeConfig?.deploymentType, 40),
      reportedAgentId,
      expectedAgentId: cleanAiBoothText(runtimeConfig?.agentId, 160),
      reportedConfigVersion,
      expectedConfigVersion: cleanAiBoothText(runtimeConfig?.configVersion, 1000),
      eventName: cleanAiBoothText(runtimeConfig?.eventName, 140),
      agentName: cleanAiBoothText(runtimeConfig?.agentName, 140),
    },
    lastSeen: admin.firestore.FieldValue.serverTimestamp(),
    online: true,
    timestamp: nowIso,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});

  return {
    ok: true,
    state,
    runtimeReady: Boolean(runtimeReady),
    checks,
    failedChecks,
    expectedConfigVersion: cleanAiBoothText(runtimeConfig?.configVersion, 1000),
  };
}

async function aiBoothsListEventsImpl() {
  const snapshot = await db.collection(AI_BOOTH_EVENTS_COLLECTION).get();
  const events = snapshot.docs
      .map((docSnapshot) => serializeAiBoothEvent(docSnapshot))
      .sort(compareAiBoothEvents);

  return {events};
}

async function aiBoothsListInstallsImpl() {
  const snapshot = await db.collection(AI_BOOTH_INSTALLS_COLLECTION).get();
  const installs = snapshot.docs
      .map((docSnapshot) => ({
        ...serializeAiBoothEvent(docSnapshot),
        deploymentType: "install",
      }))
      .sort(compareAiBoothEvents);

  return {installs};
}

function getSlashGolfRapidApiKey() {
  let secretValue = "";
  try {
    secretValue = typeof SLASH_GOLF_RAPIDAPI_KEY.value === "function" ?
      SLASH_GOLF_RAPIDAPI_KEY.value() :
      "";
  } catch {
    secretValue = "";
  }

  const apiKey = cleanAiBoothText(
      secretValue ||
      process.env.SLASH_GOLF_RAPIDAPI_KEY ||
      process.env.SLASH_GOLF_API_KEY ||
      process.env.RAPIDAPI_KEY,
      400,
  );

  if (!apiKey) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Slash Golf RapidAPI key is not configured",
    );
  }

  return apiKey;
}

function firstSlashGolfText(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (Number.isFinite(value)) {
      return String(value);
    }
  }
  return "";
}

function firstSlashGolfValue(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return null;
}

function getSlashGolfArrayPayload(payload, keys) {
  for (const key of keys) {
    const value = payload?.[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return [];
}

function findSlashGolfScheduleRows(payload, depth = 0) {
  if (!payload || depth > 3) {
    return [];
  }
  if (Array.isArray(payload)) {
    return payload;
  }

  const directRows = getSlashGolfArrayPayload(payload, [
    "schedule",
    "schedules",
    "events",
    "tournaments",
    "results",
    "data",
  ]);
  if (directRows.length > 0) {
    return directRows;
  }

  if (isPlainObject(payload)) {
    for (const value of Object.values(payload)) {
      const nestedRows = findSlashGolfScheduleRows(value, depth + 1);
      if (nestedRows.length > 0) {
        return nestedRows;
      }
    }
  }

  return [];
}

function parseSlashGolfDateMillis(value) {
  if (Number.isFinite(value)) {
    return Number(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (!isPlainObject(value)) {
    return null;
  }
  if (value.$date !== undefined) {
    return parseSlashGolfDateMillis(value.$date);
  }
  if (value.$numberLong !== undefined) {
    return parseSlashGolfDateMillis(value.$numberLong);
  }
  return null;
}

function formatSlashGolfIsoDate(value) {
  const millis = parseSlashGolfDateMillis(value);
  if (!Number.isFinite(millis)) {
    return cleanAiBoothText(value, 40);
  }
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function normalizeSlashGolfTournament(row = {}, fallbackYear = "", orgId = DEFAULT_SLASH_GOLF_ORG_ID) {
  const date = isPlainObject(row.date) ? row.date : {};
  const tournId = firstSlashGolfText(row, ["tournId", "tournamentId", "id"]);
  const name = firstSlashGolfText(row, ["name", "tournamentName", "eventName"]);
  const startDate = formatSlashGolfIsoDate(
      firstSlashGolfValue(date, ["startDate", "start", "firstRoundDate", "startMs"]) ||
      firstSlashGolfValue(row, ["startDate", "start", "firstRoundDate", "startMs", "date"]),
  );
  const endDate = formatSlashGolfIsoDate(
      firstSlashGolfValue(date, ["endDate", "end", "finalRoundDate", "endMs"]) ||
      firstSlashGolfValue(row, ["endDate", "end", "finalRoundDate", "endMs"]),
  );

  return {
    provider: "slash-golf",
    orgId,
    tournId,
    year: firstSlashGolfText(row, ["year", "seasonYear"]) || fallbackYear,
    name,
    startDate,
    endDate,
    weekNumber: firstSlashGolfValue(date, ["weekNumber"]) ?? firstSlashGolfValue(row, ["weekNumber"]),
    tour: firstSlashGolfText(row, ["tour"]) || DEFAULT_SLASH_GOLF_TOUR,
    course:
      firstSlashGolfText(row, ["course", "courseName"]) ||
      firstSlashGolfText(row?.courses?.[0], ["course", "courseName", "name"]),
    city: firstSlashGolfText(row, ["city"]),
    state: firstSlashGolfText(row, ["state", "province"]),
    country: firstSlashGolfText(row, ["country"]),
  };
}

async function aiBoothsListSlashGolfTournamentsImpl(data = {}) {
  const apiKey = getSlashGolfRapidApiKey();
  const year = cleanAiBoothText(data?.year, 12) || String(new Date().getFullYear());
  const orgId = cleanAiBoothText(data?.orgId, 24) || DEFAULT_SLASH_GOLF_ORG_ID;
  const search = cleanAiBoothText(data?.search, 120).toLowerCase();
  const apiBaseUrl = cleanAiBoothText(process.env.SLASH_GOLF_API_BASE_URL, 240) ||
    DEFAULT_SLASH_GOLF_API_BASE_URL;
  const apiHost = cleanAiBoothText(process.env.SLASH_GOLF_API_HOST, 160) ||
    DEFAULT_SLASH_GOLF_API_HOST;
  const url = new URL("/schedule", apiBaseUrl);
  url.searchParams.set("orgId", orgId);
  url.searchParams.set("year", year);

  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      "x-rapidapi-host": apiHost,
      "x-rapidapi-key": apiKey,
    },
  });
  const responseText = await response.text();
  let payload = {};
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = {message: responseText};
    }
  }

  if (!response.ok) {
    throw new functions.https.HttpsError(
        "internal",
        payload?.message || `Slash Golf schedule request failed (${response.status})`,
    );
  }

  const tournaments = findSlashGolfScheduleRows(payload)
      .map((row) => normalizeSlashGolfTournament(row, year, orgId))
      .filter((row) => row.tournId && row.name)
      .filter((row) => !search || row.name.toLowerCase().includes(search));

  return {
    ok: true,
    provider: "slash-golf",
    year,
    orgId,
    count: tournaments.length,
    tournaments,
  };
}

function intakeSubmissionSortTime(submission) {
  return Date.parse(
      submission.updatedAt ||
      submission.submittedAt ||
      submission.createdAt ||
      "",
  ) || 0;
}

async function _assertAiBoothEventExists(eventId) {
  const normalizedEventId = cleanAiBoothText(eventId, 160)
      .replace(/[^a-zA-Z0-9_-]/g, "");
  if (!normalizedEventId) {
    throw new functions.https.HttpsError("invalid-argument", "eventId is required");
  }

  const eventSnapshot = await db.collection(AI_BOOTH_EVENTS_COLLECTION)
      .doc(normalizedEventId)
      .get();
  if (!eventSnapshot.exists) {
    throw new functions.https.HttpsError("not-found", "AI booth event not found");
  }

  return normalizedEventId;
}

function normalizeAiBoothDeploymentType(value) {
  return cleanAiBoothText(value, 40).toLowerCase() === "install" ? "install" : "event";
}

function getAiBoothDeploymentCollection(targetType) {
  return normalizeAiBoothDeploymentType(targetType) === "install" ?
    AI_BOOTH_INSTALLS_COLLECTION :
    AI_BOOTH_EVENTS_COLLECTION;
}

async function assertAiBoothDeploymentExists(targetId, targetType = "event") {
  const normalizedTargetId = cleanAiBoothText(targetId, 160)
      .replace(/[^a-zA-Z0-9_-]/g, "");
  const normalizedTargetType = normalizeAiBoothDeploymentType(targetType);
  if (!normalizedTargetId) {
    throw new functions.https.HttpsError("invalid-argument", "targetId is required");
  }

  const snapshot = await db.collection(getAiBoothDeploymentCollection(normalizedTargetType))
      .doc(normalizedTargetId)
      .get();
  if (!snapshot.exists) {
    throw new functions.https.HttpsError("not-found", "AI booth deployment not found");
  }

  return {
    targetId: normalizedTargetId,
    targetType: normalizedTargetType,
    snapshot,
  };
}

async function aiBoothsListIntakeSubmissionsImpl(data) {
  const targetType = normalizeAiBoothDeploymentType(data?.targetType);
  const targetIdInput = data?.targetId || data?.installId || data?.eventId;
  const {targetId} = await assertAiBoothDeploymentExists(targetIdInput, targetType);
  const snapshot = await db.collection(EVENT_INTAKE_SUBMISSIONS_COLLECTION)
      .where(targetType === "install" ? "targetId" : "eventId", "==", targetId)
      .limit(500)
      .get();
  const submissions = snapshot.docs
      .map((docSnapshot) => serializeAiBoothIntakeSubmission(docSnapshot))
      .filter((submission) => targetType !== "install" || submission.targetType === "install")
      .sort((left, right) => (
        intakeSubmissionSortTime(right) - intakeSubmissionSortTime(left)
      ));

  return {eventId: targetType === "event" ? targetId : "", targetId, targetType, submissions};
}

async function getAiBoothIntakeSubmissionSnapshot(submissionId) {
  const normalizedSubmissionId = cleanAiBoothText(submissionId, 160)
      .replace(/[^a-zA-Z0-9_-]/g, "");
  if (!normalizedSubmissionId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "submissionId is required",
    );
  }

  const submissionRef = db.collection(EVENT_INTAKE_SUBMISSIONS_COLLECTION)
      .doc(normalizedSubmissionId);
  const submissionSnapshot = await submissionRef.get();
  if (!submissionSnapshot.exists) {
    throw new functions.https.HttpsError("not-found", "Intake submission not found");
  }

  return {submissionRef, submissionSnapshot};
}

async function aiBoothsUpdateIntakeSubmissionImpl(data, authState) {
  const {submissionRef, submissionSnapshot} =
    await getAiBoothIntakeSubmissionSnapshot(data?.submissionId);
  const existing = submissionSnapshot.data() || {};
  await assertAiBoothDeploymentExists(
      existing.targetId || existing.installId || existing.eventId,
      existing.targetType || (existing.installId ? "install" : "event"),
  );
  const requestedStatus = data?.status === undefined ?
    normalizeAiBoothIntakeStatus(existing.status) :
    normalizeAiBoothIntakeStatus(data.status, "");
  if (!requestedStatus) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Submission status is invalid",
    );
  }
  const hasPublishedFiles = (Array.isArray(existing.files) ? existing.files : [])
      .some((file) => {
        const publicAsset = isPlainObject(file?.publicAsset) ?
          normalizePublicAsset(file.publicAsset) :
          null;
        return Boolean(publicAsset?.id && publicAsset.active);
      });
  if (requestedStatus !== "approved" && hasPublishedFiles) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Unpublish this submission's guest PDFs before changing its approval status",
    );
  }

  const actor = cleanAiBoothText(
      authState?.profile?.email ||
      authState?.profile?.username ||
      authState?.uid,
      200,
  );
  const patch = {
    status: requestedStatus,
    adminNotes: data?.adminNotes === undefined ?
      cleanAiBoothText(existing.adminNotes, 4000) :
      cleanAiBoothText(data.adminNotes, 4000),
    screeningSummary: data?.screeningSummary === undefined ?
      cleanAiBoothText(existing.screeningSummary, 6000) :
      cleanAiBoothText(data.screeningSummary, 6000),
    reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
    reviewedBy: actor,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  if (requestedStatus === "approved") {
    patch.approvedAt = admin.firestore.FieldValue.serverTimestamp();
  }

  await submissionRef.set(patch, {merge: true});
  const savedSnapshot = await submissionRef.get();
  return {submission: serializeAiBoothIntakeSubmission(savedSnapshot)};
}

async function deleteAiBoothIntakeSubmissionFiles(files) {
  const bucket = getStorageBucket();
  const paths = Array.from(new Set(
      (Array.isArray(files) ? files : [])
          .flatMap((file) => [
            cleanAiBoothText(file?.storagePath, 1000),
            cleanAiBoothText(file?.extractedTextPath, 1000),
          ])
          .filter(Boolean),
  ));

  await Promise.all(paths.map((storagePath) => (
    bucket.file(storagePath).delete({ignoreNotFound: true})
  )));
}

async function aiBoothsDeleteIntakeSubmissionImpl(data) {
  const {submissionRef, submissionSnapshot} =
    await getAiBoothIntakeSubmissionSnapshot(data?.submissionId);
  const existing = submissionSnapshot.data() || {};
  await assertAiBoothDeploymentExists(
      existing.targetId || existing.installId || existing.eventId,
      existing.targetType || (existing.installId ? "install" : "event"),
  );
  const hasPublishedFiles = (Array.isArray(existing.files) ? existing.files : [])
      .some((file) => {
        const publicAsset = isPlainObject(file?.publicAsset) ?
          normalizePublicAsset(file.publicAsset) :
          null;
        return Boolean(publicAsset?.id && publicAsset.active);
      });
  if (hasPublishedFiles) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Unpublish this submission's guest PDFs before deleting it",
    );
  }
  await deleteAiBoothIntakeSubmissionFiles(existing.files);
  await submissionRef.delete();

  return {
    deleted: true,
    submissionId: submissionSnapshot.id,
  };
}

function responseDispositionFileName(fileName) {
  return cleanAiBoothText(fileName || "upload.pdf", 240)
      .replace(/["\\\r\n]/g, "_");
}

async function aiBoothsCreateIntakeFileReadUrlImpl(data) {
  const {submissionSnapshot} =
    await getAiBoothIntakeSubmissionSnapshot(data?.submissionId);
  const submission = submissionSnapshot.data() || {};
  await assertAiBoothDeploymentExists(
      submission.targetId || submission.installId || submission.eventId,
      submission.targetType || (submission.installId ? "install" : "event"),
  );
  const fileId = cleanAiBoothText(data?.fileId, 160);
  const text = data?.text === true;
  const files = Array.isArray(submission.files) ? submission.files : [];
  const file = files.find((item) => cleanAiBoothText(item?.id, 160) === fileId);
  if (!file) {
    throw new functions.https.HttpsError("not-found", "Uploaded PDF was not found");
  }

  const storagePath = cleanAiBoothText(
      text ? file.extractedTextPath : file.storagePath,
      1000,
  );
  if (!storagePath) {
    throw new functions.https.HttpsError(
        "not-found",
        text ? "Extracted text is not available" : "Uploaded PDF is not available",
    );
  }

  const [url] = await getStorageBucket().file(storagePath).getSignedUrl({
    version: "v4",
    action: "read",
    expires: Date.now() + 15 * 60 * 1000,
    responseDisposition: `inline; filename="${responseDispositionFileName(
        text ? `${file.fileName || "upload.pdf"}.txt` : file.fileName,
    )}"`,
    responseType: text ? "text/plain; charset=utf-8" : "application/pdf",
  });

  return {url, expiresInSeconds: 15 * 60};
}

function getFirebaseStorageDownloadToken(metadata = {}) {
  return cleanAiBoothText(
      metadata?.metadata?.firebaseStorageDownloadTokens ||
      metadata?.metadata?.firebaseStorageDownloadToken,
      500,
  ).split(",")[0].trim();
}

function buildAiBoothPublicAssetUrl(assetId) {
  return `${AI_BOOTH_PUBLIC_ASSET_BASE_URL}/${encodeURIComponent(assetId)}`;
}

function getIntakeFileForPublication(submission, fileId) {
  const normalizedFileId = cleanAiBoothText(fileId, 160);
  const files = Array.isArray(submission.files) ? submission.files : [];
  const file = files.find((item) => cleanAiBoothText(item?.id, 160) === normalizedFileId);
  if (!file) {
    throw new functions.https.HttpsError("not-found", "Uploaded PDF was not found");
  }
  if (cleanAiBoothText(file.contentType || "application/pdf", 80) !== "application/pdf") {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Only approved PDF files can be published for guest QR viewing",
    );
  }
  const storagePath = cleanAiBoothText(file.storagePath, 1000);
  if (!storagePath.startsWith("intake/")) {
    throw new functions.https.HttpsError("failed-precondition", "Intake PDF storage path is invalid");
  }
  return file;
}

async function aiBoothsPublishIntakeFileImpl(data, authState) {
  const {submissionRef, submissionSnapshot} =
    await getAiBoothIntakeSubmissionSnapshot(data?.submissionId);
  const submission = submissionSnapshot.data() || {};
  if (normalizeAiBoothIntakeStatus(submission.status) !== "approved") {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Approve the intake submission before publishing a guest QR asset",
    );
  }

  const targetType = normalizeAiBoothDeploymentType(
      submission.targetType || (submission.installId ? "install" : "event"),
  );
  const targetIdInput = submission.targetId || submission.installId || submission.eventId;
  const {targetId, snapshot: deploymentSnapshot} =
    await assertAiBoothDeploymentExists(targetIdInput, targetType);
  const file = getIntakeFileForPublication(submission, data?.fileId);
  const previousPublicAsset = isPlainObject(file.publicAsset) ?
    normalizePublicAsset(file.publicAsset) :
    null;
  const inferred = inferPublicAssetDetails(file.fileName);
  const assetType = normalizePublicAssetType(data?.assetType, inferred.assetType);
  const language = normalizePublicAssetLanguage(data?.language, inferred.language);
  const slug = slugifyPublicAsset(data?.slug || inferred.slug, assetType);
  const label = cleanAiBoothText(data?.label || inferred.label || file.fileName, 240);
  const assetInput = {targetType, targetId, assetType, language, slug};
  const assetId = buildPublicAssetId(assetInput);
  const storagePath = buildPublicAssetStoragePath(assetInput);
  const bucket = getStorageBucket();
  const sourceFile = bucket.file(cleanAiBoothText(file.storagePath, 1000));
  const [sourceExists] = await sourceFile.exists();
  if (!sourceExists) {
    throw new functions.https.HttpsError("not-found", "Intake PDF is missing from storage");
  }

  const destinationFile = bucket.file(storagePath);
  let downloadToken = "";
  const [destinationExists] = await destinationFile.exists();
  if (destinationExists) {
    const [existingMetadata] = await destinationFile.getMetadata();
    downloadToken = getFirebaseStorageDownloadToken(existingMetadata);
  }
  if (!downloadToken) {
    downloadToken = crypto.randomUUID();
  }

  await sourceFile.copy(destinationFile);
  await destinationFile.setMetadata({
    contentType: "application/pdf",
    contentDisposition: `inline; filename="${sanitizeFileName(file.fileName || `${slug}.pdf`)}"`,
    cacheControl: "public,max-age=300",
    metadata: {
      firebaseStorageDownloadTokens: downloadToken,
      sourceSubmissionId: submissionSnapshot.id,
      sourceFileId: cleanAiBoothText(file.id, 160),
      targetType,
      targetId,
      assetType,
      language,
      slug,
    },
  });
  if (
    previousPublicAsset?.id &&
    previousPublicAsset.id !== assetId &&
    previousPublicAsset.storagePath
  ) {
    await getStorageBucket(previousPublicAsset.bucketName || STORAGE_BUCKET)
        .file(previousPublicAsset.storagePath)
        .delete({ignoreNotFound: true});
  }

  const nowIso = new Date().toISOString();
  const actor = {
    uid: cleanAiBoothText(authState?.uid, 128),
    username: cleanAiBoothText(authState?.profile?.username, 120),
  };
  const publicAsset = normalizePublicAsset({
    id: assetId,
    assetType,
    label,
    language,
    slug,
    fileName: cleanAiBoothText(file.fileName, 240),
    contentType: "application/pdf",
    size: Number(file.size || 0),
    storagePath,
    bucketName: STORAGE_BUCKET,
    publicUrl: buildAiBoothPublicAssetUrl(assetId),
    downloadUrl: buildStorageDownloadUrl(storagePath, downloadToken, STORAGE_BUCKET),
    sourceSubmissionId: submissionSnapshot.id,
    sourceFileId: cleanAiBoothText(file.id, 160),
    active: true,
    publishedAt: nowIso,
    publishedBy: actor,
  });

  const nextFiles = (Array.isArray(submission.files) ? submission.files : []).map((item) => (
    cleanAiBoothText(item?.id, 160) === cleanAiBoothText(file.id, 160) ?
      {...item, publicAsset} :
      item
  ));
  const deploymentData = deploymentSnapshot.data() || {};
  const nextPublicAssets = [
    ...normalizeAiBoothPublicAssets(deploymentData.publicAssets)
        .filter((asset) => (
          asset.id !== assetId && asset.id !== previousPublicAsset?.id
        )),
    publicAsset,
  ].sort((left, right) => (
    `${left.assetType}:${left.label}:${left.language}`
        .localeCompare(`${right.assetType}:${right.label}:${right.language}`)
  ));
  const deploymentRef = deploymentSnapshot.ref;
  const publicAssetRef = db.collection(AI_BOOTH_PUBLIC_ASSETS_COLLECTION).doc(assetId);
  const batch = db.batch();
  batch.set(publicAssetRef, {
    ...publicAsset,
    publishedAt: admin.firestore.FieldValue.serverTimestamp(),
    publishedAtIso: nowIso,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
  if (previousPublicAsset?.id && previousPublicAsset.id !== assetId) {
    batch.set(db.collection(AI_BOOTH_PUBLIC_ASSETS_COLLECTION).doc(previousPublicAsset.id), {
      active: false,
      replacedBy: assetId,
      unpublishedAt: admin.firestore.FieldValue.serverTimestamp(),
      unpublishedBy: actor,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  }
  batch.set(submissionRef, {
    files: nextFiles,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
  batch.set(deploymentRef, {
    publicAssets: nextPublicAssets,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: actor,
  }, {merge: true});
  await batch.commit();

  const savedSubmission = await submissionRef.get();
  const savedDeployment = await deploymentRef.get();
  return {
    ok: true,
    asset: publicAsset,
    submission: serializeAiBoothIntakeSubmission(savedSubmission),
    deployment: serializeAiBoothEvent(savedDeployment),
  };
}

async function aiBoothsUnpublishIntakeFileImpl(data, authState) {
  const {submissionRef, submissionSnapshot} =
    await getAiBoothIntakeSubmissionSnapshot(data?.submissionId);
  const submission = submissionSnapshot.data() || {};
  const file = getIntakeFileForPublication(submission, data?.fileId);
  const publicAsset = isPlainObject(file.publicAsset) ? normalizePublicAsset(file.publicAsset) : null;
  if (!publicAsset?.id) {
    throw new functions.https.HttpsError("failed-precondition", "This PDF is not published");
  }

  const targetType = normalizeAiBoothDeploymentType(
      submission.targetType || (submission.installId ? "install" : "event"),
  );
  const targetIdInput = submission.targetId || submission.installId || submission.eventId;
  const {snapshot: deploymentSnapshot} =
    await assertAiBoothDeploymentExists(targetIdInput, targetType);
  if (publicAsset.storagePath) {
    await getStorageBucket(publicAsset.bucketName || STORAGE_BUCKET)
        .file(publicAsset.storagePath)
        .delete({ignoreNotFound: true});
  }

  const nextFiles = (Array.isArray(submission.files) ? submission.files : []).map((item) => {
    if (cleanAiBoothText(item?.id, 160) !== cleanAiBoothText(file.id, 160)) {
      return item;
    }
    const next = {...item};
    delete next.publicAsset;
    return next;
  });
  const nextPublicAssets = normalizeAiBoothPublicAssets(
      deploymentSnapshot.data()?.publicAssets,
  ).filter((asset) => asset.id !== publicAsset.id);
  const actor = {
    uid: cleanAiBoothText(authState?.uid, 128),
    username: cleanAiBoothText(authState?.profile?.username, 120),
  };
  const batch = db.batch();
  batch.set(submissionRef, {
    files: nextFiles,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
  batch.set(deploymentSnapshot.ref, {
    publicAssets: nextPublicAssets,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: actor,
  }, {merge: true});
  batch.set(db.collection(AI_BOOTH_PUBLIC_ASSETS_COLLECTION).doc(publicAsset.id), {
    active: false,
    unpublishedAt: admin.firestore.FieldValue.serverTimestamp(),
    unpublishedBy: actor,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
  await batch.commit();

  const savedSubmission = await submissionRef.get();
  const savedDeployment = await deploymentSnapshot.ref.get();
  return {
    ok: true,
    assetId: publicAsset.id,
    submission: serializeAiBoothIntakeSubmission(savedSubmission),
    deployment: serializeAiBoothEvent(savedDeployment),
  };
}

function buildAiBoothEventKioskInfoUpdate(eventId, general, boothContext, actor, deploymentType = "event") {
  const normalizedDeploymentType = normalizeAiBoothDeploymentType(deploymentType);
  const eventName = cleanAiBoothText(general?.eventName, 140);
  const context = normalizeAiBoothBoothContext(boothContext);
  const place = cleanAiBoothText(context.place || context.locationName || general?.place, 200);
  const address = cleanAiBoothText(general?.address, 300);
  const city = cleanAiBoothText(general?.city, 120);
  const zipCode = cleanAiBoothText(general?.zipCode || general?.zip, 32);
  const country = normalizeCountry(general?.country);
  const latitude = parseAiBoothCoordinate(
      pickAiBoothCoordinateValue(context.latitude, general?.latitude, general?.lat),
      -90,
      90,
  );
  const longitude = parseAiBoothCoordinate(
      pickAiBoothCoordinateValue(
          context.longitude,
          general?.longitude,
          general?.lng,
          general?.lon,
      ),
      -180,
      180,
  );
  const timestamp = admin.firestore.FieldValue.serverTimestamp();

  return {
    "info.location": eventName,
    "info.place": place,
    "info.address": address,
    "info.stationaddress": address,
    "info.city": city,
    "info.zip": zipCode,
    "info.country": country,
    "info.lat": latitude,
    "info.lon": longitude,
    "info.locationtype": normalizedDeploymentType === "install" ? "PERMANENT_INSTALL" : "EVENT",
    ...(normalizedDeploymentType === "install" ? {
      "ui.defaultlanguage": "FRENCH",
    } : {}),
    aiBoothEvent: {
      eventId,
      eventName,
      installId: normalizedDeploymentType === "install" ? eventId : "",
      deploymentType: normalizedDeploymentType,
      deploymentId: eventId,
      assignedAt: timestamp,
      assignedBy: actor,
    },
    updatedAt: timestamp,
    updatedBy: actor,
  };
}

async function syncAiBoothEventKioskInfo({
  eventId,
  deploymentType = "event",
  general,
  boothContexts,
  boothStationIds,
  actor,
}) {
  const stationIds = Array.from(new Set(
      (Array.isArray(boothStationIds) ? boothStationIds : [])
          .map((stationId) => cleanAiBoothText(stationId, 80))
          .filter(Boolean),
  ));

  if (stationIds.length === 0) {
    return {updatedStationIds: [], missingStationIds: []};
  }

  const updatedStationIds = [];
  const foundStationIds = new Set();
  const commitPromises = [];
  let batch = db.batch();
  let writes = 0;

  for (const stationChunk of chunkArray(stationIds, 10)) {
    const snapshot = await db.collection("kiosks")
        .where("stationid", "in", stationChunk)
        .get();

    snapshot.docs.forEach((docSnap) => {
      const kiosk = docSnap.data() || {};
      const stationId = cleanAiBoothText(kiosk.stationid || docSnap.id, 80);
      if (!stationId || foundStationIds.has(stationId)) {
        return;
      }

      foundStationIds.add(stationId);
      updatedStationIds.push(stationId);
      const updates = buildAiBoothEventKioskInfoUpdate(
          eventId,
          general,
          boothContexts?.[stationId],
          actor,
          deploymentType,
      );
      batch.update(docSnap.ref, updates);
      writes += 1;

      if (writes >= 450) {
        commitPromises.push(batch.commit());
        batch = db.batch();
        writes = 0;
      }
    });
  }

  if (writes > 0) {
    commitPromises.push(batch.commit());
  }

  await Promise.all(commitPromises);

  return {
    updatedStationIds,
    missingStationIds: stationIds.filter((stationId) => !foundStationIds.has(stationId)),
  };
}

async function aiBoothsSaveEventImpl(data, authState, options = {}) {
  const deploymentType = normalizeAiBoothDeploymentType(options.deploymentType);
  const collectionName = options.collectionName || getAiBoothDeploymentCollection(deploymentType);
  const inputKey = options.inputKey || "event";
  const idKey = options.idKey || "eventId";
  const entityLabel = options.entityLabel || (deploymentType === "install" ? "install" : "event");
  const eventInput = isPlainObject(data?.[inputKey]) ?
    data[inputKey] :
    isPlainObject(data?.event) ? data.event : null;
  if (!eventInput) {
    throw new functions.https.HttpsError("invalid-argument", `${entityLabel} is required`);
  }

  const generalInput = isPlainObject(eventInput.general) ? eventInput.general : {};
  const eventName = cleanAiBoothText(generalInput.eventName, 140);
  if (!eventName) {
    throw new functions.https.HttpsError("invalid-argument", `${entityLabel} name is required`);
  }

  const actor = {
    uid: cleanAiBoothText(authState?.uid, 128),
    username: cleanAiBoothText(authState?.profile?.username, 120),
  };
  const boothStationIds = Array.isArray(eventInput.boothStationIds) ?
    Array.from(new Set(
        eventInput.boothStationIds
            .map((value) => cleanAiBoothText(value, 80))
            .filter(Boolean),
    )).sort() :
    [];
  const topics = Array.isArray(eventInput.topics) ?
    eventInput.topics.map((topic, index) => normalizeAiBoothTopic(topic, index)) :
    [];
  const activations = Array.isArray(eventInput.activations) ?
    eventInput.activations.map((activation, index) => normalizeAiBoothActivation(activation, index)) :
    [];
  const boothContexts = normalizeAiBoothBoothContexts(eventInput.boothContexts, boothStationIds);
  const screenUi = normalizeAiBoothScreenUi(eventInput.screenUi);
  const screenUiByStationId = normalizeAiBoothScreenUiByStationId(
      eventInput.screenUiByStationId,
      boothStationIds,
      screenUi,
  );
  const golf = normalizeAiBoothGolfConfig(eventInput.golf, generalInput);
  const agent = normalizeAiBoothAgent(eventInput.agent, boothStationIds);
  const requestedId = cleanAiBoothText(data?.[idKey] || data?.eventId || eventInput.id, 160)
      .replace(/[^a-zA-Z0-9_-]/g, "");
  const eventRef = requestedId ?
    db.collection(collectionName).doc(requestedId) :
    db.collection(collectionName).doc();
  const existingSnapshot = await eventRef.get();
  const existingData = existingSnapshot.exists ? existingSnapshot.data() || {} : {};
  const publicAssets = normalizeAiBoothPublicAssets(
      eventInput.publicAssets === undefined ? existingData.publicAssets : eventInput.publicAssets,
  );
  const previousBoothStationIds = Array.isArray(existingData.boothStationIds) ?
    existingData.boothStationIds
        .map((value) => cleanAiBoothText(value, 80))
        .filter(Boolean) :
    [];
  const intake = normalizeAiBoothIntakeSettings(
      eventInput.intake,
      existingData.intake,
      eventRef.id,
      actor,
  );

  const cleanEvent = {
    deploymentType,
    general: {
      eventName,
      eventCategory: cleanAiBoothText(generalInput.eventCategory, 120),
      open24Hours: generalInput.open24Hours === true,
      phoneChargingEnabled: typeof generalInput.phoneChargingEnabled === "boolean" ?
        generalInput.phoneChargingEnabled :
        DEFAULT_AI_BOOTH_PHONE_CHARGING_ENABLED,
      paymentType: normalizeAiBoothPaymentType(generalInput.paymentType),
      eventInfo: cleanAiBoothText(generalInput.eventInfo || generalInput.basicEventInfo, 8000),
      place: admin.firestore.FieldValue.delete(),
      address: cleanAiBoothText(generalInput.address, 300),
      city: cleanAiBoothText(generalInput.city, 120),
      zipCode: cleanAiBoothText(generalInput.zipCode || generalInput.zip, 32),
      country: normalizeCountry(generalInput.country),
      latitude: admin.firestore.FieldValue.delete(),
      longitude: admin.firestore.FieldValue.delete(),
      startDate: cleanAiBoothText(generalInput.startDate, 32),
      endDate: cleanAiBoothText(generalInput.endDate, 32),
      sameHoursEveryDay: generalInput.sameHoursEveryDay === true,
      openingHours: cleanAiBoothText(generalInput.openingHours, 32),
      closingHours: cleanAiBoothText(generalInput.closingHours, 32),
      dailyHours: normalizeAiBoothDailyHours(generalInput.dailyHours),
      rentalPolicy: cleanAiBoothText(generalInput.rentalPolicy, 2000) ||
        DEFAULT_AI_BOOTH_RENTAL_POLICY,
      supportFallback: cleanAiBoothText(generalInput.supportFallback, 240) ||
        DEFAULT_AI_BOOTH_SUPPORT_FALLBACK,
    },
    boothStationIds,
    boothContexts,
    screenUi,
    screenUiByStationId,
    topics,
    activations,
    publicAssets,
    golf,
    agent,
    intake,
    boothCount: boothStationIds.length,
    topicCount: topics.length,
    activationCount: activations.length,
    updatedBy: actor,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  if (!existingSnapshot.exists) {
    cleanEvent.createdBy = actor;
    cleanEvent.createdAt = admin.firestore.FieldValue.serverTimestamp();
  }

  await eventRef.set(cleanEvent, {merge: true});

  const screenUiCollection = db.collection("aiBoothScreenUi");
  const screenUiBatch = db.batch();
  const screenUiTopics = topics.map(normalizeAiBoothScreenTopic);
  const currentStationIdSet = new Set(boothStationIds);
  const staleStationIds = Array.from(new Set(previousBoothStationIds))
      .filter((stationId) => !currentStationIdSet.has(stationId));
  const staleSnapshots = await Promise.all(
      staleStationIds.map((stationId) => screenUiCollection.doc(stationId).get()),
  );

  if (!currentStationIdSet.has(eventRef.id)) {
    screenUiBatch.delete(screenUiCollection.doc(eventRef.id));
  }
  boothStationIds.forEach((stationId) => {
    screenUiBatch.set(screenUiCollection.doc(stationId), {
      eventId: eventRef.id,
      installId: deploymentType === "install" ? eventRef.id : "",
      deploymentType,
      deploymentId: eventRef.id,
      stationId,
      boothStationIds: [stationId],
      screenUi: screenUiByStationId[stationId] || screenUi,
      topics: screenUiTopics,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  });
  staleSnapshots.forEach((stationSnapshot) => {
    const stationData = stationSnapshot.exists ? stationSnapshot.data() || {} : {};
    if (
      stationSnapshot.exists &&
      (
        stationData.deploymentId === eventRef.id ||
        stationData.eventId === eventRef.id ||
        stationData.installId === eventRef.id
      ) &&
      normalizeAiBoothDeploymentType(stationData.deploymentType || (stationData.installId ? "install" : "event")) === deploymentType
    ) {
      screenUiBatch.delete(stationSnapshot.ref);
    }
  });
  await screenUiBatch.commit();

  const kioskSync = await syncAiBoothEventKioskInfo({
    eventId: eventRef.id,
    deploymentType,
    general: {
      ...cleanEvent.general,
      place: cleanAiBoothText(generalInput.place, 200),
      latitude: cleanAiBoothCoordinateText(
          pickAiBoothCoordinateValue(generalInput.latitude, generalInput.lat),
      ),
      longitude: cleanAiBoothCoordinateText(
          pickAiBoothCoordinateValue(
              generalInput.longitude,
              generalInput.lng,
              generalInput.lon,
          ),
      ),
    },
    boothContexts,
    boothStationIds,
    actor,
  });

  const savedSnapshot = await eventRef.get();
  return {
    ok: true,
    event: serializeAiBoothEvent(savedSnapshot),
    install: deploymentType === "install" ? serializeAiBoothEvent(savedSnapshot) : undefined,
    kioskSync,
  };
}

async function aiBoothsSaveInstallImpl(data, authState) {
  return aiBoothsSaveEventImpl(data, authState, {
    deploymentType: "install",
    collectionName: AI_BOOTH_INSTALLS_COLLECTION,
    inputKey: "install",
    idKey: "installId",
    entityLabel: "install",
  });
}

function getElevenLabsApiKey() {
  let fromSecret = "";
  try {
    fromSecret = typeof ELEVENLABS_API_KEY.value === "function" ?
      ELEVENLABS_API_KEY.value() :
      "";
  } catch {
    fromSecret = "";
  }
  const apiKey = cleanAiBoothText(fromSecret || process.env.ELEVENLABS_API_KEY, 400);

  if (!apiKey) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "ElevenLabs API key is not configured",
    );
  }

  return apiKey;
}

async function elevenLabsRequest(path, options = {}) {
  const response = await fetch(`https://api.elevenlabs.io${path}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      "xi-api-key": getElevenLabsApiKey(),
    },
    ...(options.body ? {body: JSON.stringify(options.body)} : {}),
  });

  const responseText = await response.text();
  let payload = {};
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = {message: responseText};
    }
  }

  if (!response.ok) {
    throw new functions.https.HttpsError(
        "internal",
        payload?.detail?.message || payload?.message || `ElevenLabs request failed (${response.status})`,
    );
  }

  return payload;
}

function normalizeElevenLabsAgentSummary(agent) {
  const source = isPlainObject(agent) ? agent : {};
  const accessInfo = isPlainObject(source.access_info) ? source.access_info : {};

  return {
    agentId: cleanAiBoothText(source.agent_id || source.agentId, 160),
    name: cleanAiBoothText(source.name, 200) || "Untitled agent",
    tags: Array.isArray(source.tags) ?
      source.tags.map((tag) => cleanAiBoothText(tag, 80)).filter(Boolean) :
      [],
    createdAtUnixSecs: Number(source.created_at_unix_secs || 0) || null,
    archived: source.archived === true,
    access: {
      isCreator: accessInfo.is_creator === true,
      role: cleanAiBoothText(accessInfo.role, 80),
      creatorName: cleanAiBoothText(accessInfo.creator_name, 160),
      creatorEmail: cleanAiBoothText(accessInfo.creator_email, 200),
    },
  };
}

async function aiBoothsListElevenLabsAgentsImpl(data = {}) {
  getElevenLabsApiKey();

  const search = cleanAiBoothText(data?.search, 120);
  const cursor = cleanAiBoothText(data?.cursor, 240);
  const agents = [];
  let nextCursor = cursor;
  let hasMore = true;

  for (let pageIndex = 0; pageIndex < 5 && hasMore; pageIndex += 1) {
    const params = new URLSearchParams({
      page_size: "100",
      archived: "false",
      sort_by: "name",
      sort_direction: "asc",
    });

    if (search) {
      params.set("search", search);
    }

    if (nextCursor) {
      params.set("cursor", nextCursor);
    }

    const payload = await elevenLabsRequest(`/v1/convai/agents?${params.toString()}`);
    const pageAgents = Array.isArray(payload.agents) ?
      payload.agents.map(normalizeElevenLabsAgentSummary).filter((agent) => agent.agentId) :
      [];

    agents.push(...pageAgents);
    hasMore = payload.has_more === true && Boolean(payload.next_cursor);
    nextCursor = hasMore ? cleanAiBoothText(payload.next_cursor, 240) : "";
  }

  return {
    ok: true,
    agents,
    hasMore,
    nextCursor,
  };
}

async function findElevenLabsAgentIdByName(agentName) {
  const search = cleanAiBoothText(agentName, 120);
  if (!search) {
    return "";
  }

  const params = new URLSearchParams({
    page_size: "100",
    archived: "false",
    search,
  });
  const payload = await elevenLabsRequest(`/v1/convai/agents?${params.toString()}`);
  const matchingAgent = (Array.isArray(payload.agents) ? payload.agents : [])
      .map(normalizeElevenLabsAgentSummary)
      .find((agent) => agent.name === search);

  return matchingAgent?.agentId || "";
}

function normalizeElevenLabsToolSummary(tool) {
  const toolConfig = isPlainObject(tool?.tool_config) ?
    tool.tool_config :
    isPlainObject(tool?.toolConfig) ?
      tool.toolConfig :
      tool;

  return {
    toolId: cleanAiBoothText(
        tool?.id || tool?.tool_id || tool?.toolId || toolConfig?.id || toolConfig?.tool_id,
        160,
    ),
    name: cleanAiBoothText(
        tool?.name || tool?.tool_name || tool?.toolName || toolConfig?.name,
        160,
    ),
  };
}

function getElevenLabsToolsFromPayload(payload) {
  if (Array.isArray(payload?.tools)) {
    return payload.tools;
  }
  if (Array.isArray(payload?.items)) {
    return payload.items;
  }
  if (Array.isArray(payload?.data)) {
    return payload.data;
  }
  return [];
}

async function findElevenLabsToolIdByName(toolName) {
  const search = cleanAiBoothText(toolName, 120);
  if (!search) {
    return "";
  }

  let cursor = "";
  for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
    const params = new URLSearchParams({page_size: "100"});
    if (cursor) {
      params.set("cursor", cursor);
    }
    const payload = await elevenLabsRequest(`/v1/convai/tools?${params.toString()}`);
    const matchingTool = getElevenLabsToolsFromPayload(payload)
        .map(normalizeElevenLabsToolSummary)
        .find((tool) => tool.name === search);

    if (matchingTool?.toolId) {
      return matchingTool.toolId;
    }

    if (payload?.has_more !== true || !payload?.next_cursor) {
      break;
    }
    cursor = cleanAiBoothText(payload.next_cursor, 240);
  }

  return "";
}

function buildElevenLabsMissPuttToolConfig() {
  return {
    type: "client",
    name: AI_BOOTH_MISS_PUTT_TOOL_NAME,
    description:
      "Animate the golf ball missing the cup when a guest asks something outside the event scope.",
    response_timeout_secs: 10,
    disable_interruptions: false,
    force_pre_tool_speech: false,
    pre_tool_speech: "auto",
    assignments: [],
    tool_call_sound: null,
    tool_call_sound_behavior: "auto",
    parameters: {
      type: "object",
      required: [],
      properties: {
        reason: {
          type: "string",
          description: "Short reason for the miss animation. Use off_topic for unrelated questions.",
        },
        topicKey: {
          type: "string",
          description: "Optional booth topic key to highlight before the miss animation.",
        },
      },
    },
    expects_response: true,
    dynamic_variables: {dynamic_variable_placeholders: {}},
    execution_mode: "immediate",
  };
}

async function createElevenLabsMissPuttTool() {
  const payload = await elevenLabsRequest("/v1/convai/tools", {
    method: "POST",
    body: {tool_config: buildElevenLabsMissPuttToolConfig()},
  });
  const summary = normalizeElevenLabsToolSummary(payload?.tool || payload);
  return summary.toolId;
}

async function ensureElevenLabsMissPuttToolId() {
  const existingToolId = await findElevenLabsToolIdByName(AI_BOOTH_MISS_PUTT_TOOL_NAME);
  if (existingToolId) {
    return existingToolId;
  }
  return createElevenLabsMissPuttTool();
}

function mergeElevenLabsPromptToolIds(promptConfig, extraToolIds = []) {
  const toolIds = [
    ...(Array.isArray(promptConfig?.tool_ids) ? promptConfig.tool_ids : []),
    ...(Array.isArray(promptConfig?.toolIds) ? promptConfig.toolIds : []),
    ...extraToolIds,
  ].map((toolId) => cleanAiBoothText(toolId, 160)).filter(Boolean);

  return Array.from(new Set(toolIds));
}

function appendElevenLabsMissPuttInlineTool(tools) {
  const existingTools = Array.isArray(tools) ? tools : [];
  if (existingTools.some((tool) => getElevenLabsToolIdentifier(tool) === AI_BOOTH_MISS_PUTT_TOOL_NAME)) {
    return existingTools;
  }
  return [...existingTools, buildElevenLabsMissPuttToolConfig()];
}

function buildAiBoothAgentName(event, stationId = "") {
  const eventName = cleanAiBoothText(event?.general?.eventName, 80) || "AI Booth Event";
  const stationSuffix = cleanAiBoothText(stationId, 80);
  return stationSuffix ? `${eventName} - ${stationSuffix}` : eventName;
}

function formatAiBoothSchedule(general) {
  if (general?.open24Hours) {
    return "Open 24 hours every event day.";
  }

  if (general?.sameHoursEveryDay) {
    return `Every event day: ${general.openingHours || "unset"} to ${general.closingHours || "unset"}`;
  }

  const dailyHours = isPlainObject(general?.dailyHours) ? general.dailyHours : {};
  const rows = Object.entries(dailyHours).map(([dateKey, hours]) => (
    `${dateKey}: ${cleanAiBoothText(hours?.openingHours, 32) || "unset"} to ${cleanAiBoothText(hours?.closingHours, 32) || "unset"}`
  ));

  return rows.length > 0 ? rows.join("\n") : "No opening hours set.";
}

function formatAiBoothKnowledgeLine(label, value, fallback = "Not set") {
  return `- ${label}: ${cleanAiBoothText(value, 8000) || fallback}`;
}

function formatAiBoothKnowledgeBlock(label, value, fallback = "Not set") {
  return [
    `### ${label}`,
    cleanAiBoothText(value, 12000) || fallback,
  ].join("\n");
}

function buildAiBoothTransportationLocationKnowledge(location, index) {
  const normalizedLocation = normalizeAiBoothTransportationLocation(
      location,
      index,
  );
  const timeWindow = [
    normalizedLocation.startTime,
    normalizedLocation.endTime,
  ].filter(Boolean).join(" - ");
  const hours = timeWindow || normalizedLocation.hours;
  const heading = normalizedLocation.location ||
    `Location ${index + 1}`;

  return [
    `##### ${heading}`,
    formatAiBoothKnowledgeLine("Location", normalizedLocation.location),
    formatAiBoothKnowledgeLine("Hours", hours),
    formatAiBoothKnowledgeLine("Frequency", normalizedLocation.frequency),
    [
      "Details:",
      normalizedLocation.details || "Not set",
    ].join("\n"),
  ].join("\n\n");
}

function buildAiBoothTransportationSectionKnowledge(label, section) {
  const normalizedSection = normalizeAiBoothTransportationSection(section);
  const locations = normalizedSection.locations.length > 0 ?
    normalizedSection.locations
        .map(buildAiBoothTransportationLocationKnowledge)
        .join("\n\n") :
    "No locations configured.";

  return [
    `#### ${label}`,
    locations,
  ].join("\n\n");
}

function buildAiBoothFanZoneActivationKnowledge(activation, index) {
  const normalizedActivation = normalizeAiBoothFanZoneActivation(activation, index);

  return [
    `##### ${normalizedActivation.name}`,
    formatAiBoothKnowledgeLine("Activation ID", normalizedActivation.id),
    formatAiBoothKnowledgeLine("Sponsor", normalizedActivation.sponsor),
    formatAiBoothKnowledgeLine("Location", normalizedActivation.location),
    formatAiBoothKnowledgeLine("Hours", normalizedActivation.hours),
    formatAiBoothKnowledgeBlock("Details", normalizedActivation.details),
  ].join("\n\n");
}

function buildAiBoothFanZoneKnowledge(zone, index) {
  const normalizedZone = normalizeAiBoothFanZone(zone, index);
  const activations = normalizedZone.activations.length > 0 ?
    normalizedZone.activations.map(buildAiBoothFanZoneActivationKnowledge).join("\n\n") :
    "No activations configured.";

  return [
    `#### ${normalizedZone.name}`,
    formatAiBoothKnowledgeLine("Fan Zone ID", normalizedZone.id),
    formatAiBoothKnowledgeLine("Open Hours", normalizedZone.openHours),
    formatAiBoothKnowledgeBlock("Details", normalizedZone.details),
    `#### Activations\n${activations}`,
  ].join("\n\n");
}

function buildAiBoothHospitalityClientKnowledge(client, index) {
  const normalizedClient = normalizeAiBoothHospitalityClient(client, index);

  return [
    `##### ${normalizedClient.clientName}`,
    formatAiBoothKnowledgeLine("Client ID", normalizedClient.id),
    formatAiBoothKnowledgeLine("Contact name", normalizedClient.contactName),
    formatAiBoothKnowledgeLine("Contact phone", normalizedClient.contactPhone),
    formatAiBoothKnowledgeLine("Contact email", normalizedClient.contactEmail),
    formatAiBoothKnowledgeLine("Host name", normalizedClient.hostName),
    formatAiBoothKnowledgeBlock("Credential notes", normalizedClient.credentialNotes),
    formatAiBoothKnowledgeBlock("Arrival notes", normalizedClient.arrivalNotes),
    formatAiBoothKnowledgeBlock("Special requests", normalizedClient.specialRequests),
  ].join("\n\n");
}

function buildAiBoothHospitalityLocationKnowledge(location, index) {
  const normalizedLocation = normalizeAiBoothHospitalityLocation(location, index);
  const clients = normalizedLocation.clients.length > 0 ?
    normalizedLocation.clients.map(buildAiBoothHospitalityClientKnowledge).join("\n\n") :
    "No clients assigned.";

  return [
    `#### ${normalizedLocation.name}`,
    formatAiBoothKnowledgeLine("Location ID", normalizedLocation.id),
    formatAiBoothKnowledgeLine("Venue type", normalizedLocation.venueType),
    formatAiBoothKnowledgeLine("Location", normalizedLocation.location),
    formatAiBoothKnowledgeBlock("Amenities", normalizedLocation.amenities),
    formatAiBoothKnowledgeBlock("Access notes", normalizedLocation.accessNotes),
    formatAiBoothKnowledgeBlock("Details", normalizedLocation.details),
    `#### Assigned Clients\n${clients}`,
  ].join("\n\n");
}

function buildAiBoothBathroomLocationKnowledge(location, index) {
  const normalizedLocation = normalizeAiBoothBathroomLocation(location, index);

  return [
    `#### ${normalizedLocation.place}`,
    formatAiBoothKnowledgeLine("Location ID", normalizedLocation.id),
  ].join("\n\n");
}

function buildAiBoothFanServiceKnowledge(service, index) {
  const normalizedService = normalizeAiBoothFanService(service, index);

  return [
    `#### ${normalizedService.name}`,
    formatAiBoothKnowledgeLine("Service ID", normalizedService.id),
    formatAiBoothKnowledgeLine("Location", normalizedService.location),
  ].join("\n\n");
}

function buildAiBoothCourseHoleKnowledge(hole, index) {
  const normalizedHole = normalizeAiBoothCourseHole(hole, index);

  return [
    `#### Hole ${normalizedHole.holeNumber}`,
  ].join("\n\n");
}

function buildAiBoothScheduleEventKnowledge(scheduleEvent, dayIndex, eventIndex) {
  const normalizedEvent = normalizeAiBoothScheduleEvent(scheduleEvent, dayIndex, eventIndex);
  const timeWindow = [normalizedEvent.startTime, normalizedEvent.endTime]
      .filter(Boolean)
      .join(" - ");

  return [
    `#### ${normalizedEvent.title}`,
    formatAiBoothKnowledgeLine("Schedule item ID", normalizedEvent.id),
    formatAiBoothKnowledgeLine("Category", normalizedEvent.category),
    formatAiBoothKnowledgeLine("Time", timeWindow),
    formatAiBoothKnowledgeLine("Location", normalizedEvent.location),
    formatAiBoothKnowledgeLine("Audience / access", normalizedEvent.audience),
    formatAiBoothKnowledgeLine("Needs review", normalizedEvent.needsReview ? "Yes" : "No"),
    formatAiBoothKnowledgeBlock("Details", normalizedEvent.details),
    formatAiBoothKnowledgeBlock("Source note", normalizedEvent.sourceNote),
  ].join("\n\n");
}

function buildAiBoothScheduleDayKnowledge(day, index) {
  const normalizedDay = normalizeAiBoothScheduleDay(day, index);
  const gateWindow = [normalizedDay.gatesOpen, normalizedDay.gatesClose]
      .filter(Boolean)
      .join(" - ");
  const scheduleItems = normalizedDay.events.length > 0 ?
    normalizedDay.events.map((event, eventIndex) => (
      buildAiBoothScheduleEventKnowledge(event, index, eventIndex)
    )).join("\n\n") :
    "No schedule items configured.";

  return [
    `### ${normalizedDay.dayLabel}`,
    formatAiBoothKnowledgeLine("Date", normalizedDay.date),
    formatAiBoothKnowledgeLine("Status / access", normalizedDay.publicStatus),
    formatAiBoothKnowledgeLine("Theme", normalizedDay.theme),
    formatAiBoothKnowledgeLine("Gate window", gateWindow),
    formatAiBoothKnowledgeBlock("Daily notes", normalizedDay.dailyNotes),
    `### Schedule Items\n${scheduleItems}`,
  ].join("\n\n");
}

function buildAiBoothTopicKnowledge(topic, index) {
  const normalizedTopic = normalizeAiBoothTopic(topic, index);

  if (normalizedTopic.kind === AI_BOOTH_WIFI_TOPIC_KIND) {
    const wifiQrPayload = buildAiBoothWifiQrPayload(normalizedTopic);

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Wi-Fi"),
      formatAiBoothKnowledgeLine("SSID", normalizedTopic.wifiSsid),
      formatAiBoothKnowledgeLine("Password", normalizedTopic.wifiPassword),
      formatAiBoothKnowledgeLine("Security", normalizedTopic.wifiSecurity),
      formatAiBoothKnowledgeLine("Hidden network", normalizedTopic.wifiHidden ? "Yes" : "No"),
      formatAiBoothKnowledgeLine("Wi-Fi QR payload", wifiQrPayload),
      formatAiBoothKnowledgeBlock("Instructions", normalizedTopic.summary),
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_TRANSPORTATION_TOPIC_KIND) {
    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Transportation"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      buildAiBoothTransportationSectionKnowledge(
          "Shuttle",
          normalizedTopic.transportation.shuttle,
      ),
      buildAiBoothTransportationSectionKnowledge(
          "Ride Share",
          normalizedTopic.transportation.rideShare,
      ),
      buildAiBoothTransportationSectionKnowledge(
          "Parking",
          normalizedTopic.transportation.parking,
      ),
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_CONCESSIONS_TOPIC_KIND) {
    const fanZones = normalizedTopic.fanZones.length > 0 ?
      normalizedTopic.fanZones.map(buildAiBoothFanZoneKnowledge).join("\n\n") :
      "No fan zones configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Concessions"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      formatAiBoothKnowledgeBlock("Concession Details", normalizedTopic.notes),
      `### Fan Zones\n${fanZones}`,
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_HOSPITALITY_TOPIC_KIND) {
    const hospitalityLocations = normalizedTopic.hospitalityLocations.length > 0 ?
      normalizedTopic.hospitalityLocations
          .map(buildAiBoothHospitalityLocationKnowledge)
          .join("\n\n") :
      "No hospitality locations configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Hospitality"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      formatAiBoothKnowledgeBlock("Hospitality Notes", normalizedTopic.notes),
      `### Hospitality Locations\n${hospitalityLocations}`,
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_BATHROOMS_TOPIC_KIND) {
    const bathroomLocations = normalizedTopic.bathroomLocations.length > 0 ?
      normalizedTopic.bathroomLocations.map(buildAiBoothBathroomLocationKnowledge).join("\n\n") :
      "No bathroom locations configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Bathrooms"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      `### Bathroom Locations\n${bathroomLocations}`,
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_FAN_SERVICES_TOPIC_KIND) {
    const fanServices = normalizedTopic.fanServices.length > 0 ?
      normalizedTopic.fanServices.map(buildAiBoothFanServiceKnowledge).join("\n\n") :
      "No fan services configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Fan Services"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      `### Services\n${fanServices}`,
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_COURSE_TOPIC_KIND) {
    const holes = normalizedTopic.courseHoles.length > 0 ?
      normalizedTopic.courseHoles.map(buildAiBoothCourseHoleKnowledge).join("\n\n") :
      "No course holes configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Course"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      `### Holes\n${holes}`,
    ].join("\n\n");
  }

  if (normalizedTopic.kind === AI_BOOTH_SCHEDULE_TOPIC_KIND) {
    const scheduleDays = normalizedTopic.scheduleDays.length > 0 ?
      normalizedTopic.scheduleDays.map(buildAiBoothScheduleDayKnowledge).join("\n\n") :
      "No tournament schedule days configured.";

    return [
      `### ${normalizedTopic.title}`,
      formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
      formatAiBoothKnowledgeLine("Type", "Tournament Schedule"),
      formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
      formatAiBoothKnowledgeBlock("Schedule Notes", normalizedTopic.notes),
      `### Tournament Days\n${scheduleDays}`,
    ].join("\n\n");
  }

  return [
    `### ${normalizedTopic.title}`,
    formatAiBoothKnowledgeLine("Topic ID", normalizedTopic.id),
    formatAiBoothKnowledgeLine("Type", normalizedTopic.kind || "General"),
    formatAiBoothKnowledgeBlock("Summary", normalizedTopic.summary),
    formatAiBoothKnowledgeBlock("Detailed Notes", normalizedTopic.notes),
    formatAiBoothKnowledgeBlock("Checklist", normalizedTopic.checklistText),
  ].join("\n\n");
}

function buildAiBoothActivationKnowledge(activation, index) {
  const normalizedActivation = normalizeAiBoothActivation(activation, index);

  return [
    `### ${normalizedActivation.name}`,
    formatAiBoothKnowledgeLine("Activation ID", normalizedActivation.id),
    formatAiBoothKnowledgeLine("Sponsor", normalizedActivation.sponsor),
    formatAiBoothKnowledgeLine("Category", normalizedActivation.category),
    formatAiBoothKnowledgeLine("Location", normalizedActivation.location),
    formatAiBoothKnowledgeLine("Hours", normalizedActivation.hours),
    formatAiBoothKnowledgeBlock("Description", normalizedActivation.description),
    formatAiBoothKnowledgeBlock(
        "Guest Instructions",
        normalizedActivation.guestInstructions,
    ),
  ].join("\n\n");
}

async function readAiBoothStorageText(storagePath) {
  const normalizedPath = cleanAiBoothText(storagePath, 1000);
  if (!normalizedPath) {
    return "";
  }

  try {
    const [buffer] = await getStorageBucket().file(normalizedPath).download();
    return cleanAiBoothText(buffer.toString("utf8"), 80000);
  } catch (error) {
    console.warn("[AI Booths] Unable to read intake extracted text", normalizedPath, error);
    return "";
  }
}

function formatAiBoothApprovedIntakeLinks(links) {
  const normalizedLinks = normalizeAiBoothIntakeLinks(links);
  if (normalizedLinks.length === 0) {
    return "";
  }

  return normalizedLinks
      .map((link) => (
        link.url ? `${link.label || "Link"} (${link.url})` : link.label
      ))
      .join("; ");
}

async function buildApprovedAiBoothIntakeSubmissionKnowledge(submission) {
  const title = submission.organization ||
    submission.participantName ||
    "Event Participant";
  const fileSections = [];
  const files = Array.isArray(submission.files) ? submission.files : [];
  const approvedLinks = formatAiBoothApprovedIntakeLinks(submission.links);

  for (const file of files) {
    const extractedText = await readAiBoothStorageText(file.extractedTextPath) ||
      cleanAiBoothText(file.extractedTextPreview, 80000);
    if (!extractedText) {
      continue;
    }

    fileSections.push([
      `### Source PDF: ${file.fileName || "Uploaded PDF"}`,
      extractedText,
    ].join("\n"));
  }

  const header = [
    `## ${title}`,
    submission.participantName ?
      formatAiBoothKnowledgeLine("Contact", submission.participantName) :
      "",
    submission.role ? formatAiBoothKnowledgeLine("Role", submission.role) : "",
    submission.category ?
      formatAiBoothKnowledgeLine("Category", submission.category) :
      "",
    submission.email ? formatAiBoothKnowledgeLine("Email", submission.email) : "",
    approvedLinks ? formatAiBoothKnowledgeLine("Approved links", approvedLinks) : "",
    submission.notes ?
      formatAiBoothKnowledgeBlock("Submitted notes", submission.notes) :
      "",
  ].filter(Boolean);

  return header.concat(fileSections).join("\n\n").trim();
}

async function buildApprovedAiBoothIntakeKnowledge(targetId, targetType = "event") {
  const normalizedTargetId = cleanAiBoothText(targetId, 160)
      .replace(/[^a-zA-Z0-9_-]/g, "");
  const normalizedTargetType = normalizeAiBoothDeploymentType(targetType);
  if (!normalizedTargetId) {
    return {
      documentCount: 0,
      combinedText: "",
    };
  }

  const snapshot = await db.collection(EVENT_INTAKE_SUBMISSIONS_COLLECTION)
      .where(normalizedTargetType === "install" ? "targetId" : "eventId", "==", normalizedTargetId)
      .limit(500)
      .get();
  const approvedSubmissions = snapshot.docs
      .map((docSnapshot) => serializeAiBoothIntakeSubmission(docSnapshot))
      .filter((submission) => normalizedTargetType !== "install" || submission.targetType === "install")
      .filter((submission) => submission.status === "approved");
  const documents = [];

  for (const submission of approvedSubmissions) {
    const content = await buildApprovedAiBoothIntakeSubmissionKnowledge(
        submission,
    );
    if (content) {
      documents.push({
        id: submission.id,
        title: submission.organization ||
          submission.participantName ||
          "Event Participant",
        content,
      });
    }
  }

  return {
    documentCount: documents.length,
    combinedText: documents
        .map((document) => document.content)
        .join("\n\n")
        .trim(),
  };
}

function buildAiBoothKnowledgeBaseMarkdown(
    event,
    kiosksByStationId = new Map(),
    approvedIntakeKnowledge = null,
) {
  void kiosksByStationId;
  const general = event.general || {};
  const deploymentType = normalizeAiBoothDeploymentType(event.deploymentType);
  const deploymentLabel = deploymentType === "install" ? "permanent location" : "event";
  const eventName = cleanAiBoothText(general.eventName, 140) ||
    (deploymentType === "install" ? "AI Booth Install" : "AI Booth Event");
  const eventCategory = cleanAiBoothText(general.eventCategory, 120);
  const eventInfo = cleanAiBoothText(general.eventInfo || general.basicEventInfo, 8000);
  const phoneChargingEnabled = general.phoneChargingEnabled === true;
  const paymentType = normalizeAiBoothPaymentType(general.paymentType);
  const address = [general.address, general.city, general.zipCode, general.country]
      .filter(Boolean)
      .join(", ");
  const weatherLocation = [general.city, general.country].filter(Boolean).join(", ") ||
    address;
  const golf = normalizeAiBoothGolfConfig(event.golf, general);
  const hasLiveGolfConfig = Boolean(golf.tournId || golf.tournamentName || golf.year);
  const boothStationIds = Array.isArray(event.boothStationIds) ? event.boothStationIds : [];
  const topics = Array.isArray(event.topics) ? event.topics : [];
  const activations = Array.isArray(event.activations) ? event.activations : [];
  const publicAssets = normalizeAiBoothPublicAssets(event.publicAssets);
  const topicText = topics.length > 0 ?
    topics.map(buildAiBoothTopicKnowledge).join("\n\n") :
    "No additional topics have been configured.";
  const activationText = activations.length > 0 ?
    activations.map(buildAiBoothActivationKnowledge).join("\n\n") :
    "No event activations have been configured.";
  const intakeText = cleanAiBoothText(
      approvedIntakeKnowledge?.combinedText,
      100000,
  ) || "No approved participant intake submissions have been added.";
  const intakeCount = Number(approvedIntakeKnowledge?.documentCount || 0);
  const publicAssetText = publicAssets.length > 0 ?
    publicAssets.map((asset) => {
      const languageLabel = asset.language === "fr" ? "French" : "English";
      const typeLabel = asset.assetType === "menu" ? "menu" : asset.assetType;
      return `- ${asset.label} (${languageLabel} ${typeLabel}): ${asset.publicUrl}`;
    }).join("\n") :
    "No approved public resources have been published.";

  return cleanAiBoothText([
    `# ${eventName} AI Booth Knowledge`,
    "",
    `This document is generated from the Firebase ${deploymentLabel} configuration.`,
    `Use it as the source of truth for ${deploymentLabel} facts, activations, topics, and booth guidance.`,
    "",
    "## Venue Info",
    formatAiBoothKnowledgeLine(deploymentType === "install" ? "Location name" : "Event name", eventName),
    formatAiBoothKnowledgeLine("Category", eventCategory),
    formatAiBoothKnowledgeBlock("General event info", eventInfo),
    formatAiBoothKnowledgeLine("Address", address),
    formatAiBoothKnowledgeLine("Weather lookup location", weatherLocation),
    formatAiBoothKnowledgeLine("Start date", general.startDate),
    formatAiBoothKnowledgeLine("End date", general.endDate),
    "",
    "## Live Golf Feed",
    hasLiveGolfConfig ?
      [
        formatAiBoothKnowledgeLine("Provider", golf.provider),
        formatAiBoothKnowledgeLine("Tournament", golf.tournamentName),
        formatAiBoothKnowledgeLine("Slash tournId", golf.tournId),
        formatAiBoothKnowledgeLine("Season year", golf.year),
        formatAiBoothKnowledgeLine("Tour", golf.tour),
        formatAiBoothKnowledgeLine("Slash orgId", golf.orgId),
      ].filter(Boolean).join("\n") :
      "No live golf feed has been assigned.",
    "",
    "## Opening Hours",
    formatAiBoothSchedule(general),
    "",
    "## Phone Charging",
    formatAiBoothKnowledgeLine("Enabled", phoneChargingEnabled ? "Yes" : "No"),
    formatAiBoothKnowledgeLine("Payment type", phoneChargingEnabled ? paymentType : "Not active"),
    formatAiBoothKnowledgeBlock(
        "Rental policy",
        phoneChargingEnabled ?
          general.rentalPolicy || DEFAULT_AI_BOOTH_RENTAL_POLICY :
          `Phone charging is disabled for this ${deploymentLabel}.`,
    ),
    formatAiBoothKnowledgeLine(
        "Guest support fallback",
        general.supportFallback || DEFAULT_AI_BOOTH_SUPPORT_FALLBACK,
    ),
    "",
    "## Assigned Booths",
    boothStationIds.length > 0 ? boothStationIds.join(", ") : "No assigned booths.",
    "",
    "## Topics",
    topicText,
    "",
    deploymentType === "install" ? "## Temporary Notices / Activations" : "## Event Activations",
    activationText,
    "",
    "## Approved Public Resources",
    "Use the exact HTTPS URL below with the show_qr tool when a guest asks to view that resource.",
    publicAssetText,
    "",
    deploymentType === "install" ? "## Approved Client Maintenance Intake" : "## Approved Participant Intake",
    formatAiBoothKnowledgeLine("Approved submission count", String(intakeCount)),
    "",
    intakeText,
    "",
  ].join("\n"), 250000);
}

function buildAiBoothSystemPrompt(event, basePrompt = STANDARD_AI_BOOTH_SYSTEM_PROMPT) {
  const deploymentType = normalizeAiBoothDeploymentType(event.deploymentType);
  const deploymentLabel = deploymentType === "install" ? "permanent location" : "event";

  return cleanAiBoothText(`${basePrompt || STANDARD_AI_BOOTH_SYSTEM_PROMPT}

Knowledge source
- The attached knowledge base is generated from Firebase and is the only source of truth for ${deploymentLabel} facts.
- Use the knowledge base for venue details, topics, schedules, activations, services, Wi-Fi, approved links, QR payloads, and booth guidance.
- Do not rely on hardcoded facts in this prompt for guest-facing answers.`, 20000);
}

function stripAiBoothGeneratedPromptContext(value) {
  const text = cleanAiBoothText(value, 20000);
  const markers = [
    "\n\nKnowledge source\n",
    "\n\nDeployment data:\n",
    "\n\nEvent data:\n",
    "\n\nPhysical kiosk context:\n",
  ];
  const markerIndexes = markers
      .map((marker) => text.indexOf(marker))
      .filter((index) => index >= 0);
  const firstMarkerIndex = markerIndexes.length > 0 ? Math.min(...markerIndexes) : -1;

  return firstMarkerIndex >= 0 ? text.slice(0, firstMarkerIndex).trim() : text;
}

function buildAiBoothFirstMessage(event) {
  const eventName = event?.general?.eventName || "the event";
  return cleanAiBoothText(`Welcome to ${eventName}. How can I help you?`, 1000);
}

function buildAiBoothKioskSystemPrompt(event, stationId, boothContext, kiosk, basePrompt) {
  void event;
  void stationId;
  void boothContext;
  void kiosk;
  return cleanAiBoothText(basePrompt, 20000);
}

async function getAiBoothKiosksByStationId(stationIds) {
  const kioskMap = new Map();
  const normalizedStationIds = Array.from(new Set(
      (Array.isArray(stationIds) ? stationIds : [])
          .map((stationId) => cleanAiBoothText(stationId, 80))
          .filter(Boolean),
  ));

  for (const stationChunk of chunkArray(normalizedStationIds, 10)) {
    const snapshot = await db.collection("kiosks")
        .where("stationid", "in", stationChunk)
        .get();

    snapshot.docs.forEach((docSnap) => {
      const kiosk = docSnap.data() || {};
      const stationId = cleanAiBoothText(kiosk.stationid || docSnap.id, 80);
      if (stationId) {
        kioskMap.set(stationId, kiosk);
      }
    });
  }

  return kioskMap;
}

function getElevenLabsKnowledgeBaseDocumentId(document) {
  return cleanAiBoothText(
      document?.id || document?.documentation_id || document?.document_id,
      160,
  );
}

function normalizeElevenLabsPromptKnowledgeBase(value) {
  return (Array.isArray(value) ? value : [])
      .filter(isPlainObject)
      .map((document) => ({...document}));
}

function mergeElevenLabsPromptKnowledgeBase(
    currentKnowledgeBase,
    knowledgeBaseEntry,
    managedDocumentIds = [],
) {
  const nextDocumentId = getElevenLabsKnowledgeBaseDocumentId(knowledgeBaseEntry);
  const managedIds = new Set(
      [...managedDocumentIds, nextDocumentId]
          .map((documentId) => cleanAiBoothText(documentId, 160))
          .filter(Boolean),
  );
  const preservedKnowledgeBase = normalizeElevenLabsPromptKnowledgeBase(currentKnowledgeBase)
      .filter((document) => !managedIds.has(getElevenLabsKnowledgeBaseDocumentId(document)));

  if (!nextDocumentId) {
    return preservedKnowledgeBase;
  }

  return [
    ...preservedKnowledgeBase,
    {
      ...knowledgeBaseEntry,
      id: nextDocumentId,
      usage_mode: knowledgeBaseEntry?.usage_mode || knowledgeBaseEntry?.usageMode || "auto",
    },
  ];
}

function getElevenLabsToolIdentifier(tool) {
  const candidates = [
    tool?.name,
    tool?.tool_name,
    tool?.toolName,
    tool?.id,
    tool?.type,
    tool?.config?.name,
    tool?.tool_config?.name,
    tool?.toolConfig?.name,
    tool?.function?.name,
  ];
  return cleanAiBoothText(
      candidates.find((candidate) => typeof candidate === "string" && candidate.trim()),
      160,
  ).trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function isElevenLabsEndConversationTool(tool) {
  const identifier = getElevenLabsToolIdentifier(tool);
  if (!identifier) {
    return false;
  }

  return [
    "end_call",
    "end_conversation",
    "end_session",
    "hang_up",
    "hangup",
    "terminate_call",
  ].includes(identifier);
}

function filterElevenLabsKioskPromptTools(tools) {
  if (!Array.isArray(tools)) {
    return tools;
  }

  return tools.filter((tool) => !isElevenLabsEndConversationTool(tool));
}

function filterElevenLabsKioskBuiltInTools(builtInTools) {
  if (!isPlainObject(builtInTools)) {
    return builtInTools;
  }

  const nextBuiltInTools = {...builtInTools};
  [
    "end_call",
    "end_conversation",
    "end_session",
    "hang_up",
    "hangup",
    "terminate_call",
  ].forEach((toolKey) => {
    if (Object.prototype.hasOwnProperty.call(nextBuiltInTools, toolKey)) {
      nextBuiltInTools[toolKey] = null;
    }
  });

  return nextBuiltInTools;
}

function hasElevenLabsPromptToolIds(promptConfig) {
  return (
    Array.isArray(promptConfig?.tool_ids) && promptConfig.tool_ids.length > 0
  ) || (
    Array.isArray(promptConfig?.toolIds) && promptConfig.toolIds.length > 0
  );
}

function applyElevenLabsKioskToolPolicy(promptConfig) {
  const nextPromptConfig = {...promptConfig};

  if (isPlainObject(nextPromptConfig.built_in_tools)) {
    nextPromptConfig.built_in_tools = filterElevenLabsKioskBuiltInTools(
        nextPromptConfig.built_in_tools,
    );
  }

  if (hasElevenLabsPromptToolIds(nextPromptConfig)) {
    delete nextPromptConfig.tools;
    return nextPromptConfig;
  }

  if (Array.isArray(nextPromptConfig.tools)) {
    nextPromptConfig.tools = filterElevenLabsKioskPromptTools(nextPromptConfig.tools);
  }

  return nextPromptConfig;
}

function buildElevenLabsKioskPlatformSettings(platformSettings) {
  const source = isPlainObject(platformSettings) ? platformSettings : {};
  const overrides = isPlainObject(source.overrides) ? source.overrides : {};
  const conversationOverride = isPlainObject(overrides.conversation_config_override) ?
    overrides.conversation_config_override :
    {};
  const agentOverride = isPlainObject(conversationOverride.agent) ?
    conversationOverride.agent :
    {};

  return {
    ...source,
    overrides: {
      ...overrides,
      conversation_config_override: {
        ...conversationOverride,
        agent: {
          ...agentOverride,
          first_message: true,
        },
      },
    },
  };
}

async function createElevenLabsKnowledgeBaseTextDocument({name, text}) {
  const documentText = cleanAiBoothText(text, 250000);
  if (!documentText) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Knowledge base text is empty",
    );
  }

  const fallbackName = "AI Booth Event Knowledge";
  const documentName = cleanAiBoothText(name, 240) || fallbackName;
  const payload = await elevenLabsRequest("/v1/convai/knowledge-base/text", {
    method: "POST",
    body: {
      name: documentName,
      text: documentText,
    },
  });
  const documentId = getElevenLabsKnowledgeBaseDocumentId(payload);

  if (!documentId) {
    throw new functions.https.HttpsError(
        "internal",
        "ElevenLabs did not return a knowledge base document id",
    );
  }

  return {
    id: documentId,
    name: cleanAiBoothText(payload.name, 240) || documentName,
    type: cleanAiBoothText(payload.type, 40) || "text",
  };
}

async function upsertElevenLabsAgentCopy({
  templateAgentId,
  existingAgentId = "",
  agentName,
  firstMessage,
  systemPrompt,
  knowledgeBaseEntry = null,
  managedKnowledgeBaseDocumentIds = [],
}) {
  let agentId = cleanAiBoothText(existingAgentId, 160);

  if (!agentId) {
    agentId = await findElevenLabsAgentIdByName(agentName);
  }

  if (!agentId) {
    const duplicateResponse = await elevenLabsRequest(
        `/v1/convai/agents/${encodeURIComponent(templateAgentId)}/duplicate`,
        {
          method: "POST",
          body: {name: agentName},
        },
    );
    agentId = cleanAiBoothText(duplicateResponse.agent_id, 160);
  }

  if (!agentId) {
    throw new functions.https.HttpsError("internal", "ElevenLabs did not return an agent id");
  }

  const copiedAgent = await elevenLabsRequest(`/v1/convai/agents/${encodeURIComponent(agentId)}`);
  const platformSettings = isPlainObject(copiedAgent.platform_settings) ?
    copiedAgent.platform_settings :
    {};
  const conversationConfig = isPlainObject(copiedAgent.conversation_config) ?
    copiedAgent.conversation_config :
    {};
  const conversationAgent = isPlainObject(conversationConfig.agent) ?
    conversationConfig.agent :
    {};
  const promptConfig = isPlainObject(conversationAgent.prompt) ?
    conversationAgent.prompt :
    {};
  const kioskPromptConfig = applyElevenLabsKioskToolPolicy(promptConfig);
  let missPuttToolId = "";
  try {
    missPuttToolId = await ensureElevenLabsMissPuttToolId();
  } catch (error) {
    console.warn("Could not ensure ElevenLabs miss_putt tool", {
      message: error?.message || String(error),
    });
  }
  const nextPromptConfig = {
    ...kioskPromptConfig,
    prompt: systemPrompt,
    knowledge_base: mergeElevenLabsPromptKnowledgeBase(
        promptConfig.knowledge_base,
        knowledgeBaseEntry,
        managedKnowledgeBaseDocumentIds,
    ),
  };
  const nextToolIds = mergeElevenLabsPromptToolIds(kioskPromptConfig, [missPuttToolId]);
  const hasPromptToolIds = hasElevenLabsPromptToolIds(kioskPromptConfig);
  if ((hasPromptToolIds || !Array.isArray(nextPromptConfig.tools)) && nextToolIds.length > 0) {
    nextPromptConfig.tool_ids = nextToolIds;
    delete nextPromptConfig.toolIds;
    delete nextPromptConfig.tools;
  } else if (Array.isArray(nextPromptConfig.tools)) {
    nextPromptConfig.tools = appendElevenLabsMissPuttInlineTool(nextPromptConfig.tools);
  }

  try {
    await elevenLabsRequest(`/v1/convai/agents/${encodeURIComponent(agentId)}`, {
      method: "PATCH",
      body: {
        name: agentName,
        platform_settings: buildElevenLabsKioskPlatformSettings(platformSettings),
        conversation_config: {
          ...conversationConfig,
          agent: {
            ...conversationAgent,
            first_message: firstMessage,
            prompt: nextPromptConfig,
          },
        },
      },
    });
  } catch (error) {
    error.agentId = agentId;
    throw error;
  }

  return agentId;
}

async function aiBoothsPublishAgentImpl(data, authState, options = {}) {
  const deploymentType = normalizeAiBoothDeploymentType(options.deploymentType || data?.targetType);
  const idKey = options.idKey || (deploymentType === "install" ? "installId" : "eventId");
  const collectionName = options.collectionName || getAiBoothDeploymentCollection(deploymentType);
  const entityLabel = options.entityLabel || (deploymentType === "install" ? "install" : "event");
  const eventId = cleanAiBoothText(data?.[idKey] || data?.targetId || data?.eventId, 160).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!eventId) {
    throw new functions.https.HttpsError("invalid-argument", `${idKey} is required`);
  }

  const eventRef = db.collection(collectionName).doc(eventId);
  const eventSnapshot = await eventRef.get();
  if (!eventSnapshot.exists) {
    throw new functions.https.HttpsError("not-found", `AI booth ${entityLabel} not found`);
  }

  const event = {
    ...serializeAiBoothEvent(eventSnapshot),
    deploymentType,
  };
  const stationIds = Array.isArray(event.boothStationIds) ? event.boothStationIds : [];
  if (stationIds.length === 0) {
    throw new functions.https.HttpsError("invalid-argument", "Assign at least one booth before creating agents");
  }

  const agentConfig = normalizeAiBoothAgent(event.agent, stationIds);
  const templateAgentId = cleanAiBoothText(agentConfig.templateAgentId || data?.templateAgentId, 160);
  if (!templateAgentId) {
    throw new functions.https.HttpsError("invalid-argument", "templateAgentId is required");
  }

  getElevenLabsApiKey();

  const agentNamePrefix = cleanAiBoothText(agentConfig.name, 120) ||
    buildAiBoothAgentName(event);
  const firstMessage = agentConfig.firstMessage || buildAiBoothFirstMessage(event);
  const agentBaseSystemPrompt = stripAiBoothGeneratedPromptContext(agentConfig.systemPrompt) ||
    STANDARD_AI_BOOTH_SYSTEM_PROMPT;
  const baseSystemPrompt = buildAiBoothSystemPrompt(
      event,
      agentBaseSystemPrompt,
  );
  const kioskMap = await getAiBoothKiosksByStationId(stationIds);
  const approvedIntakeKnowledge = await buildApprovedAiBoothIntakeKnowledge(eventId, deploymentType);
  const previousKnowledgeBase = normalizeAiBoothKnowledgeBase(agentConfig.knowledgeBase);
  const managedKnowledgeBaseDocumentIds = Array.from(new Set([
    previousKnowledgeBase.documentId,
    ...previousKnowledgeBase.previousDocumentIds,
  ].filter(Boolean)));
  const knowledgeBaseDocument = await createElevenLabsKnowledgeBaseTextDocument({
    name: `${agentNamePrefix} ${deploymentType === "install" ? "Install" : "Event"} Knowledge`,
    text: buildAiBoothKnowledgeBaseMarkdown(
        event,
        kioskMap,
        approvedIntakeKnowledge,
    ),
  });
  const knowledgeBaseEntry = {
    type: knowledgeBaseDocument.type || "text",
    name: knowledgeBaseDocument.name,
    id: knowledgeBaseDocument.id,
    usage_mode: "auto",
  };

  const actor = {
    uid: cleanAiBoothText(authState?.uid, 128),
    username: cleanAiBoothText(authState?.profile?.username, 120),
  };
  const nextKioskAgents = {...agentConfig.kioskAgents};
  const results = [];

  for (const stationId of stationIds) {
    const kiosk = kioskMap.get(stationId) || {};
    const boothContext = event.boothContexts?.[stationId] || {};
    const existingKioskAgent = normalizeAiBoothKioskAgent(agentConfig.kioskAgents?.[stationId]);
    const kioskAgentName = cleanAiBoothText(`${agentNamePrefix} - ${stationId}`, 140);
    const kioskSystemPrompt = buildAiBoothKioskSystemPrompt(
        event,
        stationId,
        boothContext,
        kiosk,
        baseSystemPrompt,
    );

    try {
      const agentId = await upsertElevenLabsAgentCopy({
        templateAgentId,
        existingAgentId: existingKioskAgent.agentId,
        agentName: kioskAgentName,
        firstMessage,
        systemPrompt: kioskSystemPrompt,
        knowledgeBaseEntry,
        managedKnowledgeBaseDocumentIds,
      });

      nextKioskAgents[stationId] = {
        agentId,
        name: kioskAgentName,
        syncStatus: "synced",
        syncError: "",
        lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastSyncedBy: actor,
      };
      results.push({stationId, agentId, ok: true});
    } catch (error) {
      const failedAgentId = cleanAiBoothText(error?.agentId || existingKioskAgent.agentId, 160);
      nextKioskAgents[stationId] = {
        ...existingKioskAgent,
        agentId: failedAgentId,
        name: kioskAgentName,
        syncStatus: "error",
        syncError: cleanAiBoothText(error?.message || "Failed to sync kiosk agent", 1000),
        lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastSyncedBy: actor,
      };
      results.push({
        stationId,
        agentId: failedAgentId,
        ok: false,
        error: cleanAiBoothText(error?.message || "Failed to sync kiosk agent", 1000),
      });
    }
  }

  const syncedCount = results.filter((result) => result.ok).length;
  const failedCount = results.length - syncedCount;
  const previousDocumentIds = Array.from(new Set([
    ...managedKnowledgeBaseDocumentIds,
    previousKnowledgeBase.documentId,
  ].filter(Boolean)))
      .filter((documentId) => documentId !== knowledgeBaseDocument.id)
      .slice(0, 10);

  await eventRef.set({
    deploymentType,
    agent: {
      ...agentConfig,
      templateAgentId,
      agentId: "",
      name: agentNamePrefix,
      firstMessage,
      systemPrompt: agentBaseSystemPrompt,
      kioskAgents: nextKioskAgents,
      knowledgeBase: {
        documentId: knowledgeBaseDocument.id,
        documentName: knowledgeBaseDocument.name,
        documentType: knowledgeBaseDocument.type || "text",
        syncStatus: failedCount > 0 ? (syncedCount > 0 ? "partial" : "error") : "synced",
        syncError: failedCount > 0 ? `${failedCount} kiosk agents failed to sync` : "",
        lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastSyncedBy: actor,
        previousDocumentIds,
      },
      syncStatus: failedCount > 0 ? (syncedCount > 0 ? "partial" : "error") : "synced",
      syncError: failedCount > 0 ? `${failedCount} kiosk agents failed to sync` : "",
      lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastSyncedBy: actor,
    },
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: actor,
  }, {merge: true});

  const savedSnapshot = await eventRef.get();
  return {
    ok: failedCount === 0,
    syncedCount,
    failedCount,
    knowledgeBaseDocument,
    results,
    event: serializeAiBoothEvent(savedSnapshot),
    install: deploymentType === "install" ? serializeAiBoothEvent(savedSnapshot) : undefined,
  };
}

async function aiBoothsPublishInstallImpl(data, authState) {
  return aiBoothsPublishAgentImpl(data, authState, {
    deploymentType: "install",
    collectionName: AI_BOOTH_INSTALLS_COLLECTION,
    idKey: "installId",
    entityLabel: "install",
  });
}

async function listUsersImpl() {
  const snap = await db.collection("users").get();
  const users = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
  return { users };
}

function normalizeUiProfileId(value) {
  return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
}

function cleanUiProfileName(value) {
  return String(value || "").trim().slice(0, 120);
}

function uiProfileDocRecency(docSnap) {
  const data = docSnap.data() || {};
  const updatedAt = data.updatedAt;
  if (updatedAt && typeof updatedAt.toMillis === "function") {
    return updatedAt.toMillis();
  }
  const parsedUpdatedAt = Date.parse(String(updatedAt || ""));
  return Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : Number(data.version || 0);
}

function selectCanonicalUiProfileDoc(docs) {
  return [...docs].sort((left, right) => uiProfileDocRecency(right) - uiProfileDocRecency(left))[0] || null;
}

function normalizeUiProfileStatus(value) {
  const status = String(value || "draft").trim().toLowerCase();
  return ["draft", "published", "archived"].includes(status) ? status : "draft";
}

function normalizeUiProfilePin(value, fieldLabel) {
  const pin = String(value || "").trim();
  if (pin && !/^[1-5]{5}$/.test(pin)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        `${fieldLabel} must contain exactly five digits from 1 to 5`,
    );
  }
  return pin;
}

function serializeUiProfileDoc(docSnap) {
  const data = docSnap.data() || {};
  return {
    id: docSnap.id,
    name: String(data.name || ""),
    clientId: String(data.clientId || "").trim().toUpperCase(),
    status: normalizeUiProfileStatus(data.status),
    version: Number(data.version || 1),
    admin: {
      userpassword: String(data.admin?.userpassword || ""),
      adminpassword: String(data.admin?.adminpassword || ""),
    },
    ui: clonePlain(data.ui) || {},
    languages: clonePlain(data.languages) || {},
    terminalProfiles: clonePlain(data.terminalProfiles) || {},
    applicationProfiles: clonePlain(data.applicationProfiles) || {},
    publishedSections: clonePlain(data.publishedSections) || {},
    sectionVersions: clonePlain(data.sectionVersions) || {},
    createdAt: serializeFirestoreTimestamp(data.createdAt),
    updatedAt: serializeFirestoreTimestamp(data.updatedAt),
    updatedByUid: String(data.updatedByUid || ""),
    updatedByUsername: String(data.updatedByUsername || ""),
  };
}

function buildUiProfileSnapshot(profile) {
  const ui = clonePlain(profile.ui) || {};
  const colors = isPlainObject(ui.colors) ? ui.colors : {};
  const theme = isPlainObject(ui.theme) ? ui.theme : {};
  const primary = String(theme.primary || colors.bcolor1 || "#078B8C");
  const secondary = String(theme.secondary || colors.bcolor2 || "#131E3A");

  return {
    ...ui,
    profileId: profile.id,
    profileName: String(profile.name || ""),
    profileVersion: Number(profile.version || 1),
    colors: {
      ...colors,
      bcolor1: primary,
      bcolor2: secondary,
    },
    theme: {
      ...theme,
      primary,
      secondary,
    },
    languages: {
      ...(clonePlain(profile.languages) || {}),
      active: ui.languages?.active !== false,
    },
    profileAppliedAt: new Date().toISOString(),
  };
}

async function uiProfileListImpl(authState) {
  let query = db.collection(UI_PROFILES_COLLECTION);
  if (!authState.isAdmin && normalizeUsername(authState.profile?.username) !== "chargerent") {
    const clientId = getAuthClientId(authState);
    if (!clientId) {
      return {profiles: []};
    }
    query = query.where("clientId", "==", clientId);
  }

  const snap = await query.get();
  const manageableProfiles = snap.docs
      .map(serializeUiProfileDoc)
      .filter((profile) => canManageUiProfileClient(authState, profile.clientId));
  const profilesByClient = new Map();
  manageableProfiles.forEach((profile) => {
    const clientId = String(profile.clientId || "").trim().toUpperCase();
    if (!clientId) return;
    const current = profilesByClient.get(clientId);
    const profileUpdatedAt = Date.parse(String(profile.updatedAt || ""));
    const currentUpdatedAt = Date.parse(String(current?.updatedAt || ""));
    const profileRecency = Number.isFinite(profileUpdatedAt) ? profileUpdatedAt : Number(profile.version || 0);
    const currentRecency = Number.isFinite(currentUpdatedAt) ? currentUpdatedAt : Number(current?.version || 0);
    if (!current || profileRecency > currentRecency) profilesByClient.set(clientId, profile);
  });

  const isApolloAdmin = authState.isAdmin || normalizeUsername(authState.profile?.username) === "chargerent";
  const runtimeSnap = isApolloAdmin ? await db.collection("payterRuntime").doc("current").get() : null;
  const runtime = runtimeSnap?.exists ? runtimeSnap.data() || {} : {};
  const apolloTestStationIds = Array.from(new Set(
      (Array.isArray(runtime.apolloTestStationIds) ? runtime.apolloTestStationIds : [])
          .map(normalizeStationId)
          .filter(Boolean),
  ));

  const {getProfileAppAssignments} = await import('./profileDeviceAssignments.mjs');
  const assignmentSnap = await db.collection('phoneKioskAssignments').get();
  const appAssignments = await getProfileAppAssignments({db, stationIds: assignmentSnap.docs.map(doc => doc.id)});
  const integratedDeviceStationIds = [...appAssignments.keys()];
  const integratedKioskStationIds = [];
  for (const chunk of chunkArray(integratedDeviceStationIds, 30)) {
    const kiosks = await db.collection("kiosks").where("stationid", "in", chunk).get();
    kiosks.docs.forEach((doc) => {
      const kiosk = doc.data() || {};
      const clientId = String(kiosk.info?.client || kiosk.info?.clientId || "").trim().toUpperCase();
      if (clientId && (canManageUiProfileClient(authState, clientId) || canEditKiosk(authState, kiosk))) {
        integratedKioskStationIds.push(normalizeStationId(kiosk.stationid || doc.id));
      }
    });
  }

  const transferReadiness = (await db.collection('server').doc('clientStationWorkspace').get()).data() || {};
  const stationClients = new Set();
  if (authState.isAdmin) {
    const users = await db.collection('users').select('clientId').get();
    users.docs.forEach(doc => {const id = String(doc.data()?.clientId || '').trim().toUpperCase(); if (id) stationClients.add(id);});
  }
  return {
    clients: [...stationClients].sort(),
    profiles: [...profilesByClient.values()],
    capabilities: {
      stationSettings: 1,
      clientStationSettings: 1,
      clientStationLocations: 1,
      clientStationPricingOverrides: 1,
      librarySierraSettings: 1,
      clientStationAssignment: transferReadiness.mediaClientTransfers === 1 && transferReadiness.rentalOwnershipRules === 1 ? 1 : 0,
      clientProfileCreation: authState.isAdmin ? 1 : 0,
      scopedProfiles: 1,
      stationBranding: 1,
      apolloScreens: 1,
      apolloEstablishedScreenRemoval: 1,
      apolloPublishing: false,
      apolloTestScreens: 1,
      apolloProfileTestsEnabled: runtime.apolloProfileTestsEnabled === true,
      apolloTestStationIds,
      chargerentAppProfiles: 1,
      chargerentAppKioskPublishing: 1,
      receiptPages: 1,
      integratedKioskStationIds: [...new Set(integratedKioskStationIds)].sort(),
    },
  };
}

async function uiProfileCreateClientImpl(data, authState) {
  if (!authState.isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Only administrators can create client profiles.');
  }
  const clientId = String(data?.clientId || '').trim().toUpperCase();
  if (!clientId || clientId.length > 120 || clientId.includes('/') ||
      [...clientId].some((character) => character.charCodeAt(0) < 32)) {
    throw new functions.https.HttpsError('invalid-argument', 'Enter a valid client ID.');
  }
  const profiles = db.collection(UI_PROFILES_COLLECTION);
  const targetRef = profiles.doc(normalizeUiProfileId(clientId));
  return db.runTransaction(async (transaction) => {
    const [target, matchingProfiles, matchingUsers, primaryKiosks, legacyKiosks, templates] = await Promise.all([
      transaction.get(targetRef),
      transaction.get(profiles.where('clientId', '==', clientId)),
      transaction.get(db.collection('users').where('clientId', '==', clientId)),
      transaction.get(db.collection('kiosks').where('info.client', '==', clientId)),
      transaction.get(db.collection('kiosks').where('info.clientId', '==', clientId)),
      transaction.get(profiles.where('clientId', '==', 'TEST')),
    ]);
    if (target.exists || matchingProfiles.docs.length || matchingUsers.docs.length || primaryKiosks.docs.length || legacyKiosks.docs.length) {
      throw new functions.https.HttpsError('already-exists', 'That client already exists. Choose it from the client list.');
    }
    const template = selectCanonicalUiProfileDoc(templates.docs);
    if (!template) {
      throw new functions.https.HttpsError('failed-precondition', 'The default TEST profile is unavailable. Restore it before creating a client.');
    }
    const source = template.data() || {};
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    transaction.set(targetRef, {
      name: `${clientId} Kiosk UI`,
      clientId,
      status: normalizeUiProfileStatus(source.status),
      version: 1,
      admin: clonePlain(source.admin) || {},
      ui: clonePlain(source.ui) || {},
      languages: clonePlain(source.languages) || {},
      applicationProfiles: clonePlain(source.applicationProfiles) || {},
      terminalProfiles: {},
      publishedSections: {},
      sectionVersions: {},
      createdAt: timestamp,
      updatedAt: timestamp,
      updatedByUid: authState.uid || '',
      updatedByUsername: normalizeUsername(authState.profile?.username),
    });
    return {ok: true};
  }).then(async () => ({ok: true, profile: serializeUiProfileDoc(await targetRef.get())}));
}

async function uiProfileUpsertSectionImpl(data, authState) {
  const {mergeProfileSection} = await import('./uiProfileSections.mjs');
  const source = clonePlain(data.profile) || {};
  const clientId = String(source.clientId || '').trim().toUpperCase();
  const section = data.section;
  const stationid = normalizeStationId(data.stationid || '');
  if (!clientId || !canManageUiProfileClient(authState, clientId)) {
    throw new functions.https.HttpsError('permission-denied', 'Not allowed to edit this client profile.');
  }
  if (section === 'apollo' && !authState.isAdmin && normalizeUsername(authState.profile?.username) !== 'chargerent') {
    throw new functions.https.HttpsError('permission-denied', 'Apollo profiles require administrator access.');
  }
  const collection = db.collection(UI_PROFILES_COLLECTION);
  const candidates = await collection.where('clientId', '==', clientId).get();
  const canonical = selectCanonicalUiProfileDoc(candidates.docs);
  const ref = canonical?.ref || collection.doc(normalizeUiProfileId(clientId));
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    const existing = snap.exists ? snap.data() : {};
    if (snap.exists && String(existing.clientId || '').trim().toUpperCase() !== clientId) {
      throw new functions.https.HttpsError('permission-denied', 'The profile identifier belongs to another client.');
    }
    if (snap.exists && Number(source.version) !== Number(existing.version)) {
      throw new functions.https.HttpsError('aborted', 'This profile changed. Reload it before saving.');
    }
    if (stationid) throw new functions.https.HttpsError('invalid-argument', 'Terminal profiles are client-wide and do not support kiosk overrides.');
    let next;
    try {
      next = mergeProfileSection(existing, source, section);
    } catch (error) {
      throw new functions.https.HttpsError('invalid-argument', error.message);
    }
    if (section === 'admin') {
      next.admin = {
        userpassword: normalizeUiProfilePin(next.admin?.userpassword, 'User PIN'),
        adminpassword: normalizeUiProfilePin(next.admin?.adminpassword, 'Admin PIN'),
      };
    }
    const profileName = cleanUiProfileName(source.name || existing.name || `${clientId} Kiosk UI`) || `${clientId} Kiosk UI`;
    transaction.set(ref, {
      ...next, name: profileName, clientId, status: 'draft',
      version: Number(existing.version || 0) + 1,
      sectionVersions: {...existing.sectionVersions, [section]: Number(existing.sectionVersions?.[section] || 0) + 1},
      createdAt: existing.createdAt || admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedByUid: authState.uid || '', updatedByUsername: normalizeUsername(authState.profile?.username),
    });
  });
  return {ok: true, profile: serializeUiProfileDoc(await ref.get())};
}

async function uiProfileApplySectionImpl(data, authState) {
  const {buildSectionUiSnapshot, isProfileSectionTarget, PROFILE_SECTIONS} = await import('./uiProfileSections.mjs');
  const section = data.section;
  if (!PROFILE_SECTIONS.some(({key}) => key === section)) throw new functions.https.HttpsError('invalid-argument', 'Unknown profile section.');
  // A profile save must never turn on the unfinished Apollo adapter.
  if (section === 'apollo') throw new functions.https.HttpsError('failed-precondition', 'Apollo publishing is not enabled.');
  const profileId = normalizeUiProfileId(data.profileId);
  const stationids = [...new Set((Array.isArray(data.stationids) ? data.stationids : []).map(normalizeStationId).filter(Boolean))];
  if (!profileId || !stationids.length || stationids.length > 400) throw new functions.https.HttpsError('invalid-argument', 'Choose between 1 and 400 kiosks.');
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(db.collection(UI_PROFILES_COLLECTION).doc(profileId));
    if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Profile not found.');
    const profile = serializeUiProfileDoc(snap);
    if (!canManageUiProfileClient(authState, profile.clientId)) throw new functions.https.HttpsError('permission-denied', 'Not allowed to publish this profile.');
    if (Number(data.expectedVersion) !== profile.version) throw new functions.https.HttpsError('aborted', 'The profile changed. Reload it before publishing.');
    const kioskDocs = [];
    for (const chunk of chunkArray(stationids, 30)) {
      const kiosks = await transaction.get(db.collection('kiosks').where('stationid', 'in', chunk));
      kioskDocs.push(...kiosks.docs);
    }
    if (kioskDocs.length !== stationids.length || new Set(kioskDocs.map((doc) => normalizeStationId(doc.data().stationid))).size !== stationids.length) {
      throw new functions.https.HttpsError('failed-precondition', 'Kiosk assignments changed or are duplicated. Reload before publishing.');
    }
    const {getProfileAppAssignments} = await import('./profileDeviceAssignments.mjs');
    const integratedAssignments = await getProfileAppAssignments({db, stationIds: stationids, read: ref => transaction.get(ref)});
    const withCurrentDeviceType = kiosk => ({...kiosk, profileCapabilities: {
      ...kiosk.profileCapabilities, chargerentApp: integratedAssignments.has(normalizeStationId(kiosk.stationid)),
    }});
    const {applyKioskPricingOverride, hasPricingTouchSetting} = await import('./clientStationSettings.mjs');
    for (const doc of kioskDocs) {
      const kiosk = applyKioskPricingOverride(doc.data());
      if (!canManageUiProfileForKiosk(authState, kiosk)
        || String(kiosk.info?.client || kiosk.info?.clientId || '').trim().toUpperCase() !== profile.clientId
        || (section === 'chargerentApp'
          ? !integratedAssignments.has(normalizeStationId(kiosk.stationid || doc.id))
          : !isProfileSectionTarget(withCurrentDeviceType(kiosk), section))) {
        throw new functions.https.HttpsError('failed-precondition', 'A kiosk no longer matches this client and device type. Reload before publishing.');
      }
      if (section === 'chargerentApp' && !hasPricingTouchSetting(kiosk) && profile.applicationProfiles?.chargerentMedia?.checkout?.touch === false && (kiosk.pricing?.offline === true || kiosk.pricing?.phoneCheckout === true || kiosk.pricing?.barcodeCheckout === true)) {
        throw new functions.https.HttpsError('failed-precondition', `${kiosk.stationid} uses no-card rentals and requires Touch. Select Touch or keep the current kiosk setting.`);
      }
    }
    const appliedAt = new Date().toISOString();
    let releaseId;
    if (section === 'chargerentApp') {
      const profileVersion = Number(profile.sectionVersions?.chargerentApp || profile.version || 1);
      // One immutable snapshot can be shared by the selected kiosks. Leave the
      // legacy client-wide publication untouched so other kiosks keep their UI.
      releaseId = `${profile.id}-${profileVersion}`;
      const releaseRef = db.collection('uiProfileAppReleases').doc(releaseId);
      const release = await transaction.get(releaseRef);
      const value = clonePlain(profile.applicationProfiles?.chargerentMedia) || {};
      // Validate again at publication, including profiles saved by older editors.
      const {mergeProfileSection} = await import('./uiProfileSections.mjs');
      try { mergeProfileSection(profile, profile, section); }
      catch (error) { throw new functions.https.HttpsError('invalid-argument', error.message); }
      if (release.exists) {
        const stored = release.data();
        const {isDeepStrictEqual} = await import('node:util');
        if (stored.profileId !== profile.id || stored.clientId !== profile.clientId || !isDeepStrictEqual(stored.value, value)) {
          throw new functions.https.HttpsError('aborted', 'This published version changed. Save a new draft before publishing.');
        }
      } else transaction.set(releaseRef, {profileId: profile.id, clientId: profile.clientId, profileVersion, publishedAt: appliedAt, value});
    }
    const updatedKiosks = kioskDocs.map((doc) => {
      const kiosk = applyKioskPricingOverride(doc.data());
      const kioskSnapshot = preserveProvisionedUiMode(buildUiProfileSnapshot(profile), kiosk.ui);
      const ui = section === 'chargerentApp' ? {
        ...clonePlain(kiosk.ui),
        profileSections: {
          ...clonePlain(kiosk.ui?.profileSections),
          chargerentApp: {
            profileId: profile.id,
            profileVersion: Number(profile.sectionVersions?.chargerentApp || profile.version || 1),
            appliedAt,
            source: 'client',
            releaseId,
          },
        },
      } : buildSectionUiSnapshot(withCurrentDeviceType(kiosk), profile, section, kioskSnapshot, appliedAt);
      const update = {ui, updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: normalizeUsername(authState.profile?.username)};
      if (section === 'kiosk') update.uiProfileId = profileId;
      const next = {...clonePlain(kiosk), ui};
      if (kiosk.clientSettingsOverrides?.pricing) {
        update.pricing = clonePlain(kiosk.pricing);
        update.hardware = clonePlain(kiosk.hardware);
      }
      const touch = profile.applicationProfiles?.chargerentMedia?.checkout?.touch;
      if (section === 'chargerentApp' && typeof touch === 'boolean' && !hasPricingTouchSetting(kiosk)) {
        if (update.pricing) update.pricing.touch = touch; else update['pricing.touch'] = touch;
        next.pricing = {...kiosk.pricing, touch};
      }
      if (section === 'kiosk') next.uiProfileId = profileId;
      if (section === 'admin') {
        next.admin = {...kiosk.admin};
        for (const key of ['userpassword', 'adminpassword']) {
          const pin = normalizeUiProfilePin(profile.admin?.[key], key);
          if (pin) {update[`admin.${key}`] = pin; next.admin[key] = pin;}
        }
      }
      transaction.update(doc.ref, update);
      return next;
    });
    return {ok: true, section, profile, updatedCount: updatedKiosks.length, kiosks: updatedKiosks};
  });
}

async function uiProfileUpsertImpl(data, authState) {
  if (data?.section) return uiProfileUpsertSectionImpl(data, authState);
  const source = clonePlain(data?.profile) || {};
  const clientId = String(source.clientId || getAuthClientId(authState)).trim().toUpperCase();

  if (!clientId) {
    throw new functions.https.HttpsError("invalid-argument", "clientId required");
  }

  if (!canManageUiProfileClient(authState, clientId)) {
    throw new functions.https.HttpsError("permission-denied", "Not allowed to edit this UI profile");
  }

  const profileCollection = db.collection(UI_PROFILES_COLLECTION);
  const requestedId = normalizeUiProfileId(source.id || source.profileId);
  const requestedSnap = requestedId ? await profileCollection.doc(requestedId).get() : null;
  const requestedClientId = requestedSnap?.exists
    ? String(requestedSnap.data()?.clientId || "").trim().toUpperCase()
    : "";
  const clientProfilesSnap = await profileCollection.where("clientId", "==", clientId).get();
  const canonicalSnap = selectCanonicalUiProfileDoc(clientProfilesSnap.docs)
    || (requestedSnap?.exists && requestedClientId === clientId ? requestedSnap : null);
  const profileId = canonicalSnap?.id || normalizeUiProfileId(clientId);
  const profileRef = profileCollection.doc(profileId);
  const existingSnap = canonicalSnap || await profileRef.get();
  const existing = existingSnap.exists ? existingSnap.data() || {} : {};
  const name = cleanUiProfileName(`${clientId} Kiosk UI`);
  const sourceAdmin = isPlainObject(source.admin) ? source.admin : {};
  const existingAdmin = isPlainObject(existing.admin) ? existing.admin : {};
  const userpassword = normalizeUiProfilePin(
      sourceAdmin.userpassword || existingAdmin.userpassword,
      "User PIN",
  );
  const adminpassword = normalizeUiProfilePin(
      sourceAdmin.adminpassword || existingAdmin.adminpassword,
      "Admin PIN",
  );
  const nextVersion = Math.max(1, Number(existing.version || 0) + 1);
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  const profileData = {
    name,
    clientId,
    status: normalizeUiProfileStatus(source.status || existing.status),
    version: nextVersion,
    admin: {userpassword, adminpassword},
    ui: clonePlain(source.ui) || {},
    languages: clonePlain(source.languages) || {},
    terminalProfiles: clonePlain(source.terminalProfiles || existing.terminalProfiles) || {},
    applicationProfiles: clonePlain(source.applicationProfiles || existing.applicationProfiles) || {},
    sectionVersions: clonePlain(source.sectionVersions || existing.sectionVersions) || {},
    updatedAt: timestamp,
    updatedByUid: authState.uid || "",
    updatedByUsername: normalizeUsername(authState.profile?.username),
  };

  if (!existingSnap.exists) {
    profileData.createdAt = timestamp;
  }

  await profileRef.set(profileData, {merge: true});
  const savedSnap = await profileRef.get();
  return {
    ok: true,
    profile: serializeUiProfileDoc(savedSnap),
  };
}

async function uiProfileDeleteImpl(data, authState) {
  const profileId = normalizeUiProfileId(data?.profileId);
  if (!profileId) {
    throw new functions.https.HttpsError("invalid-argument", "profileId required");
  }

  const profileRef = db.collection(UI_PROFILES_COLLECTION).doc(profileId);
  const profileSnap = await profileRef.get();
  if (!profileSnap.exists) {
    return {ok: true};
  }

  const profile = serializeUiProfileDoc(profileSnap);
  if (!canManageUiProfileClient(authState, profile.clientId)) {
    throw new functions.https.HttpsError("permission-denied", "Not allowed to delete this UI profile");
  }

  await profileRef.delete();
  return {ok: true};
}

async function uiProfileApplyImpl(data, authState) {
  if (data?.section) return uiProfileApplySectionImpl(data, authState);
  const profileId = normalizeUiProfileId(data?.profileId);
  const stationIds = Array.isArray(data?.stationids) ? data.stationids.map(normalizeStationId).filter(Boolean) : [];

  if (!profileId) {
    throw new functions.https.HttpsError("invalid-argument", "profileId required");
  }
  if (!stationIds.length) {
    throw new functions.https.HttpsError("invalid-argument", "stationids required");
  }

  const profileSnap = await db.collection(UI_PROFILES_COLLECTION).doc(profileId).get();
  if (!profileSnap.exists) {
    throw new functions.https.HttpsError("not-found", "UI profile not found");
  }

  const profile = serializeUiProfileDoc(profileSnap);
  if (!canManageUiProfileClient(authState, profile.clientId)) {
    throw new functions.https.HttpsError("permission-denied", "Not allowed to apply this UI profile");
  }

  const uniqueStationIds = [...new Set(stationIds)];
  const kioskSnaps = [];
  for (const chunk of chunkArray(uniqueStationIds, 30)) {
    const snap = await db.collection("kiosks").where("stationid", "in", chunk).get();
    kioskSnaps.push(...snap.docs);
  }

  const uiSnapshot = buildUiProfileSnapshot(profile);
  const profileAdmin = isPlainObject(profile.admin) ? profile.admin : {};
  const userpassword = normalizeUiProfilePin(profileAdmin.userpassword, "User PIN");
  const adminpassword = normalizeUiProfilePin(profileAdmin.adminpassword, "Admin PIN");
  const updatedKiosks = [];
  let batch = db.batch();
  let writesInBatch = 0;

  for (const docSnap of kioskSnaps) {
    const kiosk = docSnap.data() || {};
    const stationid = normalizeStationId(kiosk.stationid || docSnap.id);
    if (!uniqueStationIds.includes(stationid)) continue;

    if (!canManageUiProfileForKiosk(authState, kiosk)) {
      continue;
    }

    const kioskClientId = String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim().toUpperCase();
    if (profile.clientId && kioskClientId && kioskClientId !== profile.clientId) {
      continue;
    }

    const kioskUiSnapshot = preserveProvisionedUiMode(uiSnapshot, kiosk.ui);
    const nextKiosk = {
      ...clonePlain(kiosk),
      ui: kioskUiSnapshot,
      uiProfileId: profile.id,
      updatedAt: new Date().toISOString(),
    };
    const adminUpdate = {};
    if (userpassword) adminUpdate.userpassword = userpassword;
    if (adminpassword) adminUpdate.adminpassword = adminpassword;
    if (Object.keys(adminUpdate).length) {
      nextKiosk.admin = {...clonePlain(kiosk.admin), ...adminUpdate};
    }

    const kioskUpdate = {
      ui: kioskUiSnapshot,
      uiProfileId: profile.id,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: normalizeUsername(authState.profile?.username),
    };
    if (adminUpdate.userpassword) kioskUpdate["admin.userpassword"] = adminUpdate.userpassword;
    if (adminUpdate.adminpassword) kioskUpdate["admin.adminpassword"] = adminUpdate.adminpassword;
    batch.update(docSnap.ref, kioskUpdate);
    writesInBatch += 1;
    updatedKiosks.push(nextKiosk);

    if (writesInBatch >= 400) {
      await batch.commit();
      batch = db.batch();
      writesInBatch = 0;
    }
  }

  if (writesInBatch > 0) {
    await batch.commit();
  }

  return {
    ok: true,
    profile,
    updatedCount: updatedKiosks.length,
    stationids: updatedKiosks.map((kiosk) => kiosk.stationid),
    kiosks: updatedKiosks,
  };
}

async function deleteUserImpl(data) {
  const uid = String(data?.uid || "").trim();
  if (!uid) throw new functions.https.HttpsError("invalid-argument", "uid required");

  // Delete profile doc (does NOT delete Auth user yet)
  await db.collection("users").doc(uid).delete();
  return { ok: true };
}

async function upsertUserProfileImpl(data) {
  const uid = String(data?.uid || "").trim();
  const profile = data?.profile;

  if (!uid || !profile) {
    throw new functions.https.HttpsError("invalid-argument", "uid and profile required");
  }

  const clean = cleanProfile(profile);
  clean.username = normalizeUsername(clean.username);
  clean.clientId = String(clean.clientId || "").trim().toUpperCase();
  clean.supportPhoneNumbers = normalizeProfileSupportPhoneNumbers(clean);
  clean.updatedAt = admin.firestore.FieldValue.serverTimestamp();
  if (!clean.createdAt) clean.createdAt = admin.firestore.FieldValue.serverTimestamp();

  await db.collection("users").doc(uid).set(clean, { merge: true });
  await syncCustomClaimsForProfile(uid, clean);
  return { ok: true };
}

async function createAuthUserAndProfileImpl(data, authState = null) {
  const username = normalizeUsername(data?.username);
  const password = String(data?.password || "");
  const clientId = String(data?.clientId || "").trim().toUpperCase();
  const profileIn = data?.profile || {};
  const role = String(profileIn.role || "user").trim().toLowerCase();
  const supportPhoneNumbers = normalizeProfileSupportPhoneNumbers({
    ...profileIn,
    role,
    partner: role === "partner",
  });
  const contactEmail = String(profileIn.contact?.email || "").trim().toLowerCase();

  if (!isValidWorkspaceContactEmail(contactEmail)) {
    throw new functions.https.HttpsError("invalid-argument", "A valid contact email is required.");
  }

  if (!username || !password || (role !== "admin" && !clientId)) {
    throw new functions.https.HttpsError("invalid-argument", "Username and password are required; partners and clients also need a Client ID.");
  }
  if (!["admin", "partner", "user"].includes(role)) {
    throw new functions.https.HttpsError("invalid-argument", "Invalid account role.");
  }
  if (!isValidUsername(username)) {
    throw new functions.https.HttpsError("invalid-argument", "invalid username");
  }
  if (password.length < 12) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Password must be at least 12 characters.",
    );
  }

  // Check the fixed attachment before creating either dashboard or Google accounts.
  const includePartnerKit = data?.includePartnerKit === true;
  let preparedPartnerKit = null;
  if (includePartnerKit) {
    try {
      preparedPartnerKit = await preparePartnerKit({includePartnerKit, role});
    } catch (error) {
      throw new functions.https.HttpsError(error.code || "failed-precondition", error.message);
    }
  }

  // Validate mailbox settings and availability before creating a dashboard user.
  let mailboxRequest = null;
  if (data?.workspaceMailbox) {
    assertWorkspaceProvisioner(authState);
    try {
      mailboxRequest = workspaceProvisioning.validateRequest(data.workspaceMailbox, {role});
      if (contactEmail === mailboxRequest.email) {
        throw new functions.https.HttpsError("invalid-argument", "Use an existing contact email, different from the new company email, so the partner can receive their new address.");
      }
      const availability = await workspaceProvisioning.checkAvailability(mailboxRequest.localPart, {actorUid: authState.uid});
      if (!availability.available) {
        throw new functions.https.HttpsError("already-exists", "That company email address is already in use. Choose another address.");
      }
    } catch (error) {
      throw workspaceHttpsError(error);
    }
  }

  const email = `${username}@${AUTH_MAPPING_DOMAIN}`;

  // Create Auth user
  let userRecord;
  try {
    userRecord = await admin.auth().createUser({
      email,
      password,
      displayName: username,
      disabled: false,
    });
  } catch (e) {
    const authCode = String(e?.code || "");
    const authMessage = String(e?.message || "").trim();
    console.error("createAuthUserAndProfileImpl createUser failed", {
      code: authCode,
      message: authMessage,
      username,
      email,
    });

    if (authCode === "auth/email-already-exists") {
      throw new functions.https.HttpsError("already-exists", "User already exists");
    }
    if (authCode === "auth/invalid-password") {
      throw new functions.https.HttpsError(
          "invalid-argument",
          "Password must be at least 12 characters.",
      );
    }
    if (authCode === "auth/invalid-email") {
      throw new functions.https.HttpsError("invalid-argument", "Invalid auth email");
    }
    throw new functions.https.HttpsError(
        "internal",
        authMessage || "Failed to create auth user",
    );
  }

  const uid = userRecord.uid;

  // Create/merge Firestore profile at users/{uid}
  const clean = cleanProfile(profileIn);
  clean.username = username;
  clean.role = role;
  clean.contact = {...clean.contact, email: contactEmail};
  clean.clientId = role === "admin" ? "" : clientId;
  clean.supportPhoneNumbers = supportPhoneNumbers;
  clean.authEmail = email;
  clean.updatedAt = admin.firestore.FieldValue.serverTimestamp();
  clean.createdAt = admin.firestore.FieldValue.serverTimestamp();

  try {
    // Claims need only the Auth user. Complete them before saving either
    // document so a claims failure cannot leave an orphan mailbox request.
    await syncCustomClaimsForProfile(uid, clean);
    const profileRef = db.collection("users").doc(uid);
    if (mailboxRequest) {
      // Save the request with the dashboard profile before the first Google
      // attempt. Even a failed provisioning claim can then be retried safely.
      const batch = db.batch();
      const now = Date.now();
      batch.set(profileRef, {
        ...clean,
        workspaceMailbox: {
          status: "provisioning",
          email: mailboxRequest.email,
          message: "Company email is queued for creation.",
        },
      }, {merge: true});
      batch.set(db.collection("workspaceProvisioning").doc(uid), {
        uid,
        email: mailboxRequest.email,
        request: mailboxRequest,
        contactEmail,
        status: "queued",
        attempts: 0,
        leaseExpiresAt: 0,
        actorUid: authState.uid,
        createdAt: now,
        updatedAt: now,
      });
      await batch.commit();
    } else {
      await profileRef.set(clean, {merge: true});
    }
  } catch (e) {
    console.error("createAuthUserAndProfileImpl profile write failed", {
      uid,
      username,
      email,
      message: e?.message || "unknown error",
    });
    try {
      await admin.auth().deleteUser(uid);
    } catch (deleteError) {
      console.error("createAuthUserAndProfileImpl rollback delete failed", {
        uid,
        message: deleteError?.message || "unknown error",
      });
    }
    throw new functions.https.HttpsError(
        "internal",
        "Failed to save user profile",
    );
  }

  // These outcomes remain separate once the dashboard account exists. A mail
  // failure must not report the entire creation as failed and invite duplicates.
  let workspaceMailbox = null;
  if (mailboxRequest) {
    workspaceMailbox = await provisionMailboxSafely(uid, mailboxRequest, authState);
    if (["pending", "ready"].includes(workspaceMailbox?.status) && workspaceMailbox.googleUserId) {
      workspaceMailbox = await notifyWorkspaceMailboxSafely(uid, workspaceMailbox, authState);
    }
  }
  let credentialsEmailSent = false;
  let credentialsEmailError = "";
  let credentialsPartnerKitIncluded = false;
  if (data?.sendCredentials === true || includePartnerKit) {
    try {
      const inviteResult = await sendLoginInviteImpl({uid, password, includePartnerKit}, authState, preparedPartnerKit);
      credentialsEmailSent = true;
      credentialsPartnerKitIncluded = inviteResult?.partnerKitIncluded === true;
    } catch (error) {
      credentialsEmailError = error?.loginEmailUnconfirmed === true
        ? `Dashboard account created. ${error.message}`
        : includePartnerKit
          ? "Dashboard account created, but the login email with the partner launch kit could not be sent. Use Send login credentials to retry."
          : "Dashboard account created, but the login email could not be sent. Use Send login credentials to retry.";
    }
  }

  return { ok: true, uid, email, credentialsEmailSent, credentialsEmailError, credentialsPartnerKitIncluded, workspaceMailbox };
}

function workspaceHttpsError(error) {
  const codes = new Set(["invalid-argument", "permission-denied", "failed-precondition", "already-exists", "unavailable", "not-found"]);
  const code = codes.has(error?.code) ? error.code : "unavailable";
  return new functions.https.HttpsError(code,
      codes.has(error?.code) ? error.message : "Company email is temporarily unavailable. Try again.");
}

function chargeDropsStripeHttpsError(error) {
  const codes = new Set([
    "unauthenticated",
    "invalid-argument",
    "permission-denied",
    "failed-precondition",
    "not-found",
    "unavailable",
  ]);
  const code = codes.has(error?.code) ? error.code : "unavailable";
  const message = error?.safe === true ? error.message :
    "Stripe payout setup is temporarily unavailable. Try again shortly.";
  return new functions.https.HttpsError(code, message);
}

function accountingHttpsError(error) {
  const code = ["invalid-argument", "permission-denied", "failed-precondition", "resource-exhausted", "unavailable"].includes(error?.code) ? error.code : "internal";
  const message = error?.safe === true ? error.message : "Accounting is temporarily unavailable.";
  return new functions.https.HttpsError(code, message);
}

function chargeDropsAgreementHttpsError(error) {
  const codes = new Set([
    "unauthenticated",
    "invalid-argument",
    "permission-denied",
    "failed-precondition",
    "not-found",
    "resource-exhausted",
    "unavailable",
  ]);
  const code = codes.has(error?.code) ? error.code : "unavailable";
  const message = error?.safe === true ? error.message :
    "ChargeDrops agreement service is temporarily unavailable.";
  return new functions.https.HttpsError(code, message);
}

function chargeDropsAgreementRequestEvidence(req) {
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "")
      .split(",")[0]
      .trim();
  return {
    ipAddress: forwarded || String(req?.ip || req?.socket?.remoteAddress || "").trim(),
    userAgent: String(req?.headers?.["user-agent"] || "").trim(),
  };
}

function regionalPartnerOnboardingHttpsError(error) {
  const codes = new Set([
    "unauthenticated",
    "invalid-argument",
    "permission-denied",
    "failed-precondition",
    "not-found",
    "already-exists",
    "resource-exhausted",
    "unavailable",
  ]);
  const code = codes.has(error?.code) ? error.code : "unavailable";
  const message = error?.safe === true ? error.message :
    "Regional partner onboarding is temporarily unavailable.";
  return new functions.https.HttpsError(code, message);
}

function assertWorkspaceProvisioner(authState) {
  if (!workspaceProvisioning.canProvision(authState?.uid)) {
    throw new functions.https.HttpsError("permission-denied", "Company email creation is not enabled for your dashboard account.");
  }
}

function workspaceStatusImpl(authState) {
  const status = workspaceProvisioning.getStatus();
  if (status.enabled && !workspaceProvisioning.canProvision(authState?.uid)) {
    return {configured: false, domain: status.domain, message: "Company email creation is not enabled for your dashboard account."};
  }
  return {...status, configured: status.enabled && status.configured,
    message: status.enabled ? "" : "Company email creation is not connected yet. You can still create a dashboard account."};
}

async function workspaceCheckEmailImpl(data, authState) {
  assertWorkspaceProvisioner(authState);
  try {
    return await workspaceProvisioning.checkAvailability(data?.localPart, {actorUid: authState.uid});
  } catch (error) {
    throw workspaceHttpsError(error);
  }
}

async function provisionMailboxSafely(uid, request, authState) {
  try {
    return await workspaceProvisioning.provision({uid, request, actorUid: authState.uid});
  } catch {
    // The dashboard user already exists. Never include provider responses or
    // credentials in logs/errors, or turn a partial result into a create retry.
    return {status: "error", email: request.email, message: "Dashboard account created. Company email needs a retry.", passwordAvailable: false};
  }
}

async function retryWorkspaceMailboxImpl(data, authState) {
  assertWorkspaceProvisioner(authState);
  const uid = String(data?.uid || "").trim();
  if (!uid || uid.includes("/")) throw new functions.https.HttpsError("invalid-argument", "A valid user ID is required.");
  const profileSnap = await db.collection("users").doc(uid).get();
  const requestSnap = await db.collection("workspaceProvisioning").doc(uid).get();
  if (!profileSnap.exists || !requestSnap.exists) {
    throw new functions.https.HttpsError("not-found", "No company email request was found for this account.");
  }
  const profile = profileSnap.data();
  let request;
  try {
    request = workspaceProvisioning.validateRequest(requestSnap.data().request, {role: profile.role});
  } catch (error) {
    throw workspaceHttpsError(error);
  }
  let workspaceMailbox = await provisionMailboxSafely(uid, request, authState);
  if (["pending", "ready"].includes(workspaceMailbox?.status) && workspaceMailbox.googleUserId) {
    workspaceMailbox = await notifyWorkspaceMailboxSafely(uid, workspaceMailbox, authState);
  }
  return {ok: true, uid, workspaceMailbox};
}

async function resendWorkspaceNotificationImpl(data, authState) {
  assertWorkspaceProvisioner(authState);
  const uid = String(data?.uid || "").trim();
  if (!uid || uid.includes("/")) throw new functions.https.HttpsError("invalid-argument", "A valid user ID is required.");
  const [profileSnap, recordSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("workspaceProvisioning").doc(uid).get(),
  ]);
  if (!profileSnap.exists || !recordSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Company email request not found.");
  }
  if (profileSnap.data().role !== "partner") {
    throw new functions.https.HttpsError("permission-denied", "Company email notifications are only available for partners.");
  }
  const saved = recordSnap.data();
  if (!["pending", "ready"].includes(saved.status) || !saved.googleUserId) {
    throw new functions.https.HttpsError("failed-precondition", "Check the company mailbox status before sending its notification.");
  }
  const mailbox = {status: saved.status, email: saved.email, googleUserId: saved.googleUserId,
    message: saved.message || ""};
  return {ok: true, uid, workspaceMailbox: await notifyWorkspaceMailboxSafely(uid, mailbox, authState, data?.resendUnknown === true)};
}

async function setUserPasswordImpl(data) {
  const uid = String(data?.uid || "").trim();
  const password = String(data?.password || "");

  if (!uid || !password) {
    throw new functions.https.HttpsError("invalid-argument", "uid and password required");
  }

  await admin.auth().updateUser(uid, { password });
  return { ok: true };
}

async function notifyWorkspaceMailboxSafely(uid, mailbox, authState, resendUnknown = false) {
  if (!["pending", "ready"].includes(mailbox?.status) || !mailbox.googleUserId) return mailbox;
  try {
    const notification = await workspaceNotification.notify({uid, mailbox, actorUid: authState.uid, resendUnknown});
    return {...mailbox, ...notification};
  } catch {
    // A notification failure does not undo either account. Do not expose SMTP
    // responses, and do not automatically repeat a potentially accepted send.
    return {...mailbox, notificationStatus: "unknown",
      notificationMessage: "The company address email could not be confirmed. Check before sending it again."};
  }
}

function escapeHtml(value) {
  return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
}

function generateLoginPassword() {
  const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%";
  const bytes = crypto.randomBytes(18);
  const password = Array.from(bytes)
      .map((byte) => alphabet[byte % alphabet.length])
      .join("");

  return `Cr-${password}`;
}

function buildLoginInviteMessage({
  contactName,
  username,
  dashboardUrl,
  loginPassword,
  partnerKitIncluded = false,
  brand = "chargerent",
  venueName = "",
}) {
  if (brand === "chargedrops") {
    const greeting = contactName ? `Hi ${contactName},` : "Hi,";
    const venueLine = venueName ? ` for ${venueName}` : "";
    const subject = "Your ChargeDrops Client Portal login";
    const body = [
      greeting,
      "",
      `Your ChargeDrops Client Portal account${venueLine} is ready.`,
      "",
      `Username: ${username}`,
      `Temporary password: ${loginPassword}`,
      `Client Portal: ${dashboardUrl}`,
      "",
      "Sign in to review your location, complete the client agreement, and " +
        "set up commission payouts.",
      "Please keep this email secure.",
      "",
      "ChargeDrops",
    ].join("\n");
    const displayName = contactName || "there";
    const html = [
      "<!doctype html>",
      "<html><body style=\"margin:0;background:#eef2f7;\">",
      "<div style=\"font-family:Inter,Arial,sans-serif;background:#eef2f7;padding:32px;\">",
      "<div style=\"max-width:600px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #dbe3ef;\">",
      "<div style=\"background:#312e81;padding:28px 32px;color:#fff;\">",
      "<img src=\"https://chargerentstations.com/portal/chargedrops-logo.svg\" alt=\"ChargeDrops\" style=\"display:block;width:174px;height:auto;background:#fff;border-radius:8px;padding:8px 10px;\">",
      "<h1 style=\"margin:8px 0 0;font-size:24px;\">Welcome to your Client Portal</h1>",
      "</div><div style=\"padding:32px;\">",
      `<p style="color:#334155;font-size:15px;line-height:1.6;">Hi ${escapeHtml(displayName)},</p>`,
      `<p style="color:#334155;font-size:15px;line-height:1.6;">Your ChargeDrops Client Portal account${escapeHtml(venueLine)} is ready.</p>`,
      "<div style=\"background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin:24px 0;\">",
      "<p style=\"margin:0 0 8px;color:#64748b;font-size:13px;\">Username</p>",
      `<p style="margin:0;color:#0f172a;font-size:16px;font-weight:700;">${escapeHtml(username)}</p>`,
      "<div style=\"height:14px;\"></div>",
      "<p style=\"margin:0 0 8px;color:#64748b;font-size:13px;\">Temporary password</p>",
      `<p style="margin:0;color:#0f172a;font-size:16px;font-weight:700;">${escapeHtml(loginPassword)}</p>`,
      "</div>",
      `<a href="${escapeHtml(dashboardUrl)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:14px 20px;border-radius:9px;font-weight:700;display:inline-block;">Open Client Portal</a>`,
      "<p style=\"margin-top:24px;color:#64748b;font-size:13px;line-height:1.5;\">Sign in to review your location, complete the agreement, and set up commission payouts.</p>",
      "<p style=\"margin-top:18px;color:#94a3b8;font-size:12px;line-height:1.5;\">Please keep this email secure.</p>",
      "</div></div></div></body></html>",
    ].join("");
    return {subject, body, html};
  }

  const greeting = contactName ? `Hi ${contactName},` : "Hi,";
  const subject = partnerKitIncluded ? "Your Chargerent dashboard login and partner launch kit" : "Your Chargerent dashboard login";
  const body = [
    greeting,
    "",
    "Your Chargerent dashboard account is ready.",
    "",
    `Username: ${username}`,
    `Password: ${loginPassword}`,
    `Dashboard: ${dashboardUrl}`,
    "",
    ...(partnerKitIncluded ? ["Your Chargerent Regional Partner Launch Kit is attached to this email.", ""] : []),
    "Use these credentials to sign in. Please keep this email secure.",
    "",
    "Chargerent",
  ].join("\n");
  const displayName = contactName || "there";
  const html = [
    "<!doctype html>",
    "<html>",
    "<body style=\"margin:0;background:#eef2f7;\">",
    "<div style=\"font-family:Inter,Arial,sans-serif;background:#eef2f7;padding:32px;\">",
    "<div style=\"max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe3ef;\">",
    "<div style=\"background:#0f172a;padding:28px 32px;\">",
    "<h1 style=\"margin:0;color:#ffffff;font-size:24px;line-height:1.25;\">Welcome to Chargerent</h1>",
    "<p style=\"margin:8px 0 0;color:#cbd5e1;font-size:14px;\">Dashboard credentials</p>",
    "</div>",
    "<div style=\"padding:32px;\">",
    `<p style="color:#334155;font-size:15px;line-height:1.6;margin:0 0 14px;">Hi ${escapeHtml(displayName)},</p>`,
    "<p style=\"color:#334155;font-size:15px;line-height:1.6;margin:0 0 18px;\">Your Chargerent dashboard account is ready. Use the credentials below to sign in.</p>",
    "<div style=\"background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin:24px 0;\">",
    "<p style=\"margin:0 0 8px;color:#64748b;font-size:13px;\">Username</p>",
    `<p style="margin:0;color:#0f172a;font-size:16px;font-weight:700;">${escapeHtml(username)}</p>`,
    "<div style=\"height:14px;\"></div>",
    "<p style=\"margin:0 0 8px;color:#64748b;font-size:13px;\">Password</p>",
    `<p style="margin:0;color:#0f172a;font-size:16px;font-weight:700;">${escapeHtml(loginPassword)}</p>`,
    "</div>",
    `<a href="${escapeHtml(dashboardUrl)}" style="background:#16a34a;color:#ffffff;text-decoration:none;padding:14px 20px;border-radius:9px;font-weight:700;display:inline-block;">Open dashboard</a>`,
    "<p style=\"margin-top:24px;color:#64748b;font-size:13px;line-height:1.5;\">",
    "If the button does not work, paste this link into your browser:<br>",
    `<a href="${escapeHtml(dashboardUrl)}" style="color:#2563eb;word-break:break-all;">${escapeHtml(dashboardUrl)}</a>`,
    "</p>",
    ...(partnerKitIncluded ? ["<p style=\"color:#334155;font-size:15px;line-height:1.6;\">Your Chargerent Regional Partner Launch Kit is attached to this email.</p>"] : []),
    "<p style=\"margin-top:24px;color:#94a3b8;font-size:12px;line-height:1.5;\">Please keep this email secure. Your Chargerent contact can issue a new password if needed.</p>",
    "</div>",
    "</div>",
    "</div>",
    "</body>",
    "</html>",
  ].join("");

  return {subject, body, html};
}

function getLoginInviteCcEmail(profile, contactEmail) {
  const selectedAdmin = String(profile?.paymentAdmin || "george")
      .trim()
      .toLowerCase();
  const ccEmail = LOGIN_INVITE_CC_ADMINS[selectedAdmin] || LOGIN_INVITE_CC_ADMINS.george;
  if (ccEmail.toLowerCase() === String(contactEmail || "").trim().toLowerCase()) {
    return "";
  }
  return ccEmail;
}

async function sendLoginInviteEmail({
  to,
  cc,
  subject,
  body,
  html,
  attachments,
  fromName = LOGIN_INVITE_FROM_NAME,
}) {
  const password = String(process.env.GMAIL_APP_PASSWORD || "").trim();
  if (!password) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "GMAIL_APP_PASSWORD secret is not configured",
    );
  }

  let nodemailer;
  try {
    nodemailer = require("nodemailer");
  } catch (error) {
    console.error("Unable to load nodemailer", {
      message: error?.message || "unknown error",
    });
    const senderError = new functions.https.HttpsError("internal", "Email sender is not installed");
    senderError.notificationBeforeSend = true;
    throw senderError;
  }

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    auth: {
      user: LOGIN_INVITE_FROM_EMAIL,
      pass: password,
    },
  });

  return transporter.sendMail({
    from: `${fromName} <${LOGIN_INVITE_FROM_EMAIL}>`,
    to,
    cc: cc || undefined,
    subject,
    text: body,
    html,
    ...(Array.isArray(attachments) && attachments.length ? {attachments} : {}),
  });
}

async function sendSupportReplyEmail({
  to,
  subject,
  body,
  ticketId,
  sender,
  gmailThreadId,
  inReplyTo,
  references,
}) {
  const mailboxes = {
    support: {
      name: SUPPORT_FROM_NAME,
      email: SUPPORT_FROM_EMAIL,
    },
    george: {
      name: "George at Charge.rent",
      email: "george@charge.rent",
    },
    arthur: {
      name: "Arthur at Charge.rent",
      email: "arthur@charge.rent",
    },
  };
  const mailbox = mailboxes[sender?.key];
  if (!mailbox || mailbox.email !== sender?.email) {
    throw new functions.https.HttpsError("invalid-argument", "The selected reply sender is not supported.");
  }

  const safeBody = escapeHtml(body).replace(/\r?\n/g, "<br>");
  const safeTicketId = escapeHtml(ticketId);
  const html = [
    "<!doctype html>",
    "<html><body style=\"margin:0;background:#f1f5f9;\">",
    "<div style=\"font-family:Inter,Arial,sans-serif;background:#f1f5f9;padding:24px;\">",
    "<div style=\"max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;\">",
    "<div style=\"height:6px;background:#2563eb;\"></div>",
    `<div style="padding:28px;color:#1e293b;font-size:15px;line-height:1.65;">${safeBody}</div>`,
    `<div style="border-top:1px solid #e2e8f0;padding:16px 28px;color:#64748b;font-size:12px;">Reference ${safeTicketId}</div>`,
    "</div></div></body></html>",
  ].join("");

  return gmailApiSender.sendMessage({
    fromName: mailbox.name,
    fromEmail: mailbox.email,
    replyTo: SUPPORT_FROM_EMAIL,
    to,
    subject,
    textBody: body,
    htmlBody: html,
    gmailThreadId: mailbox.email === SUPPORT_FROM_EMAIL ? gmailThreadId : "",
    inReplyTo,
    references,
    ticketId,
  });
}

async function appendClientCredentialEmailLog({username, contactEmail, ccEmail, authState, messageId}) {
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername || !isValidUsername(normalizedUsername)) return;

  const sentByUsername = normalizeUsername(authState?.profile?.username);
  const noteParts = [`Login credentials emailed to ${contactEmail}`];
  if (ccEmail) noteParts.push(`cc ${ccEmail}`);
  if (sentByUsername) noteParts.push(`sent by ${sentByUsername}`);

  const ref = db.collection("loginAttempts").doc(normalizedUsername);
  const snap = await ref.get();
  const existing = snap.exists ? (snap.data() || {}) : {};
  const logs = Array.isArray(existing.logs) ? existing.logs : [];
  const credentialLog = {
    timestamp: new Date().toISOString(),
    success: true,
    note: `${noteParts.join(" · ")}.`,
    type: "login_credentials_sent",
    sentTo: contactEmail,
    sentCc: ccEmail || "",
    sentByUid: authState?.uid || "",
    sentByUsername,
    messageId: String(messageId || ""),
  };

  await ref.set({
    logs: [...logs, credentialLog].slice(-50),
  }, {merge: true});
}

async function sendLoginInviteImpl(data, authState, preparedPartnerKit = null) {
  const uid = String(data?.uid || "").trim();
  if (!uid) {
    throw new functions.https.HttpsError("invalid-argument", "uid required");
  }

  const profileSnap = await db.collection("users").doc(uid).get();
  if (!profileSnap.exists) {
    throw new functions.https.HttpsError("not-found", "User profile not found");
  }

  const profile = profileSnap.data() || {};
  const includePartnerKit = data?.includePartnerKit === true;
  const role = String(profile.role || "user").trim().toLowerCase();
  if (includePartnerKit && role !== "partner") {
    throw new functions.https.HttpsError("permission-denied", "The partner launch kit can only be sent to partner accounts.");
  }
  let partnerKit = null;
  if (includePartnerKit) {
    try {
      // A newly created account can reuse the PDF verified before Auth creation.
      // Existing-account invites load it before changing the dashboard password.
      partnerKit = preparedPartnerKit || await preparePartnerKit({includePartnerKit, role});
    } catch (error) {
      throw new functions.https.HttpsError(error.code || "failed-precondition", error.message);
    }
  }
  const username = normalizeUsername(profile.username);
  if (!username || !isValidUsername(username)) {
    throw new functions.https.HttpsError("failed-precondition", "User profile is missing a valid username");
  }

  const contact = isPlainObject(profile.contact) ? profile.contact : {};
  const contactEmail = String(contact.email || profile.contactEmail || "").trim();
  if (!isValidEmail(contactEmail)) {
    throw new functions.https.HttpsError("failed-precondition", "Add a valid contact email before sending an invite");
  }

  const authEmail = String(profile.authEmail || `${username}@${AUTH_MAPPING_DOMAIN}`).trim().toLowerCase();
  const isChargeDropsClient = isChargeDropsClientProfile(profile);
  const ccEmail = isChargeDropsClient ? "" :
    getLoginInviteCcEmail(profile, contactEmail);
  const dashboardUrl = getDashboardLoginUrl();
  const requestedPassword = String(data?.password || "").trim();
  const loginPassword = requestedPassword || generateLoginPassword();
  if (loginPassword.length < 12) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "Password must be at least 12 characters.",
    );
  }

  await admin.auth().updateUser(uid, {password: loginPassword});
  const message = buildLoginInviteMessage({
    contactName: String(contact.name || "").trim(),
    username,
    dashboardUrl,
    loginPassword,
    partnerKitIncluded: Boolean(partnerKit),
    brand: isChargeDropsClient ? "chargedrops" : "chargerent",
    venueName: String(profile?.chargedrops?.location?.venueName || "").trim(),
  });
  const emailResult = await sendLoginInviteEmail({
    to: contactEmail,
    cc: ccEmail,
    subject: message.subject,
    body: message.body,
    html: message.html,
    fromName: isChargeDropsClient ? "ChargeDrops" : LOGIN_INVITE_FROM_NAME,
    ...(partnerKit ? {attachments: [partnerKit.attachment]} : {}),
  });

  // SMTP can accept the CC while rejecting the actual partner. Only confirm
  // this invite when the contact itself was accepted and was not rejected.
  const matchesContact = (address) => String(typeof address === "object" ? address?.address || "" : address || "").trim().toLowerCase() === contactEmail.toLowerCase();
  const contactAccepted = Array.isArray(emailResult?.accepted) && emailResult.accepted.some(matchesContact);
  const contactRejected = Array.isArray(emailResult?.rejected) && emailResult.rejected.some(matchesContact);
  if (!contactAccepted || contactRejected) {
    const deliveryError = new functions.https.HttpsError("unavailable", contactRejected
      ? "The contact email address was rejected. Verify it before sending the login email again."
      : "The login email could not be confirmed for the contact email. Check its status before sending again.");
    deliveryError.loginEmailUnconfirmed = true;
    throw deliveryError;
  }

  try {
    await db.collection("loginInvites").add({
      uid,
      username,
      authEmail,
      contactEmail,
      ccEmail,
      sentByUid: authState?.uid || "",
      sentByUsername: normalizeUsername(authState?.profile?.username),
      delivery: "gmail",
      messageId: String(emailResult?.messageId || ""),
      partnerKitIncluded: Boolean(partnerKit),
      ...(partnerKit ? {partnerKit: partnerKit.metadata} : {}),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch {
    // SMTP acceptance already happened. A log failure must not invite a duplicate send.
    console.error("Failed to write login invite audit log", {uid});
  }

  try {
    await appendClientCredentialEmailLog({
      username,
      contactEmail,
      ccEmail,
      authState,
      messageId: emailResult?.messageId,
    });
  } catch {
    console.error("Failed to write login credential email client log", {uid});
  }

  return {
    ok: true,
    uid,
    username,
    contactEmail,
    ccEmail,
    dashboardUrl,
    delivery: "gmail",
    partnerKitIncluded: Boolean(partnerKit),
    messageId: String(emailResult?.messageId || ""),
    email: {
      to: contactEmail,
      cc: ccEmail,
      subject: message.subject,
    },
  };
}

const PAYOUT_REPORTS_COLLECTION = "payoutReports";
const PAYOUT_TIMEZONE = "America/Los_Angeles";
const PAYOUT_ADMIN_EMAILS = {
  arthur: "arthur@charge.rent",
  george: "george@charge.rent",
};
const PAYOUT_GENERATOR_RUNTIME = {
  secrets: [GMAIL_APP_PASSWORD],
  memory: "1GiB",
  timeoutSeconds: 540,
};
const PAYOUT_SCHEDULES = new Set(["monthly", "quarterly", "yearly"]);
const EXCLUDED_PAYOUT_RENTAL_STATUSES = new Set([
  "purchased",
  "purchase-pending",
  "purchased-pending",
]);
const EXCLUDED_PAYOUT_RETURN_TYPES = new Set(["vend-reset"]);

function normalizePayoutSchedule(value) {
  const schedule = String(value || "monthly").trim().toLowerCase();
  return PAYOUT_SCHEDULES.has(schedule) ? schedule : "monthly";
}

function getPayoutAdminEmail(value) {
  const adminKey = String(value || "george").trim().toLowerCase();
  return PAYOUT_ADMIN_EMAILS[adminKey] || PAYOUT_ADMIN_EMAILS.george;
}

function serializeTimestamp(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return value;
}

function serializePayoutReport(docSnap) {
  const data = docSnap.data() || {};
  return {
    id: docSnap.id,
    ...data,
    createdAt: serializePayoutTimestamp(data.createdAt),
    updatedAt: serializePayoutTimestamp(data.updatedAt),
    generatedAt: serializePayoutTimestamp(data.generatedAt),
    sentAt: serializePayoutTimestamp(data.sentAt),
    approvedAt: serializePayoutTimestamp(data.approvedAt),
    approvalStartedAt: serializePayoutTimestamp(data.approvalStartedAt),
    transferredAt: serializePayoutTimestamp(data.transferredAt),
    paidAt: serializePayoutTimestamp(data.paidAt),
  };
}

function cents(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatMoney(value, symbol = "$") {
  return `${symbol}${cents(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function escapeEmailHtml(value) {
  return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
}

function getPreviousMonthPeriod(referenceDate = new Date()) {
  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth();
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
  return {
    key: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`,
    label: start.toLocaleString("en-US", {month: "long", year: "numeric", timeZone: "UTC"}),
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

function getPreviousQuarterPeriod(referenceDate = new Date()) {
  const currentQuarter = Math.floor(referenceDate.getUTCMonth() / 3);
  const previousQuarterStartMonth = currentQuarter === 0 ? 9 : (currentQuarter - 1) * 3;
  const year = currentQuarter === 0 ? referenceDate.getUTCFullYear() - 1 : referenceDate.getUTCFullYear();
  const start = new Date(Date.UTC(year, previousQuarterStartMonth, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, previousQuarterStartMonth + 3, 0, 23, 59, 59, 999));
  return {
    key: `${year}-Q${Math.floor(previousQuarterStartMonth / 3) + 1}`,
    label: `Q${Math.floor(previousQuarterStartMonth / 3) + 1} ${year}`,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

function getPreviousYearPeriod(referenceDate = new Date()) {
  const year = referenceDate.getUTCFullYear() - 1;
  return {
    key: String(year),
    label: String(year),
    start: new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0)).toISOString(),
    end: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)).toISOString(),
  };
}

function getPayoutPeriod(schedule, referenceDate = new Date()) {
  const normalized = normalizePayoutSchedule(schedule);
  if (normalized === "quarterly") return getPreviousQuarterPeriod(referenceDate);
  if (normalized === "yearly") return getPreviousYearPeriod(referenceDate);
  return getPreviousMonthPeriod(referenceDate);
}

function shouldRunPayoutSchedule(schedule, referenceDate = new Date()) {
  const normalized = normalizePayoutSchedule(schedule);
  const month = referenceDate.getUTCMonth();
  if (normalized === "monthly") return true;
  if (normalized === "quarterly") return [0, 3, 6, 9].includes(month);
  if (normalized === "yearly") return month === 0;
  return true;
}

function isReportablePayoutRental(rental, {includePurchases = false} = {}) {
  if (rental?.excludeFromReporting) return false;
  const status = String(rental?.reportingStatus || rental?.status || "").toLowerCase();
  const returnType = String(rental?.reportingReturnType || rental?.returnType || "").toLowerCase();
  return (includePurchases && status === "purchased" || !EXCLUDED_PAYOUT_RENTAL_STATUSES.has(status)) && !EXCLUDED_PAYOUT_RETURN_TYPES.has(returnType);
}

function getPayoutContactEmail(profile) {
  const contact = isPlainObject(profile?.contact) ? profile.contact : {};
  return String(contact.email || profile?.contactEmail || "").trim();
}

function getPayoutContactName(profile) {
  const contact = isPlainObject(profile?.contact) ? profile.contact : {};
  return String(contact.name || profile?.username || profile?.clientId || "").trim();
}

async function sendChargerentEmail({to, cc, subject, body, html}) {
  return sendLoginInviteEmail({to, cc, subject, body, html});
}

function buildPayoutEmailHtml({title, intro, rows, footer}) {
  const rowHtml = rows.map((row) => `
    <tr>
      <td style="padding:10px 0;color:#64748b;font-size:14px;">${escapeEmailHtml(row.label)}</td>
      <td style="padding:10px 0;color:#0f172a;font-size:14px;font-weight:700;text-align:right;">${escapeEmailHtml(row.value)}</td>
    </tr>
  `).join("");
  return `
<!doctype html>
<html>
  <body style="margin:0;background:#f6f8fb;font-family:Arial,sans-serif;color:#0f172a;">
    <div style="max-width:640px;margin:0 auto;padding:28px 16px;">
      <div style="background:#0f172a;border-radius:16px 16px 0 0;padding:24px;color:#fff;">
        <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#94a3b8;">Chargerent</div>
        <h1 style="font-size:24px;line-height:1.25;margin:8px 0 0;">${escapeEmailHtml(title)}</h1>
      </div>
      <div style="background:#fff;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 16px 16px;padding:24px;">
        <p style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 18px;">${escapeEmailHtml(intro)}</p>
        <table style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">
          ${rowHtml}
        </table>
        <p style="font-size:12px;line-height:1.5;color:#64748b;margin:18px 0 0;">${escapeEmailHtml(footer || "This report was generated by the Chargerent dashboard.")}</p>
      </div>
    </div>
  </body>
</html>`;
}

function buildLeasePartnerPayoutEmail(report) {
  const rows = [
    {label: "Period", value: report.period.label},
    {label: "Locations", value: String(report.totals.locationCount || 0)},
    {label: "Lease total", value: formatMoney(report.totals.leaseTotal)},
    {label: "Partner payout", value: formatMoney(report.totals.partnerShare)},
  ];
  return {
    subject: `Chargerent lease payout report - ${report.period.label}`,
    body: rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
    html: buildPayoutEmailHtml({
      title: "Lease payout is on the way",
      intro: `Hi ${getPayoutContactName(report.partner) || "there"}, your lease revenue share report is ready.`,
      rows,
      footer: "A Chargerent admin has been copied on this payout notice.",
    }),
  };
}

function buildAdminApprovalEmail(report) {
  const partnerShare = (report.partnerBreakdown || []).reduce((sum, item) => sum + (Number(item.share) || 0), 0);
  const rows = [
    {label: "Period", value: report.period.label},
    {label: "Client", value: report.client?.name || report.client?.clientId || ""},
    ...(report.model === "chargedrops" ? [
      {label: "Gross revenue", value: formatMoney(report.totals.grossRevenue)},
      {label: "Refunds", value: formatMoney(report.totals.refunds)},
      {label: "Taxes", value: formatMoney(report.totals.taxes)},
      {label: "Missing chargers", value: String(report.totals.missingChargerCount || 0)},
      {label: "Charger cost deduction", value: formatMoney(report.totals.chargerCostDeduction)},
      {label: "Unrecovered charger cost carried forward", value: formatMoney(report.totals.unrecoveredChargerCost)},
      {label: "Qualifying revenue", value: formatMoney(report.totals.qualifyingRevenue)},
    ] : [{label: "Total revenue", value: formatMoney(report.totals.totalRevenue)}]),
    {label: "Client share", value: formatMoney(report.totals.clientShare)},
    {label: "Partner share", value: formatMoney(partnerShare)},
    {label: "Rentals", value: String(report.totals.rentalCount || 0)},
  ];
  return {
    subject: `Approval needed: ${report.client?.name || report.client?.clientId || "client"} payout - ${report.period.label}`,
    body: rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
    html: buildPayoutEmailHtml({
      title: "Payout approval needed",
      intro: "A purchase/rev-share report is ready for review in the Chargerent admin payout queue.",
      rows,
      footer: "Open Admin > Payouts to approve and send this report.",
    }),
  };
}

function buildApprovedClientEmail(report) {
  const rows = [
    {label: "Period", value: report.period.label},
    ...(report.model === "chargedrops" ? [
      {label: "Gross revenue", value: formatMoney(report.totals.grossRevenue)},
      {label: "Refunds", value: formatMoney(report.totals.refunds)},
      {label: "Taxes", value: formatMoney(report.totals.taxes)},
      {label: "Missing chargers", value: String(report.totals.missingChargerCount || 0)},
      {label: "Charger cost deduction", value: formatMoney(report.totals.chargerCostDeduction)},
      {label: "Unrecovered charger cost carried forward", value: formatMoney(report.totals.unrecoveredChargerCost)},
      {label: "Qualifying revenue", value: formatMoney(report.totals.qualifyingRevenue)},
    ] : [{label: "Total revenue", value: formatMoney(report.totals.totalRevenue)}]),
    {label: "Your share", value: formatMoney(report.totals.clientShare)},
    {label: "Rentals", value: String(report.totals.rentalCount || 0)},
  ];
  return {
    subject: `Chargerent revenue share report - ${report.period.label}`,
    body: rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
    html: buildPayoutEmailHtml({
      title: report.model === "chargedrops" ?
        "Revenue share transferred" : "Revenue share is on the way",
      intro: report.model === "chargedrops" ?
        `Hi ${getPayoutContactName(report.client) || "there"}, your revenue share was approved and transferred to your Stripe payout account.` :
        `Hi ${getPayoutContactName(report.client) || "there"}, your revenue share report has been approved.`,
      rows,
    }),
  };
}

function buildApprovedPartnerEmail(report, partnerLine) {
  const rows = [
    {label: "Period", value: report.period.label},
    {label: "Client", value: report.client?.name || report.client?.clientId || ""},
    {label: "Partner payout", value: formatMoney(partnerLine.share)},
    {label: "Related revenue", value: formatMoney(partnerLine.revenue)},
    {label: "Rentals", value: String(partnerLine.rentalCount || 0)},
  ];
  return {
    subject: `Chargerent partner payout report - ${report.period.label}`,
    body: rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
    html: buildPayoutEmailHtml({
      title: "Partner payout is on the way",
      intro: `Hi ${partnerLine.name || "there"}, your partner revenue share report has been approved.`,
      rows,
    }),
  };
}

async function fetchPayoutUsersAndKiosks() {
  const [usersSnap, kiosksSnap, locationsSnap] = await Promise.all([
    db.collection("users").get(),
    db.collection("kiosks").get(),
    db.collection('locationPartnerShares').get(),
  ]);
  const users = usersSnap.docs.map((docSnap) => ({uid: docSnap.id, ...docSnap.data()}));
  const allocations = new Map(locationsSnap.docs.map(doc => [doc.id, doc.data()]));
  const kiosks = kiosksSnap.docs.map(doc => applyPartnerAllocation({id: doc.id, ...doc.data()}, allocations.get(locationPartnerDocumentId(doc.data()))));
  return {users, kiosks};
}

async function streamPayoutRentalsForPeriod(period, onRental) {
  await new Promise((resolve, reject) => {
    const stream = db.collection("rentals")
        .where("rentalTime", ">=", period.start)
        .where("rentalTime", "<=", period.end)
        .stream();

    stream.on("data", (docSnap) => {
      const rental = {id: docSnap.id, ...docSnap.data()};
      if (isReportablePayoutRental(rental, {includePurchases:true})) {
        onRental(rental);
      }
    });
    stream.on("error", reject);
    stream.on("end", resolve);
  });
}

function getProfileMaps(users) {
  const byClientId = new Map();
  users.forEach((profile) => {
    const clientId = String(profile.clientId || "").trim().toUpperCase();
    if (clientId) byClientId.set(clientId, profile);
  });
  return {byClientId};
}

function createPartnerLeaseReports({users, kiosks, referenceDate, includeAllSchedules = false}) {
  const reports = [];
  users.filter((profile) => profile.role === "partner" || profile.partner === true).forEach((partner) => {
    const schedule = normalizePayoutSchedule(partner.paymentSchedule);
    if (!includeAllSchedules && !shouldRunPayoutSchedule(schedule, referenceDate)) return;
    const period = getPayoutPeriod(schedule, referenceDate);
    const partnerId = String(partner.clientId || "").trim().toUpperCase();
    if (!partnerId) return;
    const partnerKiosks = kiosks.filter((kiosk) => (
      hasPartner(kiosk.info, partnerId) &&
      String(kiosk?.pricing?.kioskmode || "").trim().toUpperCase() === "LEASE"
    ));
    if (!partnerKiosks.length) return;
    const rows = partnerKiosks.map((kiosk) => {
      const leaseAmount = Number(kiosk?.pricing?.leaseamount) || 0;
      const percent = partnerPercent(kiosk.info, partnerId, partner.commission);
      return {
        stationid: kiosk.stationid || "",
        location: kiosk?.info?.location || kiosk?.info?.place || "",
        leaseAmount: cents(leaseAmount),
        percent: cents(percent),
        share: cents(leaseAmount * (percent / 100)),
      };
    });
    const partnerEmail = getPayoutContactEmail(partner);
    if (!isValidEmail(partnerEmail)) return;
    const adminEmail = getPayoutAdminEmail(partner.paymentAdmin);
    reports.push({
      id: `lease-partner-${period.key}-${partnerId}`.toLowerCase(),
      type: "lease_partner",
      model: "lease",
      status: "ready_to_send",
      period,
      paymentSchedule: schedule,
      paymentAdmin: String(partner.paymentAdmin || "george").trim().toLowerCase() || "george",
      adminEmail,
      partner: {
        uid: partner.uid || "",
        clientId: partnerId,
        name: getPayoutContactName(partner),
        email: partnerEmail,
        username: partner.username || "",
      },
      totals: {
        locationCount: rows.length,
        leaseTotal: cents(rows.reduce((sum, row) => sum + row.leaseAmount, 0)),
        partnerShare: cents(rows.reduce((sum, row) => sum + row.share, 0)),
      },
      lines: rows,
    });
  });
  return reports;
}

async function createPurchaseApprovalReports({users, kiosks, referenceDate, includeAllSchedules = false}) {
  const reportGroups = new Map();
  const {byClientId} = getProfileMaps(users);
  users.filter((profile) => (
    profile.role !== "admin" &&
    profile.role !== "partner" &&
    profile.partner !== true &&
    ["purchase", "chargedrops"].includes(String(profile.revShareModel || "").toLowerCase())
  )).forEach((client) => {
    const schedule = normalizePayoutSchedule(client.paymentSchedule);
    if (!includeAllSchedules && !shouldRunPayoutSchedule(schedule, referenceDate)) return;
    const period = getPayoutPeriod(schedule, referenceDate);
    const clientId = String(client.clientId || "").trim().toUpperCase();
    if (!clientId) return;
    const purchaseKiosks = kiosks.filter((kiosk) => (
      String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim().toUpperCase() === clientId &&
      String(kiosk?.pricing?.kioskmode || "").trim().toUpperCase() !== "LEASE"
    ));
    if (!purchaseKiosks.length) return;
    const stationIds = new Set(purchaseKiosks.map((kiosk) => String(kiosk.stationid || "").trim()).filter(Boolean));
    const group = reportGroups.get(period.key) || {
      period,
      seeds: [],
      stationToSeed: new Map(),
    };
    const seed = {
      client,
      clientId,
      model: String(client.revShareModel || "purchase").toLowerCase(),
      schedule,
      period,
      purchaseKiosks,
      stationIds,
      totalRevenue: 0,
      grossRevenue: 0,
      refunds: 0,
      taxes: 0,
      qualifyingRevenue: 0,
      currencies: new Set(),
      rentalCount: 0,
      revenueByStation: new Map(),
      grossByStation: new Map(),
      refundsByStation: new Map(),
      taxesByStation: new Map(),
      rentalCountByStation: new Map(),
    };
    group.seeds.push(seed);
    stationIds.forEach((stationid) => {
      group.stationToSeed.set(stationid, seed);
    });
    reportGroups.set(period.key, group);
  });

  for (const group of reportGroups.values()) {
    await streamPayoutRentalsForPeriod(group.period, (rental) => {
      const stationid = String(rental.rentalStationid || "").trim();
      const seed = group.stationToSeed.get(stationid);
      if (!seed) return;

      const revenue = Number(rental.totalCharged) || 0;
      seed.totalRevenue += revenue;
      if (seed.model === "chargedrops") {
        const country = String(
            seed.client?.chargedrops?.location?.countryCode ||
            seed.client?.chargedrops?.city?.countryCode || "US",
        ).toUpperCase();
        const basis = rentalRevenueBasis(rental, {
          fallbackCurrency: country === "CA" ? "cad" : "usd",
        });
        const gross = centsToMoney(basis.grossCents);
        const refunds = centsToMoney(basis.refundCents);
        const taxes = centsToMoney(basis.taxCents);
        const qualifying = centsToMoney(basis.qualifyingCents);
        seed.grossRevenue += gross;
        seed.refunds += refunds;
        seed.taxes += taxes;
        seed.qualifyingRevenue += qualifying;
        if (basis.currency) seed.currencies.add(basis.currency);
        seed.revenueByStation.set(
            stationid,
            (seed.revenueByStation.get(stationid) || 0) + qualifying,
        );
        seed.grossByStation.set(
            stationid,
            (seed.grossByStation.get(stationid) || 0) + gross,
        );
        seed.refundsByStation.set(
            stationid,
            (seed.refundsByStation.get(stationid) || 0) + refunds,
        );
        seed.taxesByStation.set(
            stationid,
            (seed.taxesByStation.get(stationid) || 0) + taxes,
        );
      } else {
        seed.revenueByStation.set(stationid, (seed.revenueByStation.get(stationid) || 0) + revenue);
      }
      seed.rentalCount += 1;
      seed.rentalCountByStation.set(stationid, (seed.rentalCountByStation.get(stationid) || 0) + 1);
    });
  }

  const reports = [];
  for (const group of reportGroups.values()) {
    group.seeds.forEach((seed) => {
      const isChargeDrops = seed.model === "chargedrops";
      const totalRevenue = cents(isChargeDrops ? seed.qualifyingRevenue : seed.totalRevenue);
      if (totalRevenue <= 0 && seed.rentalCount === 0) return;

      const profileClientPercent = Number(seed.client.revShare ?? seed.client.commission) || 0;
      let clientShare = 0;
      const stationClientPercents = [];
      const partnerMap = new Map();
      seed.purchaseKiosks.forEach((kiosk) => {
        const stationid = String(kiosk.stationid || "").trim();
        const stationRevenue = Number(seed.revenueByStation.get(stationid) || 0);
        const stationClientPercent = profileClientPercent > 0 ?
          profileClientPercent :
          (Number(kiosk?.info?.accountpercent) || 0);
        stationClientPercents.push(stationClientPercent);
        let allocation;
        if (Array.isArray(kiosk.info?.partnerShares)) {
          try {allocation = allocateLocationRevenue(stationRevenue, stationClientPercent, kiosk.info.partnerShares);} catch (error) {
            throw new functions.https.HttpsError('failed-precondition', `${stationid}: ${error.message}`);
          }
        }
        clientShare += allocation ? allocation.clientShare : stationRevenue * (stationClientPercent / 100);

        (allocation?.partners || partnerRevenueShares(kiosk.info, stationRevenue, byClientId)).forEach(({partnerId: repId, percent, share}) => {
        if (!shouldCreatePartnerPayout(seed.client, repId)) return;
        const existing = partnerMap.get(repId) || {
          clientId: repId,
          name: getPayoutContactName(byClientId.get(repId)) || repId,
          email: getPayoutContactEmail(byClientId.get(repId)),
          revenue: 0,
          share: 0,
          rentalCount: 0,
          percent,
        };
        existing.revenue = cents(existing.revenue + stationRevenue);
        existing.share = cents(existing.share + share);
        if (existing.percent !== percent) existing.percent = null;
        existing.rentalCount += Number(seed.rentalCountByStation.get(stationid) || 0);
        partnerMap.set(repId, existing);
        });
      });
      const uniqueClientPercents = [...new Set(stationClientPercents.map((percent) => cents(percent)))];
      const displayClientPercent = uniqueClientPercents.length === 1 ? uniqueClientPercents[0] : cents(profileClientPercent);
      const companyManaged = isCompanyManagedChargeDrops(seed.client);

      const clientEmail = getPayoutContactEmail(seed.client);
      const adminEmail = getPayoutAdminEmail(seed.client.paymentAdmin);
      reports.push({
        id: `${seed.model}-client-${seed.period.key}-${seed.clientId}`.toLowerCase(),
        type: "purchase_approval",
        model: seed.model,
        status: "pending_approval",
        period: seed.period,
        paymentSchedule: seed.schedule,
        paymentAdmin: String(seed.client.paymentAdmin || "george").trim().toLowerCase() || "george",
        adminEmail,
        client: {
          uid: seed.client.uid || "",
          clientId: seed.clientId,
          name: getPayoutContactName(seed.client),
          email: clientEmail,
          username: seed.client.username || "",
          percent: displayClientPercent,
        },
        totals: {
          stationCount: seed.purchaseKiosks.length,
          rentalCount: seed.rentalCount,
          totalRevenue,
          ...(isChargeDrops ? {
            grossRevenue: cents(seed.grossRevenue),
            refunds: cents(seed.refunds),
            taxes: cents(seed.taxes),
            qualifyingRevenue: cents(seed.qualifyingRevenue),
          } : {}),
          clientShare: cents(clientShare),
          partnerShare: cents([...partnerMap.values()].reduce((sum, partner) => sum + partner.share, 0)),
          ...(companyManaged ? {
            companyRetained: cents(totalRevenue - clientShare - [...partnerMap.values()].reduce((sum, partner) => sum + partner.share, 0)),
          } : {}),
        },
        partnerBreakdown: Array.from(partnerMap.values()).filter((partner) => partner.share > 0),
        stationids: Array.from(seed.stationIds),
        ...(isChargeDrops ? {
          revenueBasis: REVENUE_BASIS_VERSION,
          currency: seed.currencies.size === 1 ? [...seed.currencies][0] :
            seed.currencies.size === 0 ? "" : "mixed",
        } : {}),
      });
    });
  }

  return reports;
}

const {isFrozenPayoutReport} = require("./chargeDropsLossCost.mjs");
async function saveAndNotifyPayoutReport(report, {autoSendLease = true, notifyAdmin = true} = {}) {
  const ref = db.collection(PAYOUT_REPORTS_COLLECTION).doc(report.id);
  const now = admin.firestore.FieldValue.serverTimestamp();
  const saved = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.exists ? snapshot.data() || {} : {};
    if (snapshot.exists && isFrozenPayoutReport(existing)) {
      return {id: report.id, status: existing.status, skipped: true};
    }
    transaction.set(ref, {...report, createdAt: existing.createdAt || now,
      updatedAt: now, generatedAt: now}, {merge: true});
    return {id: report.id, status: report.status};
  });
  if (saved.skipped) return saved;

  if (report.type === "lease_partner" && autoSendLease) {
    const message = buildLeasePartnerPayoutEmail(report);
    const emailResult = await sendChargerentEmail({
      to: report.partner.email,
      cc: report.adminEmail,
      subject: message.subject,
      body: message.body,
      html: message.html,
    });
    await ref.set({
      status: "sent",
      delivery: "gmail",
      messageId: String(emailResult?.messageId || ""),
      sentAt: now,
      updatedAt: now,
    }, {merge: true});
    return {id: report.id, status: "sent"};
  }

  if (report.type === "purchase_approval" && notifyAdmin) {
    const message = buildAdminApprovalEmail(report);
    const emailResult = await sendChargerentEmail({
      to: report.adminEmail,
      subject: message.subject,
      body: message.body,
      html: message.html,
    });
    await ref.set({
      adminNotice: {
        delivery: "gmail",
        messageId: String(emailResult?.messageId || ""),
        sentAt: now,
      },
      updatedAt: now,
    }, {merge: true});
  }
  return {id: report.id, status: report.status};
}

async function generatePayoutReportsImpl(data = {}, authState = null) {
  const referenceDate = data?.referenceDate ? new Date(data.referenceDate) : new Date();
  const includeAllSchedules = data?.includeAllSchedules === true;
  const inputs = await fetchPayoutUsersAndKiosks();
  const purchaseReports = await createPurchaseApprovalReports({
    ...inputs,
    referenceDate,
    includeAllSchedules,
  });
  const reports = [
    ...createPartnerLeaseReports({...inputs, referenceDate, includeAllSchedules}),
    ...purchaseReports,
  ];
  const results = [];
  for (const report of reports) {
    results.push(await saveAndNotifyPayoutReport(report, {
      autoSendLease: data.autoSendLease !== false,
      notifyAdmin: data.notifyAdmin !== false,
    }));
  }
  return {
    ok: true,
    generatedCount: results.length,
    results,
    generatedByUid: authState?.uid || "scheduler",
  };
}

async function listPayoutReportsImpl(data = {}) {
  const status = String(data?.status || "").trim();
  let query = db.collection(PAYOUT_REPORTS_COLLECTION).orderBy("generatedAt", "desc").limit(100);
  if (status) {
    query = db.collection(PAYOUT_REPORTS_COLLECTION).where("status", "==", status).limit(100);
  }
  const snap = await query.get();
  const reports = snap.docs.map(serializePayoutReport)
      .sort((a, b) => String(b.generatedAt || "").localeCompare(String(a.generatedAt || "")));
  return {ok: true, reports};
}

async function approvePayoutReportImpl(data, authState) {
  const reportId = String(data?.reportId || "").trim();
  if (!reportId) throw new functions.https.HttpsError("invalid-argument", "reportId required");
  const ref = db.collection(PAYOUT_REPORTS_COLLECTION).doc(reportId);
  const snap = await ref.get();
  if (!snap.exists) throw new functions.https.HttpsError("not-found", "Payout report not found");
  const report = snap.data() || {};
  if (report.model === "chargedrops" && report.type === "purchase_approval") {
    const transferResult = await chargeDropsPayoutTransfers.approve({
      reportId,
      authState: {...authState, isAdmin: true},
    });
    const updatedSnapshot = await ref.get();
    const updatedReport = updatedSnapshot.data() || report;
    const sends = Array.isArray(updatedReport.sends) ? [...updatedReport.sends] : [];
    let clientNotice = updatedReport.clientNotice || {};
    if (!new Set(["sent", "unknown"]).has(clientNotice.status) &&
        isValidEmail(updatedReport.client?.email)) {
      const message = buildApprovedClientEmail(updatedReport);
      try {
        const result = await sendChargerentEmail({
          to: updatedReport.client.email,
          cc: updatedReport.adminEmail || getPayoutAdminEmail(updatedReport.paymentAdmin),
          subject: message.subject,
          body: message.body,
          html: message.html,
        });
        const sent = {
          type: "client",
          to: updatedReport.client.email,
          messageId: String(result?.messageId || ""),
        };
        sends.push(sent);
        clientNotice = {
          status: "sent",
          messageId: sent.messageId,
          sentAt: admin.firestore.FieldValue.serverTimestamp(),
        };
      } catch (error) {
        clientNotice = {
          status: error?.notificationBeforeSend === true ? "failed" : "unknown",
          errorCode: String(error?.code || "unknown").slice(0, 80),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
      }
    }
    let partnerNotification = updatedReport.partnerNotification || {};
    if (!new Set(["sent", "unknown", "skipped"]).has(partnerNotification.status)) {
      const clientSnapshot = await db.collection("users")
          .doc(String(updatedReport.client?.uid || ""))
          .get();
      if (clientSnapshot.exists) {
        partnerNotification = await chargeDropsPartnerNotifications.notify({
          clientUid: clientSnapshot.id,
          clientProfile: clientSnapshot.data() || {},
          eventType: "client_payout_approved",
          eventKey: reportId,
          actorUid: authState?.uid || "",
          details: {
            period: updatedReport.period?.label || "",
            clientShare: updatedReport.totals?.clientShare || 0,
          },
        });
      }
    }
    await ref.set({
      sends,
      clientNotice,
      partnerNotification,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
    return {
      ...transferResult,
      sends,
      clientNoticeStatus: clientNotice.status || "skipped",
      partnerNotificationStatus: partnerNotification.status || "skipped",
    };
  }
  if (!["pending_approval", "ready_to_send"].includes(report.status)) {
    throw new functions.https.HttpsError("failed-precondition", "Only pending reports can be sent");
  }
  const adminEmail = report.adminEmail || getPayoutAdminEmail(report.paymentAdmin);
  const sends = [];
  if (report.type === "lease_partner") {
    if (!isValidEmail(report.partner?.email)) {
      throw new functions.https.HttpsError("failed-precondition", "Partner report is missing a valid email");
    }
    const message = buildLeasePartnerPayoutEmail(report);
    const result = await sendChargerentEmail({
      to: report.partner.email,
      cc: adminEmail,
      subject: message.subject,
      body: message.body,
      html: message.html,
    });
    sends.push({type: "partner", to: report.partner.email, messageId: String(result?.messageId || "")});
    const now = admin.firestore.FieldValue.serverTimestamp();
    await ref.set({
      status: "sent",
      approvedAt: now,
      sentAt: now,
      approvedByUid: authState?.uid || "",
      approvedByUsername: normalizeUsername(authState?.profile?.username),
      sends,
      updatedAt: now,
    }, {merge: true});
    return {ok: true, reportId, sends};
  }
  if (isValidEmail(report.client?.email)) {
    const message = buildApprovedClientEmail(report);
    const result = await sendChargerentEmail({
      to: report.client.email,
      cc: adminEmail,
      subject: message.subject,
      body: message.body,
      html: message.html,
    });
    sends.push({type: "client", to: report.client.email, messageId: String(result?.messageId || "")});
  }
  for (const partnerLine of report.partnerBreakdown || []) {
    if (!isValidEmail(partnerLine.email)) continue;
    const message = buildApprovedPartnerEmail(report, partnerLine);
    const result = await sendChargerentEmail({
      to: partnerLine.email,
      cc: adminEmail,
      subject: message.subject,
      body: message.body,
      html: message.html,
    });
    sends.push({type: "partner", to: partnerLine.email, messageId: String(result?.messageId || "")});
  }
  const now = admin.firestore.FieldValue.serverTimestamp();
  await ref.set({
    status: "sent",
    approvedAt: now,
    sentAt: now,
    approvedByUid: authState?.uid || "",
    approvedByUsername: normalizeUsername(authState?.profile?.username),
    sends,
    updatedAt: now,
  }, {merge: true});
  return {ok: true, reportId, sends};
}

async function markPayoutPaidImpl(data, authState) {
  const reportId = String(data?.reportId || "").trim();
  if (!reportId) throw new functions.https.HttpsError("invalid-argument", "reportId required");
  const ref = db.collection(PAYOUT_REPORTS_COLLECTION).doc(reportId);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    throw new functions.https.HttpsError("not-found", "Payout report not found");
  }
  const report = snapshot.data() || {};
  if (report.model === "chargedrops" &&
      (report.status !== "transferred" ||
      !/^tr_[A-Za-z0-9]{8,}$/.test(String(report?.transfer?.id || "")))) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "A verified Stripe transfer is required before this ChargeDrops payout can be reconciled.",
    );
  }
  const now = admin.firestore.FieldValue.serverTimestamp();
  await ref.set({
    status: "paid",
    paidAt: now,
    paidByUid: authState?.uid || "",
    paidByUsername: normalizeUsername(authState?.profile?.username),
    updatedAt: now,
  }, {merge: true});
  return {ok: true, reportId};
}

async function trackLoginAttemptImpl(data, req = null) {
  const username = normalizeUsername(data?.username);
  const success = data?.success === true;

  if (!username || !isValidUsername(username)) {
    throw new functions.https.HttpsError("invalid-argument", "valid username required");
  }

  const ref = db.collection("loginAttempts").doc(username);
  const snap = await ref.get();
  const existing = snap.exists ? (snap.data() || {}) : {};

  const now = new Date();
  const forwardedFor = String(req?.headers?.["x-forwarded-for"] || "")
      .split(",")[0]
      .trim();
  const ip = forwardedFor || String(req?.ip || "").trim() || null;
  const newLog = {
    timestamp: now.toISOString(),
    success,
    note: success ? "Login successful" : "Login failed",
    ...(ip ? {ip} : {}),
  };

  const logs = [...(existing.logs || []), newLog].slice(-50);

  let update;
  if (success) {
    update = {count: 0, lockedUntil: null, logs};
  } else {
    const newCount = Number(existing.count || 0) + 1;
    const lockedUntil = newCount >= 5 ?
      new Date(now.getTime() + 30 * 60 * 1000).toISOString() :
      null;
    update = {count: newCount, lockedUntil, logs};
  }

  await ref.set(update, {merge: true});
  return {
    ok: true,
    count: Number(update.count || 0),
    lockedUntil: update.lockedUntil || null,
  };
}

async function syncOwnClaimsImpl(authState) {
  const claims = await syncCustomClaimsForProfile(
      authState.uid,
      authState.profile,
  );
  return {
    ok: true,
    claims,
  };
}

async function unlockUserImpl(data) {
  const username = normalizeUsername(data?.username);

  if (!username) {
    throw new functions.https.HttpsError("invalid-argument", "username required");
  }

  const ref = db.collection("loginAttempts").doc(username);
  const snap = await ref.get();
  const existing = snap.exists ? (snap.data() || {}) : {};

  const unlockLog = {
    timestamp: new Date().toISOString(),
    success: true,
    note: "Account unlocked by admin",
  };

  const logs = [...(existing.logs || []), unlockLog].slice(-50);
  await ref.set({count: 0, lockedUntil: null, logs}, {merge: true});
  return {ok: true};
}

async function stationBindingGetNextStationImpl(data) {
  const country = normalizeCountry(data?.country);
  const kioskType = getRequestedKioskType(data);
  const snapshot = await db.collection("kiosks").get();
  const reservations = await getActiveStationReservations(country);
  const stationid = findNextStationId(
      snapshot.docs,
      country,
      buildReservedStationIdSet(reservations),
      {kioskType},
  );

  return {
    ok: true,
    country,
    kioskType,
    stationid,
    qrUrl: buildQrUrl(stationid),
    reservations,
  };
}

async function stationBindingListStationReservationsImpl(data) {
  const requestedCountry = String(data?.country || "").trim();
  const activeOnly = data?.activeOnly !== false;
  const snapshot = await db.collection(STATION_RESERVATIONS_COLLECTION).get();
  const reservations = snapshot.docs
      .map((docSnap) => {
        const docData = docSnap.data() || {};
        const stationid = normalizeStationId(docData.stationid || docSnap.id);
        if (!stationid) return null;

        const country = normalizeCountry(
            docData.country || getCountryFromStationId(stationid) || "US",
        );
        if (requestedCountry && country !== normalizeCountry(requestedCountry)) {
          return null;
        }

        const active = docData.active !== false;
        if (activeOnly && !active) {
          return null;
        }

        return {
          stationid,
          country,
          active,
          reason: String(docData.reason || "").trim(),
          createdAt: docData.createdAt || null,
          createdBy: String(docData.createdBy || "").trim(),
          updatedAt: docData.updatedAt || null,
          updatedBy: String(docData.updatedBy || "").trim(),
        };
      })
      .filter(Boolean)
      .sort((left, right) => left.stationid.localeCompare(right.stationid));

  return {
    ok: true,
    reservations,
  };
}

async function stationBindingSetStationReservationImpl(data, authState) {
  const stationid = normalizeStationId(data?.stationid);
  const active = data?.active !== false;
  const reason = String(data?.reason || "").trim();
  const country = getCountryFromStationId(stationid);

  if (!stationid) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid required",
    );
  }

  if (!country) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid must start with CA, FR, or US",
    );
  }

  const reservationRef = db.collection(STATION_RESERVATIONS_COLLECTION).doc(stationid);
  const existingSnap = await reservationRef.get();
  const existingData = existingSnap.exists ? existingSnap.data() || {} : {};

  await reservationRef.set({
    stationid,
    country,
    active,
    reason,
    createdAt: existingData.createdAt || admin.firestore.FieldValue.serverTimestamp(),
    createdBy: existingData.createdBy || authState.uid,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedBy: authState.uid,
  }, {merge: true});

  const [kioskSnapshot, reservations] = await Promise.all([
    db.collection("kiosks").get(),
    getActiveStationReservations(country),
  ]);
  const nextStationid = findNextStationId(
      kioskSnapshot.docs,
      country,
      buildReservedStationIdSet(reservations),
      {kioskType: getRequestedKioskType(data, stationid)},
  );

  return {
    ok: true,
    stationid,
    country,
    active,
    reason,
    nextStationid,
    nextQrUrl: buildQrUrl(nextStationid),
    message: active ?
      `Station ${stationid} reserved.` :
      `Station ${stationid} reservation cleared.`,
  };
}

async function stationBindingBindModuleImpl(data, authState) {
  const country = normalizeCountry(data?.country);
  const requestedStationId = normalizeStationId(data?.stationid);
  const requestedKioskType = getRequestedKioskType(data, requestedStationId);
  let moduleId = normalizeModuleId(data?.moduleId);
  const isCtf7 = requestedKioskType === ctf7.MODEL;
  const wireSerial = String(data?.machineSN || "").trim();
  if (isCtf7) {
    try {
      moduleId = ctf7.moduleId(moduleId);
    } catch (error) {
      throw new functions.https.HttpsError("invalid-argument", error.message);
    }
    if (wireSerial && !/^[A-Za-z0-9_-]{10}$/.test(wireSerial)) {
      throw new functions.https.HttpsError("invalid-argument", "Reported CTF7 machine SN must be exactly 10 characters.");
    }
  } else if (ctf7.isCtf7Module(moduleId)) {
    throw new functions.https.HttpsError("invalid-argument", "Choose CTF7 for an LM fan module.");
  }

  if (!moduleId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "moduleId required",
    );
  }

  const [snapshot, reservations] = await Promise.all([
    db.collection("kiosks").get(),
    getActiveStationReservations(country),
  ]);
  const reservedStationIds = buildReservedStationIdSet(reservations);
  const nextStationid = findNextStationId(
      snapshot.docs,
      country,
      reservedStationIds,
      {kioskType: requestedKioskType},
  );
  let provisionid = findNextProvisionId(snapshot.docs);
  const stationid = requestedStationId || nextStationid;

  if (!isBindingStationId(stationid, country)) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        buildInvalidStationIdMessage(stationid, country),
    );
  }

  if (reservedStationIds.has(stationid)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        buildStationReservationConflictMessage(
            stationid,
            nextStationid,
            reservations,
        ),
    );
  }

  const existingStationDoc = snapshot.docs.find(
      (docSnap) => extractStationId(docSnap) === stationid,
  );

  const addingCtf7 = isCtf7 && data?.addToStation === true && existingStationDoc;
  if (existingStationDoc && !addingCtf7) {
    throw new functions.https.HttpsError(
        "already-exists",
        `Station ${stationid} already exists.`,
    );
  }

  if (addingCtf7) provisionid = extractProvisionId(existingStationDoc);

  const duplicateModuleDoc = snapshot.docs.find((docSnap) => {
    const kiosk = docSnap.data() || {};
    const modules = Array.isArray(kiosk.modules) ? kiosk.modules : [];
    return modules.some((module) => moduleIdsMatch(module?.id, moduleId));
  });

  if (duplicateModuleDoc) {
    const existingStation = extractStationId(duplicateModuleDoc);
    throw new functions.https.HttpsError(
        "already-exists",
        `Module ${moduleId} is already bound to ${existingStation}.`,
    );
  }

  const docRef = db.collection("kiosks").doc(provisionid);
  const pendingRef = db.collection("pending").doc(moduleId);
  const ctf7Ref = isCtf7 ? db.collection(ctf7.BINDINGS_COLLECTION).doc(moduleId) : null;

  await db.runTransaction(async (transaction) => {
    const [stationSnap, existingStationSnap] = await Promise.all([
      transaction.get(docRef),
      transaction.get(
          db.collection("kiosks").where("stationid", "==", stationid).limit(1),
      ),
    ]);
    const ctf7Snap = ctf7Ref ? await transaction.get(ctf7Ref) : null;
    if (ctf7Snap?.data()?.state === "bound") {
      throw new functions.https.HttpsError("already-exists", "This CTF7 module already has a station assignment.");
    }
    if (isCtf7 && wireSerial) {
      const aliases = await transaction.get(db.collection(ctf7.BINDINGS_COLLECTION)
          .where("machineSN", "==", wireSerial).limit(2));
      if (aliases.docs.some((entry) => entry.id !== moduleId)) {
        throw new functions.https.HttpsError("already-exists", "Reported CTF7 serial is registered to another module.");
      }
    }

    if (!existingStationSnap.empty && !addingCtf7) {
      throw new functions.https.HttpsError(
          "already-exists",
          `Station ${stationid} already exists.`,
      );
    }

    if (stationSnap.exists && !addingCtf7) {
      throw new functions.https.HttpsError(
          "aborted",
          `Provision ${provisionid} already exists. Retry binding.`,
      );
    }

    let boundKiosk = createBoundKioskDocument({
            provisionid,
            stationid,
            moduleId,
            country,
            actorUid: authState.uid,
            kioskType: getRequestedKioskType(data, stationid),
          });
    if (isCtf7) {
      boundKiosk.modules[0].machineSN = wireSerial || ctf7Snap?.data()?.machineSN || "";
      if (addingCtf7) {
        const live = stationSnap.data();
        if (!stationSnap.exists || live.stationid !== stationid || live.hardware?.type !== ctf7.MODEL) {
          throw new functions.https.HttpsError("failed-precondition", "CTF7 modules can only be added to the selected CTF7 station.");
        }
        if ((live.modules || []).some((module) => moduleIdsMatch(module.id, moduleId))) {
          throw new functions.https.HttpsError("already-exists", "This module is already assigned to the station.");
        }
        boundKiosk = recalculateKioskTotals({...live, modules: [...(live.modules || []), boundKiosk.modules[0]]});
      }
      const registeredModule = boundKiosk.modules.find((module) => module.id === moduleId);
      transaction.set(ctf7Ref, ctf7.boundRegistry({module: registeredModule,
        stationid, provisionid, previous: ctf7Snap?.data() || {},
        timestamp: admin.firestore.FieldValue.serverTimestamp(), actorUid: authState.uid}));
      if (wireSerial && ctf7.moduleId(wireSerial) !== moduleId) {
        transaction.delete(db.collection("pending").doc(ctf7.moduleId(wireSerial)));
      }
    }
    transaction.set(docRef, boundKiosk, {merge: true});
    transaction.delete(pendingRef);
  });

  const followingStation = findNextStationId(
      [...snapshot.docs, {id: stationid, data: () => ({stationid})}],
      country,
      reservedStationIds,
      {kioskType: getRequestedKioskType(data, stationid)},
  );

  return {
    ok: true,
    provisionid,
    stationid,
    moduleId,
    qrUrl: buildQrUrl(stationid),
    nextStationid: followingStation,
    nextQrUrl: buildQrUrl(followingStation),
    message: `Module ${moduleId} bound to ${stationid}.`,
  };
}

async function stationBindingUnbindModuleImpl(data, authState) {
  const requestedCountryValue = String(data?.country || "").trim();
  const requestedCountry = requestedCountryValue ?
    normalizeCountry(requestedCountryValue) :
    "";
  const requestedStationId = normalizeStationId(data?.stationid);
  const requestedModuleId = normalizeModuleId(data?.moduleId);

  if (!requestedStationId && !requestedModuleId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "stationid or moduleId required",
    );
  }

  const snapshot = await db.collection("kiosks").get();
  const stationDoc = requestedStationId ? snapshot.docs.find(
      (docSnap) => extractStationId(docSnap) === requestedStationId,
  ) : null;
  const moduleDoc = requestedModuleId ? snapshot.docs.find((docSnap) => {
    const kiosk = docSnap.data() || {};
    const modules = Array.isArray(kiosk.modules) ? kiosk.modules : [];
    return modules.some((module) => moduleIdsMatch(module?.id, requestedModuleId));
  }) : null;

  if (requestedStationId && !stationDoc) {
    throw new functions.https.HttpsError(
        "not-found",
        `No kiosk binding found for station ${requestedStationId}.`,
    );
  }

  if (requestedModuleId && !moduleDoc) {
    throw new functions.https.HttpsError(
        "not-found",
        `No kiosk binding found for module ${requestedModuleId}.`,
    );
  }

  if (stationDoc && moduleDoc && stationDoc.ref.path !== moduleDoc.ref.path) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        `Station ${requestedStationId} is not bound to module ${requestedModuleId}.`,
    );
  }

  const matchingDoc = moduleDoc || stationDoc;
  if (!matchingDoc) {
    throw new functions.https.HttpsError(
        "not-found",
        "No kiosk binding found.",
    );
  }

  const stationid = extractStationId(matchingDoc);
  const matchingKiosk = matchingDoc.data() || {};
  const boundModules = (Array.isArray(matchingKiosk.modules) ? matchingKiosk.modules : [])
      .filter((module) => normalizeModuleId(module?.id));
  const moduleId = requestedModuleId || normalizeModuleId(boundModules[0]?.id);

  if (!moduleId) {
    throw new functions.https.HttpsError(
        "not-found",
        `Station ${stationid} has no bound modules.`,
    );
  }

  if (!requestedModuleId && boundModules.length > 1) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        `Station ${stationid} has multiple bound modules. Provide moduleId.`,
    );
  }

  const docRef = matchingDoc.ref;
  const pendingRef = db.collection("pending").doc(moduleId);
  const ctf7Ref = ctf7.isCtf7Module(moduleId) ? db.collection(ctf7.BINDINGS_COLLECTION).doc(moduleId) : null;

  await db.runTransaction(async (transaction) => {
    const [stationSnap, pendingSnap] = await Promise.all([
      transaction.get(docRef),
      transaction.get(pendingRef),
    ]);
    const ctf7Snap = ctf7Ref ? await transaction.get(ctf7Ref) : null;
    if (ctf7Ref) {
      if (ctf7Snap?.data()?.state !== "bound" ||
          ctf7Snap.data().provisionid !== docRef.id || ctf7Snap.data().stationid !== stationid) {
        throw new functions.https.HttpsError("failed-precondition", "CTF7 assignment changed. Refresh before unbinding.");
      }
      const lockSnap = await transaction.get(db.collection("ctf7CommandLocks").doc(moduleId));
      const operatorLock = await transaction.get(db.collection("ctf7OperatorLocks").doc(moduleId));
      if (lockSnap.data()?.unresolved || operatorLock.data()?.unresolved) {
        throw new functions.https.HttpsError("failed-precondition", "Resolve the pending CTF7 dispense before unbinding.");
      }
    }

    if (!stationSnap.exists) {
      throw new functions.https.HttpsError(
          "not-found",
          `Station ${stationid} no longer exists.`,
      );
    }

    const kiosk = stationSnap.data() || {};
    const currentModules = Array.isArray(kiosk.modules) ? kiosk.modules : [];
    if (!currentModules.some((module) => moduleIdsMatch(module?.id, moduleId))) {
      throw new functions.https.HttpsError(
          "not-found",
          `Module ${moduleId} is no longer bound to ${stationid}.`,
      );
    }

    const nextModules = currentModules
        .filter((module) => !moduleIdsMatch(module?.id, moduleId));

    if (nextModules.length === 0) {
      transaction.delete(docRef);
    } else {
      const updatedKiosk = recalculateKioskTotals({
        ...kiosk,
        modules: nextModules,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        binding: {
          ...(kiosk.binding || {}),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedBy: authState.uid,
        },
      });
      transaction.set(docRef, updatedKiosk, {merge: true});
    }

    const pendingData = pendingSnap.exists ? pendingSnap.data() || {} : {};
    if (ctf7Ref) {
      transaction.set(ctf7Ref, {...(ctf7Snap?.data() || {}), state: "unbound",
        stationid: "", provisionid: "", controlEnabled: false,
        generation: Number(ctf7Snap?.data()?.generation || 0) + 1,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: authState.uid});
    }
    transaction.set(pendingRef, {
      ...pendingData,
      moduleId,
      stationid: "pending",
      active: false,
      firstSeen:
        pendingData.firstSeen || admin.firestore.FieldValue.serverTimestamp(),
      lastSeen: admin.firestore.FieldValue.serverTimestamp(),
      reboundFrom: stationid,
    }, {merge: true});
  });

  const nextStationCountry = requestedCountry || getCountryFromStationId(stationid) || "US";
  const reservations = await getActiveStationReservations(nextStationCountry);
  const nextStationid = findNextStationId(
      snapshot.docs,
      nextStationCountry,
      buildReservedStationIdSet(reservations),
      {kioskType: getRequestedKioskType(data, stationid)},
  );

  return {
    ok: true,
    stationid,
    moduleId,
    nextStationid,
    nextQrUrl: buildQrUrl(nextStationid),
    message: `Module ${moduleId} unbound from ${stationid}.`,
  };
}

async function stationBindingMoveModuleImpl(data, authState) {
  const sourceStationid = normalizeStationId(data?.sourceStationid);
  const moduleId = normalizeModuleId(data?.moduleId);
  const createNewStation = data?.createNewStation === true;
  const destinationCountry = normalizeCountry(
      data?.destinationCountry || data?.country,
  );
  const requestedDestinationStationId = normalizeStationId(
      data?.destinationStationid,
  );

  if (!sourceStationid) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "sourceStationid required",
    );
  }

  if (!moduleId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "moduleId required",
    );
  }

  if (!createNewStation && !requestedDestinationStationId) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        "destinationStationid required",
    );
  }

  const snapshot = await db.collection("kiosks").get();
  const sourceDoc = snapshot.docs.find(
      (docSnap) => extractStationId(docSnap) === sourceStationid,
  );

  if (!sourceDoc) {
    throw new functions.https.HttpsError(
        "not-found",
        `Source station ${sourceStationid} was not found.`,
    );
  }

  const sourceKiosk = sourceDoc.data() || {};
  const requestedKioskType = getRequestedKioskType(data, requestedDestinationStationId);
  const destinationKioskType = requestedKioskType ||
    (createNewStation ? normalizeKioskType(sourceKiosk?.hardware?.type) : "");
  const sourceModules = Array.isArray(sourceKiosk.modules) ?
    sourceKiosk.modules :
    [];
  const sourceModule = sourceModules.find(
      (module) => moduleIdsMatch(module?.id, moduleId),
  );
  const isCtf7 = ctf7.isCtf7Module(sourceModule || moduleId);
  if (isCtf7 && createNewStation && destinationKioskType !== ctf7.MODEL) {
    throw new functions.https.HttpsError("failed-precondition", "Choose CTF7 for the new fan station.");
  }

  if (!sourceModule) {
    throw new functions.https.HttpsError(
        "not-found",
        `Module ${moduleId} was not found in ${sourceStationid}.`,
    );
  }

  const destinationReservations = createNewStation ?
    await getActiveStationReservations(destinationCountry) :
    [];
  const destinationReservedStationIds = buildReservedStationIdSet(
      destinationReservations,
  );
  const nextStationid = createNewStation ?
    findNextStationId(
        snapshot.docs,
        destinationCountry,
        destinationReservedStationIds,
        {kioskType: destinationKioskType},
    ) :
    "";
  const destinationStationid = createNewStation ?
    (requestedDestinationStationId || nextStationid) :
    requestedDestinationStationId;

  if (destinationStationid === sourceStationid) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        "Source and destination stations must be different.",
    );
  }

  if (createNewStation && !isBindingStationId(
      destinationStationid,
      destinationCountry,
  )) {
    throw new functions.https.HttpsError(
        "invalid-argument",
        buildInvalidStationIdMessage(destinationStationid, destinationCountry),
    );
  }

  if (createNewStation && destinationReservedStationIds.has(destinationStationid)) {
    throw new functions.https.HttpsError(
        "failed-precondition",
        buildStationReservationConflictMessage(
            destinationStationid,
            nextStationid,
            destinationReservations,
        ),
    );
  }

  const destinationDoc = snapshot.docs.find(
      (docSnap) => extractStationId(docSnap) === destinationStationid,
  );

  if (createNewStation && destinationDoc) {
    throw new functions.https.HttpsError(
        "already-exists",
        `Station ${destinationStationid} already exists.`,
    );
  }

  if (!createNewStation && !destinationDoc) {
    throw new functions.https.HttpsError(
        "not-found",
        `Destination station ${destinationStationid} was not found.`,
    );
  }

  if (destinationDoc) {
    if (isCtf7 !== (normalizeKioskType(destinationDoc.data()?.hardware?.type) === ctf7.MODEL)) {
      throw new functions.https.HttpsError("failed-precondition", "CTF7 modules require a CTF7 station during commissioning.");
    }
    const destinationModules = Array.isArray(destinationDoc.data()?.modules) ?
      destinationDoc.data().modules :
      [];
    if (destinationModules.some((module) => moduleIdsMatch(module?.id, moduleId))) {
      throw new functions.https.HttpsError(
          "already-exists",
          `Module ${moduleId} is already bound to ${destinationStationid}.`,
      );
    }
  }

  const destinationProvisionid = createNewStation ?
    findNextProvisionId(snapshot.docs) :
    extractProvisionId(destinationDoc);
  const sourceRef = sourceDoc.ref;
  const destinationRef = createNewStation ?
    db.collection("kiosks").doc(destinationProvisionid) :
    destinationDoc.ref;
  const pendingRef = db.collection("pending").doc(moduleId);
  const rebindRef = db.collection("moduleRebindCommands").doc();
  const ctf7Ref = isCtf7 ? db.collection(ctf7.BINDINGS_COLLECTION).doc(moduleId) : null;

  await db.runTransaction(async (transaction) => {
    const reads = [transaction.get(sourceRef), transaction.get(pendingRef)];
    if (createNewStation || destinationRef.path !== sourceRef.path) {
      reads.push(transaction.get(destinationRef));
    }
    if (createNewStation) {
      reads.push(transaction.get(
          db.collection("kiosks")
              .where("stationid", "==", destinationStationid)
              .limit(1),
      ));
    }

    const [sourceSnap, pendingSnap, destinationSnap, destinationStationSnap] =
      await Promise.all(reads);
    const ctf7Snap = ctf7Ref ? await transaction.get(ctf7Ref) : null;
    if (ctf7Ref) {
      if (ctf7Snap?.data()?.state !== "bound" ||
          ctf7Snap.data().provisionid !== sourceRef.id || ctf7Snap.data().stationid !== sourceStationid) {
        throw new functions.https.HttpsError("failed-precondition", "CTF7 assignment changed. Refresh before moving.");
      }
      const lockSnap = await transaction.get(db.collection("ctf7CommandLocks").doc(moduleId));
      const operatorLock = await transaction.get(db.collection("ctf7OperatorLocks").doc(moduleId));
      if (lockSnap.data()?.unresolved || operatorLock.data()?.unresolved) {
        throw new functions.https.HttpsError("failed-precondition", "Resolve the pending CTF7 dispense before moving this module.");
      }
    }

    if (!sourceSnap.exists) {
      throw new functions.https.HttpsError(
          "not-found",
          `Source station ${sourceStationid} no longer exists.`,
      );
    }

    const liveSource = sourceSnap.data() || {};
    const liveSourceModules = Array.isArray(liveSource.modules) ?
      liveSource.modules :
      [];
    const movedModule = liveSourceModules.find(
        (module) => moduleIdsMatch(module?.id, moduleId),
    );

    if (!movedModule) {
      throw new functions.https.HttpsError(
          "not-found",
          `Module ${moduleId} is no longer attached to ${sourceStationid}.`,
      );
    }

    if (isCtf7) {
      movedModule.controlEnabled = false;
      movedModule.connected = false;
      movedModule.inventoryVerified = false;
      movedModule.operationalEnabled = false;
    }

    const remainingModules = liveSourceModules.filter(
        (module) => !moduleIdsMatch(module?.id, moduleId),
    );

    if (createNewStation) {
      if (destinationStationSnap && !destinationStationSnap.empty) {
        throw new functions.https.HttpsError(
            "already-exists",
            `Station ${destinationStationid} already exists.`,
        );
      }

      if (destinationSnap?.exists) {
        throw new functions.https.HttpsError(
            "aborted",
            `Provision ${destinationProvisionid} already exists. Retry move.`,
        );
      }

      transaction.set(
          destinationRef,
          createBoundKioskDocument({
            provisionid: destinationProvisionid,
            stationid: destinationStationid,
            moduleId,
            country: destinationCountry,
            actorUid: authState.uid,
            moduleData: movedModule,
            templateKiosk: liveSource,
            kioskType: destinationKioskType || getRequestedKioskType(data, destinationStationid),
          }),
          {merge: true},
      );
    } else {
      if (!destinationSnap?.exists) {
        throw new functions.https.HttpsError(
            "not-found",
            `Destination station ${destinationStationid} no longer exists.`,
        );
      }

      const liveDestination = destinationSnap.data() || {};
      if (isCtf7 !== (normalizeKioskType(liveDestination.hardware?.type) === ctf7.MODEL)) {
        throw new functions.https.HttpsError("failed-precondition", "Fan and Besiter modules require separate stations during commissioning.");
      }
      const destinationModules = Array.isArray(liveDestination.modules) ?
        liveDestination.modules :
        [];

      if (destinationModules.some((module) => moduleIdsMatch(module?.id, moduleId))) {
        throw new functions.https.HttpsError(
            "already-exists",
            `Module ${moduleId} is already bound to ${destinationStationid}.`,
        );
      }

      const updatedDestination = recalculateKioskTotals({
        ...liveDestination,
        modules: [...destinationModules, clonePlain(movedModule)],
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        binding: {
          ...(liveDestination.binding || {}),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedBy: authState.uid,
          movedAt: admin.firestore.FieldValue.serverTimestamp(),
          movedBy: authState.uid,
        },
      });

      transaction.set(destinationRef, updatedDestination, {merge: true});
    }

    if (remainingModules.length === 0) {
      transaction.delete(sourceRef);
    } else {
      const updatedSource = recalculateKioskTotals({
        ...liveSource,
        modules: remainingModules,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        binding: {
          ...(liveSource.binding || {}),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedBy: authState.uid,
          movedAt: admin.firestore.FieldValue.serverTimestamp(),
          movedBy: authState.uid,
        },
      });
      transaction.set(sourceRef, updatedSource, {merge: true});
    }

    if (pendingSnap?.exists) {
      transaction.delete(pendingRef);
    }

    if (ctf7Ref) {
      transaction.set(ctf7Ref, ctf7.boundRegistry({module: movedModule,
        stationid: destinationStationid, provisionid: destinationProvisionid,
        previous: ctf7Snap?.data() || {}, timestamp: admin.firestore.FieldValue.serverTimestamp(),
        actorUid: authState.uid}));
    } else transaction.set(rebindRef, {
      commandId: rebindRef.id,
      moduleId,
      sourceStationid,
      destinationStationid,
      destinationProvisionid,
      state: "pending",
      attempts: 0,
      requestedAt: admin.firestore.FieldValue.serverTimestamp(),
      requestedBy: authState.uid,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  const followingStation = createNewStation ?
    findNextStationId(
        [...snapshot.docs, {id: destinationStationid, data: () => ({stationid: destinationStationid})}],
        destinationCountry,
        destinationReservedStationIds,
        {kioskType: destinationKioskType || getRequestedKioskType(data, destinationStationid)},
    ) :
    null;

  return {
    ok: true,
    sourceStationid,
    destinationStationid,
    destinationProvisionid,
    moduleId,
    rebindCommandId: isCtf7 ? null : rebindRef.id,
    reconnectState: isCtf7 ? "assignment-updated" : "pending",
    createNewStation,
    qrUrl: buildQrUrl(destinationStationid),
    nextStationid: followingStation,
    nextQrUrl: followingStation ? buildQrUrl(followingStation) : "",
    message: `Module ${moduleId} moved from ${sourceStationid} to ${destinationStationid}.`,
  };
}

function supportBearerToken(req) {
  const authorization = String(req.headers.authorization || "").trim();
  return authorization.replace(/^Bearer\s+/i, "").trim();
}

function supportSecretValue(secret) {
  try {
    return String(secret.value() || "").trim();
  } catch {
    return "";
  }
}

function gmailNotificationPayload(event) {
  const message = event?.data?.message || event?.message || {};
  if (message.json && typeof message.json === "object") return message.json;
  const encoded = String(message.data || "").trim();
  if (!encoded) return {};
  try {
    return JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  } catch {
    return {};
  }
}

function gmailInboxForNotification(payload) {
  const emailAddress = String(payload?.emailAddress || "").trim().toLowerCase();
  if (!emailAddress) return gmailSupportInbox;
  return gmailInboxes.find((inbox) => inbox.getStatus().mailbox === emailAddress) || null;
}

async function handleGmailInboxNotification(payload) {
  const inbox = gmailInboxForNotification(payload);
  if (!inbox) return {ok: true, skipped: true, reason: "unexpected-mailbox"};
  return inbox.handleNotification(payload);
}

async function runGmailInboxOperation(operation) {
  const inboxes = await Promise.all(gmailInboxes.map(async (inbox) => {
    const status = inbox.getStatus();
    return {
      mailbox: status.mailbox,
      recipientFilter: status.recipientFilter,
      result: await inbox[operation](),
    };
  }));
  return {ok: true, inboxes};
}

async function runSupportAdminAction(action) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof functions.https.HttpsError || error?.code?.startsWith?.("functions/")) {
      throw error;
    }
    throw new functions.https.HttpsError(
        "invalid-argument",
        String(error?.message || "The support request could not be completed."),
    );
  }
}

async function handleSupportWebhook(req, res, {secret, action}) {
  res.set("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    res.status(405).json({ok: false, error: "method-not-allowed"});
    return;
  }
  const expected = supportSecretValue(secret);
  if (!expected) {
    res.status(503).json({ok: false, error: "webhook-not-configured"});
    return;
  }
  if (!secretsMatch(supportBearerToken(req), expected)) {
    res.status(401).json({ok: false, error: "unauthorized"});
    return;
  }
  try {
    const result = await action(getRequestData(req));
    res.status(200).json(result);
  } catch (error) {
    console.error("Support webhook rejected a request", {
      message: error?.message || "unknown error",
    });
    res.status(400).json({ok: false, error: "invalid-request"});
  }
}

function twilioSecretValue(secret) {
  try {
    return String(secret.value() || "").trim();
  } catch {
    return "";
  }
}

function twilioRequestUrl(req) {
  if (req.twilioPublicUrl) {
    const publicUrl = new URL(req.twilioPublicUrl);
    const originalUrl = String(req.originalUrl || "");
    const queryIndex = originalUrl.indexOf("?");
    publicUrl.search = queryIndex >= 0 ? originalUrl.slice(queryIndex) : "";
    return publicUrl.toString();
  }
  const forwardedProtocol = String(req.get("x-forwarded-proto") || "")
      .split(",")[0].trim();
  const protocol = forwardedProtocol || req.protocol || "https";
  return `${protocol}://${req.get("host")}${req.originalUrl}`;
}

function twilioCallbackUrl(req, phase, parameters = {}) {
  const current = new URL(twilioRequestUrl(req));
  current.search = "";
  current.searchParams.set("phase", phase);
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined && value !== null && value !== "") {
      current.searchParams.set(key, String(value));
    }
  }
  return current.toString();
}

function fixedTwilioCallbackUrl(baseUrl, phase, parameters = {}) {
  const current = new URL(baseUrl);
  current.searchParams.set("phase", phase);
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined && value !== null && value !== "") {
      current.searchParams.set(key, String(value));
    }
  }
  return current.toString();
}

async function handleTwilioWebhook(req, res, action, publicUrl) {
  res.set("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    res.status(405).send("Method not allowed");
    return;
  }
  const authToken = twilioSecretValue(TWILIO_AUTH_TOKEN);
  const signature = String(req.get("x-twilio-signature") || "").trim();
  req.twilioPublicUrl = publicUrl;
  if (!authToken) {
    res.status(503).send("Twilio is not configured");
    return;
  }
  const valid = twilio.validateRequest(
      authToken,
      signature,
      twilioRequestUrl(req),
      req.body || {},
  );
  if (!valid) {
    res.status(403).send("Invalid Twilio signature");
    return;
  }
  try {
    await action(req.body || {}, req, res);
  } catch (error) {
    console.error("Twilio support webhook failed", {
      phase: String(req.query?.phase || "incoming"),
      message: error?.message || "unknown error",
    });
    res.status(500).send("Twilio webhook failed");
  }
}

function sendTwiml(res, response) {
  res.type("text/xml").status(200).send(response.toString());
}

function voiceTicketParameters(req) {
  return {
    ticketId: String(req.query?.ticketId || "").trim(),
    callSid: String(req.query?.callSid || "").trim(),
  };
}

function voicePromptDocument(promptKey) {
  return db.collection("supportVoicePrompts").doc(normalizeVoicePromptKey(promptKey));
}

function buildVoicePromptMediaUrl(promptKey, revision = "") {
  const url = new URL(SUPPORT_VOICE_PROMPT_MEDIA_URL);
  url.searchParams.set("prompt", normalizeVoicePromptKey(promptKey));
  if (revision) url.searchParams.set("v", String(revision));
  return url.toString();
}

async function appendVoicePrompt(voiceVerb, promptKey) {
  const normalizedKey = normalizeVoicePromptKey(promptKey);
  try {
    const snapshot = await voicePromptDocument(normalizedKey).get();
    const metadata = snapshot.exists ? snapshot.data() || {} : {};
    if (metadata.storagePath === voicePromptStoragePath(normalizedKey)) {
      voiceVerb.play(buildVoicePromptMediaUrl(normalizedKey, metadata.revision));
      return "mp3";
    }
  } catch (error) {
    console.error("Unable to load support voice prompt", {
      promptKey: normalizedKey,
      message: error?.message || "unknown error",
    });
  }
  voiceVerb.say({voice: SUPPORT_TTS_VOICE, language: SUPPORT_TTS_LANGUAGE},
      VOICE_PROMPT_DEFINITIONS[normalizedKey].fallback);
  return "text";
}

function appendCallTranscription(response, req, {ticketId, callSid}) {
  const start = response.start();
  start.transcription({
    statusCallbackUrl: twilioCallbackUrl(req, "transcription", {ticketId, callSid}),
    languageCode: "en-US",
    track: "both_tracks",
    inboundTrackLabel: "Agent",
    outboundTrackLabel: "Customer",
    partialResults: false,
    enableAutomaticPunctuation: true,
    profanityFilter: false,
    transcriptionEngine: "deepgram",
    speechModel: "nova-3",
    hints: "Chargerent,kiosk,rental,charger,Payter,Besiter,Stripe",
  });
}

async function uploadSupportVoicePrompt(data, authState) {
  const upload = decodeVoicePromptUpload(data);
  const storagePath = voicePromptStoragePath(upload.promptKey);
  const revision = String(Date.now());
  const nowIso = new Date().toISOString();
  await getStorageBucket().file(storagePath).save(upload.buffer, {
    resumable: false,
    metadata: {
      contentType: upload.contentType,
      cacheControl: "private,max-age=0,no-transform",
      contentDisposition: `inline; filename="${sanitizeFileName(upload.fileName)}"`,
      metadata: {
        promptKey: upload.promptKey,
        originalFileName: upload.fileName,
        revision,
      },
    },
  });
  const metadata = {
    promptKey: upload.promptKey,
    label: VOICE_PROMPT_DEFINITIONS[upload.promptKey].label,
    fileName: upload.fileName,
    contentType: upload.contentType,
    size: upload.buffer.length,
    storagePath,
    revision,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAtIso: nowIso,
    updatedBy: String(
        authState?.profile?.displayName || authState?.profile?.name ||
        authState?.profile?.username || authState?.uid || "admin",
    ).trim().slice(0, 100),
  };
  await voicePromptDocument(upload.promptKey).set(metadata);
  return {
    ok: true,
    prompt: {
      promptKey: metadata.promptKey,
      label: metadata.label,
      fileName: metadata.fileName,
      contentType: metadata.contentType,
      size: metadata.size,
      storagePath: metadata.storagePath,
      revision: metadata.revision,
      updatedAtIso: metadata.updatedAtIso,
      updatedBy: metadata.updatedBy,
      mediaUrl: buildVoicePromptMediaUrl(upload.promptKey, revision),
    },
  };
}

async function handleSupportVoicePromptMedia(req, res) {
  if (!new Set(["GET", "HEAD"]).has(req.method)) {
    res.set("Allow", "GET, HEAD");
    res.status(405).send("Method not allowed");
    return;
  }
  let promptKey;
  try {
    promptKey = normalizeVoicePromptKey(req.query?.prompt);
  } catch {
    res.status(404).send("Prompt not found");
    return;
  }
  const snapshot = await voicePromptDocument(promptKey).get();
  const metadata = snapshot.exists ? snapshot.data() || {} : {};
  const expectedPath = voicePromptStoragePath(promptKey);
  if (metadata.storagePath !== expectedPath) {
    res.status(404).send("Prompt not found");
    return;
  }
  const file = getStorageBucket().file(expectedPath);
  const [exists] = await file.exists();
  if (!exists) {
    res.status(404).send("Prompt not found");
    return;
  }
  res.set({
    "Cache-Control": "public, max-age=300, no-transform",
    "Content-Type": "audio/mpeg",
    "Content-Disposition": `inline; filename="${sanitizeFileName(metadata.fileName || `${promptKey}.mp3`)}"`,
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") {
    res.status(200).end();
    return;
  }
  await new Promise((resolve, reject) => {
    file.createReadStream()
        .on("error", reject)
        .on("end", resolve)
        .pipe(res);
  });
}

async function callbackOfferResponse(req, {ticketId, callSid}) {
  const response = new twilio.twiml.VoiceResponse();
  const gather = response.gather({
    action: twilioCallbackUrl(req, "callback-choice", {ticketId, callSid}),
    method: "POST",
    input: "dtmf",
    numDigits: 1,
    timeout: 7,
    actionOnEmptyResult: true,
  });
  await appendVoicePrompt(gather, "callback_or_text");
  return response;
}

function supportQueueName(callSid) {
  return `support-${String(callSid || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(-48)}`;
}

function customerClientCallerId(phone) {
  return `client:customer_${String(phone || "").replace(/[^0-9]/g, "").slice(0, 15)}`;
}

async function cancelAgentCalls(callSids = []) {
  await Promise.allSettled([...new Set(callSids.filter(Boolean))].map(async (sid) => {
    try {
      await getTwilioClient().calls(sid).update({status: "canceled"});
    } catch {
      await getTwilioClient().calls(sid).update({status: "completed"});
    }
  }));
}

async function startSupportRoutingGroup(req, {callSid, group}) {
  const route = await supportTelephony.startRoutingGroup({callSid, group});
  if (!route.start) return route;
  const supportNumber = normalizeE164(
      route.supportNumber || twilioSecretValue(TWILIO_SUPPORT_NUMBER),
  );
  await Promise.all(route.members.map(async (member) => {
    try {
      const agentCall = await getTwilioClient().calls.create({
        to: route.routingMode === "app" ?
          supportClientAddress(member.twilioIdentity, {
            supportNumber, customerPhone: route.customerPhone, ticketId: route.ticketId, callSid,
          }) : member.phoneE164,
        from: route.routingMode === "app" ?
          customerClientCallerId(route.customerPhone) :
          supportNumber,
        url: twilioCallbackUrl(req, "agent-connect", {
          ticketId: route.ticketId,
          callSid,
          group,
          staffId: member.id,
        }),
        method: "POST",
        timeout: 18,
        statusCallback: twilioCallbackUrl(req, "agent-status", {
          ticketId: route.ticketId,
          callSid,
          group,
          staffId: member.id,
        }),
        statusCallbackMethod: "POST",
        statusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
      });
      await supportTelephony.recordRoutingAttempt({
        callSid,
        group,
        staffId: member.id,
        agentCallSid: agentCall.sid,
        status: agentCall.status || "initiated",
      });
    } catch (error) {
      console.error("Unable to ring support staff", {
        callSid,
        group,
        staffId: member.id,
        message: error?.message || "unknown error",
      });
      const result = await supportTelephony.recordRoutingAttempt({
        callSid,
        group,
        staffId: member.id,
        status: "failed",
      });
      if (result.nextGroup) {
        await startSupportRoutingGroup(req, {callSid, group: result.nextGroup});
      }
    }
  }));
  return route;
}

async function queuedCallerResponse(req, {ticketId, callSid, queueName}) {
  const response = new twilio.twiml.VoiceResponse();
  await appendVoicePrompt(response, "recording_notice");
  response.enqueue({
    action: twilioCallbackUrl(req, "queue-complete", {ticketId, callSid}),
    method: "POST",
    waitUrl: twilioCallbackUrl(req, "queue-wait", {ticketId, callSid}),
    waitUrlMethod: "POST",
  }, queueName);
  return response;
}

async function notifySupportAttention(data) {
  try {
    return await supportNotifications.notify({
      ...data,
      fallbackNumber: twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    });
  } catch (error) {
    console.error("Unable to send support app notification", {
      type: String(data?.type || "unknown"),
      resourceId: String(data?.resourceId || "").slice(0, 200),
      message: error?.message || "unknown error",
    });
    return {ok: false};
  }
}

async function supportTwilioVoiceAction(payload, req, res) {
  const phase = String(req.query?.phase || "incoming").trim();

  if (phase === "outgoing") {
    const member = await supportTelephony.voiceStaffForIdentity(payload.From);
    const response = new twilio.twiml.VoiceResponse();
    if (!member) {
      response.say("This account is not authorized to place Chargerent support calls.");
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    const destination = normalizeE164(payload.To);
    const assignedSupportNumbers = staffSupportNumbers(
        member,
        twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    );
    if (!assignedSupportNumbers.length) {
      response.say("This account is not assigned to a Chargerent support number.");
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    const supportNumber = assignedSupportNumbers[0];
    const callSid = String(payload.CallSid || "").trim();
    const imported = await supportTelephony.importOutboundCall({
      callSid,
      from: supportNumber,
      to: destination,
      staffId: member.id,
      staffName: member.name,
      staffIdentity: member.twilioIdentity,
    });
    appendCallTranscription(response, req, {ticketId: imported.ticketId, callSid});
    const dial = response.dial({
      answerOnBridge: true,
      callerId: supportNumber,
      timeout: 30,
      record: "record-from-answer-dual",
      recordingStatusCallback: twilioCallbackUrl(req, "recording-ready", {
        ticketId: imported.ticketId,
        callSid,
      }),
      recordingStatusCallbackMethod: "POST",
      recordingStatusCallbackEvent: "completed",
      action: twilioCallbackUrl(req, "outgoing-complete", {
        ticketId: imported.ticketId,
        callSid,
      }),
      method: "POST",
    });
    dial.number({
      url: twilioCallbackUrl(req, "outgoing-notice", {
        ticketId: imported.ticketId,
        callSid,
      }),
      method: "POST",
      statusCallback: twilioCallbackUrl(req, "outgoing-status", {
        ticketId: imported.ticketId,
        callSid,
      }),
      statusCallbackMethod: "POST",
      statusCallbackEvent: "initiated ringing answered completed",
    }, destination);
    sendTwiml(res, response);
    return;
  }

  if (phase === "incoming") {
    const imported = await supportTelephony.importInboundCall(payload);
    const callSid = String(payload.CallSid || "").trim();
    const routingMode = await supportTelephony.voiceRoutingMode();
    const supportNumber = normalizeE164(payload.To);
    const defaultSupportNumber = normalizeE164(twilioSecretValue(TWILIO_SUPPORT_NUMBER));
    const eligibleStaff = (await supportTelephony.listRoutingStaff()).filter((member) =>
      memberCanReceiveSupportNumber(member, supportNumber, defaultSupportNumber),
    );
    const staff = splitRoutingStaff(eligibleStaff, {
      deliveryMode: routingMode,
      requireAvailable: routingMode === "app",
    });
    const queueName = supportQueueName(callSid);
    const routing = await supportTelephony.beginCallRouting({
      ticketId: imported.ticketId,
      callSid,
      queueName,
      routingMode,
      customerPhone: payload.From,
      supportNumber,
      primary: staff.primary,
      backup: staff.backup,
    });
    if (!routing.hasStaff) {
      await supportTelephony.updateCall({
        ticketId: imported.ticketId,
        callSid,
        disposition: "unanswered",
        providerStatus: "no-available-staff",
      });
      await notifySupportAttention({
        type: "missed_call",
        resourceId: imported.ticketId,
        ticketId: imported.ticketId,
        supportNumber,
        destination: "missed_calls",
        title: "Missed support call",
        body: "A customer could not reach an available representative.",
      });
    }
    const response = routing.hasStaff ?
      await queuedCallerResponse(req, {ticketId: imported.ticketId, callSid, queueName}) :
      await callbackOfferResponse(req, {ticketId: imported.ticketId, callSid});
    sendTwiml(res, response);
    return;
  }

  const {ticketId, callSid} = voiceTicketParameters(req);
  if (phase === "outgoing-notice") {
    const response = new twilio.twiml.VoiceResponse();
    await appendVoicePrompt(response, "recording_notice");
    sendTwiml(res, response);
    return;
  }

  if (phase === "queue-wait") {
    const state = await supportTelephony.callRoutingWaitState(callSid);
    if (state.expired && state.cancelCallSids?.length) {
      await cancelAgentCalls(state.cancelCallSids);
    }
    const response = new twilio.twiml.VoiceResponse();
    if (state.leave) {
      response.leave();
      sendTwiml(res, response);
      return;
    }
    await startSupportRoutingGroup(req, {callSid, group: state.currentGroup});
    const refreshed = await supportTelephony.callRoutingWaitState(callSid);
    if (refreshed.leave) {
      response.leave();
    } else {
      await appendVoicePrompt(response, "hold_waiting");
      response.pause({length: 4});
    }
    sendTwiml(res, response);
    return;
  }

  if (phase === "agent-connect") {
    const staffId = String(req.query?.staffId || "").trim();
    const claim = await supportTelephony.claimCallRouting({
      callSid,
      staffId,
      agentCallSid: payload.CallSid,
    });
    const response = new twilio.twiml.VoiceResponse();
    if (!claim.won) {
      response.say("This support call was answered by another team member.");
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    await supportTelephony.updateCall({
      ticketId,
      callSid,
      disposition: "answered",
      providerStatus: "in-progress",
      dialCallSid: payload.CallSid,
      acceptedByStaffId: staffId,
      acceptedByName: claim.staffName,
    });
    await cancelAgentCalls(claim.cancelCallSids);
    appendCallTranscription(response, req, {ticketId, callSid});
    const dial = response.dial({
      record: "record-from-answer-dual",
      recordingStatusCallback: twilioCallbackUrl(req, "recording-ready", {ticketId, callSid}),
      recordingStatusCallbackMethod: "POST",
      recordingStatusCallbackEvent: "completed",
      action: twilioCallbackUrl(req, "agent-finished", {ticketId, callSid}),
      method: "POST",
    });
    dial.queue(claim.queueName);
    sendTwiml(res, response);
    return;
  }

  if (phase === "agent-status") {
    const result = await supportTelephony.recordRoutingAttempt({
      callSid,
      group: String(req.query?.group || "primary"),
      staffId: String(req.query?.staffId || "").trim(),
      agentCallSid: payload.CallSid,
      status: payload.CallStatus,
    });
    if (result.nextGroup) {
      await startSupportRoutingGroup(req, {callSid, group: result.nextGroup});
    }
    res.status(204).send("");
    return;
  }

  if (phase === "agent-finished") {
    const response = new twilio.twiml.VoiceResponse();
    response.hangup();
    sendTwiml(res, response);
    return;
  }

  if (phase === "queue-complete") {
    const queueResult = String(payload.QueueResult || "").trim().toLowerCase();
    if (queueResult === "bridged") {
      await supportTelephony.updateCall({
        ticketId,
        callSid,
        disposition: "answered",
        providerStatus: "completed",
        dialCallDuration: payload.QueueTime,
      });
      const response = new twilio.twiml.VoiceResponse();
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    await supportTelephony.updateCall({
      ticketId,
      callSid,
      disposition: "unanswered",
      providerStatus: queueResult || "no-answer",
    });
    await notifySupportAttention({
      type: "missed_call",
      resourceId: ticketId,
      ticketId,
      destination: "missed_calls",
      title: "Missed support call",
      body: "A customer support call was not answered.",
    });
    if (queueResult === "hangup") {
      const response = new twilio.twiml.VoiceResponse();
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    sendTwiml(res, await callbackOfferResponse(req, {ticketId, callSid}));
    return;
  }

  if (phase === "callback-offer") {
    await notifySupportAttention({
      type: "missed_call",
      resourceId: ticketId,
      ticketId,
      destination: "missed_calls",
      title: "Missed support call",
      body: "A customer support call was not answered.",
    });
    sendTwiml(res, await callbackOfferResponse(req, {ticketId, callSid}));
    return;
  }

  if (phase === "outgoing-status") {
    const status = String(payload.CallStatus || "").trim().toLowerCase();
    await supportTelephony.updateCall({
      ticketId,
      callSid,
      callStatus: status,
      providerStatus: status,
      dialCallSid: payload.CallSid,
      ...(status === "in-progress" || status === "answered" ? {disposition: "answered"} : {}),
    });
    res.status(204).send("");
    return;
  }

  if (phase === "outgoing-complete") {
    const dialStatus = String(payload.DialCallStatus || "").trim().toLowerCase();
    await supportTelephony.updateCall({
      ticketId,
      callSid,
      callStatus: dialStatus,
      providerStatus: dialStatus,
      disposition: dialStatus === "completed" ? "answered" : "unanswered",
      dialCallSid: payload.DialCallSid,
      dialCallDuration: payload.DialCallDuration,
    });
    const response = new twilio.twiml.VoiceResponse();
    response.hangup();
    sendTwiml(res, response);
    return;
  }

  if (phase === "recording-ready") {
    await supportTelephony.updateCall({
      ticketId,
      callSid,
      recordingSid: payload.RecordingSid,
      recordingUrl: payload.RecordingUrl,
      recordingDuration: payload.RecordingDuration,
      recordingStatus: payload.RecordingStatus,
      recordingChannels: payload.RecordingChannels,
      recordingStartTime: payload.RecordingStartTime,
      recordingSource: payload.RecordingSource,
    });
    res.status(204).send("");
    return;
  }

  if (phase === "transcription") {
    await supportTelephony.recordTranscriptionEvent({
      ticketId,
      callSid,
      ...payload,
    });
    res.status(204).send("");
    return;
  }

  if (phase === "callback-choice") {
    if (unansweredCallChoice(payload.Digits) === "callback") {
      await supportTelephony.requestCallback({ticketId, callSid});
      const response = new twilio.twiml.VoiceResponse();
      await appendVoicePrompt(response, "callback_confirmed");
      response.hangup();
      sendTwiml(res, response);
      return;
    }
    const response = new twilio.twiml.VoiceResponse();
    await appendVoicePrompt(response, "text_chat_available");
    response.hangup();
    sendTwiml(res, response);
    return;
  }

  res.status(400).send("Unsupported voice event");
}

async function supportTwilioSmsAction(payload, req, res) {
  const phase = String(req.query?.phase || "incoming").trim();
  if (phase === "status") {
    await supportTelephony.updateSmsStatus({
      ticketId: req.query?.ticketId,
      messageDocId: req.query?.messageDocId,
      providerStatus: payload.EventType || payload.MessageStatus || payload.SmsStatus,
      channelPrefix: payload.ChannelPrefix,
      errorCode: payload.ErrorCode,
    });
    res.status(204).send("");
    return;
  }
  const imported = await supportTelephony.importInboundSms(payload);
  if (!imported.duplicate) {
    await notifySupportAttention({
      type: "text",
      resourceId: imported.ticketId,
      ticketId: imported.ticketId,
      supportNumber: payload.To,
      destination: "messages",
      title: "New support message",
      body: "A customer sent a new support message.",
    });
  }
  sendTwiml(res, new twilio.twiml.MessagingResponse());
}

function supportMobileErrorStatus(error) {
  const code = String(error?.code || "").toLowerCase();
  if (code.includes("unauthenticated")) return 401;
  if (code.includes("permission-denied")) return 403;
  return 400;
}

async function handleSupportMobileRequest(req, res, action) {
  res.set("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    res.status(405).json({ok: false, message: "POST is required."});
    return;
  }
  try {
    const authState = await getAuthorizedProfileFromRequest(req, getRequestData(req));
    const result = await action(getRequestData(req), authState);
    res.status(200).json(result);
  } catch (error) {
    console.error("Support mobile request failed", {
      message: error?.message || "unknown error",
      code: error?.code || "unknown",
    });
    res.status(supportMobileErrorStatus(error)).json({
      ok: false,
      message: String(error?.message || "The support mobile request failed."),
    });
  }
}

async function createSupportVoiceAccessToken(authState) {
  const member = await assertSupportMobileStaff(authState);

  const accountSid = twilioSecretValue(TWILIO_ACCOUNT_SID);
  const apiKeySid = twilioSecretValue(TWILIO_API_KEY_SID);
  const apiKeySecret = twilioSecretValue(TWILIO_API_KEY_SECRET);
  const twimlAppSid = twilioSecretValue(TWILIO_TWIML_APP_SID);
  const pushCredentialSid = twilioSecretValue(TWILIO_PUSH_CREDENTIAL_SID);
  if (!/^AC[a-f0-9]{32}$/i.test(accountSid) ||
      !/^SK[a-f0-9]{32}$/i.test(apiKeySid) ||
      !apiKeySecret ||
      !/^AP[a-f0-9]{32}$/i.test(twimlAppSid) ||
      !/^CR[a-f0-9]{32}$/i.test(pushCredentialSid)) {
    throw new Error("Support voice credentials are not configured.");
  }

  const ttlSeconds = 3600;
  const AccessToken = twilio.jwt.AccessToken;
  const token = new AccessToken(accountSid, apiKeySid, apiKeySecret, {
    identity: member.twilioIdentity,
    ttl: ttlSeconds,
  });
  token.addGrant(new AccessToken.VoiceGrant({
    incomingAllow: true,
    outgoingApplicationSid: twimlAppSid,
    pushCredentialSid,
  }));
  return {
    token: token.toJwt(),
    identity: member.twilioIdentity,
    available: member.available === true,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  };
}

function supportScopeForStaff(authState, member, fallbackNumber = "") {
  if (authState?.isAdmin) return undefined;
  const role = String(authState?.profile?.role || "").trim().toLowerCase();
  const isPartner = role === "partner" || authState?.profile?.partner === true;
  return staffSupportNumbers(member, isPartner ? "" : fallbackNumber);
}

async function listSupportMobileCallLog(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  const supportNumbers = supportScopeForStaff(
      authState,
      member,
      twilioSecretValue(TWILIO_SUPPORT_NUMBER),
  );
  return {
    calls: await supportTelephony.listCallLogs(data?.limit, supportNumbers),
  };
}

async function listSupportMobileCases(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  const supportNumbers = supportScopeForStaff(
      authState,
      member,
      twilioSecretValue(TWILIO_SUPPORT_NUMBER),
  );
  return {
    cases: await supportTelephony.listActiveCases(data?.limit, supportNumbers, {includeResolved: data?.includeResolved === true}),
  };
}

async function updateSupportMobileCallCase(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  return supportTelephony.linkCallToCase(data, authState, {
    supportNumbers: supportScopeForStaff(
        authState,
        member,
        twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    ),
  });
}

async function resolveSupportMobileCase(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  return supportTelephony.updateCaseStatus({...data, status: data?.status ?? "resolved"}, authState, {
    supportNumbers: supportScopeForStaff(
        authState,
        member,
        twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    ),
  });
}

async function assertSupportMobileStaff(authState) {
  const member = await supportTelephony.voiceStaffForUser(authState.uid);
  if (!member) {
    throw new functions.https.HttpsError(
        "permission-denied",
        "This account is not assigned to Chargerent support.",
    );
  }
  return member;
}

async function searchSupportMobileRentals(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  await supportTelephony.assertCaseAccess(
      data?.ticketId,
      supportScopeForStaff(authState, member, twilioSecretValue(TWILIO_SUPPORT_NUMBER)),
  );
  return supportMobile.searchRentals(data, authState);
}

async function matchSupportMobileRental(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  await supportTelephony.assertCaseAccess(
      data?.ticketId,
      supportScopeForStaff(authState, member, twilioSecretValue(TWILIO_SUPPORT_NUMBER)),
  );
  return supportMobile.matchRental(data, authState);
}

async function listSupportMobileTextConversations(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  const supportNumbers = supportScopeForStaff(authState, member);
  const [conversations, capabilities] = await Promise.all([
    supportMobile.listTextConversations(data?.limit, supportNumbers),
    supportMobile.messagingCapabilities(),
  ]);
  return {conversations, capabilities};
}

async function listSupportMobileTextMessages(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  return supportMobile.listTextMessages(data, supportScopeForStaff(authState, member));
}

async function supportMobileMessageCapabilities(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  return supportMobile.messagingCapabilities(data, authState, supportScopeForStaff(authState, member));
}

async function sendSupportMobileText(data, authState) {
  const member = await assertSupportMobileStaff(authState);
  const supportNumbers = supportScopeForStaff(authState, member);
  const access = await supportTelephony.assertCaseAccess(data?.ticketId, supportNumbers);
  if (access.ticket.channel === "chat") {
    return supportChat.reply({...data, clientMessageId: data?.clientMessageId || crypto.randomUUID()},
        authState, supportNumbers);
  }
  const ticketNumbers = ticketCallSupportNumbers(access.ticket);
  const defaultNumber = normalizeE164(twilioSecretValue(TWILIO_SUPPORT_NUMBER));
  const fromNumber = supportNumbers === undefined ?
    (ticketNumbers[0] || defaultNumber) :
    ticketNumbers.find((number) => supportNumbers.includes(number));
  if (!fromNumber) {
    throw new functions.https.HttpsError(
        "permission-denied",
        "This conversation is not assigned to one of your support numbers.",
    );
  }
  return supportMobile.sendText(data, authState, {
    fromNumber,
    supportNumbers,
    statusCallbackUrl: ({ticketId, messageDocId}) => fixedTwilioCallbackUrl(
        TWILIO_SMS_WEBHOOK_URL,
        "status",
        {ticketId, messageDocId},
    ),
  });
}

async function registerSupportMobileNotificationToken(data, authState) {
  await assertSupportMobileStaff(authState);
  return supportNotifications.registerDevice(data, authState);
}

async function acknowledgeSupportMobileNotification(data, authState) {
  await assertSupportMobileStaff(authState);
  return supportNotifications.acknowledge(data, authState);
}

exports.admin_listUsers = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return listUsersImpl();
});

exports.admin_deleteUser = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return deleteUserImpl(data);
});

exports.admin_upsertUserProfile = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return upsertUserProfileImpl(data);
});

exports.admin_saveEventChargingAffiliate = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return createEventChargingAffiliate({db, HttpsError: functions.https.HttpsError})(data, authState);
});

exports.accounting_getOverview = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return accountingFor(data, authState).accounting.getOverview({authState});
});

exports.accounting_createDraftInvoice = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await accountingFor(data, authState).accounting.createDraftInvoice(data, authState);
  } catch (error) {
    throw accountingHttpsError(error);
  }
});

exports.admin_createAuthUserAndProfile = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
  timeoutSeconds: 180,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return createAuthUserAndProfileImpl(data, authState);
});

exports.admin_createChargeDropsClient = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
  serviceAccount: CHARGEDROPS_ONBOARDING_SERVICE_ACCOUNT,
  timeoutSeconds: 180,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return createChargeDropsClientImpl(data, authState);
});

exports.admin_listChargeDropsPartnerNotifications = functions.https.onCall(
    async (data, context) => {
      await assertAdminFromContext(context);
      return listChargeDropsPartnerNotificationsImpl();
    },
);

exports.admin_retryChargeDropsPartnerNotification = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return chargeDropsPartnerNotifications.retry({
    notificationId: data?.notificationId,
    actorUid: authState.uid,
  });
});

exports.admin_updateChargeDropsOnboardingMilestone = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return updateChargeDropsOnboardingMilestoneImpl(data, authState);
});

exports.admin_searchChargeDropsPlaces = functions.runWith({
  secrets: [GOOGLE_MAPS_SECRET],
}).https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return searchChargeDropsPlacesImpl(data);
});

exports.admin_getChargeDropsPlace = functions.runWith({
  secrets: [GOOGLE_MAPS_SECRET],
}).https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return getChargeDropsPlaceImpl(data);
});

exports.admin_syncChargeDropsVenue = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
  serviceAccount: CHARGEDROPS_ONBOARDING_SERVICE_ACCOUNT,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return syncChargeDropsVenueImpl(data, authState);
});

exports.admin_createRegionalPartnerInvite = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, STRIPE_CONNECT_SECRET_KEY, CHARGEDROPS_AGREEMENT_OTP_SECRET],
  timeoutSeconds: 120,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    return await (data?.countryCode === "US" ? usPartnerOnboarding : regionalPartnerOnboarding).createInvite({authState, input: data});
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.admin_listRegionalPartnerInvites = functions.https.onCall(
    async (_data, context) => {
      const authState = await assertAdminFromContext(context);
      try {
        return await regionalPartnerOnboarding.listInvites({authState});
      } catch (error) {
        throw regionalPartnerOnboardingHttpsError(error);
      }
    },
);

exports.admin_activateRegionalPartner = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, STRIPE_CONNECT_SECRET_KEY],
  timeoutSeconds: 120,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    const service = await usPartnerOnboarding.isUsInvite({inviteId: data?.inviteId}) ? usPartnerOnboarding : regionalPartnerOnboarding;
    return await service.activate({
      authState,
      inviteId: data?.inviteId,
    });
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.partnerOnboarding_status = functions.runWith({secrets: [STRIPE_CONNECT_SECRET_KEY]}).https.onCall(async (data) => {
  try {
    const service = await usPartnerOnboarding.isUsInvite({token: data?.token}) ? usPartnerOnboarding : regionalPartnerOnboarding;
    return await service.getStatus({token: data?.token, refreshPayout: data?.refreshPayout === true});
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.partnerOnboarding_submitProfile = functions.runWith({
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data) => {
  try {
    const service = await usPartnerOnboarding.isUsInvite({token: data?.token}) ? usPartnerOnboarding : regionalPartnerOnboarding;
    return await service.submitProfile({
      token: data?.token,
      input: data,
    });
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.partnerOnboarding_usPayoutLink = functions.runWith({secrets: [STRIPE_CONNECT_SECRET_KEY], timeoutSeconds: 120}).https.onCall(async (data) => {
  try {
    return await usPartnerOnboarding.createPayoutLink({token: data?.token});
  } catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_reviewUsPartnerAgreement = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try { return await usPartnerOnboarding.reviewAgreement({authState, inviteId: data?.inviteId}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_countersignUsPartnerAgreement = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120, memory: "512MiB"}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try { return await usPartnerOnboarding.countersignAgreement({authState, inviteId: data?.inviteId, input: data, evidence: chargeDropsAgreementRequestEvidence(context?.rawRequest)}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_resendUsPartnerExecutedAgreement = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try { return await usPartnerOnboarding.resendExecutedAgreement({authState, inviteId: data?.inviteId}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_uploadUsPartnerExecutedAgreement = functions.runWith({timeoutSeconds: 120, memory: "512MiB"}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    return await usPartnerOnboarding.uploadExecutedAgreement({authState, input: data});
  } catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_resendUsPartnerInvite = functions.runWith({secrets: [GMAIL_APP_PASSWORD, STRIPE_CONNECT_SECRET_KEY], timeoutSeconds: 120}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try { return await usPartnerOnboarding.resendInvite({authState, inviteId: data?.inviteId}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.admin_resendUsPartnerAccessEmail = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try { return await usPartnerOnboarding.resendAccessEmail({authState, inviteId: data?.inviteId}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.partnerOnboarding_requestAccessEmail = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 60, maxInstances: 5}).https.onCall(async (data) => {
  try { return await usPartnerOnboarding.requestAccessEmail({username: data?.username, contactEmail: data?.contactEmail}); }
  catch (error) { throw regionalPartnerOnboardingHttpsError(error); }
});

exports.partnerOnboarding_requestAgreementCode = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, CHARGEDROPS_AGREEMENT_OTP_SECRET],
}).https.onCall(async (data) => {
  try {
    const service = await usPartnerOnboarding.isUsInvite({token: data?.token}) ? usPartnerOnboarding : regionalPartnerOnboarding;
    return await service.requestAgreementCode({
      token: data?.token,
    });
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.partnerOnboarding_signAgreement = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, CHARGEDROPS_AGREEMENT_OTP_SECRET],
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data, context) => {
  try {
    const service = await usPartnerOnboarding.isUsInvite({token: data?.token}) ? usPartnerOnboarding : regionalPartnerOnboarding;
    return await service.signAgreement({
      token: data?.token,
      input: data,
      evidence: chargeDropsAgreementRequestEvidence(context?.rawRequest),
    });
  } catch (error) {
    throw regionalPartnerOnboardingHttpsError(error);
  }
});

exports.admin_prepareChargeDropsAgreement = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    return await chargeDropsAgreements.prepareAgreement({
      authState,
      uid: data?.uid,
      input: data,
    });
  } catch (error) {
    throw chargeDropsAgreementHttpsError(error);
  }
});

exports.chargedrops_agreementStatus = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await chargeDropsAgreements.getStatus({
      authState,
      uid: data?.uid,
    });
  } catch (error) {
    throw chargeDropsAgreementHttpsError(error);
  }
});

exports.chargedrops_requestAgreementCode = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, CHARGEDROPS_AGREEMENT_OTP_SECRET],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await chargeDropsAgreements.requestCode({authState});
  } catch (error) {
    throw chargeDropsAgreementHttpsError(error);
  }
});

exports.chargedrops_signAgreement = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, CHARGEDROPS_AGREEMENT_OTP_SECRET],
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await chargeDropsAgreements.signAgreement({
      authState,
      input: data,
      evidence: chargeDropsAgreementRequestEvidence(context?.rawRequest),
    });
  } catch (error) {
    throw chargeDropsAgreementHttpsError(error);
  }
});

exports.admin_countersignChargeDropsAgreement = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    return await chargeDropsAgreements.countersignAgreement({
      authState,
      uid: data?.uid,
      input: data,
      evidence: chargeDropsAgreementRequestEvidence(context?.rawRequest),
    });
  } catch (error) {
    throw chargeDropsAgreementHttpsError(error);
  }
});

exports.chargedrops_stripeStatus = functions.runWith({
  secrets: [STRIPE_CONNECT_SECRET_KEY, GMAIL_APP_PASSWORD],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await chargeDropsStripeConnect.getStatus({
      authState,
      uid: data?.uid,
    });
  } catch (error) {
    throw chargeDropsStripeHttpsError(error);
  }
});

exports.chargedrops_stripeOnboardingLink = functions.runWith({
  secrets: [STRIPE_CONNECT_SECRET_KEY, GMAIL_APP_PASSWORD],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  try {
    return await chargeDropsStripeConnect.createOnboardingLink({
      authState,
      uid: data?.uid,
    });
  } catch (error) {
    throw chargeDropsStripeHttpsError(error);
  }
});

exports.chargedrops_stripeWebhook = functions.runWith({
  secrets: [
    STRIPE_CONNECT_SECRET_KEY,
    STRIPE_CONNECT_WEBHOOK_SECRET,
    GMAIL_APP_PASSWORD,
  ],
  timeoutSeconds: 120,
}).https.onRequest(async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("Method not allowed");
    return;
  }
  const signature = String(req.headers["stripe-signature"] || "").trim();
  const webhookSecret = String(
      STRIPE_CONNECT_WEBHOOK_SECRET.value() || "",
  ).trim();
  if (!signature || !webhookSecret.startsWith("whsec_")) {
    res.status(503).send("Webhook is not configured");
    return;
  }
  try {
    const {stripe} = getStripeConnectClient();
    const event = stripe.parseEventNotification(
        req.rawBody,
        signature,
        webhookSecret,
    );
    await chargeDropsStripeConnect.syncEventNotification(event);
    res.status(200).json({received: true});
  } catch (error) {
    console.error("ChargeDrops Stripe webhook rejected", {
      code: error?.code || error?.type || "invalid-signature-or-payload",
    });
    res.status(400).send("Invalid webhook");
  }
});

exports.admin_workspaceStatus = functions.https.onCall(async (data, context) => {
  return workspaceStatusImpl(await assertAdminFromContext(context));
});

exports.admin_workspaceCheckEmail = functions.https.onCall(async (data, context) => {
  return workspaceCheckEmailImpl(data, await assertAdminFromContext(context));
});

exports.admin_retryWorkspaceMailbox = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 180}).https.onCall(async (data, context) => {
  return retryWorkspaceMailboxImpl(data, await assertAdminFromContext(context));
});

exports.admin_resendWorkspaceNotification = functions.runWith({secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120}).https.onCall(async (data, context) => {
  return resendWorkspaceNotificationImpl(data, await assertAdminFromContext(context));
});

exports.admin_setUserPassword = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return setUserPasswordImpl(data);
});

exports.admin_sendLoginInvite = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return sendLoginInviteImpl(data, authState);
});

exports.support_publicIntake = functions.runWith({
  secrets: [CONTACT_FORM_WEBHOOK_TOKEN],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportWebhook(req, res, {
  secret: CONTACT_FORM_WEBHOOK_TOKEN,
  action: (data) => supportTickets.createPublicTicket(data),
}));

const iaapaIdentityVerifier = new (require("google-auth-library").OAuth2Client)();
const iaapaIdentityAudience =
  "https://us-central1-node-red-alerts.cloudfunctions.net/support_iaapaIntake";

exports.support_iaapaIntake = onRequest({
  region: "us-central1",
  invoker: ["176963151151-compute@developer.gserviceaccount.com"],
  timeoutSeconds: 20,
}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    res.status(405).json({ok: false, error: "method-not-allowed"});
    return;
  }
  try {
    const ticket = await iaapaIdentityVerifier.verifyIdToken({
      idToken: req.get("X-Chargerent-Instance-Identity") || "",
      audience: iaapaIdentityAudience,
    });
    const instance = ticket.getPayload()?.google?.compute_engine;
    if (instance?.project_id !== "node-red-alerts" ||
        instance?.instance_name !== "charge-rent" ||
        String(instance?.instance_id) !== "5268836388818979503") {
      res.status(403).json({ok: false, error: "unrecognized-website-instance"});
      return;
    }
  } catch {
    res.status(403).json({ok: false, error: "unauthorized"});
    return;
  }

  const data = getRequestData(req);
  if (data?.lead?.requestType !== "iaapa" ||
      typeof data?.quoteId !== "string" ||
      !/^IAAPA-[a-f0-9-]{36}$/.test(data.quoteId)) {
    res.status(400).json({ok: false, error: "invalid-request"});
    return;
  }
  try {
    res.status(200).json(await supportTickets.createPublicTicket(data));
  } catch {
    console.error("IAAPA website intake could not save a lead");
    res.status(500).json({ok: false, error: "could-not-save-lead"});
  }
});

exports.support_chatApi = onRequest({timeoutSeconds: 300, maxInstances: 10, secrets: [RENTAL_RECEIPT_SIGNING_KEY],
  cors: ["https://chargerentstations.com"], invoker: "public"}, createPublicChatHandler(supportChat));

exports.support_matchReferenceCases = onDocumentWritten({document: "rentals/{rentalId}",
  region: "us-central1", maxInstances: 5}, async (event) => {
  const rental = event.data?.after?.data();
  if (!rental) return;
  if (rental.supportClose?.operationId) await supportRentalClose.synchronize(event.params.rentalId);
  if (!rental.customerReference) return;
  await matchWaitingReferenceCases({db, admin, rentalId: event.params.rentalId, rental});
});

exports.support_mobileCloseRental = onRequest({timeoutSeconds: 180, maxInstances: 5,
  secrets: [SUPPORT_CPS_LIVE_API_KEY, SUPPORT_CPS_TEST_API_KEY], invoker: "public"}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ok: false, message: "POST is required."});
  try {
    const data = getRequestData(req), authState = await getAuthorizedProfileFromRequest(req, data);
    const member = await assertSupportMobileStaff(authState), scope = supportScopeForStaff(authState, member);
    if (!["preview", "start", "status"].includes(data.action)) return res.status(400).json({ok: false, message: "Choose a close operation."});
    await supportTelephony.assertCaseAccess(data.ticketId, scope);
    return res.json(await supportRentalClose[data.action](data, authState));
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : error.code === "permission-denied" ? 403 : error.code === "unauthenticated" ? 401 : 503;
    return res.status(status).json({ok: false, message: error.status ? error.message : status === 403 ? "Permission denied." :
      status === 401 ? "Sign in to close a transaction." : "The close service is unavailable. Check the original request before retrying."});
  }
});
exports.support_processRentalClose = onDocumentCreated({document: "supportRentalCloseRequests/{closeId}",
  region: "us-central1", retry: true, timeoutSeconds: 180, maxInstances: 5,
  secrets: [SUPPORT_CPS_LIVE_API_KEY, SUPPORT_CPS_TEST_API_KEY]}, async (event) => {
  if (event.data?.data()?.channel !== "cps") return;
  await supportRentalClose.processCps(event.params.closeId);
  const operation = (await db.collection("supportRentalCloseRequests").doc(event.params.closeId).get()).data();
  if (operation?.state === "queued") throw new Error("The original-session close is pending confirmation; retry this event.");
});

exports.support_mobileChatEvents = onRequest({timeoutSeconds: 300, maxInstances: 10,
  cors: ["https://chargerentstations.com"], invoker: "public"}, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ok: false, message: "GET is required."});
  try {
    const authState = await getAuthorizedProfileFromRequest(req, {});
    const member = await assertSupportMobileStaff(authState);
    const scope = supportScopeForStaff(authState, member);
    return eventStream(req, res, (publish, fail) => supportChat.watchInbox(scope, publish, fail));
  } catch (error) {
    if (res.headersSent) return res.end();
    return res.status(supportMobileErrorStatus(error)).json({ok: false, message: "Sign in to Chargerent support."});
  }
});

exports.support_publicMessageEvent = functions.runWith({
  secrets: [SUPPORT_COMMUNICATIONS_WEBHOOK_TOKEN],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportWebhook(req, res, {
  secret: SUPPORT_COMMUNICATIONS_WEBHOOK_TOKEN,
  action: (data) => supportTickets.importMessage(data),
}));

exports.support_chatbotEvent = functions.runWith({
  secrets: [CHATBOT_SUPPORT_WEBHOOK_TOKEN],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportWebhook(req, res, {
  secret: CHATBOT_SUPPORT_WEBHOOK_TOKEN,
  action: (data) => supportTickets.importChatbotEvent(data),
}));

exports.support_disneyAvailability = onRequest({region: "us-central1", timeoutSeconds: 15,
  maxInstances: 3, memory: "256MiB", invoker: "public"},
require("./disneyAvailability").createDisneyAvailabilityHandler({db}));

exports.support_twilioSms = functions.runWith({
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleTwilioWebhook(
    req,
    res,
    supportTwilioSmsAction,
    TWILIO_SMS_WEBHOOK_URL,
));

exports.support_twilioVoice = functions.runWith({
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleTwilioWebhook(
    req,
    res,
    supportTwilioVoiceAction,
    TWILIO_VOICE_WEBHOOK_URL,
));

exports.support_voicePromptMedia = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(handleSupportVoicePromptMedia);

exports.support_mobileVoiceToken = functions.runWith({
  secrets: [
    TWILIO_ACCOUNT_SID,
    TWILIO_API_KEY_SID,
    TWILIO_API_KEY_SECRET,
    TWILIO_TWIML_APP_SID,
    TWILIO_PUSH_CREDENTIAL_SID,
  ],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (_data, authState) => createSupportVoiceAccessToken(authState),
));

exports.support_mobileAvailability = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => supportTelephony.setVoiceAvailability(data?.available === true, authState),
));

exports.support_mobileCallLog = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => listSupportMobileCallLog(data, authState),
));

exports.support_mobileCases = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => listSupportMobileCases(data, authState),
));

exports.support_mobileCallCase = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => updateSupportMobileCallCase(data, authState),
));

exports.support_mobileResolveCase = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => resolveSupportMobileCase(data, authState),
));

exports.support_mobileRentalSearch = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => searchSupportMobileRentals(data, authState),
));

exports.support_mobileMatchRental = functions.runWith({
  secrets: [TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => matchSupportMobileRental(data, authState),
));

exports.support_mobileTextConversations = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => listSupportMobileTextConversations(data, authState),
));

exports.support_mobileTextThread = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => listSupportMobileTextMessages(data, authState),
));

exports.support_mobileMessageCapabilities = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => supportMobileMessageCapabilities(data, authState),
));

exports.support_mobileSendSms = functions.runWith({
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 120,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => sendSupportMobileText(data, authState),
));

exports.support_mobileRegisterNotificationToken = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => registerSupportMobileNotificationToken(data, authState),
));

exports.support_mobileAcknowledgeNotification = functions.runWith({
  timeoutSeconds: 30,
}).https.onRequest(async (req, res) => handleSupportMobileRequest(
    req,
    res,
    (data, authState) => acknowledgeSupportMobileNotification(data, authState),
));

exports.support_updateTicket = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTickets.updateTicket(data, authState));
});

exports.support_addNote = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTickets.addNote(data, authState));
});

exports.support_saveDraft = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTickets.saveDraft(data, authState));
});

exports.support_sendReply = functions.runWith({timeoutSeconds: 120}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTickets.sendReply(data, authState));
});

exports.support_sendSmsReply = functions.runWith({
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SUPPORT_NUMBER],
  timeoutSeconds: 120,
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTelephony.sendSmsReply(data, authState, {
    fromNumber: twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    statusCallbackUrl: ({ticketId, messageDocId}) => fixedTwilioCallbackUrl(
        TWILIO_SMS_WEBHOOK_URL,
        "status",
        {ticketId, messageDocId},
    ),
  }));
});

exports.support_upsertTelephonyStaff = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTelephony.upsertRoutingStaff(data, authState));
});

exports.support_setVoiceRoutingMode = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => supportTelephony.setVoiceRoutingMode(data?.routingMode, authState));
});

exports.support_uploadVoicePrompt = functions.runWith({
  timeoutSeconds: 120,
  memory: "512MiB",
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return runSupportAdminAction(() => uploadSupportVoicePrompt(data, authState));
});

exports.support_gmailInboxChanged = onMessagePublished({
  topic: SUPPORT_GMAIL_TOPIC,
  region: "us-central1",
  timeoutSeconds: 540,
  retry: true,
}, async (event) => handleGmailInboxNotification(gmailNotificationPayload(event)));

exports.support_gmailWatchRenewal = onSchedule({
  schedule: "every day 00:15",
  timeZone: "UTC",
  region: "us-central1",
  timeoutSeconds: 540,
  retryCount: 3,
}, async () => runGmailInboxOperation("renewWatch"));

exports.support_gmailInboxReconcile = onSchedule({
  schedule: "every 15 minutes",
  timeZone: "UTC",
  region: "us-central1",
  timeoutSeconds: 540,
  retryCount: 3,
}, async () => runGmailInboxOperation("syncMailbox"));

exports.support_purgeExpiredCallContent = onSchedule({
  schedule: "15 * * * *",
  timeZone: "UTC",
  region: "us-central1",
  timeoutSeconds: 540,
  retryCount: 3,
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN],
}, async () => {
  const result = await supportTelephony.purgeExpiredCallContent({
    deleteRecording: deleteTwilioRecordingForRetention,
  });
  console.log("Support call content retention completed", result);
});

exports.support_notifyNewCase = onDocumentWritten(
    "supportTickets/{ticketId}",
    async (event) => {
      await supportNotifications.synchronizeCase(event.params.ticketId);
    },
);

exports.support_processAttentionReminders = onSchedule({schedule: "every 1 minutes",
  timeZone: "UTC", region: "us-central1", timeoutSeconds: 120, maxInstances: 1,
}, async () => {
  console.log("Support attention reminders", await supportNotifications.processReminders());
});

exports.support_notifySalesSms = onDocumentCreated({
  document: "supportTickets/{ticketId}",
  region: "us-central1",
  secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SUPPORT_NUMBER, SUPPORT_SALES_SMS_RECIPIENTS],
  retry: true,
}, async (event) => {
  if (!event.data) return;
  await notifySalesBySms({
    snapshot: event.data,
    sender: () => twilioSecretValue(TWILIO_SUPPORT_NUMBER),
    recipients: () => twilioSecretValue(SUPPORT_SALES_SMS_RECIPIENTS),
    sendMessage: (message) => getTwilioClient().messages.create(message),
    timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
    logger: console,
  });
});

exports.support_notifyTicketEmail = onDocumentCreated({
  document: "supportTickets/{ticketId}",
  region: "us-central1",
  secrets: [SUPPORT_TICKET_EMAIL_RECIPIENTS],
  retry: true,
}, async (event) => {
  if (!event.data) return;
  await notifyNewTicketByEmail({
    snapshot: event.data,
    recipients: () => SUPPORT_TICKET_EMAIL_RECIPIENTS.value(),
    sendMessage: (message) => gmailApiSender.sendMessage(message),
    timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
    logger: console,
  });
});

exports.support_syncGmailInbox = functions.runWith({timeoutSeconds: 540}).https.onCall(async (_data, context) => {
  await assertAdminFromContext(context);
  return runSupportAdminAction(() => runGmailInboxOperation("syncMailbox"));
});

exports.support_renewGmailWatch = functions.runWith({timeoutSeconds: 540}).https.onCall(async (_data, context) => {
  await assertAdminFromContext(context);
  return runSupportAdminAction(() => runGmailInboxOperation("renewWatch"));
});

// SMS verification grants only the device-bound setup operations in this service.
// No Firebase admin token or Twilio credential is returned to the kiosk.
exports.kioskSetup_action = handleHttpFunction(async (data, req) => {
  const service = getTwilioClient().verify.v2.services(kioskSetupDirectory.verifyServiceSid);
  return createInstallerEnrollment({
    db, admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
    getStripeClient: getStripeTerminalClient,
    createStationBase: createBoundKioskDocument,
    issueControllerSettings: require('./canadaControllerEnrollment.cjs'),
    verify: {
      send: to => service.verifications.create({to, channel: "sms"}),
      check: (verificationSid, code) => service.verificationChecks.create({verificationSid, code}),
    },
  })(data, req);
}, {secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, PHONE_CONTROL_SIGNING_PRIVATE_KEY,
  STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY]});

exports.kioskSetup_pruneExpired = onSchedule({schedule: "every 60 minutes", timeZone: "UTC", region: "us-central1"},
    async () => { await pruneInstallerSetup({db}); });

exports.kioskProfileEnrollment_manage = functions.runWith({secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY]})
    .https.onCall(async (data, context) => {
      const actor = await assertAdminFromContext(context);
      const {createProfileEnrollment} = require('./kioskProfileEnrollment');
      return createProfileEnrollment({
        db, admin, privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
        async verifyCampaign(id) {
          const authorization = context.rawRequest.get('Authorization');
          const response = await fetch('https://chargerentstations.com/media-kiosk/api/campaigns/' + id, {
            headers: {'x-media-authorization': authorization || ''}, signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) throw new functions.https.HttpsError('failed-precondition', 'The published campaign could not be verified.');
          return (await response.json()).campaign;
        },
      }).manage(data, actor);
    });

exports.phoneControl_createEnrollment = functions.runWith({
  secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return createPhoneEnrollment(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  });
});

exports.phoneControl_httpCreateEnrollment = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return createPhoneEnrollment(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  });
}, {secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY]});

exports.phoneControl_assignDevice = functions.runWith({
  secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY, STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY,
    STRIPE_US_LIVE_SECRET_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return assignPhoneDevice(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
    getStripeClient: getStripeTerminalClient,
    stripeMode: "test",
    packageName: "com.chargerent.kiosk.test.debug",
  });
});

exports.phoneControl_httpAssignDevice = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return assignPhoneDevice(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
    getStripeClient: getStripeTerminalClient,
    stripeMode: "test",
    packageName: "com.chargerent.kiosk.test.debug",
  });
}, {secrets: [
  PHONE_CONTROL_SIGNING_PRIVATE_KEY,
  STRIPE_TEST_SECRET_KEY,
  STRIPE_FR_LIVE_SECRET_KEY,
  STRIPE_US_LIVE_SECRET_KEY,
]});

exports.phoneControl_unassignDevice = functions.https.onCall(async (data, context) =>
  unassignPhone(data, await assertAdminFromContext(context), {db, admin}));

exports.phoneControl_httpUnassignDevice = handleHttpFunction(async (data, req) =>
  unassignPhone(data, await assertAdmin(req, data), {db, admin}));

exports.phoneControl_deleteDevice = functions.https.onCall(async (data, context) =>
  deletePhone(data, await assertAdminFromContext(context), {db, admin}));

exports.phoneControl_httpDeleteDevice = handleHttpFunction(async (data, req) =>
  deletePhone(data, await assertAdmin(req, data), {db, admin}));

exports.phoneControl_listDevices = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return listPhoneDevices(data, authState, {db});
});

exports.phoneControl_httpListDevices = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return listPhoneDevices(data, authState, {db});
});

exports.phoneControl_setManualPhoneNumber = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return setPhoneManualPhoneNumber(data, authState, {db, admin});
});

exports.phoneControl_httpSetManualPhoneNumber = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return setPhoneManualPhoneNumber(data, authState, {db, admin});
});

exports.phoneControl_listCommands = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return listPhoneCommands(data, authState, {db});
});

exports.phoneControl_httpListCommands = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return listPhoneCommands(data, authState, {db});
});

exports.phoneControl_getScreen = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return getPhoneScreen(data, authState, {db});
});

exports.phoneControl_httpGetScreen = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return getPhoneScreen(data, authState, {db});
});

exports.phoneControl_getIceServers = functions.runWith({
  secrets: [TURN_SHARED_SECRET],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return getPhoneIceServers(data, authState, {
    db,
    sharedSecret: TURN_SHARED_SECRET.value(),
  });
});

exports.phoneControl_httpGetIceServers = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return getPhoneIceServers(data, authState, {
    db,
    sharedSecret: TURN_SHARED_SECRET.value(),
  });
}, {secrets: [TURN_SHARED_SECRET]});

exports.phoneControl_sendCommand = functions.runWith({
  secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return sendPhoneCommand(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  });
});

exports.phoneControl_httpSendCommand = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return sendPhoneCommand(data, authState, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  });
}, {secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY]});

exports.phoneControl_deviceEnroll = handleHttpFunction(async (data) => (
  enrollPhoneDevice(data, {
    db,
    admin,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  })
), {secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY]});

exports.phoneControl_deviceHeartbeat = handleHttpFunction(async (data, req) => (
  recordPhoneHeartbeat(data, req, {db, admin})
));

exports.phoneControl_deviceAssign = handleHttpFunction(async (data, req) => (
  assignPhoneDeviceFromAgent(data, req, {db, admin})
));

exports.phoneControl_deviceAvailableKiosks = handleHttpFunction(async (data, req) => (
  listPhoneAvailableKiosks(data, req, {db})
));

exports.phoneControl_devicePoll = handleHttpFunction(async (data, req) => (
  pollPhoneDeviceCommand(data, req, {db, admin})
));

exports.phoneControl_deviceResult = handleHttpFunction(async (data, req) => (
  recordPhoneCommandResult(data, req, {db, admin})
));

exports.phoneControl_deviceScreen = handleHttpFunction(async (data, req) => (
  recordPhoneScreenUpdate(data, req, {db, admin})
));

exports.phoneControl_expirePendingAssignments = onSchedule({
  schedule: "every 1 minutes",
  timeZone: "UTC",
  region: "us-central1",
}, async () => {
  const result = await expirePendingPhoneAssignments({db, admin});
  if (result.expired) console.log("Expired pending phone assignments", result);
});

exports.payouts_generateMonthlyReports = functions.runWith(PAYOUT_GENERATOR_RUNTIME).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return generatePayoutReportsImpl(data, authState);
});

exports.payouts_listReports = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return listPayoutReportsImpl(data);
});

exports.payouts_approveAndSend = functions.runWith({
  secrets: [GMAIL_APP_PASSWORD, STRIPE_CONNECT_SECRET_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return approvePayoutReportImpl(data, authState);
});

exports.payouts_markPaid = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return markPayoutPaidImpl(data, authState);
});

exports.payouts_scheduledMonthlyReports = onSchedule({
  schedule: "0 9 10 * *",
  timeZone: PAYOUT_TIMEZONE,
  ...PAYOUT_GENERATOR_RUNTIME,
}, async () => {
  await generatePayoutReportsImpl({}, {uid: "scheduler", profile: {username: "scheduler"}});
});

exports.rentals_updateDashboardStats = onDocumentWritten(
    "rentals/{rentalId}",
    async (event) => {
      const eventDocumentId = crypto.createHash("sha256").update(event.id).digest("hex");
      const eventRef = db.collection("rentalDashboardEvents").doc(eventDocumentId);
      const metaRef = db.collection("rentalDashboardMeta").doc("current");
      const previousProjection = event.data.before.exists ?
        buildRentalProjection(event.data.before.data()) :
        null;
      const desiredProjection = event.data.after.exists ?
        buildRentalProjection(event.data.after.data()) :
        null;
      const sourceChangeTime = event.data.after.exists ?
        event.data.after.updateTime :
        admin.firestore.Timestamp.fromDate(new Date(event.time));

      await db.runTransaction(async (transaction) => {
        const [metaSnapshot, eventSnapshot] = await Promise.all([
          transaction.get(metaRef),
          transaction.get(eventRef),
        ]);
        const meta = metaSnapshot.exists ? metaSnapshot.data() : {};
        const storedEvent = eventSnapshot.exists ? eventSnapshot.data() : null;
        const eventIsPending = storedEvent?.applyState === "pending";
        const generationReady = isRentalDashboardGenerationReady(meta);
        if (eventSnapshot.exists && (!eventIsPending || !generationReady)) return;

        const eventPreviousProjection = storedEvent ?
          storedEvent.previousProjection :
          previousProjection;
        const eventDesiredProjection = storedEvent ?
          storedEvent.desiredProjection :
          desiredProjection;
        const eventSourceChangeTime = storedEvent?.sourceChangeTime || sourceChangeTime;
        const sourceReadTime = meta.sourceReadTime;
        const shouldApplyToSummary = generationReady && (
          !sourceReadTime ||
          !eventSourceChangeTime ||
          eventSourceChangeTime.toMillis() > sourceReadTime.toMillis()
        );

        const stationIds = Array.from(new Set([
          eventPreviousProjection?.stationid,
          eventDesiredProjection?.stationid,
        ].filter(Boolean)));
        const summaryRefs = stationIds.map((stationId) => (
          db.collection("rentalDashboardStats").doc(stationId)
        ));
        const summarySnapshots = shouldApplyToSummary ?
          await Promise.all(
              summaryRefs.map((summaryRef) => transaction.get(summaryRef)),
          ) :
          [];
        const summariesByStationId = new Map(
            summarySnapshots.map((snapshot, index) => [
              stationIds[index],
              snapshot.exists ? snapshot.data() : null,
            ]),
        );

        if (
          shouldApplyToSummary &&
          eventPreviousProjection &&
          !projectionsEqual(eventPreviousProjection, eventDesiredProjection)
        ) {
          summariesByStationId.set(
              eventPreviousProjection.stationid,
              applyRentalProjection(
                  summariesByStationId.get(eventPreviousProjection.stationid),
                  eventPreviousProjection,
                  -1,
              ),
          );
        }

        if (
          shouldApplyToSummary &&
          eventDesiredProjection &&
          !projectionsEqual(eventPreviousProjection, eventDesiredProjection)
        ) {
          summariesByStationId.set(
              eventDesiredProjection.stationid,
              applyRentalProjection(
                  summariesByStationId.get(eventDesiredProjection.stationid),
                  eventDesiredProjection,
                  1,
              ),
          );
        }

        summariesByStationId.forEach((summary, stationId) => {
          transaction.set(
              db.collection("rentalDashboardStats").doc(stationId),
              {
                ...summary,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
              },
          );
        });

        transaction.set(eventRef, eventSnapshot.exists ? {
          applyState: "applied",
          appliedAt: admin.firestore.FieldValue.serverTimestamp(),
        } : {
          eventId: event.id,
          rentalId: event.params.rentalId,
          generation: meta.generation || null,
          previousProjection,
          desiredProjection,
          sourceChangeTime,
          summarySchemaVersion: DASHBOARD_STATS_SCHEMA_VERSION,
          applyState: generationReady ? "applied" : "pending",
          processedAt: admin.firestore.FieldValue.serverTimestamp(),
          expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + (90 * 24 * 60 * 60 * 1000)),
        }, {merge: eventSnapshot.exists});
      });
    },
);

exports.rentals_recordOperationalEvents = onDocumentWritten(
    "rentals/{rentalId}",
    async (event) => {
      await handleRentalWrite({
        before: event.data.before.exists ? event.data.before.data() : null,
        after: event.data.after.exists ? event.data.after.data() : null,
        rentalId: event.params.rentalId,
        sourceEventId: event.id,
        admin,
        db,
      });
    },
);

exports.kiosks_recordOperationalEvents = onDocumentWritten(
    "kiosks/{provisionId}",
    async (event) => {
      await handleKioskWrite({
        before: event.data.before.exists ? event.data.before.data() : null,
        after: event.data.after.exists ? event.data.after.data() : null,
        provisionId: event.params.provisionId,
        sourceUpdateTime: event.data.after.exists ? event.data.after.updateTime : null,
        admin,
        db,
      });
    },
);

// Previously injected only into per-function deployment bundles.
const commissionAccounting = require('./partnerCommissionAccounting').createPartnerCommissionAccounting({
  db, admin, HttpsError: functions.https.HttpsError,
});
exports.users_syncPartnerCommissions = onDocumentWritten('users/{uid}', event =>
  commissionAccounting.synchronizeUser(event.data.before.exists ? event.data.before.data() : null,
      event.data.after.exists ? event.data.after.data() : null));
exports.rentals_capturePartnerCommission = onDocumentWritten('rentals/{rentalId}', event =>
  commissionAccounting.captureRental(event.params.rentalId));
exports.partnerCommission_summary = functions.runWith({timeoutSeconds: 120, memory: '512MiB'})
    .https.onCall(async (data, context) =>
      commissionAccounting.summary(data, await getAuthorizedProfileFromContext(context)));

exports.kiosks_syncAccessScope = onDocumentWritten(
    "kiosks/{provisionId}",
    async (event) => {
      const result = await syncKioskAccessFromWrite({
        before: event.data.before.exists ? event.data.before.data() : null,
        after: event.data.after.exists ? event.data.after.data() : null,
        kioskDocId: event.params.provisionId,
        db,
        serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
      });
      if (result.changed) {
        console.log("Synchronized kiosk access scope", {stationId: result.stationId});
      }
    },
);

exports.kiosks_seedApolloClientProfile = onDocumentWritten(
    "kiosks/{provisionId}",
    async (event) => {
      const {seedApolloClientProfileOnProvision} = await import("./apolloProfileProvisioning.mjs");
      const result = await seedApolloClientProfileOnProvision({
        before: event.data.before.exists ? event.data.before.data() : null,
        after: event.data.after.exists ? event.data.after.data() : null,
        db,
        serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
      });
      if (result.created || result.updated) {
        console.log("Seeded YYZ Apollo client profile", {
          clientId: result.clientId,
          profileId: result.profileId,
          created: result.created,
          updated: result.updated,
        });
      }
    },
);

exports.kiosks_operationalWatchdog = onSchedule({
  schedule: "every 2 minutes",
  timeZone: "UTC",
  memory: "512MiB",
  timeoutSeconds: 540,
}, async () => {
  await runKioskOperationalWatchdog({admin, db});
});

exports.kiosks_pruneOperationalHistory = onSchedule({
  schedule: "15 3 * * *",
  timeZone: "UTC",
  memory: "256MiB",
  timeoutSeconds: 540,
}, async () => {
  await pruneOperationalHistory({admin, db});
});

exports.uiProfile_list = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  if (!hasUiProfileFeature(authState) && !hasStationEditFeature(authState)) throw new functions.https.HttpsError('permission-denied', 'Client workspace access is not enabled.');
  return uiProfileListImpl(authState, data);
});

exports.uiProfile_createClient = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return uiProfileCreateClientImpl(data, authState);
});

exports.uiProfile_upsert = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageUiProfilesFromContext(context);
  return uiProfileUpsertImpl(data, authState);
});

exports.uiProfile_delete = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageUiProfilesFromContext(context);
  return uiProfileDeleteImpl(data, authState);
});

exports.uiProfile_apply = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageUiProfilesFromContext(context);
  return uiProfileApplyImpl(data, authState);
});

function setStationBrandImpl(data, authState) {
  return setStationBrand(data, authState, {
    db, admin, HttpsError: functions.https.HttpsError,
    canManageStation: (auth, kiosk) => canManageUiProfileForKiosk(auth, kiosk)
      && canManageUiProfileClient(auth, kiosk.info?.client || kiosk.info?.clientId),
  });
}

exports.uiProfile_setStationBrand = functions.https.onCall(async (data, context) => {
  return setStationBrandImpl(data, await assertCanManageUiProfilesFromContext(context));
});

exports.uiProfile_httpSetStationBrand = handleHttpFunction(async (data, req) => {
  return setStationBrandImpl(data, await assertCanManageUiProfiles(req, data));
});

exports.uiProfile_httpList = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  if (!hasUiProfileFeature(authState) && !hasStationEditFeature(authState)) throw new functions.https.HttpsError('permission-denied', 'Client workspace access is not enabled.');
  return uiProfileListImpl(authState, data);
});

exports.uiProfile_httpUpsert = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageUiProfiles(req, data);
  return uiProfileUpsertImpl(data, authState);
});

exports.uiProfile_httpDelete = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageUiProfiles(req, data);
  return uiProfileDeleteImpl(data, authState);
});

exports.uiProfile_httpApply = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageUiProfiles(req, data);
  return uiProfileApplyImpl(data, authState);
});

function isApolloProfileAdmin(authState) {
  return authState?.isAdmin === true || normalizeUsername(authState?.profile?.username) === "chargerent";
}

function apolloProfileTestCallbackUrl() {
  const configured = String(process.env.APOLLO_PROFILE_TEST_CALLBACK_URL || "").trim();
  if (configured) return configured;
  const projectId = String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "node-red-alerts").trim();
  return `https://us-central1-${projectId}.cloudfunctions.net/apolloProfile_testCallback`;
}

async function startApolloProfileTestImpl(data, authState) {
  const {startApolloProfileTest} = await import("./apolloProfileTest.mjs");
  return startApolloProfileTest(data, authState, {
    HttpsError: functions.https.HttpsError,
    apiKey: PAYTER_CPS_API_KEY.value(),
    callbackUrl: apolloProfileTestCallbackUrl(),
    db,
    isApolloAdmin: isApolloProfileAdmin,
    loadScreenHelpers: () => import("./apolloScreens.mjs"),
  });
}

async function readApolloProfileTestImpl(data, authState) {
  const {readApolloProfileTest} = await import("./apolloProfileTest.mjs");
  return readApolloProfileTest(data, authState, {
    HttpsError: functions.https.HttpsError,
    db,
    isApolloAdmin: isApolloProfileAdmin,
  });
}

exports.apolloProfile_testStart = functions.runWith({
  secrets: [PAYTER_CPS_API_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertCanManageUiProfilesFromContext(context);
  return startApolloProfileTestImpl(data, authState);
});

exports.apolloProfile_testStatus = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageUiProfilesFromContext(context);
  return readApolloProfileTestImpl(data, authState);
});

exports.apolloProfile_httpTestStart = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageUiProfiles(req, data);
  return startApolloProfileTestImpl(data, authState);
}, {secrets: [PAYTER_CPS_API_KEY]});

exports.apolloProfile_httpTestStatus = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageUiProfiles(req, data);
  return readApolloProfileTestImpl(data, authState);
});

exports.apolloProfile_testCallback = functions.runWith({
  secrets: [PAYTER_CPS_API_KEY],
}).https.onRequest(async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({error: {status: "method-not-allowed", message: "Method not allowed"}});
    return;
  }
  try {
    const {handleApolloProfileTestCallback} = await import("./apolloProfileTest.mjs");
    const result = await handleApolloProfileTestCallback(req.query, req.body, {
      HttpsError: functions.https.HttpsError,
      apiKey: PAYTER_CPS_API_KEY.value(),
      callbackUrl: apolloProfileTestCallbackUrl(),
      db,
      loadScreenHelpers: () => import("./apolloScreens.mjs"),
    });
    res.status(200).json(result);
  } catch (error) {
    sendFunctionError(res, error);
  }
});

exports.media_listAssets = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaListAssetsImpl(authState, data);
});

exports.media_httpListAssets = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaListAssetsImpl(authState, data);
});

exports.media_v1Assignment = functions.https.onRequest(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }
  if (req.method !== "GET") {
    res.status(405).json({code: 405, type: 0, data: [], msg: "Method not allowed", time: Date.now()});
    return;
  }

  try {
    const result = await mediaV1AssignmentImpl(req.query?.stationid);
    res.status([200, 400, 503].includes(result.code) ? result.code : 200).json(result);
  } catch (error) {
    console.error("media_v1Assignment failed", error);
    res.status(500).json({code: 500, type: 0, data: [], msg: "Unable to load media", time: Date.now()});
  }
});

exports.media_createUploadUrl = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaCreateUploadUrlImpl(data, authState, context?.rawRequest || null);
});

exports.media_httpCreateUploadUrl = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaCreateUploadUrlImpl(data, authState, req);
});

exports.media_finalizeUpload = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaFinalizeUploadImpl(data, authState);
});

exports.media_httpFinalizeUpload = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaFinalizeUploadImpl(data, authState);
});

exports.firmware_createUploadUrl = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageFirmwareFromContext(context);
  return firmwareCreateUploadUrlImpl(data, authState, context?.rawRequest || null);
});

exports.firmware_httpCreateUploadUrl = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageFirmware(req, data);
  return firmwareCreateUploadUrlImpl(data, authState, req);
});

exports.firmware_finalizeUpload = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageFirmwareFromContext(context);
  return firmwareFinalizeUploadImpl(data, authState);
});

exports.firmware_httpFinalizeUpload = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageFirmware(req, data);
  return firmwareFinalizeUploadImpl(data, authState);
});

exports.firmware_httpResolveRelease = handleHttpFunction(async (data) => (
  firmwareResolveReleaseImpl(data)
));

exports.firmware_createUpdateSession = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageFirmwareFromContext(context);
  return firmwareCreateUpdateSessionImpl(data, authState);
});

exports.firmware_httpCreateUpdateSession = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageFirmware(req, data);
  return firmwareCreateUpdateSessionImpl(data, authState);
});

exports.media_archiveAsset = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaArchiveAssetImpl(data, authState);
});

exports.media_httpArchiveAsset = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaArchiveAssetImpl(data, authState);
});

exports.media_deleteAsset = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaDeleteAssetImpl(data, authState);
});

exports.media_httpDeleteAsset = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaDeleteAssetImpl(data, authState);
});

exports.media_assignPlaylist = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageMediaFromContext(context);
  return mediaAssignPlaylistImpl(data, authState);
});

exports.media_httpAssignPlaylist = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageMedia(req, data);
  return mediaAssignPlaylistImpl(data, authState);
});

exports.aiBooths_listEvents = functions.https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsListEventsImpl(data);
});

exports.aiBooths_httpListEvents = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsListEventsImpl(data);
});

exports.aiBooths_listInstalls = functions.https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsListInstallsImpl(data);
});

exports.aiBooths_httpListInstalls = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsListInstallsImpl(data);
});

exports.aiBooths_listSlashGolfTournaments = functions.runWith({
  secrets: [SLASH_GOLF_RAPIDAPI_KEY],
}).https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsListSlashGolfTournamentsImpl(data);
});

exports.aiBooths_httpListSlashGolfTournaments = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsListSlashGolfTournamentsImpl(data);
}, {
  secrets: [SLASH_GOLF_RAPIDAPI_KEY],
});

exports.aiBooths_listIntakeSubmissions = functions.https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsListIntakeSubmissionsImpl(data);
});

exports.aiBooths_httpListIntakeSubmissions = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsListIntakeSubmissionsImpl(data);
});

exports.aiBooths_updateIntakeSubmission = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsUpdateIntakeSubmissionImpl(data, authState);
});

exports.aiBooths_httpUpdateIntakeSubmission = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsUpdateIntakeSubmissionImpl(data, authState);
});

exports.aiBooths_deleteIntakeSubmission = functions.https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsDeleteIntakeSubmissionImpl(data);
});

exports.aiBooths_httpDeleteIntakeSubmission = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsDeleteIntakeSubmissionImpl(data);
});

exports.aiBooths_createIntakeFileReadUrl = functions.https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsCreateIntakeFileReadUrlImpl(data);
});

exports.aiBooths_httpCreateIntakeFileReadUrl = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsCreateIntakeFileReadUrlImpl(data);
});

exports.aiBooths_publishIntakeFile = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsPublishIntakeFileImpl(data, authState);
});

exports.aiBooths_httpPublishIntakeFile = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsPublishIntakeFileImpl(data, authState);
});

exports.aiBooths_unpublishIntakeFile = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsUnpublishIntakeFileImpl(data, authState);
});

exports.aiBooths_httpUnpublishIntakeFile = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsUnpublishIntakeFileImpl(data, authState);
});

exports.aiBooths_saveEvent = functions.runWith({
  secrets: [EVENT_INTAKE_SECRET],
}).https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsSaveEventImpl(data, authState);
});

exports.aiBooths_saveInstall = functions.runWith({
  secrets: [EVENT_INTAKE_SECRET],
}).https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsSaveInstallImpl(data, authState);
});

exports.aiBooths_httpSaveEvent = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsSaveEventImpl(data, authState);
}, {
  secrets: [EVENT_INTAKE_SECRET],
});

exports.aiBooths_httpSaveInstall = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsSaveInstallImpl(data, authState);
}, {
  secrets: [EVENT_INTAKE_SECRET],
});

exports.aiBooths_httpRegisterPendingKiosk = handleHttpFunction(async (data) => (
  aiBoothsRegisterPendingKioskImpl(data)
));

exports.aiBooths_httpDeletePendingKioskRegistration = handleHttpFunction(async (data) => (
  aiBoothsDeletePendingKioskRegistrationImpl(data)
));

exports.aiBooths_httpGetDeviceConfig = handleHttpFunction(async (data) => (
  aiBoothsGetDeviceConfigImpl(data)
));

exports.aiBooths_httpDeviceHeartbeat = handleHttpFunction(async (data) => (
  aiBoothsDeviceHeartbeatImpl(data)
));

exports.aiBooths_provisionPendingKiosk = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsProvisionPendingKioskImpl(data, authState);
});

exports.aiBooths_httpProvisionPendingKiosk = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsProvisionPendingKioskImpl(data, authState);
});

exports.aiBooths_listElevenLabsAgents = functions.runWith({
  secrets: [ELEVENLABS_API_KEY],
}).https.onCall(async (data, context) => {
  await assertCanManageAiBoothsFromContext(context);
  return aiBoothsListElevenLabsAgentsImpl(data);
});

exports.aiBooths_httpListElevenLabsAgents = handleHttpFunction(async (data, req) => {
  await assertCanManageAiBooths(req, data);
  return aiBoothsListElevenLabsAgentsImpl(data);
}, {
  secrets: [ELEVENLABS_API_KEY],
});

exports.aiBooths_publishAgent = functions.runWith({
  secrets: [ELEVENLABS_API_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsPublishAgentImpl(data, authState);
});

exports.aiBooths_publishInstall = functions.runWith({
  secrets: [ELEVENLABS_API_KEY],
}).https.onCall(async (data, context) => {
  const authState = await assertCanManageAiBoothsFromContext(context);
  return aiBoothsPublishInstallImpl(data, authState);
});

exports.aiBooths_httpPublishAgent = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsPublishAgentImpl(data, authState);
}, {
  secrets: [ELEVENLABS_API_KEY],
});

exports.aiBooths_httpPublishInstall = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageAiBooths(req, data);
  return aiBoothsPublishInstallImpl(data, authState);
}, {
  secrets: [ELEVENLABS_API_KEY],
});

exports.auth_trackAttempt = functions.https.onCall(async (data, context) => (
  trackLoginAttemptImpl(data, context?.rawRequest || null)
));

exports.auth_syncOwnClaims = functions.https.onCall(async (_data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return syncOwnClaimsImpl(authState);
});

exports.admin_unlockUser = functions.https.onCall(async (data, context) => {
  await assertAdminFromContext(context);
  return unlockUserImpl(data);
});

exports.admin_httpListUsers = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return listUsersImpl();
});

exports.admin_httpDeleteUser = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return deleteUserImpl(data);
});

exports.admin_httpUpsertUserProfile = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return upsertUserProfileImpl(data);
});

exports.admin_httpSaveEventChargingAffiliate = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return createEventChargingAffiliate({db, HttpsError: functions.https.HttpsError})(data, authState);
});

exports.accounting_httpGetOverview = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return accountingFor(data, authState).accounting.getOverview({authState});
});

exports.accounting_httpCreateDraftInvoice = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  try {
    return await accountingFor(data, authState).accounting.createDraftInvoice(data, authState);
  } catch (error) {
    throw accountingHttpsError(error);
  }
});

exports.accounting_httpWorkspace = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  try {
    return await accountingFor(data, authState).workspace.execute(data, authState);
  } catch (error) {
    throw accountingHttpsError(error);
  }
});

exports.accounting_httpRecurring = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  try { return await accountingFor(data, authState).recurring.execute(data, authState); }
  catch (error) { throw accountingHttpsError(error); }
}, {secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120, memory: "512MiB"});

exports.accounting_httpBankFeed = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  try { return await accountingFor(data, authState).bank.execute(data, authState); }
  catch (error) { throw accountingHttpsError(error); }
}, {secrets: [STRIPE_ACCOUNTING_BANK_SECRET_KEY], timeoutSeconds: 540, memory: "512MiB"}, {noStore: true});

exports.accounting_syncBankFeeds = onSchedule({
  schedule: "15 * * * *", timeZone: "America/Phoenix", region: "us-central1",
  timeoutSeconds: 540, memory: "512MiB", maxInstances: 1, concurrency: 1,
  retryCount: 0, secrets: [STRIPE_ACCOUNTING_BANK_SECRET_KEY],
}, async () => {
  for (const [companyId, services] of Object.entries(accountingCompanies)) {
    console.log("Accounting bank-feed check", companyId, await services.bank.runScheduled());
  }
});

exports.accounting_runRecurring = onSchedule({
  schedule: "0 * * * *", timeZone: "America/Phoenix", region: "us-central1",
  timeoutSeconds: 540, memory: "512MiB", maxInstances: 1, concurrency: 1,
  retryCount: 0, secrets: [GMAIL_APP_PASSWORD],
}, async () => {
  for (const [companyId, services] of Object.entries(accountingCompanies)) {
    console.log("Accounting recurring billing run", companyId, await services.recurring.runDue());
  }
});

exports.admin_httpCreateAuthUserAndProfile = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return createAuthUserAndProfileImpl(data, authState);
}, {secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 180});

exports.admin_httpWorkspaceStatus = handleHttpFunction(async (data, req) => {
  return workspaceStatusImpl(await assertAdmin(req, data));
});

exports.admin_httpWorkspaceCheckEmail = handleHttpFunction(async (data, req) => {
  return workspaceCheckEmailImpl(data, await assertAdmin(req, data));
});

exports.admin_httpRetryWorkspaceMailbox = handleHttpFunction(async (data, req) => {
  return retryWorkspaceMailboxImpl(data, await assertAdmin(req, data));
}, {secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 180});

exports.admin_httpResendWorkspaceNotification = handleHttpFunction(async (data, req) => {
  return resendWorkspaceNotificationImpl(data, await assertAdmin(req, data));
}, {secrets: [GMAIL_APP_PASSWORD], timeoutSeconds: 120});

exports.admin_httpSetUserPassword = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return setUserPasswordImpl(data);
});

exports.admin_httpSendLoginInvite = handleHttpFunction(
    async (data, req) => {
      const authState = await assertAdmin(req, data);
      return sendLoginInviteImpl(data, authState);
    },
    {secrets: [GMAIL_APP_PASSWORD]},
);

exports.support_httpUpdateTicket = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return runSupportAdminAction(() => supportTickets.updateTicket(data, authState));
});

exports.support_httpAddNote = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return runSupportAdminAction(() => supportTickets.addNote(data, authState));
});

exports.support_httpSaveDraft = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return runSupportAdminAction(() => supportTickets.saveDraft(data, authState));
});

exports.support_httpSendReply = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return runSupportAdminAction(() => supportTickets.sendReply(data, authState));
}, {timeoutSeconds: 120});

exports.payouts_httpGenerateMonthlyReports = handleHttpFunction(
    async (data, req) => {
      const authState = await assertAdmin(req, data);
      return generatePayoutReportsImpl(data, authState);
    },
    PAYOUT_GENERATOR_RUNTIME,
);

exports.payouts_httpListReports = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return listPayoutReportsImpl(data);
});

exports.payouts_httpApproveAndSend = handleHttpFunction(
    async (data, req) => {
      const authState = await assertAdmin(req, data);
      return approvePayoutReportImpl(data, authState);
    },
    {secrets: [GMAIL_APP_PASSWORD, STRIPE_CONNECT_SECRET_KEY]},
);

exports.payouts_httpMarkPaid = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return markPayoutPaidImpl(data, authState);
});

exports.auth_httpTrackAttempt = handleHttpFunction(async (data, req) => (
  trackLoginAttemptImpl(data, req)
));

exports.auth_httpSyncOwnClaims = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return syncOwnClaimsImpl(authState);
});

const DASHBOARD_MFA_VERIFY_SERVICE = defineSecret("DASHBOARD_MFA_VERIFY_SERVICE");
const DASHBOARD_MFA_EMAIL_KEY = defineSecret("DASHBOARD_MFA_EMAIL_KEY");
const dashboardMfa = createDashboardMfa({
  db,
  auth: admin.auth(),
  verifyService: () => getTwilioClient().verify.v2.services(DASHBOARD_MFA_VERIFY_SERVICE.value()),
  sendEmail: sendLoginInviteEmail,
  emailKey: () => DASHBOARD_MFA_EMAIL_KEY.value(),
});

exports.admin_httpDashboardMfa = handleHttpFunction(async (data, req) => {
  const {uid, profile} = await assertAdmin(req, data);
  if (profile.active === false) throw new HttpsError("permission-denied", "Account is disabled.");
  return dashboardMfa.manage(data, uid);
}, {secrets: [DASHBOARD_MFA_VERIFY_SERVICE, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN]}, {noStore: true});

exports.auth_httpDashboardMfa = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data, {passwordSession: true});
  return dashboardMfa.execute(data, authState, (auth, uid, version) =>
    auth.createCustomToken(uid, {dashboardMfaVersion: version}));
}, {secrets: [DASHBOARD_MFA_VERIFY_SERVICE, DASHBOARD_MFA_EMAIL_KEY,
  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, GMAIL_APP_PASSWORD]}, {noStore: true});

exports.auth_httpDashboardCommandSession = handleHttpFunction(async (data, req) => {
  const {uid, profile, isAdmin} = await getAuthorizedProfileFromRequest(req, data);
  if (profile.active === false) throw new HttpsError("permission-denied", "Account is disabled.");
  const claims = buildCustomClaimsFromProfile(profile);
  return {user: {
    uid,
    username: !isAdmin && claims.username === "chargerent" ? "" : claims.username,
    clientId: claims.clientId,
    role: isAdmin ? "admin" : claims.role === "partner" ? "partner" : "user",
    commands: claims.commands,
  }};
}, null, {noStore: true});

exports.admin_httpUnlockUser = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return unlockUserImpl(data);
});

exports.admin_upsertUser = exports.admin_upsertUserProfile;

const qrCheckoutProfiles = createQrCheckoutProfiles({db, HttpsError: functions.https.HttpsError});
Object.assign(exports, require("./qrCheckoutEndpoints").createQrCheckoutEndpoints({admin, db, functions, service: qrCheckoutProfiles}));
exports.qrCheckout_publicPage = functions.https.onRequest(createPublicQrPageHandler(qrCheckoutProfiles));

exports.kiosk_getClientStation = functions.https.onCall(async (data, context) =>
  clientStationWorkspace.read(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpGetClientStation = handleHttpFunction(async (data, req) =>
  clientStationWorkspace.read(data, await getAuthorizedProfileFromRequest(req, data)));
exports.kiosk_getClientSettings = functions.https.onCall(async (data, context) =>
  clientStationWorkspace.readClient(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpGetClientSettings = handleHttpFunction(async (data, req) =>
  clientStationWorkspace.readClient(data, await getAuthorizedProfileFromRequest(req, data)));
exports.kiosk_saveClientSettings = functions.runWith({secrets: [GOOGLE_MAPS_SECRET]}).https.onCall(async (data, context) =>
  clientStationWorkspace.saveClient(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpSaveClientSettings = handleHttpFunction(async (data, req) =>
  clientStationWorkspace.saveClient(data, await getAuthorizedProfileFromRequest(req, data)), {secrets: [GOOGLE_MAPS_SECRET]});
exports.kiosk_saveStationPricing = functions.https.onCall(async (data, context) =>
  clientStationWorkspace.saveStationPricing(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpSaveStationPricing = handleHttpFunction(async (data, req) =>
  clientStationWorkspace.saveStationPricing(data, await getAuthorizedProfileFromRequest(req, data)));
exports.kiosk_assignClient = functions.https.onCall(async (data, context) =>
  clientStationWorkspace.assign(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpAssignClient = handleHttpFunction(async (data, req) =>
  clientStationWorkspace.assign(data, await getAuthorizedProfileFromRequest(req, data)));

exports.kiosk_updateSection = functions.runWith({
  secrets: [GOOGLE_MAPS_SECRET],
}).https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return kioskUpdateSectionImpl(data, authState);
});

exports.kiosk_httpUpdateSection = handleHttpFunction(
    async (data, req) => {
      const authState = await getAuthorizedProfileFromRequest(req, data);
      return kioskUpdateSectionImpl(data, authState);
    },
    {secrets: [GOOGLE_MAPS_SECRET]},
);

exports.kiosk_updateSlotLock = functions.https.onCall(async (data, context) => {
  const authState = await getAuthorizedProfileFromContext(context);
  return kioskUpdateSlotLockImpl(data, authState);
});

exports.kiosk_httpUpdateSlotLock = handleHttpFunction(async (data, req) => {
  const authState = await getAuthorizedProfileFromRequest(req, data);
  return kioskUpdateSlotLockImpl(data, authState);
});

const ctf7OperatorApi = createCtf7OperatorApi({db, HttpsError: functions.https.HttpsError});
exports.kiosk_ctf7Command = functions.https.onCall(async (data, context) =>
  ctf7OperatorApi.execute(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpCtf7Command = handleHttpFunction(async (data, req) =>
  ctf7OperatorApi.execute(data, await getAuthorizedProfileFromRequest(req, data)));
exports.kiosk_ctf7CommandStatus = functions.https.onCall(async (data, context) =>
  ctf7OperatorApi.status(data, await getAuthorizedProfileFromContext(context)));
exports.kiosk_httpCtf7CommandStatus = handleHttpFunction(async (data, req) =>
  ctf7OperatorApi.status(data, await getAuthorizedProfileFromRequest(req, data)));

exports.stationBinding_getNextStation = functions.https.onCall(async (data, context) => {
  await assertCanManageBindingsFromContext(context);
  return stationBindingGetNextStationImpl(data);
});

exports.stationBinding_listStationReservations = functions.https.onCall(async (data, context) => {
  await assertCanManageBindingsFromContext(context);
  return stationBindingListStationReservationsImpl(data);
});

exports.stationBinding_setStationReservation = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageBindingsFromContext(context);
  return stationBindingSetStationReservationImpl(data, authState);
});

exports.stationBinding_bindModule = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageBindingsFromContext(context);
  return stationBindingBindModuleImpl(data, authState);
});

exports.stationBinding_unbindModule = functions.https.onCall(async (data, context) => {
  const authState = await assertCanManageBindingsFromContext(context);
  return stationBindingUnbindModuleImpl(data, authState);
});

exports.stationBinding_httpGetNextStation = handleHttpFunction(async (data, req) => {
  await assertCanManageBindings(req, data);
  return stationBindingGetNextStationImpl(data);
});

exports.stationBinding_httpListStationReservations = handleHttpFunction(async (data, req) => {
  await assertCanManageBindings(req, data);
  return stationBindingListStationReservationsImpl(data);
});

exports.stationBinding_httpSetStationReservation = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageBindings(req, data);
  return stationBindingSetStationReservationImpl(data, authState);
});

exports.stationBinding_httpBindModule = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageBindings(req, data);
  return stationBindingBindModuleImpl(data, authState);
});

exports.stationBinding_httpUnbindModule = handleHttpFunction(async (data, req) => {
  const authState = await assertCanManageBindings(req, data);
  return stationBindingUnbindModuleImpl(data, authState);
});

exports.stationBinding_moveModule = functions.https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  return stationBindingMoveModuleImpl(data, authState);
});

exports.stationBinding_httpMoveModule = handleHttpFunction(async (data, req) => {
  const authState = await assertAdmin(req, data);
  return stationBindingMoveModuleImpl(data, authState);
});

exports.kioskTerminalApi = functions.runWith({
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, BESITER_MQTT_CREDENTIALS,
    RENTAL_RECEIPT_SIGNING_KEY],
}).https.onRequest(kioskTerminalHandler);

exports.customerHelpApi = functions.https.onRequest(createCustomerHelpHandler({db}));

exports.rentalReceiptApi = functions.runWith({
  secrets: [RENTAL_RECEIPT_SIGNING_KEY, STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY,
    STRIPE_US_LIVE_SECRET_KEY],
}).https.onRequest(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Robots-Tag", "noindex, nofollow");
  const url = new URL(req.originalUrl || req.url, "https://receipt.invalid");
  const match = url.pathname.match(/\/(?:api\/receipts|receipt)\/([^/]{1,600})$/);
  if (req.method !== "GET" || !match) {
    res.status(404).json({error: "This receipt is not available."});
    return;
  }
  try {
    let transactionId;
    try { transactionId = decodeURIComponent(match[1]); } catch {
      res.status(404).json({error: "This receipt is not available."}); return;
    }
    res.status(200).json(await rentalReceiptService.read(transactionId, url.searchParams.get("key")));
  } catch (error) {
    if (error.status !== 404) console.error("Receipt projection failed.");
    res.status(error.status === 404 ? 404 : 503).json({error: "This receipt is not available."});
  }
});

exports.admin_uploadReceiptLogo = functions.runWith({
  timeoutSeconds: 60, memory: "256MiB",
}).https.onCall(async (data, context) => {
  const authState = await assertAdminFromContext(context);
  try {
    return await uploadReceiptLogo({input: data, authState, bucket: getStorageBucket(), db});
  } catch (error) {
    if (error instanceof ReceiptLogoError) {
      throw new functions.https.HttpsError(error.code, error.message);
    }
    throw error;
  }
});

exports.rbcOpenApi = rbcOpenApi;

exports.rentals_exportAmazon = onDocumentWritten({
  document: "rentals/{rentalId}",
  secrets: [AMAZON_RENTAL_MQTT_CREDENTIALS],
  timeoutSeconds: 120,
  retry: true,
}, async (event) => {
  if (!event.data.after.exists) return;
  const id = await amazonRentalExportService.enqueue(event.data.after.data(), event.params.rentalId);
  if (id) await amazonRentalExportService.deliver(id);
});

exports.rentals_retryAmazonExports = onSchedule({
  schedule: "every 1 minutes",
  secrets: [AMAZON_RENTAL_MQTT_CREDENTIALS],
  timeoutSeconds: 360,
}, async () => {
  await amazonRentalExportService.retryPending();
});

const ctf7CheckoutService = createCtf7Checkout({db, gateway: createCtf7Gateway({db}),
  getStripeClient: getStripeTerminalClient, receiptService: rentalReceiptService});
exports.ctf7CheckoutApi = functions.runWith({timeoutSeconds: 60,
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, RENTAL_RECEIPT_SIGNING_KEY],
}).https.onRequest(createCtf7CheckoutHandler(ctf7CheckoutService));
exports.ctf7Checkout_reconcile = onSchedule({schedule: "every 1 minutes", timeoutSeconds: 120,
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, RENTAL_RECEIPT_SIGNING_KEY],
}, async () => {
  const result = await ctf7CheckoutService.tick();
  if (result.failed) console.warn("CTF7 checkout reconciliation needs retry", result);
});

// Local-first stations use a separate API and settlement worker in the same Firebase project.
const {createLocalStationBackend, createLocalStationHandler} = require("./localStationBackend");
const {clientMessagingId, readClientMessagingPolicy, saveClientMessagingPolicy} = require('./phoneCheckout');
const {createLibrarySierraSettings} = require('./librarySierraSettings');
const librarySierraSettings = createLibrarySierraSettings({db, HttpsError: functions.https.HttpsError, canManage: canManageUiProfileClient});
exports.librarySierra_settings = functions.https.onCall(async (data, context) =>
  librarySierraSettings.execute(data, await getAuthorizedProfileFromContext(context)));
exports.librarySierra_httpSettings = handleHttpFunction(async (data, req) =>
  librarySierraSettings.execute(data, await getAuthorizedProfileFromRequest(req, data)));
async function clientRentalMessagingAction(data, authState, save = false) {
  const clientId = clientMessagingId(data.clientId);
  if (!canManageUiProfileClient(authState, clientId)) throw new functions.https.HttpsError('permission-denied', 'Not allowed to manage this client.');
  return save ? saveClientMessagingPolicy(db, {...data, clientId}) : {clientId, ...await readClientMessagingPolicy(db, clientId)};
}
exports.rentalSms_getClientPolicy = functions.https.onCall(async (data, context) =>
  clientRentalMessagingAction(data, await getAuthorizedProfileFromContext(context)));
exports.rentalSms_saveClientPolicy = functions.https.onCall(async (data, context) =>
  clientRentalMessagingAction(data, await getAuthorizedProfileFromContext(context), true));
exports.rentalSms_httpGetClientPolicy = handleHttpFunction(async (data, req) =>
  clientRentalMessagingAction(data, await getAuthorizedProfileFromRequest(req, data)));
exports.rentalSms_httpSaveClientPolicy = handleHttpFunction(async (data, req) =>
  clientRentalMessagingAction(data, await getAuthorizedProfileFromRequest(req, data), true));
const localStationService = createLocalStationBackend({db, getStripeClient: getStripeTerminalClient,
  receiptService: rentalReceiptService,
  phoneVerify: {
    send: to => getTwilioClient().verify.v2.services(kioskSetupDirectory.verifyServiceSid).verifications.create({to, channel: 'sms'}),
    check: (verificationSid, code) => getTwilioClient().verify.v2.services(kioskSetupDirectory.verifyServiceSid).verificationChecks.create({verificationSid, code}),
  },
  sendRentalSms: ({to, body}) => getTwilioClient().messages.create({to, body, from: TWILIO_SUPPORT_NUMBER.value()}),
  fetchRentalSms: sid => getTwilioClient().messages(sid).fetch(),
});
async function requestRentalSmsReminder(data, authState) {
  const rentalId = String(data.rentalId || '');
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(rentalId)) throw new functions.https.HttpsError('invalid-argument', 'Choose a rental.');
  const rental = (await db.collection('rentals').doc(rentalId).get()).data();
  const kiosk = rental?.rentalProvisionid ? (await db.collection('kiosks').doc(rental.rentalProvisionid).get()).data() : null;
  const callerClient = getAuthClientId(authState);
  const stationClient = String(kiosk?.info?.client || kiosk?.info?.clientId || '').trim().toUpperCase();
  if (!rental || !authState.isAdmin && !(authState.profile?.features?.rentals === true && callerClient && callerClient === stationClient))
    throw new functions.https.HttpsError('permission-denied', 'Not allowed to send a reminder for this rental.');
  return localStationService.rentalSms.requestReminder(rentalId, data.requestId);
}
exports.rentalSms_requestReminder = functions.https.onCall(async (data, context) =>
  requestRentalSmsReminder(data, await getAuthorizedProfileFromContext(context)));
exports.rentalSms_httpRequestReminder = handleHttpFunction(async (data, req) =>
  requestRentalSmsReminder(data, await getAuthorizedProfileFromRequest(req, data)));
const localStationProvision = require("./localStationProvisioning").createLocalStationProvisioner({db});
exports.kiosk_provisionLocalStation = functions.https.onCall(async (data, context) => {
  return localStationProvision(data, await assertAdminFromContext(context)); });
exports.kiosk_httpProvisionLocalStation = handleHttpFunction(async (data, req) => {
  return localStationProvision(data, await assertAdmin(req, data)); });
exports.localStationApi = functions.runWith({timeoutSeconds: 60,
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, RENTAL_RECEIPT_SIGNING_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN],
}).https.onRequest(createLocalStationHandler(localStationService));
exports.localStation_reconcile = onSchedule({schedule: "every 1 minutes", timeoutSeconds: 360,
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, RENTAL_RECEIPT_SIGNING_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SUPPORT_NUMBER],
}, async () => { const result = await localStationService.tick();
  if (result.failed) console.warn("Local station settlement requires reconciliation", result); });
exports.localStation_deliverLibraryCheckIn = onDocumentCreated(
    {document: "barcodeCheckoutOutbox/{jobId}", region: "us-central1", timeoutSeconds: 60, retry: true},
    async (event) => {
      if (event.data?.data()?.event?.operation === "return") {
        await localStationService.barcodeCheckout.deliverLibraryCheckIn(event.params.jobId);
      }
    },
);
const {isLibrarySweepReturn} = require("./barcodeCheckout");
exports.rentals_syncLibrarySweepReturn = onDocumentWritten(
    {document: "rentals/{rentalId}", region: "us-central1", retry: true},
    async (event) => {
      if (isLibrarySweepReturn(event.data?.after.data()) && !isLibrarySweepReturn(event.data.before.data())) {
        await localStationService.barcodeCheckout.queueLibrarySweepReturn(event.params.rentalId);
      }
    },
);

const stripeRentalRefundService = createStripeRentalRefunds({db, sources: [
  {mode: "test", getClient: () => getStripeTerminalClient({accountCountry: "US", mode: "test"})},
  {mode: "live", getClient: () => getStripeTerminalClient({accountCountry: "US", mode: "live"})},
  {mode: "live", getClient: () => getStripeTerminalClient({accountCountry: "FR", mode: "live"})},
]});
const stripeRefundRuntime = {timeoutSeconds: 300,
  secrets: [STRIPE_TEST_SECRET_KEY, STRIPE_US_LIVE_SECRET_KEY, STRIPE_FR_LIVE_SECRET_KEY]};
const canadaRefundRouter = require('./canadaRefundRouter.cjs').createCanadaRefundRouter({db,HttpsError:functions.https.HttpsError});
async function stripeRentalRefundAction(data, authState) {
  if (!['preview', 'refund', 'status'].includes(data?.action))
    throw new functions.https.HttpsError('invalid-argument', 'Choose a refund operation.');
  const canadian = await canadaRefundRouter(data, authState);
  if (canadian.handled) return canadian.result;
  const handler = {preview: stripeRentalRefundService.preview, refund: stripeRentalRefundService.start,
    status: stripeRentalRefundService.status}[data?.action];
  if (!handler) throw new functions.https.HttpsError('invalid-argument', 'Choose a refund operation.');
  try { return await handler(data, authState); } catch (error) {
    if (error instanceof StripeRentalRefundError) throw new functions.https.HttpsError(error.code, error.message);
    throw new functions.https.HttpsError('unavailable', 'Refund status is unavailable. Retry using the same request.');
  }
}
exports.rentals_stripeRefund = functions.runWith(stripeRefundRuntime).https.onCall(async (data, context) =>
  stripeRentalRefundAction(data, await getAuthorizedProfileFromContext(context)));
exports.rentals_httpStripeRefund = handleHttpFunction(async (data, req) =>
  stripeRentalRefundAction(data, await getAuthorizedProfileFromRequest(req, data)), stripeRefundRuntime);
exports.rentals_reconcileStripeRefunds = onSchedule({...stripeRefundRuntime, schedule: 'every 1 minutes'}, async () => {
  const result = await stripeRentalRefundService.tick();
  if (result.failed) console.warn('Stripe refund reconciliation requires attention', result);
});

exports.kiosk_localStationCommand = functions.https.onCall(async (data, context) => {
  return localStationService.commands.queue(data, await getAuthorizedProfileFromContext(context)); });
exports.kiosk_localStationCommandStatus = functions.https.onCall(async (data, context) => {
  return localStationService.commands.status(data.requestId, await getAuthorizedProfileFromContext(context)); });
exports.kiosk_httpLocalStationCommand = handleHttpFunction(async (data, req) => {
  return localStationService.commands.queue(data, await getAuthorizedProfileFromRequest(req, data)); });
exports.kiosk_httpLocalStationCommandStatus = handleHttpFunction(async (data, req) => {
  return localStationService.commands.status(data.requestId, await getAuthorizedProfileFromRequest(req, data)); });

const canadaStationOperator = require('./canadaStationOperator.cjs').createCanadaStationOperator({
  db, HttpsError: functions.https.HttpsError,
  sendCommand: (data, auth, expectedIntegratedStation, expectedStationProvisionId) => sendPhoneCommand(data, auth, {
    db, admin, expectedIntegratedStation, expectedStationProvisionId,
    privateKeyPem: PHONE_CONTROL_SIGNING_PRIVATE_KEY.value(),
  }),
});
exports.kiosk_httpCanadaStationCommand = handleHttpFunction(async (data, req) =>
  canadaStationOperator(data, await getAuthorizedProfileFromRequest(req, data)),
{secrets: [PHONE_CONTROL_SIGNING_PRIVATE_KEY]}, {noStore: true});

// V1 provisioning pins the client snapshot and waits for a fresh device acknowledgement.
const v1ProvisioningService = require('./v1ProvisioningService').createService({db, HttpsError: functions.https.HttpsError});
exports.v1Provisioning_httpPrepare = handleHttpFunction(async (data, req) => {
  const auth = await assertAdmin(req, data);
  return v1ProvisioningService.prepare(data, auth.uid);
}, null, {noStore: true});
exports.v1Provisioning_httpStart = handleHttpFunction(async (data, req) => {
  const auth = await assertAdmin(req, data);
  return v1ProvisioningService.start(data, auth.uid);
}, null, {noStore: true});
exports.v1Provisioning_httpStatus = handleHttpFunction(async (data, req) => {
  await assertAdmin(req, data);
  return v1ProvisioningService.status(data);
}, null, {noStore: true});

exports.v1Provisioning_httpRetry = handleHttpFunction(async (data, req) => {
  const auth = await assertAdmin(req, data);
  return v1ProvisioningService.retry(data, auth.uid);
}, null, {noStore: true});

// Status-only onboarding updates for all clients and their assigned partners.
Object.assign(exports, require("./clientOnboardingNotificationTriggers"));
