/** One scene index for every rotating section; a single image stays static. */
export function mediaSequence(zones = [], assets = {}) {
  const library = Array.isArray(assets) ? Object.fromEntries(assets.map(a => [a.id,a])) : assets;
  const lists = zones.filter(z => z.type === 'playlist' && z.items?.length);
  const count = Math.max(1,...lists.map(z => z.items.length));
  for (const zone of lists) if (zone.items.length !== 1 && zone.items.length !== count) {
    throw new Error('Rotating sections must have the same number of slides. Use one image for a static section.');
  }
  const videos = lists.filter(z => z.items.some(i => library[i.assetId]?.mimeType === 'video/mp4'));
  if (count > 1 && videos.some(z => z.items.length === 1)) throw new Error('A static section must use an image. Add a video for every slide or keep the video in the rotating section.');
  const master = videos[0] || lists.find(z => z.items.length === count) || lists[0];
  const durationsMs = Array.from({length:count},(_,index) => {
    const item = master?.items[index % master.items.length];
    const duration = library[item?.assetId]?.mimeType === 'video/mp4' ? library[item?.assetId]?.durationMs : item?.durationMs;
    return Math.max(1000,Math.min(3600000,Number(duration)||10000));
  });
  return {mode:'synchronized',masterZoneId:master?.id||null,sceneCount:count,durationsMs,
    rotatingZoneIds:lists.filter(z=>z.items.length>1).map(z=>z.id),staticZoneIds:lists.filter(z=>z.items.length===1&&count>1).map(z=>z.id)};
}
export function mediaScene(zones, index) {
  return zones.map(zone => zone.type === 'playlist' && zone.items?.length
    ? {...zone,items:[zone.items[zone.items.length === 1 ? 0 : index % zone.items.length]]} : zone);
}
