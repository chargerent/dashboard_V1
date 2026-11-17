import {CARD_FONT_STYLES, CARD_PIXEL_LIMIT, EXTRA_CARD_FIELD_LIMIT} from '../../functions/checkoutCardLayouts.mjs';

const input='rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800';
const button=`${input} font-semibold hover:bg-slate-50 disabled:opacity-40`;
const fonts=[8,10,12,14,16,18,20,22,24,28,30,32,36,40,44,48,56,64,72,80,96,112,128];
const bounded=(value,max)=>Math.min(max,Math.max(0,Math.round(value)));

export function CardFieldControls({label, value={}, start, onChange, canRemove=true, added=false, onRemove}) {
  const adjust=(axis,delta)=>onChange({...value,[axis]:bounded((value[axis] ?? start?.[axis] ?? 0)+delta,CARD_PIXEL_LIMIT)});
  const sizeOptions=fonts.includes(value.fontSize) || value.fontSize===undefined?fonts:[...fonts,value.fontSize].sort((a,b)=>a-b);
  return <div className="flex flex-wrap items-end gap-2" role="group" aria-label={`${label} layout`}>
    <label className="grid gap-0.5 text-xs text-slate-600">Style
      <select className={input} aria-label={`${label} font style`} value={value.style ?? ''} onChange={e=>onChange({...value,...(e.target.value?{style:e.target.value}:{style:undefined})})}>
        <option value="">Default</option>{CARD_FONT_STYLES.map(style=><option key={style} value={style}>{style[0].toUpperCase()+style.slice(1)}</option>)}
      </select>
    </label>
    <label className="grid gap-0.5 text-xs text-slate-600">Size
      <select className={input} aria-label={`${label} font size`} value={value.fontSize ?? ''} onChange={e=>onChange({...value,fontSize:e.target.value?Number(e.target.value):undefined})}>
        <option value="">Default</option>{sizeOptions.map(size=><option key={size} value={size}>{size} px</option>)}
      </select>
    </label>
    {['x','y'].map(axis=><label key={axis} className="grid gap-0.5 text-xs text-slate-600">{axis.toUpperCase()} (px)
      <input type="number" min="0" max={CARD_PIXEL_LIMIT} step="1" className={`${input} w-[4.25rem]`} aria-label={`${label} ${axis.toUpperCase()} position`} value={value[axis] ?? ''} placeholder={start?.[axis]!==undefined?String(start[axis]):'Auto'} onChange={e=>onChange({...value,[axis]:e.target.value===''?(added?0:undefined):bounded(Number(e.target.value),CARD_PIXEL_LIMIT)})}/>
    </label>)}
    <span className="flex gap-1" aria-label={`Move ${label} by one pixel`}>
      {[['Left','←','x',-1],['Right','→','x',1],['Up','↑','y',-1],['Down','↓','y',1]].map(([direction,symbol,axis,delta])=><button className={button} key={direction} type="button" title={`Move ${direction.toLowerCase()} 1 px`} aria-label={`Move ${label} ${direction.toLowerCase()}`} onClick={()=>adjust(axis,delta)}>{symbol}</button>)}
    </span>
    {!added && Object.keys(value).length>0 && <button type="button" className={button} onClick={()=>onChange({})} aria-label={`Reset ${label} layout`}>Reset</button>}
    {added ? <button type="button" className={`${button} text-red-700`} onClick={onRemove} aria-label={`Remove ${label}`}>Remove</button>
      : canRemove && <button type="button" className={button} aria-label={`${value.hidden?'Restore':'Remove'} ${label}`} onClick={()=>onChange({...value,hidden:value.hidden?undefined:true})}>{value.hidden?'Restore':'Remove'}</button>}
  </div>;
}

export function CardTimeoutEditor({value, defaultSeconds, onChange}) {
  const options=Array.from({length:111},(_,i)=>i+10);
  return <label className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700">
    Card timeout
    <select aria-label="Card timeout" className={input} value={value ?? ''} onChange={e=>onChange(e.target.value?Number(e.target.value):undefined)}>
      <option value="">Default ({defaultSeconds} seconds)</option>
      {options.map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}
    </select>
  </label>;
}

export function AddedFieldsEditor({fields={}, language, metrics, onChange}) {
  const entries=Object.entries(fields);
  const add=()=>{
    const id=`field-${crypto.randomUUID().slice(0,12)}`;
    onChange({...fields,[id]:{x:16,y:bounded(Math.min((metrics?.height || 160)-20,Math.round((metrics?.height || 160)/2)+entries.length*22),CARD_PIXEL_LIMIT),locales:{}}});
  };
  const update=(id,value)=>{
    const next={...fields};
    if (value) next[id]=value;
    else delete next[id];
    onChange(next);
  };
  return <div className="space-y-3 border-t border-slate-200 pt-3">
    {entries.map(([id,field],i)=>{
      const label=`Added text ${i+1}`;
      return <div key={id} className="space-y-2 rounded-xl border border-slate-200 p-3">
        <p className="text-sm font-semibold text-slate-700">{label}</p>
        <CardFieldControls label={label} value={field} onChange={value=>update(id,value)} onRemove={()=>update(id,null)} added/>
        <textarea aria-label={label} value={field.locales[language] ?? ''} placeholder="Enter text for this language" maxLength={600} rows={2} className={`${input} w-full resize-y`} onChange={e=>update(id,{...field,locales:{...field.locales,[language]:e.target.value}})}/>
      </div>;
    })}
    <button type="button" className={button} onClick={add} disabled={entries.length>=EXTRA_CARD_FIELD_LIMIT}>+ Add text field</button>
  </div>;
}
