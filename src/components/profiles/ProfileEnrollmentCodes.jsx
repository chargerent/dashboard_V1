import {useEffect, useState} from 'react';
import {CheckIcon, ClipboardDocumentIcon} from '@heroicons/react/24/outline';
import {campaignRequest} from '../../utils/campaignApi.js';
import {FormMultiSwitch} from '../forms/FormFields.jsx';
import {pricingStructures} from './PricingStructureCards.jsx';
import {hardwareNumbers,hardwareChoices,hardwareText,pricingFields,serialPorts} from '../../../functions/kioskEnrollmentFields.mjs';

const marketNames={US:'United States',CA:'Canada',FR:'France'};
const marketCurrencies={US:'USD',CA:'CAD',FR:'EUR'};
const vendorNames={'':'By kiosk type',besiter:'Besiter',lita:'Lita'};
const controllerNames={local:'Local (on kiosk)',backend:'Remote'};
const stationFields=[['account','Account Name'],['group','Group'],['rep','Rep']];
const addressFields=[['address','Street address'],['address2','Suite, unit or terminal'],['city','City'],['state','State / province / region'],['zip','ZIP / postal code']];
const locationFields=[['place','Place or gate'],['locationtype','Location type']];
const numberFields=[['accountpercent','Account %',{min:0,max:100,step:0.01}],['reppercent','Rep %',{min:0,max:100,step:0.01}],
  ['lat','Latitude',{min:-90,max:90,step:'any'}],['lon','Longitude',{min:-180,max:180,step:'any'}]];
const pricingDefaults={text:'LEASE - SIMPLE DAILY',kioskmode:'LEASE',initialperiod:24,overdue:1,taxrate:0,leaseamount:0};
const primaryButton='rounded-xl bg-cyan-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-900 disabled:opacity-40';
const secondaryButton='rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40';
const fieldClass='min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';
const detailsClass='grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-slate-600 [&>dd]:break-words [&>dd]:font-medium [&>dd]:text-slate-800';
const campaignKey=campaign=>campaign.id+':'+campaign.revision;

function SettingsField({label,value,onChange,required=false,numeric,placeholder,maxLength=160}) {
  return <label className="grid gap-1 text-sm font-medium">
    {label}
    <input className={fieldClass} value={value??''} onChange={event=>onChange(event.target.value)} required={required}
      type={numeric?'number':'text'} min={numeric?.min} max={numeric?.max} step={numeric?.step??1}
      maxLength={maxLength} placeholder={placeholder} />
  </label>;
}

function HardwareFields({value,onChange,model,controller}) {
  const ports=serialPorts[model?.vendor]||[];
  const defaults={boardCount:model?.boardCount,slotsPerBoard:model?.slotsPerBoard,power:80,quarantineTime:0,
    audio:'on',quarantineUnit:'min',gatewayoptions:'FULLPRICE',serialPort:ports[0],screen:model?.screen?.replace(/IN$/,'')};
  return <>
    <p className="text-xs text-slate-600">The selected model provides the default board layout for new kiosks.</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {hardwareNumbers.map(field=><SettingsField key={field.name} label={field.label} numeric={field} value={value[field.name]}
        placeholder={defaults[field.name]} onChange={next=>onChange(field.name,next)} />)}
      {hardwareText.map(field=><SettingsField key={field.name} label={field.label} value={value[field.name]} onChange={next=>onChange(field.name,next)} />)}
      {[...hardwareChoices,...(controller==='local'&&ports.length?[{name:'serialPort',label:'Serial port',options:ports}]:[])].map(field=>
        <label key={field.name} className="grid gap-1 text-sm font-medium">
          {field.label}
          <select className={fieldClass} value={value[field.name]??''} onChange={event=>onChange(field.name,event.target.value)}>
            <option value="">{defaults[field.name]!=null?'Default · '+(field.labels?.[defaults[field.name]]||defaults[field.name]):'Station default'}</option>
            {field.options.map(option=><option key={option} value={option}>{field.labels?.[option]||option}</option>)}
          </select>
        </label>)}
    </div>
  </>;
}

