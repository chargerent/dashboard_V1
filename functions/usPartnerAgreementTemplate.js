/* eslint-env node */
const {PDFDocument, StandardFonts, rgb} = require("pdf-lib");
const TERMS = require("./usPartnerAgreementTerms.json");
const {normalizeCommissionTerms, POLICY_VERSION} = require('./partnerCommissionPolicy.mjs');
const VERSION = "US-EN-2026-12-09";
const LOSS_COST_VERSION = `${POLICY_VERSION}-LOSS18-2026-12-17`;
const TITLE = "Chargerent Regional Representative Agreement";

// The terms are retained from the reviewed MSC US draft, including Schedule A.
// No Canadian pool, currency, termination, or governing-law terms are reused.
async function renderer(pdf, version = VERSION) {
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page, y;
  const color = rgb(0.08, 0.13, 0.21);
  const safe = (value) => {
    const result = String(value ?? "");
    // Never silently drop characters from a legal identity.
    try { regular.encodeText(result); } catch { throw Object.assign(new Error("The agreement contains unsupported characters. Contact Chargerent for a manually prepared agreement."), {code: "invalid-argument", safe: true}); }
    return result;
  };
  function addPage() {
    page = pdf.addPage([612, 792]); y = 714;
    page.drawText("Ocharge LLC | Chargerent", {x: 48, y: 752, size: 11, font: bold, color});
    page.drawText(`US / USD | ${version} | Page ${pdf.getPageCount()}`, {x: 48, y: 28, size: 8, font: regular, color});
  }
  function lines(value, font, size) {
    // Wrap long unbroken names, URLs and document hashes as well as words.
    const result = []; let line = "";
    for (const word of safe(value).split(/\s+/)) {
      if (font.widthOfTextAtSize(`${line}${line ? " " : ""}${word}`, size) <= 508) { line += `${line ? " " : ""}${word}`; continue; }
      if (line) result.push(line);
      line = "";
      for (const char of word) {
        if (font.widthOfTextAtSize(line + char, size) > 508) {result.push(line); line = "";}
        line += char;
      }
    }
    if (line) result.push(line);
    return result;
  }
  function paragraph(value, heading = false) {
    const font = heading ? bold : regular, size = heading ? 11 : 10;
    const wrapped = lines(value, font, size);
    if (!page || y < (heading ? 98 : 68)) addPage();
    for (const line of wrapped) {
      if (y < 58) addPage();
      page.drawText(line, {x: 48, y, size, font, color}); y -= 14;
    }
    y -= heading ? 10 : 8;
  }
  return {paragraph, addPage};
}

