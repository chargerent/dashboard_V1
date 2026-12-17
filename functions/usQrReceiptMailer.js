'use strict';
const SMTP_USER='solutions@charge.rent';
function createReceiptMailer({secret,createTransport,fromEmail=SMTP_USER}) {
  if(fromEmail!==SMTP_USER)throw new Error('unapproved-receipt-sender');
  let mailer;
  return async ({to,subject,text,html,attachments})=>{
    if(!mailer)mailer=createTransport({host:'smtp.gmail.com',port:465,secure:true,
      connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,
      auth:{user:SMTP_USER,pass:await secret('GMAIL_APP_PASSWORD')}});
    return mailer.sendMail({to,subject,text,html,attachments,from:`Chargerent Receipts <${fromEmail}>`});
  };
}
module.exports={createReceiptMailer};
