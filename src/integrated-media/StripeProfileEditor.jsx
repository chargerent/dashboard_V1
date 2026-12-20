import {createPortal} from 'react-dom';
import {useFloatingCardPopup} from './useFloatingCardPopup.js';
import {checkoutLayoutCardId} from '../../functions/checkoutCardLayouts.mjs';
import {AddedFieldsEditor,CardFieldControls,CardTimeoutEditor} from './CardLayoutFields.jsx';
import VariableTextField from './VariableTextField.jsx';
import {CHECKOUT_VARIABLES,PRICING_VARIABLES,HELP_URL_VARIABLES} from './templateVariables.js';
import StationBrandBackground from './StationBrandBackground.jsx';
import {useMediaAssetUrl} from './mediaAssetUrl.js';
import {mediaFetch} from './mediaApi.js';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {CheckoutPanel} from './CheckoutPreview.jsx';
import ScreenTimeoutField from './ScreenTimeoutField.jsx';
import {ReceiptPageFields,ReceiptPagePreview} from './ReceiptPageEditor.jsx';
import {checkoutMoney,checkoutReviewPriceSummary,floatingCheckoutGeometry,directTapCheckoutGeometry} from './checkoutFlow.js';
import {previewPaymentHeight} from './mediaLayout.js';
import {reportedPreviewScreen,previewScreenTemplate} from './previewScreen.js';
import {howItWorksOfferFromKiosk,checkoutHowItWorksGeometry} from './howItWorks.js';
import {editorPreviewOffer,editorPreviewStage,editorPreviewSections,rentReturnEditorKeys} from './checkoutEditorPreview.js';
import './media-studio.css';
import {DashboardIcon as Icon} from './DashboardIcons.jsx';
import {STRIPE_UI_LANGUAGES as STRIPE_LANGUAGES, STRIPE_UI_FIELDS, STRIPE_UI_COLORS as STRIPE_THEME_FIELDS, RENT_RETURN_PLANS, RENT_RETURN_TEXT_KEYS, RETURN_INSTRUCTION_FIELDS, rentReturnOverrides, defaultStripeUi as createStripeUi, validateStripeUi as normalizeStripeUi} from './stripeUi.js';

const SECTION_META = [
  {key:'start',label:'Start'}, {key:'ready',label:'Rent / Return'}, {key:'sold_out',label:'Sold out'}, {key:'information',label:'How it works'},
  {key:'returning',label:'Return instructions'}, {key:'returned',label:'Return complete'},
  {key:'review',label:'Rental review'}, {key:'waiting_for_card',label:'Payment'},
  {key:'loading',label:'Loading'}, {key:'please_wait',label:'Please wait'}, {key:'preparing_payment',label:'Preparing payment'}, {key:'checking_charger',label:'Checking availability'}, {key:'authorizing',label:'Authorizing'}, {key:'cancelling_payment',label:'Cancelling payment'},
  {key:'dispensing',label:'Releasing charger'}, {key:'succeeded',label:'Rental complete'},
  {key:'terms',label:'Terms'}, {key:'map',label:'Map'},
  {key:'failed',label:'Release failed'}, {key:'declined',label:'Card declined'}, {key:'cancelled',label:'Cancelled'}, {key:'out_of_order',label:'Out of order'},
  {key:'popups',label:'Confirmation messages',previewStage:'start'}, {key:'shared',label:'Shared buttons',previewStage:'start'},
];
const COMMON_SECTIONS = {
  brand:'ready',start:'start',language:'start',pricing:'review',information:'information',support:'information',helpTitle:'ready',helpScan:'ready',
  helpTermsTitle:'ready',touchBorrowTitle:'ready',eventFreeDay:'ready',eventLateDay:'ready',eventLateDays:'ready',eventNotReturned:'ready',
  touchConsent:'ready',touchHold:'ready',touchUpfrontPayment:'ready',returnAnySlot:'succeeded',returnInstructions:'succeeded',returnConfirmationHint:'succeeded',eventBorrowTitle:'waiting_for_card',
  rent:'ready',return:'ready',availability:'ready',availabilityUnavailable:'ready',unavailable:'out_of_order',returnPending:'returning',continue:'review',consent:'review',terms:'terms',termsButton:'terms',
  readerReady:'waiting_for_card',readerUnavailable:'waiting_for_card',cancel:'waiting_for_card',
  connecting:'loading',connectionLost:'shared',starting:'loading',checkingStatus:'loading',waitingSlot:'dispensing',
  settlementRefunded:'returned',returnConfirmed:'returned',returnSlot:'returned',receiptScan:'returned',receiptPending:'returned',settlementVoided:'cancelled',settlementCaptured:'succeeded',settlementAuthorized:'dispensing',
  errorGeneric:'failed',offerChanged:'review',map:'map',retry:'failed',done:'succeeded',back:'shared',openLink:'shared',linkUnavailable:'shared',
};
const AUTO_HOW_IT_WORKS_FIELDS=/^information\.(rent|card|scanner|phone|return)(Title|Body)$|^information\.body$/;
const STRIPE_FIELDS = STRIPE_UI_FIELDS.filter(field => !field.key.startsWith('recovering.') && !AUTO_HOW_IT_WORKS_FIELDS.test(field.key) && !['brand','support','receipt','receipt.title','receipt.body','tap','insert','demoTap','demoScan','demoNotice','start.title','start.body','settlementRefunded','returnConfirmed','popup.return','popup.failure','touchUpfrontPayment'].includes(field.key)).map(field => {
  const prefix = field.key.split('.')[0];
  const group = COMMON_SECTIONS[field.key] || (prefix === 'popup' ? 'popups' : SECTION_META.some(section => section.key === prefix) ? prefix : 'shared');
  const editorCopy=field.key==='pricing'
    ? {label:'Fallback price summary',hint:'Used only when a live station offer is unavailable. Kiosks with live pricing show the generated offer summary instead.'}
    : field.key==='offerChanged'
      ? {label:'Offer updated warning',hint:'Shown only if the station price or rental terms change after a guest opens this page. Their consent is cleared so they can review the updated offer.'}
      : {};
  return {...field,...editorCopy,group};
});
const sectionLabel = key => SECTION_META.find(section => section.key === key)?.label || key;
const previewStageFor = key => SECTION_META.find(section => section.key === key)?.previewStage || key;
const OPTIONAL_PAGES = [
  {key:'language',label:'Language selector',section:'start'}, {key:'information',label:'How it works',section:'information'},
  {key:'terms',label:'Terms',section:'terms'}, {key:'map',label:'Map',section:'map'},
];

const inputClass = 'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-cyan-500 focus:ring-4 focus:ring-cyan-500/10';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40';

function Field({label, children, hint}) {
  return <label className="block text-sm font-semibold text-slate-700">{label}{children}{hint && <span className="mt-1.5 block text-xs font-normal leading-5 text-slate-500">{hint}</span>}</label>;
}
const PREVIEW_OFFER = {currency:'usd', amountCents:500, depositAmountCents:500, rentalFeeCents:100, refundAmountCents:400, availableCount:4, canRent:true, gateway:'STRIPE', reader:{status:'ready'}};

