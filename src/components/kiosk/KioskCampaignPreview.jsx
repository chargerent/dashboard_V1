import {useEffect, useRef, useState} from 'react';
import {campaignRequest} from '../../utils/campaignApi.js';
import {useMediaAssetUrl} from '../../integrated-media/mediaAssetUrl.js';
import StationBrandBackground from '../../integrated-media/StationBrandBackground.jsx';

function PreviewMessage({children}) {
  return <div className="flex h-full w-full items-center justify-center bg-neutral-950 p-4 text-center text-xs text-white/75" role="status">{children}</div>;
}

function CampaignZone({zone, assets, width, height}) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const items = zone.items || [];
  const signature = JSON.stringify(items);
  const item = items[index % (items.length || 1)];
  const asset = assets[item?.assetId];
  const url = useMediaAssetUrl(asset);
  const video = asset?.mimeType?.startsWith('video/');
  useEffect(() => setIndex(0), [signature]);
  useEffect(() => setFailed(false), [url, item?.assetId]);
  useEffect(() => {
    if (!item || video || items.length < 2) return undefined;
    const timer = window.setTimeout(() => setIndex(value => (value + 1) % items.length), item.durationMs || 10000);
    return () => window.clearTimeout(timer);
  }, [index, signature, video, items.length, item]);
  const rotated = item?.rotation === 90 || item?.rotation === 270;
  const mediaStyle = {
    position: 'absolute', left: '50%', top: '50%',
    width: (rotated ? zone.height * height : zone.width * width),
    height: (rotated ? zone.width * width : zone.height * height),
    maxWidth: 'none', maxHeight: 'none', objectFit: item?.fit || 'contain',
    transform: `translate(-50%,-50%) rotate(${item?.rotation || 0}deg)`,
  };
  return <div data-campaign-zone={zone.id} style={{position: 'absolute', left: zone.x * width, top: zone.y * height, width: zone.width * width, height: zone.height * height, overflow: 'hidden', background: zone.background || 'transparent'}}>
    {zone.type === 'text'
      ? <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: 24, color: '#fff', fontSize: 29, textAlign: 'center', whiteSpace: 'pre-wrap'}}>{zone.text}</div>
      : failed ? <PreviewMessage>Campaign media preview unavailable.</PreviewMessage>
        : !asset ? <PreviewMessage>No media in this zone.</PreviewMessage>
          : !url ? <PreviewMessage>Loading campaign media…</PreviewMessage>
            : video
              ? <video key={`${asset.id}:${index}`} src={url} style={mediaStyle} autoPlay muted playsInline loop={items.length === 1} onError={() => setFailed(true)} onEnded={() => setIndex(value => (value + 1) % items.length)} data-campaign-asset={asset.id}/>
              : <img src={url} alt={asset.name || 'Published campaign media'} style={mediaStyle} onError={() => setFailed(true)} data-campaign-asset={asset.id}/>}
  </div>;
}

// This is the station's published composition, not an editor draft or a remote
// screenshot. Fetching this route cannot assign media or control the kiosk.
export default function KioskCampaignPreview({stationId, request = campaignRequest}) {
  const box = useRef(null);
  const [displayWidth, setDisplayWidth] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setDisplayWidth(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    setSnapshot(null);
    setError('');
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await request(`/stations/${encodeURIComponent(stationId)}/manifest`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        const manifest = result.manifest;
        if (manifest?.stationId !== stationId || !['portrait', 'landscape'].includes(manifest.orientation)
          || !Number.isInteger(manifest.revision) || !Array.isArray(manifest.zones) || !Array.isArray(manifest.assets)) {
          throw new Error('The published screen preview is unavailable.');
        }
        if (!controller.signal.aborted) {
          setSnapshot({stationId, manifest});
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) setError('Published screen preview unavailable.');
      } finally {busy = false;}
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {controller.abort(); window.clearInterval(timer);};
  }, [stationId, request]);
  const manifest = snapshot?.stationId === stationId ? snapshot.manifest : null;
  const width = manifest?.orientation === 'landscape' ? 1920 : 1080;
  const height = manifest?.orientation === 'landscape' ? 1080 : 1920;
  const assets = Object.fromEntries((manifest?.assets || []).map(asset => [asset.id, asset]));
  return <div ref={box} className="relative h-full w-full overflow-hidden bg-black" data-kiosk-campaign-preview={stationId} data-published-revision={manifest?.revision} aria-label={`Published screen preview for ${stationId}`}>
    {!manifest ? <PreviewMessage>{error || 'Loading published screen…'}</PreviewMessage> : <>
      <div style={{position: 'absolute', left: 0, top: '50%', width, height, background: manifest.background || '#000', transform: `translateY(-50%) scale(${displayWidth / width})`, transformOrigin: 'left center'}}>
        {manifest.stationBrandBackground !== false
          ? <StationBrandBackground brand={manifest.stationBrand || 'chargerent'}/>
          : manifest.zones.map(zone => <CampaignZone key={`${stationId}:${manifest.revision}:${zone.id}`} zone={zone} assets={assets} width={width} height={height}/>)}
      </div>
      <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-white">{error ? 'Preview may be out of date' : 'Published screen preview'}</span>
    </>}
  </div>;
}
