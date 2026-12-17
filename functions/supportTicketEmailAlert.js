/* eslint-env node */

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const INTAKE_ADDRESSES = new Set([
  "support@charge.rent", "sales@charge.rent", "solutions@charge.rent", "info@charge.rent",
]);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[char]);
}

function alertRecipients(configured) {
  const recipients = String(configured || "").split(",")
      .map((value) => value.trim().toLowerCase()).filter(Boolean);
  const unique = [...new Set(recipients)];
  return unique.length && unique.every((email) =>
    EMAIL_RE.test(email) && email.length <= 254 && !INTAKE_ADDRESSES.has(email)) ?
    unique : [];
}

async function notifyNewTicketByEmail({snapshot, recipients, sendMessage, timestamp, logger}) {
  const ticket = snapshot.data() || {};
  if (String(ticket.status || "").toLowerCase() !== "new") return;

  const destinations = alertRecipients(recipients());
  if (!destinations.length) {
    logger.error("New-ticket email recipients are not configured correctly.");
    return;
  }

  // Eventarc can redeliver a create event. Claim first to avoid duplicate mail,
  // including when Gmail accepted a message but its response was lost.
  const receipt = snapshot.ref.collection("internalAlerts").doc("ticketEmail");
  try {
    await receipt.create({state: "claimed", claimedAt: timestamp(), recipientCount: destinations.length});
  } catch (error) {
    if (error?.code === 6) return; // Firestore ALREADY_EXISTS.
    throw error;
  }

  const reference = /^[A-Z]{2}-[A-Z0-9]{4,12}$/.test(ticket.displayTicketNumber || "") ?
    ticket.displayTicketNumber : String(snapshot.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const category = String(ticket.category || "general").replace(/[^a-z_]/g, "").slice(0, 40) || "general";
  const source = String(ticket.source || "unknown").replace(/[^a-z_]/g, "").slice(0, 40) || "unknown";
  const link = `https://chargerentstations.com/portal/sales-lead.html?ticket=${encodeURIComponent(snapshot.id)}`;
  const subject = `New Chargerent ticket ${reference}`;
  const textBody = `A new ${category} ticket was saved in the dashboard.\nSource: ${source}\nReference: ${reference}\nOpen ticket: ${link}`;
  const results = await Promise.all(destinations.map(async (to, index) => {
    try {
      const message = await sendMessage({
        fromName: "Chargerent Dashboard",
        fromEmail: "support@charge.rent",
        replyTo: "support@charge.rent",
        to,
        subject,
        textBody,
        htmlBody: escapeHtml(textBody).replace(/\n/g, "<br>"),
        ticketId: snapshot.id,
      });
      return {recipient: index + 1, status: "sent", messageId: message.messageId};
    } catch {
      // A failed Gmail response can be ambiguous; a human should review the
      // recipient's mailbox before any resend.
      return {recipient: index + 1, status: "needs_review"};
    }
  }));
  const needsReview = results.some((result) => result.status !== "sent");
  if (needsReview) logger.error("One or more new-ticket emails need delivery review.", {ticketId: snapshot.id});
  await receipt.update({state: needsReview ? "needs_review" : "sent", results, completedAt: timestamp()});
}

module.exports = {alertRecipients, notifyNewTicketByEmail};