function MediaPreviewZone({zone, assets, width, height}) {
  const [index,setIndex] = useState(0);
  const items = zone.items || [];
  const signature = JSON.stringify(items);
  const item = items[index % (items.length || 1)];
  const asset = assets[item?.assetId];
  const isVideo = asset?.mimeType?.startsWith('video/');
  useEffect(() => {setIndex(0);}, [signature]);
  useEffect(() => {
    if (!item || isVideo) return;
    const timer = window.setTimeout(() => setIndex(value => (value+1) % items.length), item.durationMs || 10000);
    return () => window.clearTimeout(timer);
  }, [index, item?.assetId, item?.durationMs, isVideo, items.length]);
  const rotated = item?.rotation === 90 || item?.rotation === 270;
  const mediaStyle = {position:'absolute', left:'50%', top:'50%', width:rotated?height:width, height:rotated?width:height, maxWidth:'none', maxHeight:'none', objectFit:item?.fit || 'contain', transform:`translate(-50%,-50%) rotate(${item?.rotation || 0}deg)`};
  const url = useMediaAssetUrl(asset);
  return <div style={{position:'absolute',left:zone.x*width/zone.width,top:zone.y*height/zone.height,width,height,overflow:'hidden',background:zone.background || 'transparent'}}>
    {zone.type === 'text' ? <div style={{display:'flex',alignItems:'center',justifyContent:'center',width:'100%',height:'100%',padding:'24px 28px',fontSize:29,color:'#fff',textAlign:'center',whiteSpace:'pre-wrap'}}>{zone.text}</div> : asset ? isVideo ? <video key={`${asset.id}-${index}`} src={url || undefined} style={mediaStyle} autoPlay muted playsInline loop={items.length === 1} onEnded={() => setIndex(value => (value+1) % items.length)}/> : <img src={url || undefined} alt={asset.name || ''} style={mediaStyle}/> : <div style={{display:'grid',placeItems:'center',height:'100%',fontSize:30,color:'#94a3b8'}}>No media assigned</div>}
  </div>;
}

function previewGeometry(manifest,stage,offer={},screen) {
  const {width:screenWidth,height:screenHeight,reported,template,fontScale,templateMismatch,rendererMismatch} = previewScreenTemplate(screen,manifest?.orientation,manifest?.kioskModel);
  const fraction = previewPaymentHeight(manifest?.checkout);
  const base=checkoutHowItWorksGeometry(floatingCheckoutGeometry(screenWidth,screenHeight,fraction,fontScale,template),screenWidth,screenHeight,stage);
  const {expandedHeight:paymentHeight,idleWidth,idleHeight,bottom:margin,expandedWidth}=directTapCheckoutGeometry(base,screenWidth,screenHeight,stage,offer.touch===false && offer.paymentRequired!==false);
  return {screenWidth,screenHeight,reported,template,fontScale,templateMismatch,rendererMismatch,fraction,paymentHeight,idleWidth:Math.round(idleWidth),idleHeight:Math.round(idleHeight),margin:Math.round(margin),expandedWidth:Math.round(expandedWidth),detailHeight:Math.round(Math.max(paymentHeight,idleHeight)+2*margin)};
}

function ScaledDevicePreview({profile, language, selectedPage, group, manifest, previewStationId, previewScreen, previewStage, previewOffer=PREVIEW_OFFER, paymentOnly=false, previewStageChange, previewLanguageChange, onCardMetrics}) {
  const box = useRef(null), [displayWidth,setDisplayWidth] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const Observer = box.current.ownerDocument.defaultView.ResizeObserver;
    const observer = new Observer(([entry]) => setDisplayWidth(entry.contentRect.width));
    observer.observe(box.current); return () => observer.disconnect();
  }, []);
  const stage = selectedPage ? 'page' : editorPreviewStage(previewStage || previewStageFor(group),previewOffer);
  const {screenWidth,screenHeight,template,fontScale,fraction,paymentHeight,detailHeight} = previewGeometry(manifest,stage==='ready' && previewOffer.touch===false?'touch_ready':stage,previewOffer,previewScreen);
  const canvasHeight = paymentOnly ? detailHeight : screenHeight;
  const scale = displayWidth / screenWidth;
  const assets = Object.fromEntries((manifest.assets || []).map(asset => [asset.id,asset]));
  const previewProfile = {...profile,enabledLanguages:[...new Set([...profile.enabledLanguages,language])]};
  const previewCheckout = {stationBrand:manifest.stationBrand,kioskModel:manifest.kioskModel,receiptPreview:['succeeded','returned'].includes(stage),stationId:previewStationId || manifest.stationId,offer:previewOffer, connected:true, recovering:false, liveTerminalEnabled:true, interaction:{slot:7,currency:previewOffer.currency || 'usd',amountCents:previewOffer.amountCents,...(stage === 'succeeded' ? {moneyStatus:'captured'} : {})}};
  return <div ref={box} style={{position:'relative',width:'100%',height:displayWidth?canvasHeight*scale:undefined,aspectRatio:`${screenWidth} / ${canvasHeight || 1}`,overflow:'hidden',background:manifest.background || '#000'}} data-testid={paymentOnly?'stripe-payment-detail':'stripe-device-preview'} data-screen-width={screenWidth} data-screen-height={screenHeight} data-screen-template={template.id} data-payment-fraction={fraction}>
    {displayWidth > 0 && <div data-kiosk-viewport style={{position:'absolute',top:0,left:0,width:screenWidth,height:canvasHeight,transform:`scale(${scale})`,transformOrigin:'top left','--ms-preview-pixel':'1px',fontFamily:'Roboto,Arial,sans-serif',boxSizing:'border-box'}}>
      {!paymentOnly && <div data-testid="stripe-preview-media" style={{position:'absolute',inset:0,width:screenWidth,height:screenHeight,overflow:'hidden'}}>{manifest.stationBrandBackground !== false ? <StationBrandBackground brand={manifest.stationBrand || 'chargerent'}/> : (manifest.zones || []).map(zone => <MediaPreviewZone key={zone.id} zone={zone} assets={assets} width={zone.width*screenWidth} height={zone.height*screenHeight}/>)}</div>}
      {paymentHeight > 0 && <div style={{position:'absolute',inset:0,zIndex:1,width:screenWidth,height:canvasHeight,overflow:'visible',pointerEvents:'none'}} data-testid="stripe-preview-payment-region">
        <CheckoutPanel checkout={previewCheckout} previewOnly stripeUi={previewProfile} height={fraction} previewStage={stage} previewPageId={selectedPage?.id} previewLanguage={language} previewStageChange={previewStageChange} previewLanguageChange={previewLanguageChange} viewportWidth={screenWidth} viewportHeight={screenHeight} fontScale={fontScale} screenTemplate={template} onCardMetrics={onCardMetrics}/>
      </div>}
    </div>}
  </div>;
}

