// src/components/kiosk/KioskEditPanel.jsx

import { useState, useEffect, memo } from 'react';
import {
    FormInput,
    FormToggle,
    FormMultiSwitch,
    FormSlider,
    FormColorPicker
} from '../forms/FormFields.jsx';
import { getKioskPowerThreshold, isNewBoundKioskStation, isV2Kiosk, normalizeKioskInfoForSchema } from '../../utils/helpers';
import { canEditTerminalSerial, canUseApolloScannerOnly, toGatewayOption, toStoredKioskGateway } from '../../utils/kioskGateway';
import { calculateRateArray, eventCompPricing } from '../../utils/kioskPricing.js';
import {pricingStructureExample} from '../../utils/kioskPricingExamples.js';
import PricingCheckoutCards from '../profiles/PricingCheckoutCards.jsx';
import QrCheckoutCustomizer from '../profiles/QrCheckoutCustomizer.jsx';
import PricingOnlineSection from '../profiles/PricingOnlineSection.jsx';
import PricingStructureCards from '../profiles/PricingStructureCards.jsx';
import {checkoutPricingDisabled, normalizePricingUids} from '../../utils/checkoutMethods.js';
import {hardwareForCardTerminal} from '../../../functions/cardTerminals.mjs';

const DEFAULT_WIFI = { name: 'chargerent', password: 'Charger33' };
const V2_DEFAULT_WIFI = { name: 'powerbank', password: '123456789' };
const DEFAULT_FORM_OPTIONS = { active: false };
const MARKETING_OPTION_LANGUAGES = [
    ['english', 'English'],
    ['french', 'French'],
    ['spanish', 'Spanish'],
    ['german', 'German'],
    ['italian', 'Italian'],
    ['portuguese', 'Portuguese'],
];
const DEFAULT_MARKETING_OPTIONS = {
    active: true,
    title: {
        english: 'Get the Rogers app',
        french: "Obtenez l'application Rogers",
        spanish: 'Obtén la aplicación Rogers',
        german: 'Holen Sie sich die Rogers App',
        italian: "Scarica l'app Rogers",
        portuguese: 'Baixe o aplicativo Rogers',
    },
    offerText: {
        english: 'Manage your account, pay your bill and get exclusive offers all in one place.',
        french: "Gérez votre compte, payez votre facture et profitez d'offres exclusives en un seul endroit.",
        spanish: 'Administra tu cuenta, paga tu factura y obtén ofertas exclusivas en un solo lugar.',
        german: 'Verwalten Sie Ihr Konto, bezahlen Sie Ihre Rechnung und erhalten Sie exklusive Angebote an einem Ort.',
        italian: 'Gestisci il tuo account, paga la bolletta e accedi a offerte esclusive in un unico posto.',
        portuguese: 'Gerencie sua conta, pague sua fatura e acesse ofertas exclusivas em um só lugar.',
    },
    buttonText: {
        english: 'Download now',
        french: 'Télécharger maintenant',
        spanish: 'Descargar ahora',
        german: 'Jetzt herunterladen',
        italian: 'Scarica ora',
        portuguese: 'Baixar agora',
    },
    buttonUrl: 'https://www.rogers.com/support/apps',
};
const DEFAULT_ANALYTICS_OPTIONS = { active: false };
const GATEWAYS = ['P68', 'SWIPE', 'SCAN', 'RFID', 'STRIPE', 'APO', 'TOUCH'];
const V1_GATEWAY_OPTIONS = ['INITIAL', 'FULL', 'OPEN', 'CLOSED', 'RES', 'UID'];
const V2_GATEWAY_OPTIONS = V1_GATEWAY_OPTIONS.filter((option) => option !== 'UID');
const PRICING_NUMERIC_FIELDS = ['taxrate', 'buyprice', 'dailyprice', 'hourlyprice', 'authamount', 'initialperiod', 'overdue'];
const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const normalizePricingOnline = (value) => {
    if (value == null || value === '') {
        return true;
    }

    if (typeof value === 'string') {
        const normalizedValue = value.trim().toLowerCase();
        return normalizedValue !== 'false' && normalizedValue !== '0';
    }

    return value !== false && value !== 0;
};
const mergeMarketingLocaleValues = (value, defaults) => {
    if (typeof value === 'string') {
        return { ...defaults, english: value };
    }

    if (isPlainObject(value)) {
        return { ...defaults, ...value };
    }

    return { ...defaults };
};
const getInitialMarketingOptions = (kiosk) => {
    const marketingoptions = isPlainObject(kiosk?.marketingoptions) ? kiosk.marketingoptions : {};

    return {
        active: marketingoptions.active == null ? DEFAULT_MARKETING_OPTIONS.active : marketingoptions.active === true,
        buttonUrl: marketingoptions.buttonUrl ?? DEFAULT_MARKETING_OPTIONS.buttonUrl,
        title: mergeMarketingLocaleValues(marketingoptions.title, DEFAULT_MARKETING_OPTIONS.title),
        offerText: mergeMarketingLocaleValues(marketingoptions.offerText, DEFAULT_MARKETING_OPTIONS.offerText),
        buttonText: mergeMarketingLocaleValues(marketingoptions.buttonText, DEFAULT_MARKETING_OPTIONS.buttonText),
    };
};
const getInitialHardware = (kiosk) => {
    const hardware = kiosk?.hardware || {};

    return {
        ...hardware,
        power: getKioskPowerThreshold(kiosk),
        scannerOnly: canUseApolloScannerOnly(hardware.gateway) && hardware.scannerOnly === true,
    };
};
const getInitialPricing = (kiosk) => {
    const pricing = { ...(kiosk?.pricing || {}) };

    PRICING_NUMERIC_FIELDS.forEach(field => {
        if (pricing[field] !== undefined && pricing[field] !== '') {
            pricing[field] = Number(pricing[field]);
        }
    });

    pricing.online = normalizePricingOnline(pricing.online);
    pricing.touch = pricing.touch !== false;
    pricing.offline = pricing.offline === true;
    pricing.phoneCheckout = pricing.phoneCheckout === true;
    pricing.rfidCheckout = pricing.rfidCheckout === true;
    pricing.cardCheckout = pricing.cardCheckout !== false;
    pricing.stripeOfflinePayments = pricing.stripeOfflinePayments === true;
    if (pricing.uids != null) {
        pricing.uids = normalizePricingUids(pricing.uids);
    }

    return pricing;
};
const getInitialInfo = (kiosk, newSchema = isV2Kiosk(kiosk)) => normalizeKioskInfoForSchema({
    autoGeocode: true,
    ...(kiosk?.info || {}),
}, newSchema);
const getInitialWifi = (kiosk) => ({
    ...(isV2Kiosk(kiosk) ? V2_DEFAULT_WIFI : DEFAULT_WIFI),
    ...(kiosk?.wifi || {}),
});

