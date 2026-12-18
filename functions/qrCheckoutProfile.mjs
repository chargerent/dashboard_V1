// Shared presentation contract for the dashboard, public API and customer page.
export const QR_PROFILE_SCHEMA = 3;
export const QR_TEXT_FIELDS = Object.freeze({headline: 100, introduction: 180, buttonLabel: 50, returnInstructions: 500, ratesLabel: 60, quitLabel: 60, thankYou: 300, faqTitle: 100, faqBody: 12000, faqQuestion1: 150, faqAnswer1: 700, faqQuestion2: 150, faqAnswer2: 700, faqQuestion3: 150, faqAnswer3: 700, promotionTitle: 100, promotionBody: 400, promotionButton: 60});
export const QR_LANGUAGES = ['en', 'fr', 'es'];
const EXTRA_TEXT = {
 en: {ratesLabel:'Rates & terms',quitLabel:'Quit',thankYou:'Enjoy your charge!',faqTitle:'Frequently asked questions',faqBody:'',faqQuestion1:'Do I need an app?',faqAnswer1:'No. Scan the QR code, check the rates, and pay on your phone.',faqQuestion2:'Where can I return it?',faqAnswer2:'Return the charger to any participating station and wait for confirmation.',faqQuestion3:'How is my final charge calculated?',faqAnswer3:'Your final charge follows the rate table accepted for your rental. An authorization is a temporary card hold, not a completed payment.',promotionTitle:'Keep going.',promotionBody:'Discover more from our partner.',promotionButton:'View offer'},
 fr: {ratesLabel:'Tarifs et conditions',quitLabel:'Quitter',thankYou:'Bonne recharge !',faqTitle:'Questions fréquentes',faqBody:'',faqQuestion1:'Ai-je besoin d’une application ?',faqAnswer1:'Non. Scannez le code QR, consultez les tarifs et payez sur votre téléphone.',faqQuestion2:'Où puis-je le retourner ?',faqAnswer2:'Retournez le chargeur dans une borne participante et attendez la confirmation.',faqQuestion3:'Comment le montant final est-il calculé ?',faqAnswer3:'Le montant final suit les tarifs acceptés lors de la location. Une autorisation est une retenue temporaire, pas un paiement.',promotionTitle:'Continuez votre journée.',promotionBody:'Découvrez les offres de notre partenaire.',promotionButton:'Voir l’offre'},
 es: {ratesLabel:'Tarifas y condiciones',quitLabel:'Salir',thankYou:'¡Disfruta de tu carga!',faqTitle:'Preguntas frecuentes',faqBody:'',faqQuestion1:'¿Necesito una app?',faqAnswer1:'No. Escanea el QR, consulta las tarifas y paga desde tu teléfono.',faqQuestion2:'¿Dónde puedo devolverlo?',faqAnswer2:'Devuelve el cargador en una estación participante y espera la confirmación.',faqQuestion3:'¿Cómo se calcula el importe final?',faqAnswer3:'El importe final sigue las tarifas aceptadas al alquilar. Una retención temporal no es un pago completado.',promotionTitle:'Sigue adelante.',promotionBody:'Descubre más de nuestro socio.',promotionButton:'Ver oferta'},
};
export const DEFAULT_QR_PROFILE = Object.freeze({
  schemaVersion: QR_PROFILE_SCHEMA,
  logoUrl: '', logoAlt: 'Chargerent', accentColor: '#8550a3', buttonColor: '#132238', backgroundColor: '#f8f7fb',
  showProductImage: true, showHowItWorks: true, showFaq: true,
  appearance: {layout:'modern',pricingDisplay:'rate-table',cardColor:'#ffffff',textColor:'#111f35',mutedColor:'#697182',showHeaderCopy:true,showPaymentHeading:true,roundLanguageButtons:false,alignStationHeader:false,showStation:false,showLocation:true,showAvailability:false,showRates:false,showQuit:false,logoLinkUrl:'https://charge.rent/',quitUrl:'https://charge.rent/'},
  completion: {showPickupSlot:true,showReturnRestart:true,showReceipt:true,showEmailReceipt:true,autoOpenReceipt:false,receiptDelaySeconds:6,showPromotion:false,promotionUrl:'https://charge.rent/',autoRedirect:false,redirectDelaySeconds:10,redirectUrl:'https://charge.rent/'},
  termsUrl: '',
  paymentMethods: {applePay: true, googlePay: true, card: true},
  customerForm: {enabled: true},
  helpUrl: 'https://chargerentstations.com/help/chargerent?source=qr_landing_page&brand=chargerent&phone=US&stationid={stationId}&lang={language}',
  inactivity: {enabled: true, timeoutSeconds: 30, warningSeconds: 10, redirectUrl: 'https://charge.rent/'},
  languages: ['en', 'es'], defaultLanguage: 'en',
  text: {
    en: {...EXTRA_TEXT.en, headline: 'Stay charged. Keep going.', introduction: 'A portable charger, ready when you are.', buttonLabel: 'Rent a charger', returnInstructions: 'Return to a participating Chargerent station. Wait for your return confirmation.'},
    fr: {...EXTRA_TEXT.fr, headline:'Restez connecté.',introduction:'Un chargeur portable, prêt quand vous en avez besoin.',buttonLabel:'Louer un chargeur',returnInstructions:'Retournez le chargeur dans une borne Chargerent participante. Attendez la confirmation du retour.'},
    es: {...EXTRA_TEXT.es, headline: 'Sigue con energía. Sigue adelante.', introduction: 'Un cargador portátil, listo cuando lo necesitas.', buttonLabel: 'Alquilar un cargador', returnInstructions: 'Devuélvelo en una estación Chargerent participante. Espera la confirmación de devolución.'},
  },
});

