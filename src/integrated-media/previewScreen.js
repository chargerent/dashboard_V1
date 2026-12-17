import {CHECKOUT_RENDERING_HASH,CHECKOUT_RENDERING} from './checkoutRendering.generated.js';
import {selectScreenTemplate,normalizeKioskModel} from './screenTemplates.js';
const stationId = value => String(value || '').trim().toUpperCase();
const dimensions = value => {
  const width = Number(value?.width), height = Number(value?.height);
  return [width, height].every(size => Number.isInteger(size) && size >= 128 && size <= 16384)
    ? {width, height} : null;
};
const timestamp = value => Number(value?._seconds || value?.seconds) * 1000 ||
  (typeof value === 'number' ? value : Date.parse(value)) || 0;

/** Use only the selected kiosk's current controller; never borrow another screen. */
export function reportedPreviewScreen(devices, selectedStationId) {
  const selected = stationId(selectedStationId);
  if (!selected) return null;
  const device = (Array.isArray(devices) ? devices : [])
    .filter(item => stationId(item?.stationId) === selected &&
      item.enrollmentState !== 'revoked' && !item.assignmentTransition &&
      item.inventory?.assignmentTransitionPending !== true &&
      item.deviceKind !== 'managed_phone')
    .sort((a, b) => timestamp(b.inventoryAt || b.lastSeenAt) - timestamp(a.inventoryAt || a.lastSeenAt))[0];
  if (!device) return null;
  const report = device.inventory?.media?.screenTemplate;
  const viewport = dimensions(report);
  if (viewport) {
    const physical = dimensions({width:report.physicalWidth,height:report.physicalHeight});
    const fontScale = Number(report.fontScale);
    return {...viewport,source:'template',fontScale:fontScale>=.5 && fontScale<=3?fontScale:1,
      ...(physical?{physicalWidth:physical.width,physicalHeight:physical.height}:{}),
      renderingContract:report.renderingContract || null,appVersionCode:device.inventory?.agentVersionCode || null,kioskModel:normalizeKioskModel(report.kioskModel),templateId:typeof report.templateId==='string'?report.templateId:null,templateRevision:Number(report.templateRevision) || null};
  }
  const screen = dimensions(device.screen);
  if (screen) return {...screen, source: 'screen'};
  // Existing kiosk builds report their measured Android window in the applied
  // wallpaper key (station:brand:widthxheight:revision), even without screen sharing.
  const key = device.inventory?.media?.stationWallpaper?.appliedKey;
  const match = typeof key === 'string' && key.match(/^([A-Z0-9][A-Z0-9_-]{1,39}):(?:chargerent|eventcharging|chargedrops):(\d+)x(\d+):\d+$/);
  const wallpaper = match && match[1] === selected && dimensions({width: match[2], height: match[3]});
  return wallpaper ? {...wallpaper, source: 'wallpaper'} : null;
}

/** Orientation previews rotate the reported panel without changing its resolution. */
export function previewScreenSize(screen, orientation) {
  const measured = dimensions(screen);
  const landscape = orientation === 'landscape';
  const long = measured ? Math.max(measured.width, measured.height) : 1920;
  const short = measured ? Math.min(measured.width, measured.height) : 1080;
  return {width: landscape ? long : short, height: landscape ? short : long, reported: !!measured};
}

/** All preview surfaces use the same selected template and actual Android font scale. */
export function previewScreenTemplate(screen,orientation,kioskModel) {
  const model=normalizeKioskModel(kioskModel || screen?.kioskModel);
  const modelTemplate=selectScreenTemplate(0,0,{kioskModel:model});
  const resolvedOrientation=['portrait','landscape'].includes(orientation)?orientation:
    dimensions(screen)?(screen.height>screen.width?'portrait':'landscape'):modelTemplate.orientation || 'portrait';
  const size=previewScreenSize(screen || (modelTemplate.recognized?{width:modelTemplate.width,height:modelTemplate.height}:null),resolvedOrientation);
  size.reported=!!dimensions(screen);
  const template=selectScreenTemplate(size.width,size.height,{kioskModel:model});
  const sameOrientation=screen && (screen.height>screen.width)===(size.height>size.width);
  const compatibleTemplateId=screen?.templateId===template.id || template.legacyTemplateIds?.includes(screen?.templateId);
  const rendererMismatch=screen?.renderingContract?screen.renderingContract!==CHECKOUT_RENDERING_HASH:
    Number.isInteger(screen?.appVersionCode) && screen.appVersionCode<CHECKOUT_RENDERING.minimumAppVersion;
  return {...size,template,fontScale:screen?.fontScale || 1,rendererMismatch,
    templateMismatch:!!(sameOrientation && screen.templateId &&
      (!compatibleTemplateId || screen.templateRevision!==template.revision))};
}
