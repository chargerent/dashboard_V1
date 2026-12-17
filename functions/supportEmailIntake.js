/* eslint-env node */

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
      .replace(/[’‘]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
}

function classifyInboundSupportEmail(subject, body) {
  const title = normalize(subject);
  const content = normalize(body);
  const message = `${title} ${content}`;

  // Invitations to the sender's booth and unsolicited vendor offers do not
  // qualify as customer inquiries, even if they mention our products.
  if (/\b(?:call for sponsors|sponsorship opportunities|advertising opportunities)\b/.test(title) ||
      (/\b(?:booth|stand)\b/.test(title) &&
        /\b(?:invitation to visit|visit us|visit our booth|stop by our booth)\b/.test(title)) ||
      /\bconnects? advertisers with\b/.test(content) ||
      (/\blicens(?:e|ing)\b.{0,80}\b(?:your|chargerent'?s) data\b/.test(content) &&
        /\b(?:ai labs|billing records|support tickets|chat logs)\b/.test(content)) ||
      (/\bcommission[- ]only\b/.test(content) &&
        /\b(?:outreach (?:system|service)|lead lists?|lead generation)\b/.test(content))) {
    return {skipReason: "unsolicited-promotion"};
  }

  const product = /\b(?:power[ -]?banks?|(?:portable|phone) chargers?|(?:phone |mobile |device )?charging (?:stations?|kiosks?|lockers?)|bornes? (?:de )?recharge|batteries? (?:externes?|de recharge|portables?))\b/.test(message);
  const rental = /\b(?:power[ -]?banks?|chargers?|batteries?|bornes?|kiosks?)\b/.test(message);
  const paymentIssue = /\b(?:refund(?:ed|s)?|rembours\w*|caution|prelevement|debite)\b/.test(title) ||
    /\b(?:refund(?:ed|s)?|rembours\w*|double charg\w*|charg\w* (?:twice|for not returning)|incorrect charg\w*|caution|prelevement|debite)\b/.test(message) ||
    (/\bdeposit\b/.test(message) && /\b(?:never|missing|not|return\w*|release\w*|back)\b/.test(message)) ||
    (/\bcharged\b/.test(message) && /\b(?:returned|dropped (?:it )?(?:back )?off)\b/.test(message));
  const rentalIssue = /\b(?:did(?:n't| not) (?:dispense|work)|(?:faulty|broken) (?:power ?bank|charger)|(?:can'?t|cannot|could not|couldn'?t|unable to) return|pas (?:rendu|restitue)|ne fonctionne pas)\b/.test(message);
  const supportContext = rental || product || /\bchargerent\b|\bcharge\.rent\b/.test(message) ||
    (/\bdisneyland\b/.test(message) && /\b(?:device|batterie|chargers?)\b/.test(message));
  if ((paymentIssue && supportContext) || (rentalIssue && supportContext) ||
      /\b(?:location (?:de |d'une )?batterie|regularisation location batterie)\b/.test(title)) {
    return {category: "customer_support"};
  }

  if (product && /\b(?:partnerships?|partnering|partner (?:with|listing|program)|local partner|partenariats?|distributors?|distributeurs?|resellers?|revendeurs?|vending operator|revenue shar(?:e|ing)|power ?bank rental business)\b/.test(message)) {
    return {category: "partnership"};
  }

  const buyerRequest = /\b(?:can you quote|(?:request|need|want|provide|send|share|get)\b.{0,40}\b(?:quote|pricing)|how much (?:do|does|would|is|are|to)|devis|tarifs?|nous souhaitons|nous cherchons)\b/.test(message) ||
    /\b(?:need(?:ing)?|looking (?:for|to)|would like|interested in|want to)\b.{0,100}\b(?:chargers?|charging|station|rent|buy|purchase|install|power[ -]?banks?|lease)\b/.test(message) ||
    /\b(?:rent|buy|purchase|lease|install)\b.{0,70}\b(?:chargers?|charging|stations?|power[ -]?banks?)\b/.test(message);
  if (product && buyerRequest) {
    return {category: "sales"};
  }
  return {skipReason: "no-qualifying-inquiry"};
}

module.exports = {classifyInboundSupportEmail};
