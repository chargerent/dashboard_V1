import {createRoot} from 'react-dom/client';
import KioskDetailPanel from '../../src/components/kiosk/KioskDetailPanel.jsx';
import TemplatesPage from '../../src/pages/TemplatesPage.jsx';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const params = new URLSearchParams(window.location.search);
const now = new Date();
const type = params.get('model') || 'CT12';
// US6000's inventory matched these five protruding chargers in IMG_4634.JPG.
// This fixture only records callbacks; it cannot send station commands.
const absentPositions = [1, 3, 4, 7, 12];
const kiosk = {
  stationid: 'CTS12-SAMPLE',
  isNewSchema: true,
  hardware: {type, modules: 1},
  modules: [{
    id: 'sample-cabinet',
    lastUpdated: now.toISOString(),
    output: true,
    slots: Array.from({length: type === 'CT4' ? 4 : 12}, (_, index) => {
      const position = index + 1;
      const present = !absentPositions.includes(position);
      return {position, sn: present ? `SAMPLE-${position}` : '', status: present ? 1 : 0,
        batteryLevel: present ? 100 : null, isLocked: false, sstat: present ? '0F' : '0C'};
    }),
  }],
};
const clientInfo = {features: {}, commands: {eject: true, lock: true}};
const t = key => translations.en[key] || key;

createRoot(document.getElementById('root')).render(params.get('template') === '1'
  ? <TemplatesPage currentUser={{username: 'chargerent'}} t={t}/>
  : <main className="mx-auto max-w-md bg-slate-100 p-3">
    <h1 className="mb-2 text-xl font-bold">CTS12 slot layout</h1>
    <p className="mb-2 text-sm text-slate-600">Local sample matching the photographed inventory</p>
    <KioskDetailPanel kiosk={kiosk} clientInfo={clientInfo} isVisible mockNow={now} t={t}
      onSlotClick={(...args) => { window.__lastSlotEject = args; }}
      onLockSlot={(...args) => { window.__lastSlotLock = args; }}
      onCommand={() => {}} pendingSlots={[]} ejectingSlots={[]} failedEjectSlots={[]} lockingSlots={[]}/>
  </main>);
