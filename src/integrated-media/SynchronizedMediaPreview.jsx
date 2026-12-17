import {useEffect,useMemo,useRef,useState} from 'react';
import {mediaScene,mediaSequence} from './mediaSequence.js';
import {useMediaAssetUrl} from './mediaAssetUrl.js';

function SceneAsset({zone,assets,active,master,loop,onReady,onEnded}) {
  const item=zone.items?.[0],asset=assets[item?.assetId],url=useMediaAssetUrl(asset),video=useRef(null);
  const ready=useRef(onReady);useEffect(()=>{ready.current=onReady;},[onReady]);
  useEffect(()=>{if(zone.type!=='playlist')ready.current();},[zone.type]);
  useEffect(()=>{if(!video.current)return;if(active)video.current.play().catch(()=>{});else video.current.pause();},[active,url]);
  const box=useRef(null),[bounds,setBounds]=useState({width:1,height:1});
  useEffect(()=>{if(!box.current)return;const observer=new ResizeObserver(([entry])=>setBounds({width:entry.contentRect.width,height:entry.contentRect.height}));observer.observe(box.current);return()=>observer.disconnect();},[url]);
  const rotated=item?.rotation===90||item?.rotation===270;
  const style={position:'absolute',left:'50%',top:'50%',width:rotated?bounds.height:'100%',height:rotated?bounds.width:'100%',objectFit:item?.fit||'contain',transform:`translate(-50%,-50%) rotate(${item?.rotation||0}deg)`};
  if(zone.type!=='playlist')return <div style={{background:zone.background,width:'100%',height:'100%',display:'grid',placeItems:'center',whiteSpace:'pre-wrap'}}>{zone.text}</div>;
  if(!url||!asset)return null;
  return <div ref={box} style={{position:'absolute',inset:0}}>{asset.mimeType==='video/mp4'?<video ref={video} src={url} style={style} muted playsInline preload="auto" loop={loop}
    onLoadedData={()=>{if(active)video.current?.play().catch(()=>{});else video.current?.pause();ready.current();}} onEnded={()=>master&&onEnded()}/>
    :<img src={url} alt={asset.name} style={style} onLoad={event=>{const image=event.currentTarget;Promise.resolve(image.decode?.()).then(()=>ready.current()).catch(()=>{});}}/>}</div>;
}
function Scene({frame,zones,assets,active,plan,renderZone,onReady,onEnded}) {
  const [loaded,setLoaded]=useState(new Set());
  useEffect(()=>{if(zones.every(z=>loaded.has(z.id)))onReady(frame.key);},[loaded,zones,onReady,frame.key]);
  return <div aria-hidden={!active} data-media-scene={frame.index} data-media-active={active?'true':'false'} style={{position:'absolute',inset:0,opacity:active?1:0,pointerEvents:active?'auto':'none'}}>
    {mediaScene(zones,frame.index).map((zone,zoneIndex)=>{
      const content=<SceneAsset zone={zone} assets={assets} active={active} master={zone.id===plan.masterZoneId} loop={plan.sceneCount===1} onEnded={onEnded}
        onReady={()=>setLoaded(previous=>previous.has(zone.id)?previous:new Set([...previous,zone.id]))}/>;
      return <div key={zone.id} data-scene-zone={zone.id} style={{position:'absolute',left:`${zone.x*100}%`,top:`${zone.y*100}%`,width:`${zone.width*100}%`,height:`${zone.height*100}%`,overflow:'hidden'}}>{renderZone?renderZone(zone,content,zoneIndex):content}</div>;
    })}
  </div>;
}
function Sequence({zones,assets,renderZone,plan}) {
  const [current,setCurrent]=useState(null),[pending,setPending]=useState({index:0,key:0}),[ready,setReady]=useState(false),[due,setDue]=useState(true);
  useEffect(()=>{
    if(!pending||!ready||!due)return;
    setCurrent(pending);setPending(plan.sceneCount>1?{index:(pending.index+1)%plan.sceneCount,key:pending.key+1}:null);setReady(false);setDue(false);
  },[pending,ready,due,plan.sceneCount]);
  useEffect(()=>{
    if(!current||plan.sceneCount===1)return;
    const zone=zones.find(z=>z.id===plan.masterZoneId),item=zone?.items[current.index%zone.items.length];
    if(assets[item?.assetId]?.mimeType==='video/mp4')return;
    const timer=setTimeout(()=>setDue(true),plan.durationsMs[current.index]);return()=>clearTimeout(timer);
  },[current,plan,zones,assets]);
  return <>{[current,pending].filter(Boolean).map(frame=><Scene key={frame.key} frame={frame} zones={zones} assets={assets} active={frame.key===current?.key} plan={plan} renderZone={renderZone}
    onReady={key=>{if(key===pending?.key&&!ready)setReady(true);}} onEnded={()=>{if(frame.key===current?.key)setDue(true);}}/>)}</>;
}
/** Preload the complete next scene, then reveal both sections in one React commit. */
export default function SynchronizedMediaPreview({zones,assets,renderZone}) {
  const signature=JSON.stringify(zones);
  const plan=useMemo(()=>{try{return mediaSequence(zones,assets);}catch{return null;}},[signature,assets]);
  if(zones.some(z=>z.type==='playlist'&&!z.items?.length))return <>{zones.map((z,index)=><div key={z.id} style={{position:'absolute',left:`${z.x*100}%`,top:`${z.y*100}%`,width:`${z.width*100}%`,height:`${z.height*100}%`}}>{renderZone?.(z,null,index)}</div>)}</>;
  if(!plan)return <div role="status">Add the same number of slides to rotating sections, or use one image for a static section.</div>;
  return <Sequence key={signature} zones={zones} assets={assets} renderZone={renderZone} plan={plan}/>;
}
