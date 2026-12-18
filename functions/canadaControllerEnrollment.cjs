'use strict';
const {HttpsError} = require('firebase-functions/v2/https');

const endpoint = 'https://pay.chargerent.ca/v1/dashboard/controller-enrollment';
let requester;

module.exports = async function issueCanadaControllerSettings(data) {
  let response;
  try {
    requester ||= new (require('google-auth-library').GoogleAuth)().getIdTokenClient(endpoint);
    response = await (await requester).request({
      url: endpoint, method: 'POST', data: {data}, timeout: 8000, validateStatus: () => true,
    });
  } catch {
    throw new HttpsError('unavailable', 'Could not contact the Canadian controller service. Try again.');
  }
  if (response.status === 200 && response.data?.result) return response.data.result;
  const error = response.data?.error;
  if (['invalid-argument', 'failed-precondition'].includes(error?.code)) {
    throw new HttpsError(error.code, 'The saved controller settings do not match this kiosk.');
  }
  throw new HttpsError('unavailable', 'Could not load the Canadian controller settings. Try again.');
};
