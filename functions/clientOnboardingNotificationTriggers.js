/* eslint-env node */
const admin = require("firebase-admin");
const {onDocumentWritten, onDocumentCreated} = require("firebase-functions/v2/firestore");
const {defineSecret} = require("firebase-functions/params");
const nodemailer = require("nodemailer");
const {createChargeDropsPartnerNotifications} = require("./chargeDropsPartnerNotifications");
const {createClientOnboardingProgress} = require("./clientOnboardingProgress");
const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");
if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
async function sendEmail({to, cc, subject, body, html, fromName = "Chargerent"}) {
  const password = process.env.GMAIL_APP_PASSWORD;
  if (!password) throw Object.assign(new Error("Notification sender is not configured."), {code:"sender-unavailable",notificationBeforeSend:true});
  const transporter = nodemailer.createTransport({host:"smtp.gmail.com",port:465,secure:true,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,auth:{user:"solutions@charge.rent",pass:password}});
  return transporter.sendMail({from:`${fromName} <solutions@charge.rent>`,to,cc:cc||undefined,subject,text:body,html});
}
const notifications = createChargeDropsPartnerNotifications({db,admin,sendEmail});
const progress = createClientOnboardingProgress({db,admin,notifications});
const options = {region:"us-central1",secrets:[GMAIL_APP_PASSWORD],timeoutSeconds:180,retry:true};
exports.users_notifyClientOnboardingProgress = onDocumentWritten({...options,document:"users/{uid}"},async event=>progress.profileWritten({uid:event.params.uid,before:event.data?.before.exists?event.data.before.data():null,after:event.data?.after.exists?event.data.after.data():null,eventTime:event.time}));
exports.loginInvites_notifyClientOnboardingInvite = onDocumentCreated({...options,document:"loginInvites/{inviteId}"},async event=>progress.invitationCreated({invitation:event.data?.data(),eventTime:event.time}));