function DraftPreview({profile, language, selectedPage, group, manifest, previewScreen, previewScreenLoading, previewStage, previewPopupType, previewOffer, previewStageChange, previewLanguageChange, previewStations, previewStationId, onPreviewStationChange, previewOrientation, onPreviewOrientationChange, previewMode, onPreviewModeChange, kioskTouch, manifestError, onCardMetrics, usingCampaignProfile}) {
  const popup=useFloatingCardPopup();
  const stage=selectedPage?'page':editorPreviewStage(previewStage || previewStageFor(group),previewOffer);
  const {screenWidth:width,screenHeight:height,reported,template,templateMismatch,rendererMismatch,fraction,paymentHeight,idleWidth,idleHeight,expandedWidth,margin} = previewGeometry(manifest,stage==='ready' && previewOffer.touch===false?'touch_ready':stage,previewOffer,previewScreen);
  const idle = !selectedPage && ['start','loading'].includes(stage);
  const cardSize = `${idle?idleWidth:expandedWidth} × ${idle?idleHeight:paymentHeight}`;
  const previewProps = {profile,language,selectedPage,group,manifest,previewStationId,previewScreen,previewStage,previewPopupType,previewOffer,previewStageChange,previewLanguageChange};
  return <aside className="rounded-2xl border border-slate-200 bg-slate-50 p-4 xl:sticky xl:top-4" aria-label="Stripe preview">
    <div className="flex items-center justify-between gap-2"><h3 className="font-bold text-slate-900">Screen preview</h3></div>
    {previewStations.length > 0 && <label className="mb-2 mt-2 block text-xs font-semibold text-slate-600">Kiosk
      <select aria-label="Preview kiosk" value={previewStationId} onChange={event => onPreviewStationChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800">{previewStations.map(id => <option key={id} value={id}>{id}</option>)}</select>
    </label>}
    {previewStations.length > 0 && <label className="mb-2 block text-xs font-semibold text-slate-600">Screen orientation
      <select aria-label="Preview screen orientation" value={previewOrientation} onChange={event => onPreviewOrientationChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"><option value="auto">Station screen</option><option value="landscape">Landscape display</option><option value="portrait">Portrait display</option></select>
    </label>}
    <label className="mb-2 block text-xs font-semibold text-slate-600">Interaction
      <select aria-label="Preview interaction mode" value={previewMode} onChange={event=>onPreviewModeChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"><option value="auto">Kiosk setting · {kioskTouch?'Touch':'No touch'}</option><option value="touch">Touch</option><option value="noTouch" disabled={previewOffer.paymentRequired===false}>No touch</option></select>
    </label>
    <p className="mb-2 text-xs leading-5 text-slate-600">{previewOffer.touch===false?'No touch · card reader, no screen buttons':'Touch · on-screen buttons'} · {RENT_RETURN_PLANS.find(({key})=>key===previewOffer.planCode)?.label || 'Station pricing'}</p>
    {previewMode!=='auto' && <p className="mb-2 text-xs text-slate-500">Preview setting. The kiosk’s Touch setting is unchanged.</p>}
    {previewOffer.previewExample && <p className="mb-2 text-xs text-amber-800">Example amounts for this rate tab. The selected kiosk uses a different pricing mode.</p>}
    {previewOrientation !== 'auto' && <p className="mb-2 text-xs text-slate-500">Preview-only display setting; the kiosk campaign is unchanged.</p>}
    {usingCampaignProfile && <p className="mb-2 text-xs text-slate-600">Showing this kiosk’s published campaign settings. Profile edits open the draft preview.</p>}
    {manifestError && <p role="status" className="mb-2 text-xs text-amber-700">{manifestError}</p>}
    <p className="mb-3 mt-1 text-xs text-slate-500">{STRIPE_LANGUAGES.find(item => item.key === language)?.label} · {selectedPage?.name || sectionLabel(group)}</p>
    <>
      <div className="overflow-hidden rounded-lg border border-slate-200 shadow-sm"><ScaledDevicePreview {...previewProps} onCardMetrics={onCardMetrics}/></div>
      <p className="mt-3 text-xs font-semibold text-slate-700">{width} × {height} · {reported?'full-screen media':'example canvas'}</p>
      <p className="mt-1 text-xs text-slate-500" data-testid="preview-screen-source">{reported?`Screen size reported by ${previewStationId}.`:previewScreenLoading?'Loading the station’s screen size…':'Station screen size unavailable. Using an example canvas.'}</p>
      <p className="mt-1 text-xs font-semibold text-slate-700" data-testid="preview-screen-template">{template.label} · v{template.revision}</p>
      {!template.recognized && <p className="mt-1 text-xs text-amber-800">This kiosk model needs its own template. Showing the adaptive fallback.</p>}
      {(templateMismatch || rendererMismatch) && <p className="mt-1 text-xs text-amber-800">{rendererMismatch?"This station uses an older or different card renderer. Install app build 157 or newer before comparing it with this preview.":"The station reports a different screen template version. Update the app to match this preview."}</p>}
      {fraction > 0 && <p className="mt-1 text-xs leading-5 text-slate-600">{idle?'Start':'Expanded checkout'} card: {cardSize} px · {margin} px from the bottom.</p>}
      {fraction > 0 ? <button type="button" onClick={popup.open} className={`${buttonClass} mt-3 w-full`}><Icon name="display" size={16}/>Enlarge floating card</button> : <p className="mt-3 text-xs leading-5 text-slate-500">The checkout card is disabled in the published media layout.</p>}
    </>
    {popup.blocked && <p role="status" className="mt-2 text-xs text-amber-800">Allow pop-ups for this site, then select Enlarge floating card again.</p>}
    {popup.container && manifest && createPortal(
      <main aria-label="Enlarged payment preview" className="min-h-screen bg-slate-100 p-4 sm:p-6">
        <div className="mx-auto max-w-6xl rounded-2xl bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div><h1 className="font-bold text-slate-900">Floating card preview</h1>
              <p className="mt-1 text-sm text-slate-600">{previewStationId ? `${previewStationId} · ` : ''}{selectedPage?.name || sectionLabel(group)} · {cardSize} px</p>
              <p className="mt-1 text-xs text-slate-500">Keep editing in the dashboard. This window follows your draft.</p>
            </div>
            <button type="button" className={buttonClass} onClick={popup.close} aria-label="Close enlarged payment preview"><Icon name="close" size={18}/>Close</button>
          </div>
          <div className="overflow-hidden rounded-lg border border-slate-200"><ScaledDevicePreview {...previewProps} paymentOnly/></div>
        </div>
      </main>, popup.container
    )}
  </aside>;
}

export default function StripeProfileEditor({value, checkout, onCheckoutChange, onChange, receiptPage, onReceiptPageChange, receiptPageServiceReady = true, receiptLogoFile, onReceiptLogoFileChange, onReceiptLogoCheckingChange, receiptLogoUploadEnabled, receiptBrandName, disabled = false, manifest: providedManifest, previewStations = [], previewKiosks = [], previewOffer, listPreviewDevices, hasAppDraft=true}) {
  const draft = useMemo(() => {
    try { return normalizeStripeUi(value || createStripeUi()); }
    catch { return value || createStripeUi(); }
  }, [value]);
  const stationIds = previewStations.filter(id => typeof id === 'string' && /^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(id));
  const stationKey = stationIds.join(',');
  const [previewStationId, setPreviewStationId] = useState(stationIds[0] || '');
  const [screenReports, setScreenReports] = useState({key:'',screens:{},loading:false});
  useEffect(() => {
    let current = true;
    setScreenReports({key:stationKey,screens:{},loading:!!listPreviewDevices && !!stationKey});
    if (!listPreviewDevices || !stationKey) return () => {current=false;};
    Promise.resolve().then(() => listPreviewDevices()).then(result => {
      if (current) setScreenReports({key:stationKey,loading:false,
        screens:Object.fromEntries(stationKey.split(',').map(id => [id,reportedPreviewScreen(result?.devices,id)]))});
    }).catch(() => {if (current) setScreenReports({key:stationKey,screens:{},loading:false});});
    return () => {current=false;};
  }, [listPreviewDevices, stationKey]);
  const previewScreen = screenReports.key === stationKey ? screenReports.screens[previewStationId] : null;
  const previewScreenLoading = !!listPreviewDevices && (screenReports.key !== stationKey || screenReports.loading);
  const selectedKiosk=previewKiosks.find(kiosk=>String(kiosk.stationid || kiosk.stationId || '').trim().toUpperCase()===previewStationId);
  const kioskOffer=previewOffer || (selectedKiosk?howItWorksOfferFromKiosk(selectedKiosk):{...PREVIEW_OFFER,gateway:'',reader:{status:'ready'}});
  const [previewMode,setPreviewMode]=useState('auto'),[previewPlan,setPreviewPlan]=useState('auto');
  const currentPreviewOffer=editorPreviewOffer(kioskOffer,{mode:previewMode,plan:previewPlan});
  const directTap=currentPreviewOffer.touch===false && currentPreviewOffer.paymentRequired!==false;
  const currentPlan=currentPreviewOffer.planCode;
  const [previewOrientation, setPreviewOrientation] = useState('auto');
  const [manifestResponse, setManifestResponse] = useState(null);
  const stationManifest = stationIds.includes(previewStationId) && manifestResponse?.stationId === previewStationId ? manifestResponse.manifest : null;
  const campaignProfile = useMemo(()=>{
    if(hasAppDraft || !stationManifest?.stripeUi || stationManifest.clientProfile) return null;
    try { return normalizeStripeUi(stationManifest.stripeUi); }
    catch { return null; }
  },[hasAppDraft,stationManifest]);
  const [manifestError, setManifestError] = useState('');
  useEffect(() => {
    if (!stationIds.includes(previewStationId)) setPreviewStationId(stationIds[0] || '');
  }, [stationKey, previewStationId]);
  useEffect(() => {
    if (providedManifest || !previewStationId) return;
    const controller = new AbortController();
    setManifestResponse(null); setManifestError('');
    mediaFetch(`/api/stations/${previewStationId}/manifest`, {signal: controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error(`Kiosk preview unavailable (${response.status}).`);
        const value = await response.json();
        if (!value.manifest || !['portrait','landscape'].includes(value.manifest.orientation)) throw new Error('Kiosk preview layout is unavailable.');
        if (value.manifest.stationId && value.manifest.stationId !== previewStationId) throw new Error('Kiosk preview belongs to another station.');
        if (!controller.signal.aborted) setManifestResponse({stationId:previewStationId,manifest:value.manifest});
      })
      .catch(error => {if (!controller.signal.aborted) setManifestError(error.message);});
    return () => controller.abort();
  }, [providedManifest, previewStationId]);
  useEffect(() => {
    if (!previewStationId) return;
    const saved = window.localStorage.getItem(`chargerent-preview-orientation:${previewStationId}`);
    setPreviewOrientation(['portrait','landscape'].includes(saved) ? saved : 'auto');
  }, [previewStationId]);
  const changePreviewOrientation = (value) => {
    setPreviewOrientation(value);
    if (previewStationId) {
      if (value === 'auto') window.localStorage.removeItem(`chargerent-preview-orientation:${previewStationId}`);
      else window.localStorage.setItem(`chargerent-preview-orientation:${previewStationId}`, value);
    }
  };
  const manifest = useMemo(() => ({...(providedManifest || stationManifest || {
    revision: 0,
    orientation: undefined,
    background: '#000000',
    assets: [],
    zones: [],
  }), ...(selectedKiosk ? {stationBrand: selectedKiosk.stationBrand || 'chargerent',kioskModel: selectedKiosk.hardware?.type || selectedKiosk.model || (providedManifest || stationManifest)?.kioskModel || ''} : {}), ...(previewOrientation === 'auto' ? (previewScreen?{orientation:previewScreen.height>previewScreen.width?'portrait':'landscape'}:{}) : {orientation: previewOrientation}), checkout: campaignProfile ? stationManifest.checkout : {...(providedManifest || stationManifest)?.checkout, ...checkout, enabled: true}}), [checkout, providedManifest, stationManifest, campaignProfile, previewOrientation, selectedKiosk?.stationBrand, selectedKiosk?.hardware?.type, selectedKiosk?.model, previewScreen]);
  const [tab, setTab] = useState('Text');
  const [language, setLanguage] = useState('en');
  const [group, setGroup] = useState('start');
  const [previewPopupType, setPreviewPopupType] = useState('rental_complete');
  const [selectedPageId, setSelectedPageId] = useState('');
  const [query, setQuery] = useState('');
  const [cardMetrics, setCardMetrics] = useState(null);
  const reportCardMetrics = useCallback(next=>setCardMetrics(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next), []);
  const [confirmRemove, setConfirmRemove] = useState('');
  const sharedCardStyle = ['CTS12','CK40'].includes(previewScreenTemplate(previewScreen,manifest?.orientation,manifest?.kioskModel).template.model);
  const groups = editorPreviewSections(SECTION_META,currentPreviewOffer).filter(section => (!sharedCardStyle || section.key!=='out_of_order' && (!directTap || section.key!=='loading')) && (section.key==='ready' || STRIPE_FIELDS.some(field => field.group === section.key))).map(section => section.key);
  useEffect(()=>{if(!groups.includes(group))setGroup(sharedCardStyle && group==='out_of_order'?'sold_out':'ready');},[directTap,group,sharedCardStyle]);
  const validation = useMemo(() => {if (!draft) return ''; try {normalizeStripeUi(draft); return '';} catch (failure) {return failure.message;}}, [draft]);
  const page = draft?.pages.find(item => item.id === selectedPageId) || draft?.pages[0];
  const cardKey=checkoutLayoutCardId(group,tab==='Pages' && !directTap?page?.id:null);
  const cardLayout=draft.cardLayouts?.[cardKey] || {};
  const paymentIconsVisible=cardLayout.fields?.paymentIcons?.hidden!==true;
  const metrics=cardMetrics?.cardId===cardKey?cardMetrics:null;
  const editableCard=!['popups','shared'].includes(group) || tab==='Pages';
  const rateCopy=rentReturnOverrides(draft,language,currentPlan,!directTap);
  const usesRateCopy=key=>RETURN_INSTRUCTION_FIELDS.includes(key) || group==='ready' && RENT_RETURN_TEXT_KEYS.includes(key);
  const fieldValue=key=>usesRateCopy(key)?(rateCopy[key] ?? (key==='pricing'?'{rateSummary}':draft.locales[language]?.[key]) ?? ''):draft.locales[language]?.[key] || '';
  const readyFields=rentReturnEditorKeys(currentPreviewOffer,draft.navigation).map(key=>({...STRIPE_UI_FIELDS.find(field=>field.key===key),...(key==='pricing'?{label:'Pricing summary',hint:'Use {rateSummary} for the configured rates, {deposit} for the card amount, or {eventCharge} for the non-return price. Amounts follow station pricing.'}:{})}));
  const hasReturnInstructions=['sold_out','out_of_order','returning'].includes(group) || directTap && group==='succeeded';
  const returnFields=hasReturnInstructions?RETURN_INSTRUCTION_FIELDS.map(key=>STRIPE_UI_FIELDS.find(field=>field.key===key)):[];
  const unavailableFields=[...STRIPE_FIELDS.filter(field=>field.group==='out_of_order'),...[directTap?'helpTermsTitle':'helpTitle','helpScan'].map(key=>STRIPE_UI_FIELDS.find(field=>field.key===key))];
  const liveReviewPricing=Array.isArray(currentPreviewOffer.pricingLines) && currentPreviewOffer.pricingLines.some(line=>typeof line==='string' && line.trim());
  const previewDeposit=checkoutMoney(currentPreviewOffer.depositAmountCents ?? currentPreviewOffer.amountCents,currentPreviewOffer.currency || 'usd',language);
  const reviewPriceSummary=checkoutReviewPriceSummary({liveTerminalEnabled:true,offer:currentPreviewOffer,deposit:previewDeposit,fallback:fieldValue('pricing')});
  const groupFields=group==='ready'?readyFields:[
    ...(group==='out_of_order'?unavailableFields:STRIPE_FIELDS.filter(field=>field.group===group && group!=='popups' && !RETURN_INSTRUCTION_FIELDS.includes(field.key))),
    ...returnFields,
  ];
  // Shared copy can appear on several cards. Include it on each card where it is rendered.
  const visibleFields = [...groupFields,...(editableCard?Object.keys(metrics?.fields || {}).filter(key=>!groupFields.some(field=>field.key===key)).map(key=>STRIPE_FIELDS.find(field=>field.key===key)).filter(Boolean):[])]
    .filter(field=>!(group==='review' && liveReviewPricing && field.key==='pricing'))
    .filter(field=>!sharedCardStyle || !field.key.startsWith('preparing_payment.') && (!directTap || !field.key.startsWith('loading.')))
    .filter(field=>!query || `${field.label} ${fieldValue(field.key)}`.toLowerCase().includes(query.toLowerCase()));

  const update = change => onChange?.({...draft, ...change});
  const updateText = (key, value) => {
    if(usesRateCopy(key) && RENT_RETURN_PLANS.some(({key})=>key===currentPlan)){
      const plan=draft.rentReturn?.[currentPlan] || {},mode=directTap?'noTouch':'touch';
      update({rentReturn:{...draft.rentReturn,[currentPlan]:{...plan,[mode]:{...plan[mode],[language]:{...rateCopy,[key]:value}}}}});
    }else update({locales: {...draft.locales, [language]: {...draft.locales[language], [key]: value}}});
  };
  function writeCard(patch) {
    const card=Object.fromEntries(Object.entries({...cardLayout,...patch}).filter(([,value])=>value!==undefined && (typeof value!=='object' || Object.keys(value).length)));
    const cardLayouts={...draft.cardLayouts};
    if(Object.keys(card).length)cardLayouts[cardKey]=card;
    else delete cardLayouts[cardKey];
    update({cardLayouts:Object.keys(cardLayouts).length?cardLayouts:undefined});
  }
  function writeField(key,value) {
    const fields={...cardLayout.fields};
    const clean=Object.fromEntries(Object.entries(value).filter(([,setting])=>setting!==undefined));
    if(Object.keys(clean).length)fields[key]=clean;
    else delete fields[key];
    writeCard({fields});
  }
  const builtInControls=(key,label)=>editableCard && <CardFieldControls label={label} value={cardLayout.fields?.[key]} start={metrics?.fields?.[key]} canRemove={!metrics?.fields?.[key]?.control && !['start','rent','return','done','back','continue','consent','cancel','nextLabel','loading.title','openLink','map','termsButton','information','language'].includes(key)} onChange={value=>writeField(key,value)}/>;
  const cardTimeout=<CardTimeoutEditor value={cardLayout.timeoutSeconds} defaultSeconds={draft.screenTimeoutSeconds} onChange={timeoutSeconds=>writeCard({timeoutSeconds})}/>;
  const addedFields=<AddedFieldsEditor fields={cardLayout.addedFields} metrics={metrics} language={language} onChange={value=>writeCard({addedFields:value})}/>;
  const updatePage = next => update({pages: draft.pages.map(item => item.id === next.id ? next : item)});
  const updatePageText = (key, value) => updatePage({...page, locales: {...page.locales, [language]: {...page.locales[language], [key]: value}}});
  function changePreviewStage(nextStage, nextPageId) {
    if (nextStage === 'page' && draft.pages.some(item => item.id === nextPageId)) {
      setSelectedPageId(nextPageId); setTab('Pages'); setQuery(''); return;
    }
    const nextGroup = nextStage;
    if (!SECTION_META.some(section => section.key === nextGroup)) return;
    setGroup(nextGroup); setTab('Text'); setQuery('');
  }
  function addPage() {
    const id = `page-${crypto.randomUUID().slice(0, 12)}`;
    const next = {id, name: `Page ${draft.pages.length + 1}`, enabled: true, locales: Object.fromEntries(STRIPE_LANGUAGES.map(({key}) => [key, {title: {en: 'Before you rent', fr: 'Avant de louer', es: 'Antes de alquilar'}[key], body: '', nextLabel: {en: 'Continue', fr: 'Continuer', es: 'Continuar'}[key]}]))};
    update({pages: [...draft.pages, next]}); setSelectedPageId(id); setConfirmRemove('');
  }
  function movePage(id, offset) {
    const index = draft.pages.findIndex(item => item.id === id), target = index + offset;
    if (target < 0 || target >= draft.pages.length) return;
    const pages = [...draft.pages]; [pages[index], pages[target]] = [pages[target], pages[index]]; update({pages});
  }
  return <div data-testid="stripe-profile-editor">
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Icon name="card"/>Stripe checkout</h2><p className="mt-1 text-sm text-slate-500">Saved and published with this client profile.</p></div>
    </div>
    <div className="mb-5 rounded-xl border border-cyan-100 bg-cyan-50 px-4 py-3 text-sm leading-5 text-cyan-900">These settings control the checkout screens inside the Chargerent integrated Android app. Field layout changes require kiosk app build 151 or later. Once installed, publish new layouts through this profile.</div>
    {validation && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{validation}</p>}
    <fieldset disabled={disabled} className="mb-5 grid min-w-0 gap-4 lg:grid-cols-2 disabled:opacity-60" aria-label="Checkout screen settings">
      <section className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4" aria-label="Language settings">
        <Field label="Default language"><select aria-label="Stripe default language" value={draft.defaultLanguage} onChange={event => update({defaultLanguage: event.target.value})} className={inputClass}>{STRIPE_LANGUAGES.filter(({key}) => draft.enabledLanguages.includes(key)).map(({key,label}) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <div className="mt-4 flex flex-wrap gap-4">{STRIPE_LANGUAGES.map(({key,label}) => <label key={key} className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={draft.enabledLanguages.includes(key)} disabled={key === draft.defaultLanguage} onChange={event => update({enabledLanguages: event.target.checked ? STRIPE_LANGUAGES.map(item => item.key).filter(value => value === key || draft.enabledLanguages.includes(value)) : draft.enabledLanguages.filter(value => value !== key)})} className="h-4 w-4 rounded border-slate-300 accent-cyan-700"/>{label}</label>)}</div>
        <p className="mt-3 text-xs leading-5 text-slate-500">All translations stay editable. Each language has its own text. Clear a field to hide its text.</p>
      </section>
      <ScreenTimeoutField value={draft.screenTimeoutSeconds} onChange={value=>update({screenTimeoutSeconds:value})} disabled={disabled}/>
      {onCheckoutChange && <label className="block min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 lg:col-start-2 lg:row-start-2">
        <span className="flex items-center justify-between gap-4 font-semibold"><span>Expanded panel height</span><output>{Math.round(checkout.height * 100)}%</output></span>
        <input type="range" aria-label="Expanded panel height" min="10" max="50" step="1" value={Math.round(checkout.height * 100)} disabled={disabled} onChange={event=>onCheckoutChange({...checkout,height:Number(event.target.value)/100})} className="mt-3 w-full accent-cyan-700 disabled:opacity-50"/>
        <span className="mt-2 block text-xs leading-5 text-slate-500">On CK24, this sets the height of every opened page. Longer content scrolls inside the card. Install the latest kiosk app before publishing height changes.</span>
      </label>}
      <label className="block min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 lg:col-start-1 lg:row-start-2">
        <span className="flex items-center justify-between gap-4 font-semibold"><span>Card opacity</span><output aria-label="Selected card opacity">{draft.cardOpacityPercent}%</output></span>
        <input type="range" aria-label="Card opacity" min={0} max={100} step={1} value={draft.cardOpacityPercent} disabled={disabled} onChange={event=>update({cardOpacityPercent:Number(event.target.value)})} className="mt-3 w-full accent-cyan-700 disabled:opacity-50"/>
        <span className="mt-1 flex justify-between text-xs text-slate-500"><span>Transparent</span><span>Solid</span></span>
        <span className="mt-2 block text-xs leading-5 text-slate-500">Lower the opacity to show more of the background image. Text, buttons, and QR codes stay clear.</span>
      </label>
      <section className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4 lg:col-span-2" aria-label="Boot setup settings">
        <label className="flex items-center justify-between gap-4 text-sm font-semibold text-slate-700"><span>Wi-Fi setup on boot</span><input type="checkbox" role="switch" aria-label="Wi-Fi setup on boot" checked={draft.bootWifiSetup === true} onChange={event => update({bootWifiSetup:event.target.checked})} className="h-5 w-5 accent-cyan-700"/></label>
        <p className="mt-2 text-xs leading-5 text-slate-500">At each boot, ask whether to connect to Wi-Fi. Clients can choose a network, enter its password, and complete a venue sign-in page, or choose No to open the main screen. Applies after the unit receives the published setting. Requires app version 79 or later.</p>
      </section>
    </fieldset>
    <nav aria-label="Stripe settings" className="mb-5 flex flex-wrap gap-1 border-b border-slate-100 pb-3">{['Text', 'Pages', ...(onReceiptPageChange?['Receipt page']:[]), 'Colors'].map(name => <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === name ? 'bg-cyan-50 text-cyan-800' : 'text-slate-500 hover:bg-slate-50'}`}>{name}</button>)}</nav>
    <div className={`grid items-start gap-6 ${tab==='Receipt page'?'xl:grid-cols-[minmax(0,1fr)_384px]':'xl:grid-cols-[minmax(0,1fr)_280px]'}`}>
      <fieldset disabled={disabled} className="min-w-0 disabled:opacity-60">
        {tab !== 'Colors' && <div role="tablist" aria-label="Stripe language" className="mb-5 flex gap-1 rounded-xl bg-slate-100 p-1">{STRIPE_LANGUAGES.map(({key, label}) => <button type="button" role="tab" aria-selected={language === key} key={key} onClick={() => setLanguage(key)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${language === key ? 'bg-white text-cyan-800 shadow-sm' : 'text-slate-500'}`}>{label}</button>)}</div>}
        {tab === 'Receipt page' && <>{!receiptPageServiceReady && <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">Receipt editing is available to preview. Publishing receipt text and logos requires an update to the profile service. Unchanged receipt defaults do not affect checkout publishing.</p>}<ReceiptPageFields value={receiptPage} onChange={onReceiptPageChange} language={language} logoFile={receiptLogoFile} onLogoFileChange={onReceiptLogoFileChange} onLogoCheckingChange={onReceiptLogoCheckingChange} logoUploadEnabled={receiptLogoUploadEnabled}/></>}
        {tab === 'Text' && <>
          <div className="grid gap-5 md:grid-cols-[150px_minmax(0,1fr)]">
            <label className="block text-sm font-semibold text-slate-700 md:hidden">Text section<select aria-label="Stripe text section" value={group} onChange={event => {setGroup(event.target.value); setQuery('');}} className={inputClass}>{groups.map(name => <option key={name} value={name}>{sectionLabel(name)}</option>)}</select></label>
            <nav aria-label="Stripe text sections" className="hidden space-y-1 md:block">{groups.map(name => <button key={name} type="button" aria-pressed={group === name} onClick={() => {setGroup(name); setQuery('');}} className={`w-full rounded-lg px-3 py-2 text-left text-sm font-medium ${group === name ? 'bg-cyan-50 text-cyan-800' : 'text-slate-600 hover:bg-slate-50'}`}>{sectionLabel(name)}</button>)}</nav>
            <div className="min-w-0"><p className="mb-3 text-xs leading-5 text-slate-500">Type {'{'} in a text field to choose a variable.</p><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold text-slate-900">{sectionLabel(group)}</h3><input type="search" aria-label="Find Stripe text" placeholder="Find text" value={query} onChange={event => setQuery(event.target.value)} className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-cyan-500"/></div><div className="space-y-4">
              {group === 'out_of_order' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">Guests can still return chargers. Return and help text is shared with the other screens. The QR uses the Help QR URL under Links.</p>}
              {group === 'returning' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">The kiosk waits for a confirmed charger return on this screen. Cancel goes back to Rent / Return.</p>}
              {group === 'returned' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">A confirmed return shows the returned slot and receipt QR on this completion card.</p>}
              {group === 'review' && <>
                <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">The preview and kiosk use the same generated station offer. Price text is not copied from the profile when live pricing is available.</p>
                {liveReviewPricing && <div className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-testid="live-review-price-summary">
                  <p className="text-sm font-semibold text-slate-700">Price summary shown on {previewStationId || 'the selected kiosk'}</p>
                  <p className="mt-2 text-sm leading-6 text-slate-900">{reviewPriceSummary}</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Generated from this kiosk’s current pricing. Change the kiosk pricing to change this text.</p>
                </div>}
              </>}
              {group === 'authorizing' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">With the FR8011 card reader, Authorizing keeps the Payment title and instructions while authorization runs. These Authorizing text fields apply when live terminal mode is off.</p>}
              {group === 'loading' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">During startup the FR8011 card stays compact and Start is disabled. Loading title and body are not visible in that compact state.</p>}
              {group === 'popups' && <div className="rounded-xl border border-cyan-100 bg-cyan-50 p-3">
                <div role="tablist" aria-label="Confirmation preview scenario" className="flex gap-1 rounded-lg bg-white p-1">
                  {[["rental_complete","Rental complete"],["rental_failed","Release failed"],["charger_returned","Return complete"]].map(([type,label]) => <button type="button" role="tab" aria-selected={previewPopupType === type} key={type} onClick={() => setPreviewPopupType(type)} className={`flex-1 rounded-md px-2 py-2 text-xs font-semibold ${previewPopupType === type ? 'bg-cyan-100 text-cyan-900' : 'text-slate-500'}`}>{label}</button>)}
                </div>
                <p className="mt-2 text-xs leading-5 text-cyan-900">Rental complete, Release failed, and Return complete use the current checkout cards. Edit each card’s text below. Legacy popup text remains in saved profiles for compatibility.</p>
                <button type="button" onClick={() => {setGroup(previewPopupType === 'rental_complete' ? 'succeeded' : previewPopupType === 'rental_failed' ? 'failed' : 'returned');setQuery('');}} className={`${buttonClass} mt-3 w-full`}>Edit {previewPopupType === 'rental_complete' ? 'Rental complete' : previewPopupType === 'rental_failed' ? 'Release failed' : 'Return complete'} card text</button>
              </div>}
              {['returned','succeeded'].includes(group) && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">The receipt QR is generated for the successful transaction and updates after return.</p>}
              {group === 'ready' && <>
                <button type="button" role="switch" aria-checked={paymentIconsVisible} aria-label="Show accepted payment icons" disabled={disabled} onClick={()=>writeField('paymentIcons',paymentIconsVisible?{hidden:true}:{})}
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${paymentIconsVisible?'border-emerald-200 bg-emerald-50 text-emerald-700':'border-slate-200 bg-slate-100 text-slate-600'}`}>
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full ${paymentIconsVisible?'bg-emerald-500':'bg-slate-400'}`}/>
                  Show accepted payment icons <span aria-hidden="true">{paymentIconsVisible?'On':'Off'}</span>
                </button>
                <div role="tablist" aria-label="Rent / Return pricing modes" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">{RENT_RETURN_PLANS.map(({key,label})=><button key={key} type="button" role="tab" aria-selected={currentPlan===key} onClick={()=>{setPreviewPlan(key);setQuery('');}} className={`rounded-lg px-3 py-2 text-xs font-semibold ${currentPlan===key?'bg-white text-cyan-800 shadow-sm':'text-slate-600'}`}>{label}</button>)}</div>
                <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">Edit {RENT_RETURN_PLANS.find(({key})=>key===currentPlan)?.label || 'station pricing'} · {directTap?'No touch':'Touch'} · {STRIPE_LANGUAGES.find(({key})=>key===language)?.label}. Each pricing mode and interaction type saves its own text. Changing tabs previews that layout and keeps station rates unchanged. Independent text requires kiosk app version 85 or later.</p>
                {Object.keys(rateCopy).length>0 && <button type="button" className={buttonClass} onClick={()=>{const plan=draft.rentReturn[currentPlan],mode=directTap?'noTouch':'touch',locales={...plan[mode]};delete locales[language];update({rentReturn:{...draft.rentReturn,[currentPlan]:{...plan,[mode]:locales}}});}}>Use shared text for this tab</button>}
                <Field label="Help QR URL" hint="Shared across pricing modes. Add {stationId} anywhere in the HTTPS address to insert the kiosk station ID. Leave blank to keep the Chargerent support fallback."><VariableTextField variables={HELP_URL_VARIABLES} aria-label="Stripe Help QR URL" type="text" maxLength={1000} placeholder="https://example.com/help?station={stationId}" value={draft.links?.help || ''} onChange={value => update({links:{...draft.links,help:value}})} className={inputClass}/></Field>
              </>}
              {OPTIONAL_PAGES.filter(item => item.section === group).map(item => <label key={item.key} className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm font-semibold text-slate-700"><span>Show {item.label.toLowerCase()}</span><input type="checkbox" aria-label={`Show Stripe ${item.label}`} checked={draft.navigation?.[item.key] !== false} onChange={event => update({navigation:{...draft.navigation,[item.key]:event.target.checked}})} className="h-4 w-4 accent-cyan-700"/></label>)}
              {['terms','map'].includes(group) && <Field label={`${sectionLabel(group)} URL`} hint="Use an HTTPS page. Leave blank to show an unavailable message until a real destination is configured."><input aria-label={`Stripe ${sectionLabel(group)} URL`} type="url" maxLength={1000} placeholder="https://" value={draft.links?.[group] || ''} onChange={event => update({links:{...draft.links,[group]:event.target.value}})} className={inputClass}/></Field>}
              {group === 'information' && <p className="rounded-xl border border-cyan-100 bg-cyan-50 p-3 text-xs leading-5 text-cyan-900">The first step, rental amounts, return instructions, and bank timing follow the kiosk gateway and pricing automatically. Edit the heading and charging instructions below.</p>}
              {editableCard && <>{cardTimeout}<p className="text-xs leading-5 text-slate-500">X and Y start at the top left of the card. Default positions reflect the selected preview; arrows move by 1 px. Removing built-in text hides it until restored.</p></>}
              {visibleFields.map(field => <div key={field.key} className="space-y-2"><div className="flex flex-wrap items-end justify-between gap-2"><span className="text-sm font-semibold text-slate-700">{field.label}</span>{builtInControls(field.key,field.label)}</div><Field hint={field.hint}><VariableTextField as={['touchConsent','helpScan'].includes(field.key)?'input':'textarea'} variables={group==='ready' && field.key==='pricing'?PRICING_VARIABLES:CHECKOUT_VARIABLES} aria-label={`Stripe ${field.label}`} value={fieldValue(field.key)} maxLength={2000} rows={['touchConsent','helpScan'].includes(field.key)?undefined:/body|terms|pricing|message/i.test(field.key) ? 3 : 2} onChange={value => updateText(field.key, value)} className={`${inputClass} resize-y leading-6`}/></Field></div>)}{!visibleFields.length && group !== 'popups' && <p className="py-6 text-center text-sm text-slate-500">No matching text.</p>}{editableCard && addedFields}</div></div>
          </div>
        </>}
        {tab === 'Pages' && directTap && <p className="rounded-xl bg-cyan-50 p-4 text-sm leading-6 text-cyan-900">No-touch kiosks use the card reader directly. On-screen navigation buttons and pages before payment are available in the Touch preview.</p>}
        {tab === 'Pages' && !directTap && <>
          <div className="mb-6 rounded-2xl border border-slate-200 p-4"><h3 className="font-bold text-slate-900">Kiosk pages and buttons</h3><p className="mt-1 text-sm leading-5 text-slate-500">Choose the same optional pages available in Kiosk screen. Start and transaction pages remain in the customer flow.</p><div className="mt-4 space-y-3">{OPTIONAL_PAGES.map(item => <div key={item.key} className="flex items-center justify-between gap-3"><label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" aria-label={`Enable Stripe ${item.label}`} checked={draft.navigation?.[item.key] !== false} onChange={event => update({navigation:{...draft.navigation,[item.key]:event.target.checked}})} className="h-4 w-4 accent-cyan-700"/>{item.label}</label><button type="button" onClick={() => {setTab('Text');setGroup(item.section);setQuery('');}} className="text-xs font-semibold text-cyan-700 hover:underline">Edit text</button></div>)}</div></div>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-slate-900">Pages before payment</h3><p className="mt-1 max-w-lg text-sm leading-5 text-slate-500">Add welcome, instructions, or venue messages. Pages appear in this order after Rent.</p></div><button type="button" onClick={addPage} disabled={draft.pages.length >= 12} className={buttonClass}><Icon name="plus" size={16}/>Add page</button></div>
          <div className="mb-5 space-y-2">{draft.pages.map((item,index) => <div key={item.id} className={`flex items-center gap-2 rounded-xl border p-2 ${page?.id === item.id ? 'border-cyan-300 bg-cyan-50' : 'border-slate-200'}`}><button type="button" onClick={() => {setSelectedPageId(item.id); setConfirmRemove('');}} className="min-w-0 flex-1 truncate px-2 py-1 text-left text-sm font-semibold text-slate-800">{index + 1}. {item.name || 'Untitled page'}{!item.enabled && <span className="ml-2 text-xs font-normal text-slate-500">Hidden</span>}</button><button type="button" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => movePage(item.id,-1)} className="rounded-lg p-2 text-slate-500 hover:bg-white disabled:opacity-30"><Icon name="swipeUp" size={16}/></button><button type="button" aria-label={`Move ${item.name} down`} disabled={index === draft.pages.length - 1} onClick={() => movePage(item.id,1)} className="rounded-lg p-2 text-slate-500 hover:bg-white disabled:opacity-30"><Icon name="swipeDown" size={16}/></button></div>)}</div>
          {!page ? <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center"><Icon name="text" className="mx-auto text-slate-400" size={28}/><h4 className="mt-3 font-semibold text-slate-700">Go straight to rental review</h4><p className="mt-1 text-sm text-slate-500">Add a page when customers need more information.</p></div> : <div className="space-y-4 rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-4"><h4 className="font-bold text-slate-900">{page.name}</h4><label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={page.enabled} onChange={event => updatePage({...page,enabled:event.target.checked})} className="h-4 w-4 accent-cyan-700"/>Show page</label></div>
            <Field label="Page name" hint="For your dashboard only."><input aria-label="Stripe page name" maxLength={80} value={page.name} onChange={event => updatePage({...page,name:event.target.value})} className={inputClass}/></Field>
            {cardTimeout}
            {builtInControls("title","Title")}
            <Field label="Title"><VariableTextField variables={CHECKOUT_VARIABLES} aria-label="Stripe page title" maxLength={200} value={page.locales[language]?.title || ''} placeholder={page.locales[draft.defaultLanguage]?.title || page.locales.en?.title || ''} onChange={value => updatePageText('title',value)} className={inputClass}/></Field>
            {builtInControls("body","Message")}
            <Field label="Message"><VariableTextField as="textarea" variables={CHECKOUT_VARIABLES} aria-label="Stripe page message" rows={4} maxLength={2000} value={page.locales[language]?.body || ''} placeholder={page.locales[draft.defaultLanguage]?.body || page.locales.en?.body || ''} onChange={value => updatePageText('body',value)} className={inputClass}/></Field>
            {builtInControls("nextLabel","Continue button")}
            <Field label="Continue button"><VariableTextField variables={CHECKOUT_VARIABLES} aria-label="Stripe page continue button" maxLength={80} value={page.locales[language]?.nextLabel || ''} placeholder={page.locales[draft.defaultLanguage]?.nextLabel || page.locales.en?.nextLabel || ''} onChange={value => updatePageText('nextLabel',value)} className={inputClass}/></Field>
            {addedFields}
            {confirmRemove === page.id ? <div className="rounded-xl bg-red-50 p-3 text-sm text-red-900"><p>Remove “{page.name}” from this draft?</p><div className="mt-3 flex gap-2"><button type="button" onClick={() => {const cardLayouts={...draft.cardLayouts};delete cardLayouts[`page:${page.id}`];update({pages:draft.pages.filter(item => item.id !== page.id),cardLayouts:Object.keys(cardLayouts).length?cardLayouts:undefined});setSelectedPageId('');setConfirmRemove('');}} className={buttonClass}>Remove page</button><button type="button" onClick={() => setConfirmRemove('')} className={buttonClass}>Keep page</button></div></div> : <button type="button" onClick={() => setConfirmRemove(page.id)} className={`${buttonClass} text-red-700`}><Icon name="trash" size={16}/>Delete page</button>}
          </div>}
          <p className="mt-4 text-xs leading-5 text-slate-500">Rental review, consent, payment, and dispensing stay in the checkout flow. Edit their text under Text.</p>
        </>}
        {tab === 'Colors' && <><h3 className="font-bold text-slate-900">Brand colors</h3><p className="mb-5 mt-1 text-sm text-slate-500">Apply your colors to the payment section and added pages.</p><div className="grid gap-4 sm:grid-cols-2">{STRIPE_THEME_FIELDS.map(({key,label}) => <div key={key} className="rounded-2xl border border-slate-200 p-4"><div className="mb-3 flex items-center justify-between gap-3"><label htmlFor={`stripe-color-${key}`} className="text-sm font-semibold text-slate-800">{label}</label><input type="color" aria-label={`Stripe ${label} color picker`} value={/^#[0-9a-f]{6}$/i.test(draft.theme[key]) ? draft.theme[key] : '#000000'} onChange={event => update({theme:{...draft.theme,[key]:event.target.value.toUpperCase()}})} className="h-10 w-10 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"/></div><input id={`stripe-color-${key}`} aria-label={`Stripe ${label} color`} value={draft.theme[key]} maxLength={7} onChange={event => update({theme:{...draft.theme,[key]:event.target.value.toUpperCase()}})} className={inputClass}/></div>)}</div></>}
      </fieldset>
      {tab==='Receipt page'?<ReceiptPagePreview value={receiptPage} language={language} logoFile={receiptLogoFile} brandName={receiptBrandName}/>:<DraftPreview profile={campaignProfile || draft} usingCampaignProfile={!!campaignProfile} language={language} selectedPage={tab === 'Pages' && !directTap ? page : null} group={group} manifest={manifest} previewScreen={previewScreen} previewScreenLoading={previewScreenLoading} previewStage={group === 'popups' ? previewPopupType === 'rental_complete' ? 'succeeded' : previewPopupType === 'charger_returned' ? 'returned' : 'failed' : previewStageFor(group)} previewPopupType={previewPopupType} previewOffer={currentPreviewOffer} previewStageChange={changePreviewStage} previewLanguageChange={setLanguage} previewStations={stationIds} previewStationId={previewStationId} onPreviewStationChange={id=>{setPreviewStationId(id);setPreviewPlan('auto');setPreviewMode('auto');}} previewMode={previewMode} onPreviewModeChange={setPreviewMode} kioskTouch={kioskOffer.touch!==false || kioskOffer.paymentRequired===false} previewOrientation={previewOrientation} onPreviewOrientationChange={changePreviewOrientation} manifestError={manifestError} onCardMetrics={reportCardMetrics}/>}
    </div>
  </div>;
}
