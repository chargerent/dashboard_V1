export function eventChargingAffiliateLink(uid) {
  return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid)
    ? `https://eventcharging.com/r/${encodeURIComponent(uid)}` : '';
}

export function eventChargingAffiliateSettings(profile) {
  return {
    enabled: profile?.eventChargingAffiliate?.enabled !== false,
    commissionPercent: profile?.eventChargingAffiliate?.commissionPercent ?? 20,
    revision: profile?.eventChargingAffiliate?.revision ?? 0,
  };
}
