/* eslint-env node */
const {PDFDocument, StandardFonts, rgb} = require("pdf-lib");
const TERMS = require("./usPartnerAgreementTerms.json");
const VERSION = "US-EN-2026-12-09";
const TITLE = "Chargerent Regional Representative Agreement";

// The terms are retained from the reviewed MSC US draft, including Schedule A.
// No Canadian pool, currency, termination, or governing-law terms are reused.
async function renderer(pdf) {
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
    page.drawText(`US / USD | ${VERSION} | Page ${pdf.getPageCount()}`, {x: 48, y: 28, size: 8, font: regular, color});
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

async function generateUsPartnerAgreement({profile, invite}) {
  const pdf = await PDFDocument.create();
  const r = await renderer(pdf);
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
    Territory: invite.territory, Commission: `${invite.commissionPercent}% of Gross Revenue (Representative's own share)`,
    Payments: "US dollars (USD), by the 10th of each month for the prior calendar month",
    "Effective date": "Date of last signature recorded in the electronic signature record",
  })) r.paragraph(`${label}: ${value}`);
  r.addPage();
  for (const term of TERMS) r.paragraph(term.text.replaceAll("{percent}", String(invite.commissionPercent)), term.heading);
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
  const r = await renderer(pdf);
  r.addPage();
  r.paragraph(signature.party === "company" ? "Company countersignature record" : "Representative electronic signature record", true);
  if (signature.testMode) r.paragraph("TEST AGREEMENT - INTERNAL WORKFLOW TEST ONLY", true);
  for (const [label, value] of Object.entries({
    Agreement: TITLE, Version: VERSION, "Partner ID": signature.clientId,
    Party: signature.party === "company" ? "Ocharge LLC operating as Chargerent" : signature.legalName,
    "Electronic signature": `/s/ ${signature.name}`, Title: signature.title,
    "Signed at (UTC)": signature.signedAt, "Verification method": signature.authMethod,
    "Verified identity": signature.identity, "Source document SHA-256": signature.sourceHash,
    "Reviewed document SHA-256": signature.reviewedHash,
  })) r.paragraph(`${label}: ${value}`);
  r.paragraph("The signer confirmed that they reviewed this document, are authorized to sign for the named party, consent to electronic records and signatures, and intend this electronic signature to bind that party to the agreement.");
  return Buffer.from(await pdf.save());
}
module.exports = {generateUsPartnerAgreement, appendUsAgreementSignature, VERSION, TITLE};
