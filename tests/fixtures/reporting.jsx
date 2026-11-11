import {createRoot} from 'react-dom/client';
import ReportingPage from '../../src/pages/ReportingPage.jsx';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const clientId = params.get('client') || 'PHXZOO';
const isAdmin = params.get('role') === 'admin';
const role = params.get('role') || 'user';
const stationIds = params.has('largeFleet') ? Array.from({length: 12}, (_, index) => `US${8000 + index}`)
  : clientId === 'STLZOO' ? ['US0104', 'US0105', 'US0106', 'US0092'] : ['US0061', 'US0939'];
const stations = stationIds.map((stationid, index) => ({
  stationid,
  info: {client: clientId, rep: 'PARTNER', country: 'US', location: 'ZOO', place: `DESK ${index + 1}`},
  ...(params.has('transferred') && index === 0 ? {clientAssignment: {assignedAt: '2026-10-15T12:00:00.000Z'}} : {}),
}));

window.__reportingHarness = {
  requests: [],
  getDocs(query) {
    return new Promise((resolve, reject) => {
      this.requests.push({query, resolve: rows => resolve({docs: rows.map((data, index) => ({id: `rental-${data.rentalStationid}-${index}`, data: () => data}))}), reject});
    });
  },
  finish(index, rows) {
    const filter = this.requests[index].query.filters.find(filter => filter.field === 'rentalStationid');
    const selectedIds = filter.op === 'in' ? filter.value : [filter.value];
    this.requests[index].resolve(rows || selectedIds.map(rentalStationid => ({rentalStationid, rentalLocation: 'ZOO', rentalTime: '2026-10-20T12:00:00.000Z', status: 'returned', totalCharged: 6, symbol: '$'})));
  },
  fail(index) {
    this.requests[index].reject(Object.assign(new Error('Missing or insufficient permissions.'), {code: 'permission-denied'}));
  },
};

createRoot(document.getElementById('root')).render(<ReportingPage
  clientInfo={{clientId: role === 'partner' ? 'PARTNER' : clientId, username: clientId.toLowerCase(), isAdmin, role, commission: 34, features: {reporting: true, rentals: false}}}
  allStationsData={stations}
  userMode={!isAdmin && role !== 'partner'}
  t={key => translations.en[key] || key}
  onNavigateToAnalytics={() => {window.__reportingHarness.analyticsOpened = true;}}
/>);