export const defaultQrProfile = () => structuredClone(DEFAULT_QR_PROFILE);
export function canCustomizeQrCheckout(user) {
  return user?.isAdmin === true && String(user?.username || '').trim().toLowerCase() === 'chargerent';
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function keys(value, allowed, label) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Error(`Invalid ${label} fields.`);
}
function text(value, maximum, label, allowEmpty = false) {
  if (typeof value !== 'string' || value.trim().length > maximum || !allowEmpty && !value.trim() || [...value].some(character => character.charCodeAt(0) < 32 && ![9, 10, 13].includes(character.charCodeAt(0)))) throw new Error(`${label} must be text ${allowEmpty ? 'up to' : 'between 1 and'} ${maximum} characters.`);
  return value.trim();
}
export function publicQrUrl(value, label = 'URL') {
  const template = text(value, 1500, label);
  const sample = template.replaceAll('{stationId}', 'US0000').replaceAll('{language}', 'en');
  if (/[{}\s\\]/.test(sample)) throw new Error(`${label} supports only {stationId} and {language} placeholders.`);
  let url;
  try {url = new URL(sample);} catch {throw new Error(`${label} must be a public HTTPS URL.`);}
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) || /\.(localhost|local|internal|test|invalid)$/i.test(url.hostname)) throw new Error(`${label} must be a public HTTPS URL.`);
  return template;
}
export function normalizeQrProfile(value) {
  const additions = ['appearance', 'completion', 'termsUrl'];
  const policyKeys = ['paymentMethods', 'customerForm', 'helpUrl', 'inactivity'];
  if (value?.schemaVersion === 1 || value?.schemaVersion === 2) {
    const legacyKeys = Object.keys(DEFAULT_QR_PROFILE).filter(key => !additions.includes(key) && (value.schemaVersion !== 1 || !policyKeys.includes(key)));
    keys(value, legacyKeys, 'legacy landing page');
    keys(value.text, ['en','es'], 'legacy translation');
    const legacyText = {};
    for (const language of ['en','es']) {
      keys(value.text[language], ['headline','introduction','buttonLabel','returnInstructions'], 'legacy page text');
      legacyText[language] = {...EXTRA_TEXT[language], ...value.text[language]};
    }
    value = {...value, schemaVersion: QR_PROFILE_SCHEMA,
      ...Object.fromEntries([...additions, ...(value.schemaVersion === 1 ? policyKeys : [])].map(key => [key, structuredClone(DEFAULT_QR_PROFILE[key])])),
      text: {...legacyText, fr: structuredClone(DEFAULT_QR_PROFILE.text.fr)}};
  }
  keys(value, Object.keys(DEFAULT_QR_PROFILE), 'landing page');
  if (value.schemaVersion !== QR_PROFILE_SCHEMA) throw new Error('Reload the current landing-page editor.');
  const result = {schemaVersion: QR_PROFILE_SCHEMA};
  result.logoUrl = text(value.logoUrl, 1000, 'Logo URL', true);
  if (result.logoUrl) {
    let url;
    try {url = new URL(result.logoUrl);} catch {throw new Error('Use a public HTTPS image URL for the logo.');}
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) || /\.(localhost|local|internal|test|invalid)$/i.test(url.hostname)) throw new Error('Use a public HTTPS image URL for the logo.');
    result.logoUrl = url.href;
  }
  result.logoAlt = text(value.logoAlt, 100, 'Logo description');
  for (const field of ['accentColor', 'buttonColor', 'backgroundColor']) {
    if (!/^#[0-9a-f]{6}$/i.test(value[field] || '')) throw new Error('Choose a six-digit hex color.');
    result[field] = value[field].toLowerCase();
  }
  for (const field of ['showProductImage', 'showHowItWorks', 'showFaq']) {
    if (typeof value[field] !== 'boolean') throw new Error('Choose whether to show each page section.');
    result[field] = value[field];
  }
  keys(value.paymentMethods, ['applePay', 'googlePay', 'card'], 'payment method');
  result.paymentMethods = {};
  for (const field of ['applePay', 'googlePay', 'card']) {
    if (typeof value.paymentMethods[field] !== 'boolean') throw new Error('Choose whether each payment method is enabled.');
    result.paymentMethods[field] = value.paymentMethods[field];
  }
  keys(value.customerForm, ['enabled'], 'customer form');
  if (typeof value.customerForm.enabled !== 'boolean') throw new Error('Choose whether to collect customer details.');
  result.customerForm = {enabled: value.customerForm.enabled};
  for (const group of ['appearance','completion']) {
    keys(value[group], Object.keys(DEFAULT_QR_PROFILE[group]), group);
    const source=value[group], normalized={};
    for (const [key,fallback] of Object.entries(DEFAULT_QR_PROFILE[group])) {
      if ((key === 'showPaymentHeading' || key === 'showPickupSlot' || key === 'roundLanguageButtons' || key === 'alignStationHeader' || key === 'showReturnRestart') && source[key] === undefined) normalized[key] = fallback;
      else if (typeof fallback === 'boolean') {if (typeof source[key] !== 'boolean') throw new Error(`Choose ${key}.`); normalized[key]=source[key];}
      else if (key.endsWith('Url')) normalized[key]=publicQrUrl(source[key], key);
      else if (key.endsWith('Color')) {if (!/^#[0-9a-f]{6}$/i.test(source[key]||'')) throw new Error('Choose a six-digit hex color.'); normalized[key]=source[key].toLowerCase();}
      else if (key.endsWith('Seconds')) {if (!Number.isInteger(source[key]) || source[key]<1 || source[key]>120) throw new Error('Choose a completion delay from 1 to 120 seconds.'); normalized[key]=source[key];}
      else if (key === 'pricingDisplay') {const display = source[key] ?? fallback; if (!['rate-table','free-day'].includes(display)) throw new Error('Choose a supported rate presentation.'); normalized[key] = display;}
      else {if (!['modern','classic'].includes(source[key])) throw new Error('Choose a supported page layout.'); normalized[key]=source[key];}
    }
    result[group]=normalized;
  }
  result.termsUrl=value.termsUrl === '' ? '' : publicQrUrl(value.termsUrl,'Terms URL');
  result.helpUrl = publicQrUrl(value.helpUrl, 'Help URL');
  keys(value.inactivity, ['enabled', 'timeoutSeconds', 'warningSeconds', 'redirectUrl'], 'inactivity');
  const idle = value.inactivity;
  if (typeof idle.enabled !== 'boolean' || !Number.isInteger(idle.timeoutSeconds) || idle.timeoutSeconds < 15 || idle.timeoutSeconds > 7200 || !Number.isInteger(idle.warningSeconds) || idle.warningSeconds < 0 || idle.warningSeconds > 60 || idle.warningSeconds >= idle.timeoutSeconds) throw new Error('Set an idle timeout from 15 to 7200 seconds, with a warning shorter than the timeout.');
  result.inactivity = {enabled: idle.enabled, timeoutSeconds: idle.timeoutSeconds, warningSeconds: idle.warningSeconds, redirectUrl: publicQrUrl(idle.redirectUrl, 'Idle redirect URL')};
  if (!Array.isArray(value.languages) || !value.languages.length || value.languages.length > 3 || new Set(value.languages).size !== value.languages.length || value.languages.some(language => !QR_LANGUAGES.includes(language)) || !value.languages.includes(value.defaultLanguage)) throw new Error('Choose at least one supported language and a matching default.');
  result.languages = QR_LANGUAGES.filter(language => value.languages.includes(language));
  result.defaultLanguage = value.defaultLanguage;
  keys(value.text, QR_LANGUAGES, 'translation');
  result.text = {};
  for (const language of QR_LANGUAGES) {
    keys(value.text[language], Object.keys(QR_TEXT_FIELDS), 'page text');
    result.text[language] = Object.fromEntries(Object.entries(QR_TEXT_FIELDS).map(([field, max]) => [field, text(value.text[language][field], max, `${language.toUpperCase()} ${field}`, field === 'faqBody')]));
  }
  return result;
}

export function enabledQrPaymentMethods(profile) {
  const {paymentMethods} = normalizeQrProfile(profile);
  return [['applePay', 'apple_pay'], ['googlePay', 'google_pay'], ['card', 'card']].filter(([field]) => paymentMethods[field]).map(([, method]) => method);
}
export function resolveQrUrl(template, stationId, language = 'en') {
  if (!/^(US|CA)\d{3,5}$/.test(stationId) || !QR_LANGUAGES.includes(language)) throw new Error('Invalid station or language for the page link.');
  return new URL(publicQrUrl(template).replaceAll('{stationId}', encodeURIComponent(stationId)).replaceAll('{language}', encodeURIComponent(language))).href;
}
export function resolveQrHelpUrl(template, stationId, language = 'en', clientId = '') {
  const url = new URL(resolveQrUrl(template, stationId, language));
  // Explicit attribution prevents a station ID from being inferred as a scan
  // of the station itself. This link originates on the QR checkout page.
  url.searchParams.set('source', 'qr_landing_page');
  if (url.origin === 'https://chargerentstations.com' && url.pathname === '/help/chargerent') {
    url.searchParams.set('stationid', stationId); url.searchParams.set('lang', language);
    url.searchParams.set('brand', 'chargerent'); url.searchParams.set('phone', stationId.startsWith('CA') ? 'CA' : 'US');
    if (clientId) {
      if (typeof clientId !== 'string' || clientId.length > 120 || clientId.includes('/') || [...clientId].some(character => character.charCodeAt(0) < 32)) throw new Error('Invalid support client.');
      url.searchParams.set('client', clientId);
    } else url.searchParams.delete('client');
  }
  return url.href;
}
// Keep the reference and server-issued matching proof together after payment.
export function resolveQrRentalHelpUrl(template, stationId, language = 'en', clientId = '', rental = null) {
  const confirmedStates = ['dispatching','rented','returned','purchased','verification_pending','cleanup_pending','closing','closed'];
  const confirmed = rental?.paymentConfirmed === true || rental?.paymentConfirmed === undefined && confirmedStates.includes(rental?.state);
  let url = new URL(resolveQrHelpUrl(template, stationId, language, clientId));
  if (url.origin !== 'https://chargerentstations.com' || url.pathname !== '/help/chargerent') return url.href;
  if (!confirmed) {url.searchParams.delete('ref'); url.hash = ''; return url.href;}
  if (rental?.supportUrl && url.origin === 'https://chargerentstations.com' && url.pathname === '/help/chargerent') {
    try {
    const supplied = new URL(rental.supportUrl);
    if (supplied.origin === url.origin && supplied.pathname === url.pathname &&
        (!supplied.searchParams.get('stationid') || supplied.searchParams.get('stationid') === stationId) &&
        (!supplied.searchParams.get('ref') || !rental.customerReference || supplied.searchParams.get('ref') === rental.customerReference)) {
      url = new URL(resolveQrHelpUrl(supplied.href, stationId, language, supplied.searchParams.get('client') || clientId));
    }
    } catch { /* An optional support link must not interrupt rental status. */ }
  }
  const reference = rental?.customerReference || url.searchParams.get('ref');
  if (/^R\d{7}$/.test(reference || '')) url.searchParams.set('ref', reference);
  else {url.searchParams.delete('ref'); url.hash = '';}
  return url.href;
}
export function resolveQrTermsUrl(stationId, language = 'en', clientId = '') {
  const url = new URL(resolveQrHelpUrl(DEFAULT_QR_PROFILE.helpUrl, stationId, language, clientId));
  url.pathname = '/help/terms'; url.searchParams.delete('phone');
  return url.href;
}
export function normalizeQrCustomerDetails(profile, input) {
  if (!normalizeQrProfile(profile).customerForm.enabled) return null;
  keys(input, ['firstName', 'lastName', 'email', 'phone'], 'customer details');
  const result = Object.fromEntries([['firstName', 80], ['lastName', 80], ['email', 254], ['phone', 40]].map(([field, max]) => [field, text(input[field], max, field)]));
  if (Object.values(result).some(value => [...value].some(character => character.charCodeAt(0) < 32))) throw new Error('Enter customer details on one line per field.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) throw new Error('Enter a valid email address.');
  const digits = result.phone.replace(/\D/g, '');
  if (!/^[+0-9(). -]+$/.test(result.phone) || digits.length < 7 || digits.length > 15) throw new Error('Enter a valid phone number, including the country code when needed.');
  return result;
}
export function qrInactivityState(config, lastActivityAt, now, paymentInProgress = false) {
  if (!config.enabled) return {phase: 'disabled', remainingSeconds: null};
  const remainingSeconds = Math.max(0, Math.ceil((lastActivityAt + config.timeoutSeconds * 1000 - now) / 1000));
  if (paymentInProgress) return {phase: 'deferred', remainingSeconds};
  return {phase: remainingSeconds === 0 ? 'expired' : remainingSeconds <= config.warningSeconds ? 'warning' : 'active', remainingSeconds};
}

// Reviewed presentation preset only: never changes merchant, pricing or commissioning.
export function yyzQrProfile() {
 const p=defaultQrProfile();
 Object.assign(p,{logoUrl:'https://charge.rent/images/qr/rogers.svg',logoAlt:'Rogers',accentColor:'#da0012',buttonColor:'#da0012',backgroundColor:'#ffffff',showProductImage:false,showHowItWorks:false,languages:['en','fr']});
 Object.assign(p.appearance,{layout:'classic',pricingDisplay:'free-day',cardColor:'#fdf2f2',textColor:'#1a0002',mutedColor:'#7a3a3d',showHeaderCopy:false,showPaymentHeading:false,roundLanguageButtons:true,alignStationHeader:true,showStation:true,showLocation:true,showAvailability:true,showRates:false,showQuit:false,logoLinkUrl:'https://www.rogers.com/',quitUrl:'https://www.rogers.com/'});
 p.text.en.faqBody="0.Frequently Asked Questions (FAQ)\n\n1.What is this service?\nThis is a self-service battery rental station that allows users to borrow a portable power bank to charge their mobile phone or other electronic devices while on the go.\n\n2. Is the rental free?\nNot necessarily. Rental fees are displayed on each kiosk and within the web application.\nRates may vary by location.\n\n3. Is a deposit required?\nYes arefundable security deposit may apply.\nA temporary security deposit will be authorized on your selected payment method at the time of rental.\n\n4. How do I rent a battery?\nTo rent a battery, simply:\n\t\u2022Scan the QR code displayed on the kiosk\n\t\u2022Provide your payment information for the security deposit\n\t\u2022Follow the on-screen prompts to complete the process\n\n5. What devices can I charge with the battery?\nEach power bank includes built-in cables compatible with:\n\t\u2022USB-C (most Android and newer devices)\n\t\u2022Lightning (iPhone)\n\t\u2022Micro-USB (older devices)\n\n6. How long can I keep the battery?\nYou must return the battery within the rental timeframe indicated on the kiosk or in the web application.\nFailure to do so may result in the full deposit being charged.\n\n7. Where can I return the battery?\nYou may return the battery to the same kiosk where it was rented or to any other Chargerent kiosk on-site.\n\n8. What happens if I lose or damage the battery?\nIn the event of loss, theft, or damage to the battery, the deposit may be retained in full as compensation for replacement costs.\n\n9. Do I need to install an app?\nNo installation is required. Rentals can be completed directly by scanning the QR code and using your phone\u2019s web browser and payment system.\n\n10. Is my personal information safe?\nYes. We only collect the information necessary to process your rental securely.\nYour data is never sold and is managed in compliance with applicable data protection regulations.\n\n11. What if the machine isn\u2019t working?\nIf you experience any issues, please contact our support team using the phone number or email address displayed on the kiosk.\n\n12. Can I use the battery while walking or traveling?\nAbsolutely. The battery is portable and designed for use while on the move, whether you\u2019re walking, commuting, or traveling.\n\n13. How do I know if the battery is charging my device?\nOnce connected, your device should display its usual charging indicator.\nAdditionally, indicator lights on the battery may illuminate to show charging activity.\n\n14. Will I be notified before the rental expires?\nIf you provided a phone number or email address, you may receive a reminder notification to return the battery before the rental period ends.";
 p.text.fr.faqBody="0.Questions Fréquemment Posées (FAQ)\n\n1. Quel est ce service ?\nIl s’agit d’une station de location de batteries en libre-service permettant aux utilisateurs d’emprunter une batterie portable pour recharger leur téléphone mobile ou d’autres appareils électroniques en déplacement.\n\n2. La location est-elle gratuite ?\nPas nécessairement. Les frais de location sont affichés sur chaque borne et dans l’application web.\nLes tarifs peuvent varier selon l’emplacement.\n\n3. Un dépôt de garantie est-il requis ?\nOui, un dépôt de garantie remboursable peut s’appliquer.\nUne autorisation temporaire sera effectuée sur votre moyen de paiement sélectionné au moment de la location.\n\n4. Comment louer une batterie ?\nPour louer une batterie, il suffit de :\n\t•Scanner le code QR affiché sur la borne\n\t•Fournir vos informations de paiement pour le dépôt de garantie\n\t•Suivre les instructions à l’écran pour finaliser la location\n\n5. Quels appareils puis-je recharger avec la batterie ?\nChaque batterie portable est équipée de câbles intégrés compatibles avec :\n\t•USB-C (majorité des appareils Android et récents)\n\t•Lightning (iPhone)\n\t•Micro-USB (appareils plus anciens)\n\n6. Combien de temps puis-je garder la batterie ?\nVous devez retourner la batterie dans le délai de location indiqué sur la borne ou dans l’application web.\nTout dépassement peut entraîner la facturation du dépôt de garantie dans son intégralité.\n\n7. Où puis-je retourner la batterie ?\nVous pouvez retourner la batterie à la même borne que celle utilisée pour la location ou à toute autre borne Chargerent disponible sur place.\n\n8. Que se passe-t-il en cas de perte ou de détérioration de la batterie ?\nEn cas de perte, de vol ou de détérioration de la batterie, le dépôt pourra être conservé en totalité en compensation des frais de remplacement.\n\n9. Dois-je installer une application ?\nAucune application n’est nécessaire. La location peut être effectuée directement en scannant le code QR et en utilisant le navigateur web et le système de paiement de votre téléphone.\n\n10. Mes informations personnelles sont-elles en sécurité ?\nOui. Nous ne collectons que les informations strictement nécessaires pour traiter votre location de manière sécurisée.\nVos données ne sont jamais vendues et sont traitées conformément aux réglementations en vigueur sur la protection des données.\n\n11. Que faire si la borne ne fonctionne pas ?\nEn cas de problème, veuillez contacter notre service client via le numéro de téléphone ou l’adresse e-mail indiqués sur la borne.\n\n12. Puis-je utiliser la batterie en me déplaçant ?\nAbsolument. La batterie est conçue pour être transportée facilement et utilisée pendant vos déplacements, que vous soyez à pied, en transport ou en voyage.\n\n13. Comment savoir si la batterie recharge mon appareil ?\nUne fois connectée, votre appareil doit afficher l’indicateur habituel de chargement.\nDes voyants lumineux sur la batterie peuvent également s’allumer pour indiquer qu’elle est en cours d’utilisation.\n\n14. Vais-je recevoir une notification avant la fin de la location ?\nSi vous avez fourni un numéro de téléphone ou une adresse e-mail, vous pourrez recevoir un rappel vous invitant à retourner la batterie avant la fin de la période de location.\n";
 p.text.en.returnInstructions='Return to a participating station. Wait for your return confirmation.';
 p.text.fr.returnInstructions='Retournez le chargeur dans une borne participante. Attendez la confirmation du retour.';
 p.text.en.thankYou='Thank you! Please take your charger...';p.text.fr.thankYou='Merci ! Veuillez prendre votre chargeur...';
 p.customerForm.enabled=false;p.inactivity={enabled:true,timeoutSeconds:30,warningSeconds:0,redirectUrl:'https://www.rogers.com/'};
 p.helpUrl=p.helpUrl.replace('phone=US','phone=CA');
 p.completion.showPickupSlot=false;p.completion.showReturnRestart=false;p.completion.autoOpenReceipt=true;p.completion.promotionUrl='https://www.rogers.com/';p.completion.redirectUrl='https://www.rogers.com/';
 return normalizeQrProfile(p);
}
// Success automation is never eligible on payment approval alone or an uncertain vend.
export function qrCompletionAction(profile, rental, preview=false) {
 const c=normalizeQrProfile(profile).completion;
 if(preview || !rental || !['rented','returned','purchased'].includes(rental.state)) return null;
 if(c.autoOpenReceipt && c.showReceipt && rental.receiptUrl) return {kind:'receipt',delaySeconds:c.receiptDelaySeconds,url:rental.receiptUrl};
 if(c.autoRedirect) return {kind:'redirect',delaySeconds:c.redirectDelaySeconds,url:c.redirectUrl};
 return null;
}
