/* eslint-env node */

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
      .replace(/[’‘]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
}

function classifyInboundSupportEmail(subject, body) {
  const title = normalize(subject);
  const content = normalize(body);
  const message = `${title} ${content}`;

  // These are offers to sell something to Chargerent, rather than inquiries
  // about our products. Keep less certain mail visible under General.
  if (/\b(?:call for sponsors|sponsorship opportunities|advertising opportunities)\b/.test(title) ||
      /\bconnects? advertisers with\b/.test(content) ||
      (/\blicens(?:e|ing)\b.{0,80}\b(?:your|chargerent'?s) data\b/.test(content) &&
        /\b(?:ai labs|billing records|support tickets|chat logs)\b/.test(content)) ||
      (/\bcommission[- ]only\b/.test(content) &&
        /\b(?:outreach (?:system|service)|lead lists?|lead generation)\b/.test(content))) {
    return {skipReason: "unsolicited-promotion"};
  }

  const product = /\b(?:chargerent|power ?banks?|chargers?|charging|recharge|kiosks?|bornes?|batter(?:y|ies))\b/.test(message);
  const rental = /\b(?:rental|rented|borrowed|loue|louer|emprunte|power ?banks?|chargers?|batter(?:y|ies)|borne|kiosk)\b/.test(message);
  const paymentIssue = /\b(?:refund(?:ed|s)?|rembours\w*|caution|prelevement|debite)\b/.test(title) ||
    /\b(?:refund(?:ed|s)?|rembours\w*|double charg\w*|charg\w* (?:twice|for not returning)|incorrect charg\w*|caution|prelevement|debite)\b/.test(message) ||
    (/\bdeposit\b/.test(message) && /\b(?:never|missing|not|return\w*|release\w*|back)\b/.test(message)) ||
    (/\bcharged\b/.test(message) && /\b(?:returned|dropped (?:it )?(?:back )?off)\b/.test(message));
  const rentalIssue = /\b(?:did(?:n't| not) (?:dispense|work)|(?:faulty|broken) (?:power ?bank|charger)|(?:can'?t|cannot|could not|couldn'?t|unable to) return|pas (?:rendu|restitue)|ne fonctionne pas)\b/.test(message);
  if ((paymentIssue && (rental || /\b(?:refund|rembours\w*|disneyland)\b/.test(message))) || (rental && rentalIssue) ||
      /\b(?:location (?:de |d'une )?batterie|regularisation location batterie)\b/.test(title)) {
    return {category: "customer_support"};
  }

  if (product && /\b(?:partnerships?|partnering|partner (?:with|listing|program)|local partner|partenariats?|distributors?|distributeurs?|resellers?|revendeurs?|vending operator|revenue shar(?:e|ing)|power ?bank rental business)\b/.test(message)) {
    return {category: "partnership"};
  }

  if (product && /\b(?:quote|pricing|devis|tarifs?|purchase|acheter|installation|event|venue|conference|festival|summit|evenement|salon|trade show|interested in)\b/.test(message)) {
    return {category: "sales"};
  }
  return {category: "general"};
}

module.exports = {classifyInboundSupportEmail};
