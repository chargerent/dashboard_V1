import {createRoot} from 'react-dom/client';
import ProvisionPage from '../../src/pages/ProvisionPage.jsx';
import '../../src/index.css';

// Isolated form preview. Commands are captured here and never reach real kiosks.
window.provisionCommands = [];
window.provisionState = 'loading_profile';
const provisioningApi = async (name, data) => {
  if (name.endsWith('Prepare')) {
    const kiosk = structuredClone(data.kiosk);
    kiosk.ui = {...kiosk.ui, profileId: 'fixture', profileVersion: 3, languages: {schemaVersion: 2, defaultLocale: 'en', locales: {en: {screens: {start: {title: 'Start'}}}, fr: {screens: {start: {title: 'Commencer'}}}}}, profileBootstrap: {attemptId: 'preview-attempt'}};
    return {attemptId: 'preview-attempt', status: 'prepared', provisionid: kiosk.provisionid, expected: {profileId: 'fixture', profileVersion: 3}, kiosk};
  }
  return {attemptId: 'preview-attempt', provisionid: 'id-1234567890', stationid: 'FR1012', status: name.endsWith('Start') ? 'waiting_kiosk' : window.provisionState,
    expected: {profileId: 'fixture', profileVersion: 3}, message: window.provisionState === 'ready' ? 'Kiosk confirmed its profile and screen initialization' : 'Waiting for device acknowledgement'};
};
const pending = {
  provisionid: 'id-1234567890', status: 'pending-provision', stationid: 'pending',
  lastUpdated: new Date().toISOString(),
  hardware: {type: 'CK30', sn: 'PREVIEW-ONLY', screen: '21', audio: 'ON', quarantine: {unit: 'MIN'}},
  ui: {mode: 'UI'},
  pricing: {authamount: 5, dailyprice: 10, buyprice: 45, initialperiod: 2, overdue: 7,
    profile: 'PREVIEW', text: 'PURCHASE - MIXED DAY', rate: [{time: 99, price: 99}]},
};
createRoot(document.getElementById('root')).render(<ProvisionPage
  provisioningApi={provisioningApi} allStationsData={[pending]} t={key => key}
  onCommand={(...args) => window.provisionCommands.push(args)}
  onNavigateToDashboard={() => {}} onNavigateToAdmin={() => {}} onLogout={() => {}} />);
