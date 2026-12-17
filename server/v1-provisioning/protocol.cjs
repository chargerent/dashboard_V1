'use strict';
function shouldInstallStartup(job, now = Date.now()) {
  if (job.reinitialize || job.startupCheckSeen || !job.profileDeliveredAt || now - job.profileDeliveredAt < 35000) return false;
  if (!job.flowSentAt) return true;
  return (job.flowAttempts || 1) < 2 && now - job.flowSentAt > 120000 && job.latestLegacyAckAt > job.flowSentAt + 60000;
}
module.exports = {shouldInstallStartup};