function agreementTermsForInvite(invite) {
  const custom=normalizeCommissionTerms(invite.commissionTerms,invite.commissionPercent);
  if(!custom)return TERMS.map(term=>({...term,text:term.text.replaceAll('{percent}',String(invite.commissionPercent))}));
  const percent=custom.poolPercent;
  const replacements={
    '1. New Contracts.':`1. New Contracts. For each qualifying client in the Territory introduced by or assigned in writing to Regional Representative, other than a client attributable to a referral source in Article 4.7, the commission percentage equals ${percent} percentage points minus the Venue Share Percentage. The resulting percentage applies to Gross Revenue attributable to each Qualifying Location. For example, $100 of Gross Revenue and an approved 10% venue share produce a $30 representative commission when the allocation is 40%. This is a subtraction of percentage points, not ${percent}% of revenue remaining after the venue payment. Article 4.6 governs duration.`,
    '2. Existing Contracts.':`2. Existing Contracts. The commission calculation in Article 4.1 applies to existing Contracts and Qualifying Locations expressly assigned in writing by Company, prospectively from the Effective Date. It does not change commissions earned before that date or previously approved or paid statements. No commission is due on other Company accounts except the referral commissions expressly provided in Article 4.7.`,
    '3. Gross Revenue.':`3. Gross Revenue. Gross Revenue means all revenue actually received by Company under a qualifying Contract. It excludes refunds, reversals, chargebacks, refundable deposits and sales taxes collected for remittance. Payment processing fees are not deducted. Only for ChargeDrops locations, the USD 18 missing-charger recovery in Article 4.8 is deducted before applying every client, originating-partner and representative percentage in this Article.`,
    '4. Representative Share':`4. Representative Share and Venue Payments. Venue Share Percentage means the percentage of Gross Revenue approved in writing by Company for the client or location. Only this approved percentage is deducted from the ${percent}-percentage-point allocation. Processing fees, equipment costs and other operating costs do not reduce Gross Revenue except for the specific ChargeDrops missing-charger adjustment in Article 4.8. A venue percentage above ${percent}% requires a separate written arrangement before the placement is approved and must not result in a negative commission. Regional Representative may not promise or change a venue or other partner share without Company's written approval. Referral-source clients are governed by Article 4.7 even when located in the Territory; the same revenue is not counted again under Article 4.1.`,
    '6. Repeating Business':`6. Repeating Business and Continuing Commissions. Commissions calculated under this Article continue for as long as one or more Company charging stations remain installed at each Qualifying Location, including renewals, repeat business and replacement Contracts for that location and after termination of this Agreement. Routine servicing or replacement at the same location does not interrupt this entitlement. The entitlement ends when all Company charging stations are permanently removed, but commissions attributable to the eligible placement period remain payable when that revenue is received. New locations must qualify under Article 1.5.`,
  };
  const output=[];
  for(const term of TERMS){
    const key=Object.keys(replacements).find(prefix=>term.text.startsWith(prefix));
    output.push({...term,text:key?replacements[key]:term.text.replaceAll('{percent}',String(invite.commissionPercent))});
    if(term.text.startsWith('6. Repeating Business')){
      const descriptions=custom.referrals.map(r=>`${r.sourceName} (${r.sourcePartnerId}): For all clients introduced by or assigned to this originating partner, including qualifying locations outside the Territory, Regional Representative receives ${r.percent}% of Gross Revenue${r.percentWithVenueShare === undefined ? "." : ` when the venue receives no revenue share, or ${r.percentWithVenueShare}% of Gross Revenue when the venue receives any approved revenue share greater than zero.`} The originating partner retains its separate ${r.sourcePartnerPercent}% of Gross Revenue. Company's payment of this referral commission does not reduce that originating partner's share, and the applicable representative rate is applied to Gross Revenue without any further venue-percentage deduction. The originating partner retains its stated percentage whether or not the venue receives a share. These referral commissions are payable by Company in addition to the originating partner's share, prospectively from the Effective Date.`);
      output.push({text:`7. Referral Commissions. ${descriptions.join(' ')} Company's client-attribution and written assignment records identify the originating partner. The payment, reporting, qualifying-revenue, duration and continuing-commission rules in this Article also apply to these referral commissions. No commission is earned twice on the same revenue under the representative and referral categories.`,heading:false});
      output.push({text:'8. ChargeDrops Missing Chargers. For ChargeDrops locations only, Company recovers USD 18 for each confirmed missing charger from collected rental revenue after refunds and taxes, before calculating any client, originating-partner or representative share. The percentages in Articles 4.1 and 4.7 are unchanged and apply to the remaining revenue. A charger still within an open rental is not treated as missing merely because it has not yet been returned. Each missing charger is counted once; a physically recovered charger is not deducted as missing. Costs exceeding the available revenue carry forward before subsequent shares are paid. The adjustment applies to unpaid, unapproved statements; previously approved or paid statements and executed document snapshots remain unchanged. No other equipment or operating costs are deducted by this clause.',heading:false});
    }
  }
  return output;
}

