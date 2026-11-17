/* eslint-env node */

const INBOUND_SOURCES = new Set(["website", "email", "chatbot"]);
const E164 = /^\+[1-9]\d{7,14}$/;

function salesSmsSource(ticket) {
  const source = ticket?.source;
  if (ticket?.category !== "sales" || ticket.status !== "new" || !INBOUND_SOURCES.has(source)) return null;
  if (source === "email" && (ticket.needsCaseMatch || ticket.emailMatchStatus === "unmatched_reply")) return null;
  return source;
}

async function notifySalesBySms({snapshot, sender, recipients, sendMessage, timestamp, logger}) {
  const ticket = snapshot.data();
  const source = salesSmsSource(ticket);
  if (!source) return;

  const from = sender().trim();
  const configured = recipients().split(",").map((entry) => entry.trim()).filter(Boolean);
  const destinations = [...new Set(configured)];
  if (!E164.test(from) || !destinations.length || destinations.some((to) => !E164.test(to) || to === from)) {
    logger.error("Sales SMS sender or recipients are not configured correctly.");
    return;
  }

  // Claim before contacting Twilio: Firestore can deliver create events more than once.
  const receipt = snapshot.ref.collection("internalAlerts").doc("salesSms");
  try {
    await receipt.create({state: "claimed", claimedAt: timestamp(), recipientCount: destinations.length});
  } catch (error) {
    if (error?.code === 6) return; // Firestore ALREADY_EXISTS.
    throw error;
  }

  const caseNumber = /^SL-[A-Z0-9]{4,10}$/.test(ticket.displayTicketNumber) ? ` ${ticket.displayTicketNumber}` : "";
  const link = `https://chargerentstations.com/portal/sales-lead.html?ticket=${encodeURIComponent(snapshot.id)}`;
  const body = `New Chargerent Sales request${caseNumber} (${source})\n${link}`;
  const results = await Promise.all(destinations.map(async (to, index) => {
    try {
      const message = await sendMessage({to, from, body});
      return {
        recipient: index + 1,
        sid: message.sid,
        status: message.status,
        code: message.errorCode || null,
      };
    } catch (error) {
      // A timeout may mean Twilio accepted the request, so do not blindly resend.
      return {recipient: index + 1, status: "request_error", code: Number(error?.code) || null};
    }
  }));

  const needsReview = results.some(({status, code}) => code || ["request_error", "failed", "undelivered"].includes(status));
  if (needsReview) {
    logger.error("One or more Sales texts need delivery review.", {
      ticketId: snapshot.id,
      results,
    });
  }
  await receipt.update({state: needsReview ? "needs_review" : "submitted", results, completedAt: timestamp()});
}

module.exports = {notifySalesBySms};
