/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {parseSupportQrMessage, normalizedQrContext} = require("./supportQrContext");

const supportNumber = "+19179939355";
const message = `I need help! Chargerent\nStation: US8011\nCharger: 000123\nLanguage: en\nSupport: ${supportNumber}`;

test("QR messages preserve station, leading-zero charger ID, language and receiving line", () => {
  assert.deepEqual(parseSupportQrMessage(message, supportNumber), {
    brand: "chargerent", stationId: "US8011", chargerId: "000123", language: "en", supportNumber,
  });
});

test("ordinary messages and mismatched support lines do not change QR context", () => {
  assert.equal(parseSupportQrMessage("Please help return my charger", supportNumber), null);
  assert.equal(parseSupportQrMessage(message, "+16475550123"), null);
  assert.equal(parseSupportQrMessage(message + "\nCharger: other", supportNumber), null);
  assert.equal(parseSupportQrMessage(message.replace("US8011", "../../users"), supportNumber), null);
});

test("optional identifiers and translated greetings retain the selected language", () => {
  assert.deepEqual(parseSupportQrMessage(`J’ai besoin d’aide ! Chargerent\nLanguage: fr\nSupport: ${supportNumber}`, supportNumber), {
    brand: "chargerent", stationId: "", chargerId: "", language: "fr", supportNumber,
  });
  assert.equal(normalizedQrContext({brand: "chargerent", language: "invalid", supportNumber}), null);
});

test('explicit contact source wins over rental identifiers; old links retain useful fallbacks',()=>{
 const {inferSupportEntryPoint}=require('./supportQrContext');
 const qr={brand:'eventcharging',stationId:'US6000',chargerId:'000123',language:'en',supportNumber};
 assert.equal(inferSupportEntryPoint(qr),'charger_qr');
 assert.equal(inferSupportEntryPoint({...qr,customerReference:'R0000123'}),'website');
 assert.equal(inferSupportEntryPoint({...qr,entryPoint:'station_qr',customerReference:'R0000123'}),'station_qr');
 assert.equal(inferSupportEntryPoint({...qr,chargerId:''}),'station_qr');
 assert.equal(inferSupportEntryPoint({}),'qr_landing_page');
 assert.equal(normalizedQrContext({...qr,entryPoint:'station_qr'}).entryPoint,'station_qr');
 assert.equal(normalizedQrContext({...qr,entryPoint:'unknown'}),null);
});

test('visitor country accepts ISO codes and drops malformed or unknown hints without breaking the QR', () => {
 const qr = {brand:'chargerent',language:'en',supportNumber};
 assert.equal(normalizedQrContext({...qr,visitorCountry:' ca '}).visitorCountry,'CA');
 assert.equal(normalizedQrContext({...qr,visitorCountry:'FR'}).visitorCountry,'FR');
 for (const visitorCountry of ['ZZ','XX','Canada','<script>',{},null]) {
  assert.equal(normalizedQrContext({...qr,visitorCountry}).visitorCountry,undefined);
 }
});
