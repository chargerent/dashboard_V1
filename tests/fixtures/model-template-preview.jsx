import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CheckoutPanel} from '../../src/integrated-media/CheckoutPreview.jsx';
import {selectScreenTemplate} from '../../src/integrated-media/screenTemplates.js';
import {defaultStripeUi} from '../../src/integrated-media/stripeUi.js';
import '../../src/integrated-media/media-studio.css';
const q=new URLSearchParams(location.search),model=q.get('model') || 'CK40',portrait=['CK24','CK40'].includes(model);
const w=Number(q.get('width')) || (portrait?1080:1280),h=Number(q.get('height')) || (portrait?1920:800);
const template=selectScreenTemplate(w,h,{kioskModel:model});
const offer={currency:'usd',amountCents:100,paymentAmountCents:100,buyPriceCents:portrait?5500:100,initialAmountCents:0,
  initialPeriodHours:24,overdueDays:portrait?1:30,availableCount:3,canRent:true,gateway:'STRIPE',gatewayOption:'INITIALPRICE',
  planCode:q.get('plan') || 'EVENT_SIMPLE',touch:q.get('touch')==='true',paymentRequired:true,reader:{status:'ready'}};
window.modelFixture={model,w,h};
function Fixture(){
  const [stage,setStage]=useState(q.get('stage') || 'waiting_for_card'),[language,setLanguage]=useState(q.get('language') || 'en');
  const profile=defaultStripeUi();
  if(q.get('page'))profile.pages=[{id:'venue',name:'Venue',enabled:true,locales:{en:{title:'Welcome to the event',body:'Keep your phone charged throughout your visit.',nextLabel:'Continue'}}}];
  const receipt='https://chargerentstations.com/media-kiosk/receipt/QA-RECEIPT?key=qa-fixture';
  return <div data-testid="model-canvas" style={{position:'relative',width:w,height:h,background:'#ebeff3','--ms-preview-pixel':'1px'}}>
    <CheckoutPanel checkout={{stationId:'QA1200',offer,connected:true,liveTerminalEnabled:true,interaction:{phase:stage==='returned'?'succeeded':stage,moneyStatus:stage==='returned'?'refunded':'authorized',slot:2,transactionId:'QA-RECEIPT',receiptUrl:receipt}}}
      previewOnly previewStage={stage} previewPageId={q.get('page') || undefined} previewLanguage={language} previewStageChange={setStage} previewLanguageChange={setLanguage}
      stripeUi={profile} height={Number(q.get('fraction')) || .16} fontScale={Number(q.get('fontScale')) || 1} viewportWidth={w} viewportHeight={h} screenTemplate={template}/>
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
