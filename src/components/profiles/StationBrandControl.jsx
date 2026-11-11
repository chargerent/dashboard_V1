import StationBrandBackground from '../../integrated-media/StationBrandBackground.jsx';
import {STATION_BRANDS, stationBrand} from '../../utils/stationBrand.js';

export default function StationBrandControl({clientId, kiosks = [], value, savedLocally, error, onChange, disabled = false}) {
  const brand = value ? stationBrand(value) : null;
  return <section aria-label="Client station owner branding" className="rounded-2xl border border-cyan-100 bg-cyan-50 p-5">
    <h3 className="text-lg font-bold text-cyan-950">Station owner branding</h3>
    <p className="mt-1 text-sm leading-6 text-cyan-900">One owner brand for all {kiosks.length} kiosks assigned to {clientId}. The same choice is used for every station background and Android wallpaper.</p>
    <label className="mt-5 block text-sm font-semibold text-slate-700" htmlFor="client-station-brand">Station owner brand</label>
    <div className="mt-2 flex max-w-lg items-center gap-4">
      <select id="client-station-brand" value={value} disabled={disabled}
        onChange={event => onChange(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 disabled:opacity-50">
        {!value && <option value="" disabled>Choose a shared brand</option>}
        {STATION_BRANDS.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
      {brand && <img src={`${import.meta.env.BASE_URL}${brand.logo}`} alt={`${brand.label} logo`} className="h-8 w-28 object-contain" />}
    </div>
    {!brand && <p className="mt-3 text-sm text-amber-900">These kiosks currently use different owner brands. Choose one shared brand for this client.</p>}
    {brand && <div className="mt-5 max-w-lg"><p className="mb-2 text-xs font-semibold text-slate-600">Shared station background preview</p><div className="relative aspect-[8/5] overflow-hidden rounded-xl border border-slate-200 bg-white"><StationBrandBackground brand={brand.value}/></div></div>}
    <p role="status" className="mt-4 text-xs leading-5 text-slate-600">{savedLocally && !error ? 'Brand selection saved in this browser. ' : ''}Dashboard draft only. This shared brand will take effect on kiosks after the backend is connected.</p>
    {error && <p role="alert" className="mt-2 text-xs text-amber-900">The branding draft could not be loaded or saved. Your current selection stays available while this tab is open.</p>}
  </section>;
}
