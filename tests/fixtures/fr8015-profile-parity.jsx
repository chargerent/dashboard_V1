import {RenderedCardMetrics} from './RenderedCardMetrics.jsx';
import {createRoot} from 'react-dom/client';
import {CheckoutPanel} from '../../src/integrated-media/CheckoutPreview.jsx';
import {selectScreenTemplate} from '../../src/integrated-media/screenTemplates.js';
import fr8015 from './fr8015-exact-fixture.json';

const fixture = window.exactProfileParityFixture || fr8015;
import '../../src/index.css';
import '../../src/integrated-media/media-studio.css';

const query=new URLSearchParams(location.search);
const stage=query.get('stage') || 'ready',language=query.get('language') || 'en';
const {width,height,fontScale,kioskModel}=fixture.screen;
const directTap=fixture.offer.touch===false && fixture.offer.paymentRequired!==false;
// These controls are unavailable in the reader-only editor. A request during
// reader setup keeps the Please wait card visible on the kiosk.
const requestIsUnavailable=directTap && ['information','terms','map'].includes(stage);
const previewStage=requestIsUnavailable?'please_wait':stage;
const offer={...fixture.offer};
if(stage==='sold_out'){offer.availableCount=0;offer.canRent=false;}
const receipt='https://chargerentstations.com/media-kiosk/receipt/PARITY-FIXTURE?key=local-fixture';
const interaction={phase:stage==='returned'?'succeeded':stage,moneyStatus:stage==='returned'?'refunded':stage==='succeeded'?'authorized':['cancelled','failed','declined'].includes(stage)?'voided':'pending',
  amountCents:offer.amountCents,currency:offer.currency,slot:2,returnSlot:2,transactionId:'PARITY-FIXTURE',receiptUrl:receipt};
window.parityFixture={releaseId:fixture.releaseId,stage,language,screen:fixture.screen};
createRoot(document.getElementById('root')).render(
  <><div style={{position:'relative',width,height,background:'#fff','--ms-preview-pixel':'1px',fontFamily:'Roboto,Arial,sans-serif'}}>
    <CheckoutPanel checkout={{stationId:fixture.stationId,stationBrand:fixture.stationBrand,kioskModel,offer,connected:true,liveTerminalEnabled:true,interaction}}
      previewOnly previewStage={previewStage} previewLanguage={language} stripeUi={fixture.profile.stripeUi}
      height={fixture.profile.checkout.height} viewportWidth={width} viewportHeight={height} fontScale={fontScale}
      screenTemplate={selectScreenTemplate(width,height,{kioskModel})}/>
  </div><RenderedCardMetrics/></>);