function PricingFields({value,market,onChange,onReset}) {
  return <>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 text-sm font-medium">
        Pricing structure
        <select className={fieldClass} value={value.text} onChange={event=>onChange('text',event.target.value)}>
          {pricingStructures.filter(option=>option.value!=='EVENT - COMP'||value.text===option.value)
            .map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Kiosk mode
        <select className={fieldClass} value={value.kioskmode} onChange={event=>onChange('kioskmode',event.target.value)}>
          <option value="LEASE">Lease</option><option value="PURCHASE">Purchase</option>
        </select>
      </label>
      <SettingsField label="Pricing profile" value={value.profile} onChange={next=>onChange('profile',next)} maxLength={100} required />
      {pricingFields.filter(field=>field.name!=='hourlyprice'||value.text==='PURCHASE - HOURLY').map(field=>
        <SettingsField key={field.name} label={field.label} numeric={field} value={value[field.name]}
          onChange={next=>onChange(field.name,next)} required />)}
    </div>
    {market&&<p className="text-sm text-slate-600">Currency · {marketCurrencies[market]}</p>}
    {onReset&&<button type="button" className={secondaryButton} onClick={onReset}>Use current client pricing</button>}
  </>;
}

function HardwareSettings({record}) {
  const values=record.hardware||{};
  const fields=[...hardwareNumbers,...hardwareText,...hardwareChoices,{name:'serialPort',label:'Serial port'}];
  return <dl className={detailsClass}>
    <dt>Payment gateway</dt><dd>Stripe</dd><dt>Mode</dt><dd>Live</dd>
    {fields.map(({name,label,labels})=>{
      const value=values[name];
      return <div key={name} className="contents"><dt>{label}</dt><dd>{labels?.[value]??value??'—'}</dd></div>;
    })}
  </dl>;
}

function CodeValue({record,copiedId,onCopy}) {
  if(!record.code)return null;
  const inputId='enrollment-code-'+record.id;
  return <div>
    <label className="text-sm font-medium" htmlFor={inputId}>Enrollment code</label>
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <input id={inputId} readOnly value={record.code} onFocus={event=>event.target.select()}
        className="w-44 rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-mono tracking-widest" />
      <button type="button" aria-label="Copy enrollment code" title="Copy enrollment code"
        className="rounded-xl border border-slate-200 p-2.5 text-cyan-800 hover:bg-cyan-50" onClick={()=>onCopy(record)}>
        {copiedId===record.id?<CheckIcon className="h-5 w-5" aria-hidden="true" />:<ClipboardDocumentIcon className="h-5 w-5" aria-hidden="true" />}
      </button>
      <span role="status" className="text-sm text-emerald-800">{copiedId===record.id?'Copied':''}</span>
    </div>
  </div>;
}

function PricingSettings({pricing,currency}) {
  if(!pricing?.text)return null;
  const money=value=>currency?new Intl.NumberFormat(undefined,{style:'currency',currency}).format(value):String(value);
  const rows=[['Pricing structure',pricing.text],['Pricing profile',pricing.profile],['Mode',pricing.kioskmode],['Currency',currency||pricing.currency],
    ['Authorization amount',pricing.authamount,money],['Non-return charge',pricing.buyprice,money],['Daily price',pricing.dailyprice,money],
    ['Hourly price',pricing.hourlyprice,money],['Lease amount',pricing.leaseamount,money],['Initial period',pricing.initialperiod,value=>value+' h'],
    ['Rental limit',pricing.overdue,value=>value+' d'],['Tax rate',pricing.taxrate,value=>value+'%']];
  return <div className="space-y-2 text-sm">
    <dl className={detailsClass}>
      {rows.filter(([,value])=>value!=null&&value!=='').map(([label,value,format])=><div className="contents" key={label}>
        <dt>{label}</dt><dd>{format?format(value):value}</dd>
      </div>)}
    </dl>
    {pricing.rate?.length>0&&<div className="max-h-48 overflow-auto rounded-lg border border-slate-200">
      <table aria-label="Rate tiers" className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-slate-100"><tr><th scope="col" className="px-3 py-2">Through (minutes)</th><th scope="col" className="px-3 py-2">Charge before tax</th></tr></thead>
        <tbody>{pricing.rate.map((tier,index)=><tr className="border-t border-slate-100" key={index}>
          <td className="px-3 py-1.5">{tier.time}</td><td className="px-3 py-1.5">{money(tier.price)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </div>;
}

export default function ProfileEnrollmentCodes({profile, request, mediaRequest=campaignRequest}) {
  const [codes,setCodes]=useState([]);
  const [campaigns,setCampaigns]=useState([]);
  const [clientDefaults,setClientDefaults]=useState(null);
  const [draft,setDraft]=useState(null);
  const [copiedId,setCopiedId]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const profileId=profile.id,clientId=profile.clientId;

  useEffect(()=>{
    let active=true;
    Promise.all([
      request('kioskProfileEnrollment_manage',{action:'list',profileId}),
      mediaRequest('/campaigns?clientId='+encodeURIComponent(clientId)),
    ]).then(([saved,media])=>{
      if(!active)return;
      setCodes(saved.codes||[]);
      setClientDefaults(saved);
      setCampaigns((media.campaigns||[]).filter(campaign=>campaign.clientId===clientId&&campaign.revision>0&&campaign.publishedAt));
    }).catch(problem=>{if(active)setError(problem.message);}).finally(()=>{if(active)setBusy(false);});
    return ()=>{active=false;};
  },[request,mediaRequest,profileId,clientId]);

  const run=async(action,data,apply)=>{
    setBusy(true);
    setError('');
    setNotice('');
    setCopiedId('');
    try {apply(await request('kioskProfileEnrollment_manage',{action,profileId,...data}));}
    catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  };

  const startDraft=()=>{
    setError('');
    setNotice('');
    setCopiedId('');
    setDraft({...clientDefaults.defaults,name:'',model:'',pricing:{...pricingDefaults,...clientDefaults.pricing},
      campaignChoice:campaigns.length===1?campaignKey(campaigns[0]):''});
  };

  const startEdit=record=>{
    setError('');
    setNotice('');
    setCopiedId('');
    setDraft({...record.settings,id:record.id,expectedRevision:record.settingsRevision,name:record.name,market:record.market,
      model:record.model||'',location:record.settings.location||clientDefaults.defaults.location,
      checkoutExecution:record.connectionMode==='remote'?'backend':'local',campaignChoice:campaignKey(record.campaign),
      pricing:{...pricingDefaults,...record.pricing},useClientPricing:false});
  };

  const changeSetting=(_section,name,value)=>setDraft(previous=>{
    if (previous[name]===value)return previous;
    if (['model','vendor','checkoutExecution'].includes(name)) {
      return {...previous,[name]:value,hardware:{...previous.hardware,boardCount:'',slotsPerBoard:'',serialPort:''}};
    }
    if (name==='market')return {...previous,market:value,pricingEdited:true,useClientPricing:false};
    return {...previous,[name]:value};
  });
  const changeHardware=(name,value)=>setDraft(previous=>({...previous,hardware:{...previous.hardware,[name]:value}}));
  const changePricing=(name,value)=>setDraft(previous=>({...previous,pricingEdited:true,useClientPricing:false,
    pricing:{...previous.pricing,[name]:value,...(name==='text'?{kioskmode:value.startsWith('PURCHASE')?'PURCHASE':'LEASE'}:{})}}));
  const editing=codes.find(code=>code.id===draft?.id);
  const options=editing&&!campaigns.some(campaign=>campaignKey(campaign)===campaignKey(editing.campaign))
    ? [editing.campaign,...campaigns] : campaigns;
  const campaign=options.find(option=>campaignKey(option)===draft?.campaignChoice);
  const inheritedCurrency=editing&&!draft.useClientPricing?editing.pricingCurrency:clientDefaults?.pricingCurrency;
  const pricingIssue=draft&&!draft.pricingEdited&&inheritedCurrency&&marketCurrencies[draft.market]!==inheritedCurrency
    ? 'The pricing currency must match the enrollment country.' : '';
  const invalidController=draft?.vendor==='lita'&&draft.checkoutExecution==='backend';
  const compatibleModels=(clientDefaults?.kioskTypes||[]).filter(type=>type.available&&
    (!draft?.vendor||type.vendor===draft.vendor)&&(draft?.checkoutExecution!=='backend'||type.vendor==='besiter')).map(type=>type.model);
  const unavailableModels=(clientDefaults?.kioskTypes||[]).filter(type=>!type.available).map(type=>type.model);
  const selectedModel=(clientDefaults?.kioskTypes||[]).find(type=>type.model===draft?.model);

  const copyCode=async(code)=>{
    try {
      await navigator.clipboard.writeText(code.code);
      setCopiedId(code.id);
    } catch {
      setError('The clipboard is unavailable. Select the code to copy it manually.');
    }
  };

  const field=([name,label,numeric],required=false,maxLength=160)=>
    <SettingsField key={name} label={label} value={draft[name]} onChange={value=>changeSetting(null,name,value)}
      required={required} numeric={numeric} maxLength={maxLength} />;

  return <section aria-labelledby="enrollment-codes-heading" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 id="enrollment-codes-heading" className="text-lg font-bold">Enrolment profiles</h3>
      {!draft&&<button type="button" disabled={busy||!clientDefaults} className={primaryButton} onClick={startDraft}>Create profile</button>}
    </div>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}

    {draft&&<article aria-labelledby="enrollment-draft-heading" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
      <h4 id="enrollment-draft-heading" className="text-base font-bold">{editing?'Edit enrolment profile':'New enrolment profile'}</h4>
      {editing&&<div className="mt-3"><CodeValue record={editing} copiedId={copiedId} onCopy={copyCode} /></div>}
      <form className="mt-4" onSubmit={event=>{
        event.preventDefault();
        if(!campaign)return;
        const {name,campaignChoice,id,expectedRevision,useClientPricing,pricingEdited,pricing,...settings}=draft;
        run(editing?'update':'create',{name:name.trim(),campaignId:campaign.id,campaignRevision:campaign.revision,settings,
          ...(pricingEdited?{pricing}:{}),
          ...(editing?{id,expectedRevision,useClientPricing}:{})},result=>{
          setCodes(previous=>editing?previous.map(item=>item.id===id?result.record:item):[result.record,...previous]);
          setDraft(null);
          setNotice(editing?'Enrolment profile updated.':'Enrolment profile saved.');
        });
      }}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {field(['name','Profile name'],true,64)}
            <label className="grid gap-1 text-sm font-medium">
              Campaign to load after setup
              <select className={fieldClass} required value={draft.campaignChoice} onChange={event=>changeSetting(null,'campaignChoice',event.target.value)}>
                <option value="">{options.length?'Select a published campaign':'No published campaigns'}</option>
                {options.map(option=><option key={campaignKey(option)} value={campaignKey(option)}>{option.name} · Revision {option.revision}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="min-w-0 space-y-4 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-bold">Station info and full address</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {field(['location','Location name for new kiosks'],true)}
              {locationFields.map(config=>field(config))}
              <FormMultiSwitch label="Country" name="market" options={Object.keys(marketNames)} optionLabels={marketNames}
                value={draft.market} onDataChange={changeSetting} />
              {addressFields.map(config=>field(config,config[0]!=='address2'&&(config[0]!=='state'||draft.market!=='FR')))}
              {numberFields.map(config=>field(config))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">{stationFields.map(config=>field(config,true))}</div>
          </fieldset>
          <fieldset className="min-w-0 space-y-4 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-bold">Hardware</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormMultiSwitch label="Station vendor" name="vendor" options={Object.keys(vendorNames)} optionLabels={vendorNames}
                value={draft.vendor} onDataChange={changeSetting} />
              <FormMultiSwitch label="Rental controller" name="checkoutExecution" options={Object.keys(controllerNames)} optionLabels={controllerNames}
                value={draft.checkoutExecution} onDataChange={changeSetting} />
            </div>
            {invalidController&&<p role="status" className="text-sm text-amber-900">Lita requires the Local rental controller.</p>}
            {compatibleModels.length>0&&<FormMultiSwitch label="Kiosk type" name="model" options={[...compatibleModels,...unavailableModels]}
              value={draft.model} disabledOptions={unavailableModels} onDataChange={changeSetting} />}
            <HardwareFields value={draft.hardware||{}} model={selectedModel} controller={draft.checkoutExecution} onChange={changeHardware} />
          </fieldset>
          <fieldset className="min-w-0 space-y-4 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-bold">Pricing</legend>
            <PricingFields value={draft.pricing} market={draft.market} onChange={changePricing} onReset={clientDefaults.pricing?()=>{
              setDraft(previous=>({...previous,pricing:{...pricingDefaults,...clientDefaults.pricing},pricingEdited:false,useClientPricing:true}));
            }:null} />
            {pricingIssue&&<p role="status" className="text-sm text-amber-900">{pricingIssue}</p>}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryButton} disabled={invalidController||!draft.market||!draft.name.trim()||!campaign||
              !compatibleModels.includes(draft.model)||Boolean(pricingIssue)}>
              {editing?'Save changes':'Save profile'}
            </button>
            <button type="button" className={secondaryButton} onClick={()=>{setDraft(null);setError('');}}>Cancel</button>
          </div>
        </fieldset>
      </form>
    </article>}

    {!draft&&!codes.length&&<p className="text-sm text-slate-600">{busy?'Loading enrolment profiles…':'No saved enrolment profiles.'}</p>}
    <div className="grid items-start gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,_22rem),1fr))]">
      {codes.filter(code=>code.id!==editing?.id).map(code=>{
        const settings=code.settings||{};
        const controller=controllerNames[code.connectionMode==='remote'?'backend':'local'];
        return <article key={code.id} aria-labelledby={'enrollment-card-'+code.id} className="min-w-0 space-y-3 rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <h4 id={'enrollment-card-'+code.id} className="min-w-0 break-words font-bold">{code.name}</h4>
            <span className={code.active?'rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-900':'rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700'}>
              {code.active?'Active':'Disabled'}
            </span>
          </div>
          <div className="space-y-1 text-sm text-slate-600">
            <p>{[marketNames[code.market]||code.market,code.model,vendorNames[settings.vendor||''],controller].filter(Boolean).join(' · ')}</p>
            <p>{code.campaign.name} · Revision {code.campaign.revision}</p>
          </div>
          {code.profileBased?<details className="text-sm">
            <summary className="cursor-pointer font-semibold text-slate-700">View settings</summary>
            <dl className={'mt-3 '+detailsClass}>
              <dt>Country</dt><dd>{marketNames[code.market]||code.market}</dd>
              <dt>Station vendor</dt><dd>{vendorNames[settings.vendor||'']}</dd>
              <dt>Rental controller</dt><dd>{controller}</dd>
              <dt>Kiosk type</dt><dd>{code.model||'Chosen during setup'}</dd>
              <dt>App profile version</dt><dd>{code.profileVersion}</dd>
              <dt>Checkout</dt><dd>Stripe QR</dd>
              {[...stationFields,['location','New kiosk location'],...locationFields,...addressFields,...numberFields].map(([name,label])=>
                <div key={name} className="contents"><dt>{label}</dt><dd>{settings[name]!=null&&settings[name]!==''?settings[name]:'—'}</dd></div>)}
            </dl>
            <div className="mt-3 space-y-2 border-t border-slate-200 pt-3"><h5 className="font-semibold">Hardware</h5><HardwareSettings record={code} /></div>
            {code.pricing?.text&&<div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
              <h5 className="font-semibold">Saved pricing</h5>
              <PricingSettings pricing={code.pricing} currency={code.pricingCurrency} />
            </div>}
          </details>:<p className="text-sm text-slate-600">Create a replacement code to use the current enrollment flow.</p>}
          <CodeValue record={code} copiedId={copiedId} onCopy={copyCode} />
          <div className="flex flex-wrap gap-2">
            {code.profileBased&&<button type="button" disabled={busy||Boolean(draft)} className={secondaryButton} onClick={()=>startEdit(code)}>Edit</button>}
            <button type="button" disabled={busy} className={secondaryButton} onClick={()=>run('setActive',{id:code.id,active:!code.active},result=>{
              setCodes(previous=>previous.map(item=>item.id===result.record.id?result.record:item));
            })}>{code.active?'Disable':'Enable'}</button>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
