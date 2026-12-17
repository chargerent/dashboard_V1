import {createRoot} from 'react-dom/client';
import KioskDetailPanel from '../../src/components/kiosk/KioskDetailPanel.jsx';
import ConfirmationModal from '../../src/components/UI/ConfirmationModal.jsx';
import useKioskCommandFlow from '../../src/hooks/useKioskCommandFlow.js';
import TemplatesPage from '../../src/pages/TemplatesPage.jsx';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const params = new URLSearchParams(window.location.search);
const now = new Date();
const type = params.get('model') || 'CTS12';
const hardwareModel = params.get('hardwareModel');
const isCTS12 = type === 'CTS12' || hardwareModel === 'CTS12';
const moduleCount = Number(params.get('modules')) || 1;
const slotsPerModule = Number(params.get('positions')) || (type === 'CT4' ? 4 : 12);
// US6000's inventory matched these five protruding chargers in IMG_4634.JPG.
const absentPositions = [1, 3, 4, 7, 12];
const kiosk = {
  stationid: `${isCTS12 ? 'CTS12' : type}-SAMPLE`,
  hardware: {type, modules: moduleCount, ...(hardwareModel ? {model: hardwareModel} : {}),
    ...(isCTS12 ? {vendor: 'lita', checkoutExecution: 'local'} : {})},
  modules: Array.from({length: moduleCount}, (_, index) => ({
    id: moduleCount === 1 ? 'sample-cabinet' : `sample-board-${index + 1}`,
    lastUpdated: now.toISOString(),
    output: true,
    slots: Array.from({length: slotsPerModule}, (_, slotIndex) => {
      const position = slotIndex + 1;
      const absolutePosition = index * slotsPerModule + position;
      const present = !absentPositions.includes(absolutePosition);
      return {position, sn: present ? (isCTS12 ? `SAMPLE-${absolutePosition}` : 40850000 + absolutePosition) : '', status: present ? 1 : 0,
        batteryLevel: present ? 100 : null, isLocked: false, sstat: present ? '0F' : '0C'};
    }),
  })),
};
const clientInfo = {features: {}, commands: {eject: true, lock: true}};
const t = key => translations.en[key] || key;

function SlotLayoutFixture() {
  const flow = useKioskCommandFlow({
    allStationsData: [kiosk], t, setEjectingSlots: () => {}, manageIgnoredKiosk: () => {},
    // Capture the command after confirmation without sending any kiosk traffic.
    onCommand: (stationid, action, moduleid, _provisionid, _uiVersion, details) => {
      window.__lastSlotCommand = {stationid, action, moduleid, ...details};
    },
  });

  return <main className="mx-auto max-w-md bg-slate-100 p-3">
    <h1 className="mb-2 text-xl font-bold">{kiosk.stationid} slot layout</h1>
    {flow.commandModalOpen && <ConfirmationModal isOpen details={flow.commandDetails} t={t}
      onClose={() => flow.setCommandModalOpen(false)} onConfirm={flow.handleSendCommand}/>}
    <KioskDetailPanel kiosk={kiosk} clientInfo={clientInfo} isVisible mockNow={now} t={t}
      onSlotClick={flow.handleSlotClick} onLockSlot={flow.handleLockSlotClick}
      onCommand={flow.handleGeneralCommand} pendingSlots={[]} ejectingSlots={[]} failedEjectSlots={[]} lockingSlots={[]}/>
  </main>;
}

createRoot(document.getElementById('root')).render(params.get('template') === '1'
  ? <TemplatesPage currentUser={{username: 'chargerent'}} t={t}/>
  : <SlotLayoutFixture/>);