async function generateUsPartnerAgreement({profile, invite}) {
  const custom=normalizeCommissionTerms(invite.commissionTerms,invite.commissionPercent);
  const pdf = await PDFDocument.create();
  const r = await renderer(pdf,custom?LOSS_COST_VERSION:VERSION);
  r.paragraph(TITLE, true);
  if (invite.testMode) r.paragraph("TEST AGREEMENT - INTERNAL WORKFLOW TEST ONLY", true);
  for (const [label, value] of Object.entries({
    Company: "Ocharge LLC operating as Chargerent",
    "Company address": "12757 Bloomfield Street, Studio City, CA 91604",
    "Representative legal name": profile.legalName,
    "Business name": invite.partnerName,
    "Representative address": `${profile.businessAddress}, ${profile.city}, ${profile.state} ${profile.postalCode}, United States`,
    "Contact email": invite.contactEmail, Telephone: profile.telephone,
    "Authorized signer": `${profile.signerName}, ${profile.signerTitle}`,
    Territory: invite.territory, Commission: custom?`${custom.poolPercent}% of Gross Revenue less the approved venue percentage, in percentage points (Article 4)`: `${invite.commissionPercent}% of Gross Revenue (Representative's own share)`,
    ...(custom?{'Referral commission':custom.referrals.map(row=>`${row.percent}% of Gross Revenue from all ${row.sourceName} clients${row.percentWithVenueShare === undefined ? "" : ` with no venue share, or ${row.percentWithVenueShare}% when the venue receives any revenue share`}; its separate ${row.sourcePartnerPercent}% share is unchanged`).join('; ')}:{}),
    Payments: "US dollars (USD), by the 10th of each month for the prior calendar month",
    "Effective date": "Date of last signature recorded in the electronic signature record",
  })) r.paragraph(`${label}: ${value}`);
  r.addPage();
  for (const term of agreementTermsForInvite(invite)) r.paragraph(term.text, term.heading);
  r.addPage();
  r.paragraph("Signatures", true);
  r.paragraph("The parties agree to the terms above, including Schedule A. Electronic signatures and their dates are recorded on the attached signature record pages, which form part of this agreement.");
  r.paragraph(`Regional Representative: ${profile.legalName}`);
  r.paragraph(`Authorized signer: ${profile.signerName}, ${profile.signerTitle}`);
  r.paragraph("Company: Ocharge LLC operating as Chargerent");
  r.paragraph("Company electronic signature and signing date: see the Company countersignature record attached upon execution.");
  pdf.setTitle(TITLE); pdf.setSubject(`${invite.commissionPercent}% US regional representative agreement`);
  return Buffer.from(await pdf.save());
}

async function appendUsAgreementSignature(source, signature) {
  const pdf = await PDFDocument.load(source);
  const r = await renderer(pdf,signature.version||VERSION);
  r.addPage();
  r.paragraph(signature.party === "company" ? "Company countersignature record" : "Representative electronic signature record", true);
  if (signature.testMode) r.paragraph("TEST AGREEMENT - INTERNAL WORKFLOW TEST ONLY", true);
  for (const [label, value] of Object.entries({
    Agreement: TITLE, Version: signature.version||VERSION, "Partner ID": signature.clientId,
    Party: signature.party === "company" ? "Ocharge LLC operating as Chargerent" : signature.legalName,
    "Electronic signature": `/s/ ${signature.name}`, Title: signature.title,
    "Signed at (UTC)": signature.signedAt, "Verification method": signature.authMethod,
    "Verified identity": signature.identity, "Source document SHA-256": signature.sourceHash,
    "Reviewed document SHA-256": signature.reviewedHash,
  })) r.paragraph(`${label}: ${value}`);
  r.paragraph("The signer confirmed that they reviewed this document, are authorized to sign for the named party, consent to electronic records and signatures, and intend this electronic signature to bind that party to the agreement.");
  return Buffer.from(await pdf.save());
}
module.exports = {LOSS_COST_VERSION,generateUsPartnerAgreement, appendUsAgreementSignature, agreementTermsForInvite, VERSION, TITLE};