export const Section = ({ title, sectionKey, children, isOpen, onToggle, onSave, data, tabbed, saveDisabled }) => (!tabbed || isOpen) && (
        <div className="bg-white rounded-lg shadow-sm mb-2">
            {!tabbed && <button
                onClick={() => onToggle(sectionKey)}
                className="w-full flex justify-between items-center p-3 font-semibold text-gray-700 hover:bg-gray-50"
            >
                <span>{title}</span>
                <svg className={`w-5 h-5 transition-transform ${isOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
            </button>}
            {isOpen && (
                <div className="p-4 border-t">
                    <div className="grid grid-cols-1 gap-4">
                        {children}
                    </div>
                    <div className="flex justify-end mt-4">
                        <button 
                            onClick={() => onSave(sectionKey, data)} disabled={saveDisabled}
                            className="bg-blue-600 text-white font-semibold py-2 px-4 rounded-md hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed"
                        >
                            Save {title}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );

// --- Main Edit Panel Component ---

function KioskEditPanel({ kiosk, onSave, _onCommand, clientInfo, t, _serverUiVersion, _serverFlowVersion, tabbed = false, draftState, onDraftStateChange, onDirtyChange, hardwareExtra, barcodeIntegrationControl, qrProfileRequest, sharedClientId, addressDefaultsEnabled = true, saveDisabled = false }) {
    const isNewBoundKiosk = isNewBoundKioskStation(kiosk?.stationid);
    const usesNewSchemaInfo = isV2Kiosk(kiosk) || tabbed;
    const addressFieldName = usesNewSchemaInfo ? 'address' : 'stationaddress';
    const initialWifi = getInitialWifi(kiosk);
    const initialFormOptions = { ...DEFAULT_FORM_OPTIONS, ...(kiosk.formoptions || {}) };
    const initialMarketingOptions = getInitialMarketingOptions(kiosk);
    const initialAnalyticsOptions = { ...DEFAULT_ANALYTICS_OPTIONS, ...(kiosk.analyticsoptions || {}) };
    const [formData, setFormData] = useState({
        info: getInitialInfo(kiosk, usesNewSchemaInfo),
        wifi: initialWifi,
        formoptions: initialFormOptions,
        marketingoptions: initialMarketingOptions,
        analyticsoptions: initialAnalyticsOptions,
        hardware: getInitialHardware(kiosk),
        pricing: getInitialPricing(kiosk),
        ui: kiosk.ui || {}
    });
    const [originalData, setOriginalData] = useState({
        info: getInitialInfo(kiosk, usesNewSchemaInfo),
        wifi: initialWifi,
        formoptions: initialFormOptions,
        marketingoptions: initialMarketingOptions,
        analyticsoptions: initialAnalyticsOptions,
        hardware: getInitialHardware(kiosk),
        pricing: getInitialPricing(kiosk),
        ui: kiosk.ui || {}
    });

    useEffect(() => { // Station drafts are retained across tab/client selection.
        if (tabbed && draftState) {
            setFormData(draftState.formData); setOriginalData(draftState.originalData); return;
        }
        const initialInfo = getInitialInfo(kiosk, usesNewSchemaInfo);
        const initialPricing = getInitialPricing(kiosk);
        const numericInfoFields = ['accountpercent', 'reppercent'];

        numericInfoFields.forEach(field => {
            if (initialInfo[field] !== undefined && initialInfo[field] !== '') {
                initialInfo[field] = Number(initialInfo[field]);
            }
        });

        setFormData({
            info: initialInfo,
            wifi: getInitialWifi(kiosk),
            formoptions: { ...DEFAULT_FORM_OPTIONS, ...(kiosk.formoptions || {}) },
            marketingoptions: getInitialMarketingOptions(kiosk),
            analyticsoptions: { ...DEFAULT_ANALYTICS_OPTIONS, ...(kiosk.analyticsoptions || {}) },
            hardware: getInitialHardware(kiosk),
            pricing: initialPricing,
            ui: kiosk.ui || {}
        });
        setOriginalData({
            info: initialInfo,
            wifi: getInitialWifi(kiosk),
            formoptions: { ...DEFAULT_FORM_OPTIONS, ...(kiosk.formoptions || {}) },
            marketingoptions: getInitialMarketingOptions(kiosk),
            analyticsoptions: { ...DEFAULT_ANALYTICS_OPTIONS, ...(kiosk.analyticsoptions || {}) },
            hardware: getInitialHardware(kiosk),
            pricing: initialPricing,
            ui: kiosk.ui || {}
        });
    }, [kiosk.stationid]); // Change dependency to kiosk.stationid

    const [openSection, setOpenSection] = useState(tabbed ? 'info' : null);
    useEffect(() => {
        onDraftStateChange?.({formData, originalData});
        onDirtyChange?.(JSON.stringify(formData) !== JSON.stringify(originalData));
    }, [formData, originalData]);
    const stationTabs = [
        ['info', 'Info'], ...(!sharedClientId && !usesNewSchemaInfo ? [['wifi', 'Wi-Fi']] : []), ['hardware', 'Hardware'], ['pricing', 'Pricing'],
        ...(usesNewSchemaInfo ? [['formoptions', 'Forms'], ['marketingoptions', 'Marketing'], ['analyticsoptions', 'Analytics']] : []),
    ];
    const onDataChange = (section, path, value, process = true) => {
        let processedValue = value;
        
        // For pricing section, convert specific fields to numbers.
        if (section === 'pricing') {
            if (PRICING_NUMERIC_FIELDS.includes(path) || ['stripeOfflineMaxPayment', 'stripeOfflineMaxPending'].includes(path)) {
                processedValue = value === '' ? '' : Number(value);
            }
        } else if (section === 'info') {
            const numericInfoFields = ['accountpercent', 'reppercent'];
            if (numericInfoFields.includes(path)) {
                processedValue = value === '' ? '' : Number(value);
            }
        }

        // By default, convert string values to uppercase before setting state.
        // The `process` flag can be set to false to skip this.
        if (process && !(section === 'hardware' && ['vendor', 'checkoutExecution', 'serialPort', 'billingOwner'].includes(path)) && typeof processedValue === 'string' && section !== 'wifi' && section !== 'marketingoptions') {
            processedValue = processedValue.toUpperCase();
        }

        setFormData(prev => {
            const newFormData = JSON.parse(JSON.stringify(prev)); // Deep copy for nested objects
            const keys = path.split('.');
            let current = newFormData[section];
            for (let i = 0; i < keys.length - 1; i++) {
                const key = keys[i];
                if (section === 'pricing' && key === 'uids') {
                    current[key] = normalizePricingUids(current[key]);
                } else if (!current[key] || typeof current[key] !== 'object') {
                    current[key] = {};
                }
                current = current[key];
            }
            current[keys[keys.length - 1]] = processedValue;

            if (section === 'pricing') {
                if (newFormData.pricing.text === 'EVENT - COMP') {
                    newFormData.pricing = eventCompPricing(newFormData.pricing);
                }
                const newRate = calculateRateArray(newFormData.pricing);
                newFormData.pricing.rate = newRate;
            }

            return newFormData;
        });
    };

    const handleGatewayChange = (section, name, option) => {
        const storedGateway = toStoredKioskGateway(option);
        onDataChange(section, name, storedGateway, false);
        setFormData(previous => {
            const {cardTerminal: _cardTerminal, ...pricing} = previous.pricing;
            const {cardTerminal: _hardwareTerminal, ...hardware} = previous.hardware;
            return {...previous, pricing, hardware};
        });
        if (!canUseApolloScannerOnly(storedGateway)) {
            onDataChange(section, 'scannerOnly', false, false);
        }
    };

    const handleScreenChange = (section, name, option) => {
        const valueToSave = option === 'NO' ? 'NO SCREEN' : `${option}IN`;
        onDataChange(section, name, valueToSave, false);
    };

    const handleGatewayOptionsChange = (section, name, option) => {
        const mapping = {
            'INITIAL': 'INITIALPRICE',
            'FULL': 'FULLPRICE',
            'OPEN': 'OPENMODE',
            'CLOSED': 'CLOSEDLOOP',
            'RES': 'RESERVATION',
        };
        onDataChange(section, name, mapping[option] || option);
    };

    const handleLanguageChange = (section, name, option) => {
        const mapping = {
            'EN': 'ENGLISH',
            'FR': 'FRENCH',
            'ES': 'SPANISH'
        };
        onDataChange(section, name, mapping[option] || option);
    };

    const handleCurrencyChange = (section, name, value) => {
        onDataChange(section, name, value, true); // Update currency
        const symbolMap = {
            'US': '$',
            'CAN': '$',
            'EUR': '€'
        };
        onDataChange(section, 'symbol', symbolMap[value] || '', false); // Update symbol, don't process
    };

    const handleToggleSection = (section) => {
        setOpenSection(openSection === section ? null : section);
    };

    const handleSave = async (section, _data) => {
        const nextFormData = {
            ...formData,
            stationBrand: kiosk.stationBrand || 'chargerent',
            info: normalizeKioskInfoForSchema(formData.info, usesNewSchemaInfo),
        };
        if (section === 'pricing') {
            nextFormData.pricing = {
                ...(formData.pricing.text === 'EVENT - COMP' && (!Array.isArray(formData.pricing.checkoutMethods) || formData.pricing.checkoutMethods.includes('card')) ? eventCompPricing(formData.pricing) : formData.pricing),
                rate: calculateRateArray(formData.pricing),
            };
        }
        if (tabbed) {
            const saved = await onSave(kiosk.stationid, section, nextFormData, nextFormData.info.autoGeocode);
            if (saved) setOriginalData(previous => ({...previous, [section]: formData[section], ...(section === 'pricing' ? {hardware: {...previous.hardware, gateway: formData.hardware.gateway, gatewayoptions: formData.hardware.gatewayoptions, scannerOnly: formData.hardware.scannerOnly, cardTerminal: formData.hardware.cardTerminal}} : section === 'hardware' ? {hardware: {...formData.hardware, gateway: previous.hardware.gateway, gatewayoptions: previous.hardware.gatewayoptions, scannerOnly: previous.hardware.scannerOnly, cardTerminal: previous.hardware.cardTerminal}} : {})}));
        } else onSave(kiosk.stationid, section, nextFormData, nextFormData.info.autoGeocode);
    };

    const pricingExample = pricingStructureExample(formData.pricing, formData.pricing?.text, formData.hardware, kiosk.mobileCheckout);
    const pricingHelp = name => `${pricingExample.sampleFields.includes(name) ? 'Sample' : 'Example'}: ${pricingExample.fields[name]}`;
    const gatewayControls = <>
                    <FormMultiSwitch
                        label="Gateway"
                        name="gateway"
                        options={GATEWAYS}
                        value={toGatewayOption(formData.hardware?.gateway)}
                        section="hardware"
                        onDataChange={handleGatewayChange} />
                    <FormMultiSwitch
                        label="Gateway Options"
                        name="gatewayoptions"
                        options={usesNewSchemaInfo ? V2_GATEWAY_OPTIONS : V1_GATEWAY_OPTIONS}
                        value={{'INITIALPRICE': 'INITIAL', 'FULLPRICE':'FULL', 'OPENMODE':'OPEN', 'CLOSEDLOOP':'CLOSED', 'RESERVATION':'RES'}[formData.hardware?.gatewayoptions] || formData.hardware?.gatewayoptions}
                        section="hardware"
                        onDataChange={handleGatewayOptionsChange}
                    />
    </>;
    const scannerControl = (
                        <label
                            className={`flex min-h-[42px] items-center gap-3 rounded-md border px-3 py-2 ${canUseApolloScannerOnly(formData.hardware?.gateway) ? 'cursor-pointer border-gray-300 bg-white text-gray-700' : 'cursor-not-allowed border-gray-200 bg-gray-100 text-gray-400'}`}
                        >
                            <input
                                type="checkbox"
                                name="scannerOnly"
                                checked={formData.hardware?.scannerOnly === true}
                                disabled={!canUseApolloScannerOnly(formData.hardware?.gateway)}
                                onChange={(event) => onDataChange('hardware', 'scannerOnly', event.target.checked, false)}
                                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed disabled:text-gray-400"
                            />
                            <span className="text-sm font-medium">Scanner only</span>
                        </label>    );

    return (
        <div className="detail-panel-enter detail-panel-enter-active">
            <div className="p-4 bg-gray-100 rounded-b-lg border-t border-gray-200">
                <h3 className="text-lg font-bold mb-2 text-gray-800">{tabbed ? `${sharedClientId || kiosk.stationid} settings` : `Edit Kiosk: ${kiosk.stationid}`}</h3>
                {tabbed && <>
                    <p className="mb-4 text-sm text-slate-500">Client defaults apply to V2 and app-controlled stations. Station pricing overrides are preserved. Edit each station’s address and Place on its card. Change module Wi-Fi from its dashboard module card.</p>
                    <nav aria-label="Station settings sections" className="mb-4 flex flex-wrap gap-1 rounded-xl bg-white p-1">
                        {stationTabs.map(([key, label]) => <button type="button" key={key} aria-pressed={openSection === key} onClick={() => setOpenSection(key)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${openSection === key ? 'bg-cyan-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>)}
                    </nav>
                </>}

                <Section tabbed={tabbed} saveDisabled={saveDisabled} title="Info" sectionKey="info" isOpen={openSection === 'info'} onToggle={handleToggleSection} onSave={handleSave} data={formData.info} isChanged={JSON.stringify(formData.info) !== JSON.stringify(originalData.info)}>
                    <fieldset aria-label={sharedClientId ? 'Client address defaults' : 'Station address'} disabled={Boolean(sharedClientId) && !addressDefaultsEnabled} className="grid min-w-0 gap-4 sm:grid-cols-2">
                    {sharedClientId && <legend className="mb-3 text-sm font-semibold text-slate-800">Address defaults</legend>}
                    <FormInput label="Location" name="location" value={formData.info?.location} section="info" onDataChange={onDataChange} />
                    {!sharedClientId && <FormInput label="Place" name="place" value={formData.info?.place} section="info" onDataChange={onDataChange} />}
                    <FormInput label="Address" name={addressFieldName} value={formData.info?.[addressFieldName]} section="info" onDataChange={onDataChange} />
                    <FormInput label="City" name="city" value={formData.info?.city} section="info" onDataChange={onDataChange} />
                    <FormInput label="State" name="state" value={formData.info?.state} section="info" onDataChange={onDataChange} />
                    <FormInput label="Zip Code" name="zip" value={formData.info?.zip} section="info" onDataChange={onDataChange} />
                    <FormMultiSwitch label="Country" name="country" options={['US', 'CA', 'FR']} value={formData.info?.country} section="info" onDataChange={onDataChange} />
                    <FormToggle label="Auto-Geocode" name="autoGeocode" checked={formData.info?.autoGeocode} section="info" onDataChange={onDataChange} />
                    {!formData.info?.autoGeocode && (
                        <><FormInput label="Latitude" name="lat" value={formData.info?.lat} section="info" onDataChange={onDataChange} /><FormInput label="Longitude" name="lon" value={formData.info?.lon} section="info" onDataChange={onDataChange} /></>
                    )}
                    <FormInput label="Location Type" name="locationtype" value={formData.info?.locationtype} section="info" onDataChange={onDataChange} />
                    </fieldset>
                    {sharedClientId && <p className="text-xs text-slate-600">{addressDefaultsEnabled ? 'Each kiosk can override this address.' : 'Address defaults require the updated settings service.'}</p>}
                    <FormInput label="Client" name="client" value={formData.info?.client} section="info" onDataChange={onDataChange} disabled={tabbed} />
                    {tabbed && <p className="text-xs text-slate-500">Use Change client on the station card to change this assignment.</p>}
                    <div className="grid grid-cols-2 gap-4">
                        <FormInput label="Account Name" name="account" value={formData.info?.account} section="info" onDataChange={onDataChange} />
                        <FormInput label="Account %" name="accountpercent" value={formData.info?.accountpercent} section="info" type="number" onDataChange={onDataChange} />
                    </div>
                    <FormInput label="Group" name="group" value={formData.info?.group} section="info" onDataChange={onDataChange} />
                    <div className="grid grid-cols-2 gap-4">
                        <FormInput label="Rep" name="rep" value={formData.info?.rep} section="info" onDataChange={onDataChange} disabled />
                        <FormInput label="Rep %" name="reppercent" value={formData.info?.reppercent} section="info" type="number" onDataChange={onDataChange} disabled />
                        <p className="col-span-2 text-xs text-slate-600">Manage all partners and their shares from Partners &amp; revenue share on the dashboard location.</p>
                    </div>
                </Section>

                {!usesNewSchemaInfo && <Section tabbed={tabbed} saveDisabled={saveDisabled} title="WiFi" sectionKey="wifi" isOpen={openSection === 'wifi'} onToggle={handleToggleSection} onSave={handleSave} data={formData.wifi} isChanged={JSON.stringify(formData.wifi) !== JSON.stringify(originalData.wifi)}>
                    <FormInput label="WiFi Name" name="name" value={formData.wifi?.name} section="wifi" onDataChange={onDataChange} />
                    <FormInput label="WiFi Password" type={tabbed ? 'password' : 'text'} name="password" value={formData.wifi?.password} section="wifi" onDataChange={onDataChange} />
                </Section>}
                {usesNewSchemaInfo && (
                    <Section tabbed={tabbed} saveDisabled={saveDisabled} title="Form Options" sectionKey="formoptions" isOpen={openSection === 'formoptions'} onToggle={handleToggleSection} onSave={handleSave} data={formData.formoptions} isChanged={JSON.stringify(formData.formoptions) !== JSON.stringify(originalData.formoptions)}>
                        <FormToggle label="Active" name="active" checked={formData.formoptions?.active} section="formoptions" onDataChange={onDataChange} />
                    </Section>
                )}
                {usesNewSchemaInfo && (
                    <Section tabbed={tabbed} saveDisabled={saveDisabled} title="Marketing Options" sectionKey="marketingoptions" isOpen={openSection === 'marketingoptions'} onToggle={handleToggleSection} onSave={handleSave} data={formData.marketingoptions} isChanged={JSON.stringify(formData.marketingoptions) !== JSON.stringify(originalData.marketingoptions)}>
                        <FormToggle label="Active" name="active" checked={formData.marketingoptions?.active} section="marketingoptions" onDataChange={onDataChange} />
                        <FormInput label="Button URL" name="buttonUrl" value={formData.marketingoptions?.buttonUrl} section="marketingoptions" onDataChange={onDataChange} />
                        <div className="rounded-md border border-gray-200 p-4">
                            <h4 className="mb-3 text-sm font-semibold text-gray-700">Title</h4>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {MARKETING_OPTION_LANGUAGES.map(([key, label]) => (
                                    <FormInput
                                        key={`marketing-title-${key}`}
                                        label={label}
                                        name={`title.${key}`}
                                        value={formData.marketingoptions?.title?.[key]}
                                        section="marketingoptions"
                                        onDataChange={onDataChange}
                                    />
                                ))}
                            </div>
                        </div>
                        <div className="rounded-md border border-gray-200 p-4">
                            <h4 className="mb-3 text-sm font-semibold text-gray-700">Offer Text</h4>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {MARKETING_OPTION_LANGUAGES.map(([key, label]) => (
                                    <FormInput
                                        key={`marketing-offer-${key}`}
                                        label={label}
                                        name={`offerText.${key}`}
                                        value={formData.marketingoptions?.offerText?.[key]}
                                        section="marketingoptions"
                                        onDataChange={onDataChange}
                                    />
                                ))}
                            </div>
                        </div>
                        <div className="rounded-md border border-gray-200 p-4">
                            <h4 className="mb-3 text-sm font-semibold text-gray-700">Button Text</h4>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                {MARKETING_OPTION_LANGUAGES.map(([key, label]) => (
                                    <FormInput
                                        key={`marketing-button-${key}`}
                                        label={label}
                                        name={`buttonText.${key}`}
                                        value={formData.marketingoptions?.buttonText?.[key]}
                                        section="marketingoptions"
                                        onDataChange={onDataChange}
                                    />
                                ))}
                            </div>
                        </div>
                    </Section>
                )}
                {usesNewSchemaInfo && (
                    <Section tabbed={tabbed} saveDisabled={saveDisabled} title="Analytics Options" sectionKey="analyticsoptions" isOpen={openSection === 'analyticsoptions'} onToggle={handleToggleSection} onSave={handleSave} data={formData.analyticsoptions} isChanged={JSON.stringify(formData.analyticsoptions) !== JSON.stringify(originalData.analyticsoptions)}>
                        <FormToggle label="Active" name="active" checked={formData.analyticsoptions?.active} section="analyticsoptions" onDataChange={onDataChange} />
                    </Section>
                )}
                <Section tabbed={tabbed} saveDisabled={saveDisabled} title="Hardware" sectionKey="hardware" isOpen={openSection === 'hardware'} onToggle={handleToggleSection} onSave={handleSave} data={formData.hardware} isChanged={JSON.stringify(formData.hardware) !== JSON.stringify(originalData.hardware)}>
                    <FormMultiSwitch label="Station Vendor" name="vendor" options={['besiter', 'lita']} value={formData.hardware?.vendor || 'besiter'} section="hardware" onDataChange={(sec, name, val) => { onDataChange(sec, name, val); onDataChange(sec, 'serialPort', val === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7'); onDataChange(sec, 'slotsPerBoard', val === 'lita' ? 12 : 4); if (val === 'lita') { onDataChange(sec, 'checkoutExecution', 'local'); onDataChange(sec, 'billingOwner', 'local_station_v1'); onDataChange(sec, 'boardCount', 1); } }} />
                    <FormMultiSwitch label="Rental Controller" name="checkoutExecution" options={['backend', 'local']} value={formData.hardware?.checkoutExecution || 'backend'} section="hardware" onDataChange={(sec, name, val) => { onDataChange(sec, name, val); onDataChange(sec, 'billingOwner', val === 'local' ? 'local_station_v1' : ''); }} />
                    {formData.hardware?.checkoutExecution === 'local' && <>
                        <FormInput label="Serial Port" name="serialPort" value={formData.hardware.serialPort || (formData.hardware.vendor === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7')} section="hardware" onDataChange={onDataChange} />
                        <FormInput label="Board Count" name="boardCount" type="number" value={formData.hardware.boardCount || 1} section="hardware" onDataChange={onDataChange} />
                        <FormInput label="Slots per Board" name="slotsPerBoard" type="number" value={formData.hardware.slotsPerBoard || (formData.hardware.vendor === 'lita' ? 12 : 4)} section="hardware" onDataChange={onDataChange} />
                    </>}
                    {!tabbed && gatewayControls}
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-end">
                        {!sharedClientId && <FormInput
                            label="Terminal SN"
                            name="sn"
                            value={formData.hardware?.sn}
                            section="hardware"
                            onDataChange={onDataChange}
                            disabled={!canEditTerminalSerial(formData.hardware?.gateway)}
                        />}
                        {!tabbed && scannerControl}
                    </div>
                    <FormInput label="Quarantine Time" name="quarantine.time" value={formData.hardware?.quarantine?.time} section="hardware" onDataChange={onDataChange} />
                    <FormMultiSwitch label="Quarantine Unit" name="quarantine.unit" options={['min', 'hours', 'days']} value={formData.hardware?.quarantine?.unit} section="hardware" onDataChange={onDataChange} />
                    <FormMultiSwitch label="Audio" name="audio" options={['on', 'off']} value={formData.hardware?.audio} section="hardware" onDataChange={onDataChange} />
                    <FormSlider label="Dispense Power Level" name="power" value={formData.hardware?.power} section="hardware" min="0" max="100" onDataChange={onDataChange} />
                    {!isNewBoundKiosk && (
                        <>
                            {!sharedClientId && <FormInput label="Type" name="type" value={formData.hardware?.type} section="hardware" onDataChange={onDataChange} disabled />}
                            <FormInput label="Module Version" name="modversion" value={formData.hardware?.modversion} section="hardware" onDataChange={onDataChange} />
                            <FormInput label="Mode" name="mode" value={formData.hardware?.mode} section="hardware" onDataChange={onDataChange} />
                            {!sharedClientId && <div className="grid grid-cols-2 gap-4">
                                <FormInput label="Modules" name="modules" value={formData.hardware?.modules} section="hardware" onDataChange={onDataChange} disabled />
                                <FormInput label="CPU" name="cpu" value={formData.hardware?.cpu} section="hardware" onDataChange={onDataChange} disabled />
                            </div>}
                            <FormMultiSwitch label="Heartbeat Rate" name="hrate" options={['20', '40', '60']} value={String(formData.hardware?.hrate)} section="hardware" onDataChange={onDataChange} />
                            <FormMultiSwitch
                                label="Screen"
                                name="screen"
                                options={['NO', '7', '10', '21', '32']}
                                value={formData.hardware?.screen?.toUpperCase() === 'NO SCREEN' ? 'NO' : formData.hardware?.screen?.toUpperCase().replace('IN', '')}
                                section="hardware"
                                onDataChange={handleScreenChange} />
                            <FormSlider label="Volume" name="volume" value={formData.hardware?.volume} section="hardware" min="0" max="100" onDataChange={onDataChange} />
                            <FormInput label="Port" name="port" value={formData.hardware?.port} section="hardware" onDataChange={onDataChange} />
                            <FormInput label="Server" name="server" value={formData.hardware?.server} section="hardware" onDataChange={onDataChange} />
                        </>
                    )}
                    {hardwareExtra}
                </Section>
                
                <Section tabbed={tabbed} saveDisabled={saveDisabled || (formData.pricing?.text === 'EVENT - COMP' && (formData.hardware?.checkoutExecution !== 'local' || formData.hardware?.billingOwner !== 'local_station_v1'))} title="Pricing" sectionKey="pricing" isOpen={openSection === 'pricing'} onToggle={handleToggleSection} onSave={handleSave} data={formData.pricing} isChanged={JSON.stringify(formData.pricing) !== JSON.stringify(originalData.pricing)}>
                    <PricingOnlineSection pricing={formData.pricing} disabled={saveDisabled} onChange={pricing => setFormData(previous => ({...previous, pricing}))} />
                    {(sharedClientId || /^(US|CA)8\d{3}$/.test(kiosk.stationid || '') || formData.hardware?.checkoutExecution === 'local' && formData.hardware?.billingOwner === 'local_station_v1') && <PricingCheckoutCards pricing={formData.pricing} hardware={formData.hardware} paymentTerminal={kiosk.paymentTerminal} disabled={saveDisabled} barcodeIntegrationControl={<>{barcodeIntegrationControl}{canUseApolloScannerOnly(formData.hardware?.gateway) && scannerControl}</>} qrCustomizationControl={<QrCheckoutCustomizer currentUser={clientInfo} scope={sharedClientId ? 'client' : 'station'} targetId={sharedClientId || kiosk.stationid} defaultCountry={kiosk.info?.country} request={qrProfileRequest}/>} onChange={pricing => setFormData(previous => ({...previous, pricing, hardware: hardwareForCardTerminal(previous.hardware, pricing)}))} />}
                    <fieldset aria-label="Rental pricing" disabled={checkoutPricingDisabled(formData.pricing, formData.hardware)} className={`min-w-0 rounded-xl border border-slate-200 p-4 ${checkoutPricingDisabled(formData.pricing, formData.hardware) ? 'bg-slate-50 opacity-50' : 'bg-white'}`} >
                        <legend className="px-1 text-sm font-bold text-slate-900">Pricing</legend>
                    <div className="mb-4 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                        <div className="min-w-0">
                            <FormMultiSwitch label="Payment mode" name="gatewayoptions" options={usesNewSchemaInfo ? V2_GATEWAY_OPTIONS : V1_GATEWAY_OPTIONS} value={{INITIALPRICE: 'INITIAL', FULLPRICE: 'FULL', OPENMODE: 'OPEN', CLOSEDLOOP: 'CLOSED', RESERVATION: 'RES'}[formData.hardware?.gatewayoptions] || formData.hardware?.gatewayoptions} section="hardware" onDataChange={handleGatewayOptionsChange} />
                            <p className="mt-2 text-xs leading-5 text-slate-600">{pricingExample.paymentHelp}</p>
                        </div>
                        <FormMultiSwitch label="Kiosk Mode" name="kioskmode" options={['PURCHASE', 'LEASE']} value={formData.pricing?.kioskmode} section="pricing" onDataChange={onDataChange} />
                    </div>
                    <div className="grid grid-cols-3 gap-4 mb-4">
                        <div className="col-span-2">
                            <FormMultiSwitch label="Currency" name="currency" options={['US', 'CAN', 'EUR']} value={formData.pricing?.currency} section="pricing" onDataChange={handleCurrencyChange} />
                        </div>
                        <FormInput label="Symbol" name="symbol" value={formData.pricing?.symbol} section="pricing" onDataChange={onDataChange} disabled />
                        <FormInput label="Auth Amount" name="authamount" value={formData.pricing?.authamount} section="pricing" onDataChange={onDataChange} helpText={pricingHelp('authamount')} />
                        {formData.pricing?.text === 'PURCHASE - HOURLY' && <FormInput label="Hourly Price" name="hourlyprice" value={formData.pricing?.hourlyprice} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('hourlyprice')} />}
                        <FormInput label="Daily Price" name="dailyprice" value={formData.pricing?.dailyprice} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('dailyprice')} />
                        <FormInput label="Buy Price" name="buyprice" value={formData.pricing?.buyprice} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('buyprice')} />
                        <FormInput label={t('lease_amount')} name="leaseamount" value={formData.pricing?.leaseamount} section="pricing" type="number" onDataChange={onDataChange} disabled={formData.pricing?.kioskmode === 'PURCHASE'} helpText={pricingHelp('leaseamount')} />
                        <FormInput label="Tax Rate" name="taxrate" value={formData.pricing?.taxrate} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('taxrate')} />
                        <FormInput label="I. Period (hrs)" name="initialperiod" value={formData.pricing?.initialperiod} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('initialperiod')} />
                        <FormInput label="Overdue" name="overdue" value={formData.pricing?.overdue} section="pricing" type="number" onDataChange={onDataChange} helpText={pricingHelp('overdue')} />
                    </div>
                    <FormInput label="Profile" name="profile" value={formData.pricing?.profile} section="pricing" onDataChange={onDataChange} />
                    <PricingStructureCards pricing={formData.pricing} allowEventComp={formData.hardware?.checkoutExecution === 'local' && formData.hardware?.billingOwner === 'local_station_v1'} onChange={text => onDataChange('pricing', 'text', text)} />
                    {formData.pricing?.text === 'EVENT - COMP' && <p className="text-sm text-blue-700">Event Simple card flow and displayed rates remain in place. This plan releases the card authorization and collects no rental or purchase charge, even when a charger is not returned. Available only with local checkout and updated backend support.</p>}
                    </fieldset>
                </Section>
                
                {!tabbed && !isNewBoundKiosk && (
                    <Section tabbed={tabbed} saveDisabled={saveDisabled} title="UI" sectionKey="ui" isOpen={openSection === 'ui'} onToggle={handleToggleSection} onSave={handleSave} data={formData.ui} isChanged={JSON.stringify(formData.ui) !== JSON.stringify(originalData.ui)}>
                        <FormInput label="UI Version" name="version" value={formData.ui?.version} section="ui" onDataChange={onDataChange} disabled />
                        <div className="grid grid-cols-2 gap-4">
                            <FormColorPicker label="Background Color 1" name="colors.bcolor1" value={formData.ui?.colors?.bcolor1} section="ui" onDataChange={onDataChange} />
                            <FormColorPicker label="Background Color 2" name="colors.bcolor2" value={formData.ui?.colors?.bcolor2} section="ui" onDataChange={onDataChange} />
                        </div>
                        <FormInput label="Idle Time (seconds)" name="idletime" value={formData.ui?.idletime} section="ui" onDataChange={onDataChange} />
                        <div className="grid grid-cols-2 gap-4">
                            <FormMultiSwitch
                                label="Default Language"
                                name="defaultlanguage"
                                options={['EN', 'FR', 'ES']}
                                value={{'ENGLISH': 'EN', 'FRENCH': 'FR', 'SPANISH': 'ES'}[formData.ui?.defaultlanguage] || formData.ui?.defaultlanguage}
                                section="ui"
                                onDataChange={handleLanguageChange} />
                            <FormMultiSwitch label="Mode" name="mode" options={['MEDIA', 'UI']} value={formData.ui?.mode} section="ui" onDataChange={onDataChange} />
                        </div>
                        <div className="grid grid-cols-2 gap-x-8 gap-y-4 mt-4 pt-4 border-t">
                            <FormToggle label="Screensaver" name="screensaver.active" checked={formData.ui?.screensaver?.active} section="ui" onDataChange={onDataChange} />
                            <FormToggle label="Enable Coupons" name="coupons.active" checked={formData.ui?.coupons?.active} section="ui" onDataChange={onDataChange} />
                            <FormToggle label="Enable Reminder" name="reminder.active" checked={formData.ui?.reminder?.active} section="ui" onDataChange={onDataChange} />
                            <FormInput label="Reminder Delay (min)" name="reminder.delay" value={formData.ui?.reminder?.delay} section="ui" onDataChange={onDataChange} />
                            <FormToggle label="Reminder includes Receipt" name="reminder.receipt" checked={formData.ui?.reminder?.receipt} section="ui" onDataChange={onDataChange} />
                        </div>
                    </Section>
                )}
            </div>
        </div>
    );
};

export default memo(KioskEditPanel);
