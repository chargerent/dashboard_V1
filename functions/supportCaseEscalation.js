/* eslint-env node */
const {createGmailApiSender} = require("./gmailApiSender");

function createSupportCaseEscalation({admin, sender = createGmailApiSender({admin})}) {
  return async ({ticketId, ticket, to}) => {
    if (to !== "info@charge.rent") throw new Error("Invalid support escalation recipient.");
    const reference = String(ticket.displayTicketNumber || ticketId).replace(/[^A-Za-z0-9_-]/g, "");
    const link = `https://chargerentstations.com/portal/sales-lead.html?ticket=${encodeURIComponent(ticketId)}`;
    const textBody = `Support case ${reference} has needed attention for at least five minutes.\n` +
      `Open the Customer Service app and assign the case to yourself, or review it in the dashboard.\n${link}\n` +
      "This is an automatic internal alert. Customer and payment details are available after signing in.";
    return sender.sendMessage({fromName: "Chargerent Support", fromEmail: "support@charge.rent",
      replyTo: "support@charge.rent", to, subject: `Support case needs attention: ${reference}`,
      textBody, htmlBody: textBody.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>"),
      ticketId, autoSubmitted: true});
  };
}

module.exports = {createSupportCaseEscalation};
