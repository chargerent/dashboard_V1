import {isClientWorkspaceStation} from '../../utils/clientStationWorkspace.js';
// src/components/kiosk/KioskPanel.jsx

import { memo, useMemo, useCallback, useState } from 'react';
import { BoltIcon, HeartIcon } from '@heroicons/react/24/solid';
import { ComputerDesktopIcon, CpuChipIcon, DevicePhoneMobileIcon } from '@heroicons/react/24/outline';
import { isKioskOnline, getKioskPowerThreshold, isModuleOnline, isNewSchemaKiosk, isSlotActivelyCharging, isV2Kiosk as isV2Station } from '../../utils/helpers';
import { getPhonePowerState, phoneTimestampToMillis } from '../../utils/phoneControl';
import { managedDeviceKind } from '../../utils/kioskManagedDevice.js';
import RentalStats from '../Dashboard/RentalStats';
import GatewayIcon from './GatewayIcon';
import KioskStatusAlert from './KioskStatusAlert';
import ScannerAdminBarcodeModal from './ScannerAdminBarcodeModal';

const BrokenHeartIcon = ({ className = '' }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
        <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 21.35 10.55 20.03C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35ZM10.75 4.15 8.6 9.95l2.85 1.9-2.65 6.3 6.9-8.1-2.8-1.85 1.85-4.15-2.4 1.2-1.6-1.1Z"
        />
    </svg>
);

const getDisplayVersion = (version) => {
    const normalizedVersion = String(version ?? '').trim();
    return normalizedVersion ? normalizedVersion.split(/\s+/)[0] : '--';
};

const getNumericVersion = (version) => {
    const parsedVersion = Number(version);
    return Number.isFinite(parsedVersion) ? parsedVersion : null;
};

function KioskPanel({ kiosk, isExpanded, onToggle, onToggleEdit, mockNow, rentalData, rentalDashboardStats, clientInfo, t, onCommand, onShowRentalDetails, urgentIncidents, onNavigateToActivity, serverFlowVersion, managedDevice = null, onNavigateToPhoneControl }) {
    const [scannerBarcodeModalOpen, setScannerBarcodeModalOpen] = useState(false);
    const isOnline = isKioskOnline(kiosk, mockNow);
    const isV2Kiosk = isNewSchemaKiosk(kiosk);
    const usesClientWorkspace = isClientWorkspaceStation(kiosk, managedDevice);
    const canEditKiosk = isOnline || isV2Kiosk || usesClientWorkspace;
    const canExpand = clientInfo.features.details;
    const showCardLocation = clientInfo.features.location !== false;
    const cardLocationText = [
        showCardLocation && kiosk.info.location,
        clientInfo.features.place !== false && kiosk.info.place,
    ].filter(Boolean).join(' - ');
    const isPending = String(kiosk.status || '').toLowerCase() === 'pending';
    const hasPricing = kiosk.pricing && Object.keys(kiosk.pricing).length > 0;
    const isPricingOnlineDisabled = hasPricing && kiosk.pricing?.online === false;
    const kioskIsActive = kiosk.active !== false;
    const canDeactivateKiosk = clientInfo.commands.edit && kioskIsActive;
    const canShowScannerAdminBarcodes = clientInfo?.isAdmin === true
        && String(kiosk.hardware?.gateway || '').trim().toUpperCase() === 'SCANNER';
    const fullPowerThreshold = getKioskPowerThreshold(kiosk);
    const kioskFlowVersion = getDisplayVersion(kiosk.fversion);
    const currentServerFlowVersion = getDisplayVersion(serverFlowVersion ?? clientInfo?.serverFlowVersion);
    const kioskFlowNumber = getNumericVersion(kioskFlowVersion);
    const currentServerFlowNumber = getNumericVersion(currentServerFlowVersion);
    const flowVersionMatches = kioskFlowVersion !== '--'
        && currentServerFlowVersion !== '--'
        && kioskFlowVersion === currentServerFlowVersion;
    const flowVersionIsBehind = kioskFlowNumber !== null
        && currentServerFlowNumber !== null
        && kioskFlowNumber < currentServerFlowNumber;
    const flowVersionStatus = flowVersionIsBehind
        ? 'behind'
        : flowVersionMatches
            ? 'current'
            : kioskFlowNumber !== null && currentServerFlowNumber !== null && kioskFlowNumber > currentServerFlowNumber
                ? 'ahead'
                : 'unknown';
    const deviceKind = managedDeviceKind(managedDevice);
    const isPhone = deviceKind === 'managed_phone';
    const phoneDevice = isPhone ? managedDevice : null;
    const phonePowerState = getPhonePowerState(
        phoneDevice,
        phoneTimestampToMillis(mockNow),
    );
    const rawPhoneBatteryPercent = phoneDevice?.inventory?.batteryPercent;
    const phoneBatteryPercent = Number(rawPhoneBatteryPercent);
    const hasPhoneBatteryPercent = rawPhoneBatteryPercent !== null
        && rawPhoneBatteryPercent !== undefined
        && rawPhoneBatteryPercent !== ''
        && Number.isFinite(phoneBatteryPercent)
        && phoneBatteryPercent >= 0
        && phoneBatteryPercent <= 100;
    const phoneBatteryLabel = hasPhoneBatteryPercent ? `${Math.round(phoneBatteryPercent)}%` : '';
    const phonePowerStyles = {
        powered: 'text-green-600 hover:bg-green-100 hover:text-green-700',
        unplugged: 'text-orange-500 hover:bg-orange-100 hover:text-orange-700',
        offline: 'text-red-600 hover:bg-red-100 hover:text-red-700',
    };
    const phonePowerDescription = phonePowerState === 'powered'
        ? phoneDevice?.inventory?.batteryCharging === true ? 'charging' : 'connected to power'
        : phonePowerState === 'unplugged' ? 'unplugged' : 'offline';
    const phoneTitle = `Phone ${phonePowerDescription}${phoneBatteryLabel ? ` · ${phoneBatteryLabel}` : ''}`;
    const checkoutExecution = isV2Station(kiosk) ? kiosk.hardware?.checkoutExecution : undefined;
    const controlLabel = checkoutExecution === 'local' ? 'Local managed'
        : checkoutExecution === 'backend' ? 'Remote managed' : '';
    const isIntegratedKiosk = deviceKind === 'integrated_kiosk';
    const deviceLabel = isIntegratedKiosk ? controlLabel || 'Kiosk controller' : 'Managed device';
    const DeviceIcon = isPhone ? DevicePhoneMobileIcon : isIntegratedKiosk ? ComputerDesktopIcon : CpuChipIcon;
    const deviceTitle = isPhone ? `${phoneTitle}. Open phone assigned to ${kiosk.stationid}` : `${deviceLabel}. Open device management for ${kiosk.stationid}`;
    const deviceLink = managedDevice && typeof onNavigateToPhoneControl === 'function' ? (
        <button
            type="button"
            onClick={(event) => {
                event.stopPropagation();
                onNavigateToPhoneControl(kiosk.stationid, deviceKind);
            }}
            className={`inline-flex min-h-6 items-center gap-0.5 rounded-full px-1 py-0.5 text-[10px] font-bold transition-colors ${isPhone ? phonePowerStyles[phonePowerState] : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'}`}
            title={deviceTitle}
            aria-label={deviceTitle}
            data-kiosk-device-link={kiosk.stationid}
            data-device-kind={deviceKind}
            data-kiosk-control-mode={isIntegratedKiosk && controlLabel ? checkoutExecution : undefined}
            data-kiosk-phone-link={isPhone ? kiosk.stationid : undefined}
            data-phone-power-state={isPhone ? phonePowerState : undefined}
        >
            <DeviceIcon className="h-4 w-4" />
            {isPhone ? phoneBatteryLabel && <span>{phoneBatteryLabel}</span> : <span>{deviceLabel}</span>}
        </button>
    ) : null;
    const stationControls = controlLabel && (!deviceLink || !isIntegratedKiosk) ? (
        <>
            <span className="px-1 py-0.5 text-[10px] font-bold text-slate-600" data-kiosk-control-mode={checkoutExecution}>
                {controlLabel}
            </span>
            {deviceLink}
        </>
    ) : deviceLink;
    
    const stats = useMemo(() => {
        let total = 0;
        let full = 0;
        let charging = 0;
        let locked = 0;
        let emptySlots = 0;
        let totalPhysicalSlots = 0;

        kiosk.modules.forEach(module => {
            const moduleRentalsEnabled = module?.operationalEnabled !== false;
            totalPhysicalSlots += module.slots.length;
            if (module.slots && Array.isArray(module.slots)) {
                module.slots.forEach(s => {
                    if (s.isLocked) {
                        locked++;
                    }

                    if (s.sn && s.sn !== 0) {
                        total++;
                        if (moduleRentalsEnabled && !kiosk.disabled && !s.isLocked && s.batteryLevel >= fullPowerThreshold) {
                            full++;
                        }
                        if (isSlotActivelyCharging(s)) {
                            charging++;
                        }
                    }
                });
            }
        });
        
        emptySlots = totalPhysicalSlots - total;

        if (kiosk.disabled) {
            return { total, full: 0, charging, slot: emptySlots, locked };
        }

        return { total, full, charging, slot: emptySlots, locked };
    }, [kiosk, fullPowerThreshold]);

    const handleToggle = useCallback(() => {
        if (canExpand) {
            onToggle(kiosk.stationid);
        }
    }, [canExpand, onToggle, kiosk.stationid]);

    const handleCardClick = useCallback((event) => {
        if (!canExpand) return;
        const interactiveTarget = event.target instanceof Element
            ? event.target.closest('button, a[href], input, select, textarea, [role="button"], [data-tap-control]')
            : null;
        if (interactiveTarget && interactiveTarget !== event.currentTarget) return;
        handleToggle();
    }, [canExpand, handleToggle]);

    const handleShowRentalPeriod = useCallback((period) => {
        onShowRentalDetails(kiosk.stationid, period);
    }, [kiosk.stationid, onShowRentalDetails]);

    const handleDeactivateKiosk = useCallback((event) => {
        event.stopPropagation();
        if (!canDeactivateKiosk) return;

        onCommand(kiosk.stationid, 'activechange', null, kiosk.provisionid, null, {
            kiosk: { active: false },
            confirmationText: t('deactivate_kiosk_confirmation').replace('{stationid}', kiosk.stationid),
        });
    }, [canDeactivateKiosk, kiosk.provisionid, kiosk.stationid, onCommand, t]);
    
    return (
        <div
            onClick={handleCardClick}
            className={`${kiosk.count === 0 ? 'bg-purple-50' : 'bg-white'} shadow-md flex flex-col justify-between transition-shadow duration-200 rounded-lg ${isExpanded && canExpand ? 'ring-2 ring-blue-500' : ''} ${!isOnline ? 'border-red-400 border-2' : ''} ${canExpand ? 'cursor-pointer' : 'cursor-default'}`}>
            <div 
                className="p-4"
            >
                <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-1.5">
                        {clientInfo.features.stationid ? (
                            <h3 className={`font-bold text-lg ${isPricingOnlineDisabled ? 'text-orange-500' : 'text-gray-800'}`}>{kiosk.stationid}</h3>
                        ) : cardLocationText ? (
                            <h3 className="font-bold text-lg text-gray-800">{cardLocationText}</h3>
                        ) : null}
                        {!clientInfo.features.stationid && stationControls}
                        {isPending && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                {t('pending')}
                            </span>
                        )}
                        {(clientInfo.commands.edit || usesClientWorkspace && clientInfo.commands['client edit']) && (
                            <button title={usesClientWorkspace ? 'Edit station in Client profiles' : 'Edit kiosk'} aria-label={`Edit ${kiosk.stationid}`} onClick={(e) => { e.stopPropagation(); onToggleEdit(kiosk.stationid); }} disabled={!canEditKiosk} className="p-1 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-200 transition-colors disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L14.732 3.732z" /></svg>
                            </button>
                        )}
                    </div>
                    <div className="flex items-center gap-3">
                        {canShowScannerAdminBarcodes ? (
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    setScannerBarcodeModalOpen(true);
                                }}
                                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-blue-100 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 sm:min-h-8 sm:min-w-8"
                                title="Show scanner admin barcodes"
                                aria-label={`Show scanner admin barcodes for ${kiosk.stationid}`}
                                data-scanner-barcode-trigger={kiosk.stationid}
                            >
                                <GatewayIcon kiosk={kiosk} />
                            </button>
                        ) : (
                            <div className="flex items-center gap-1.5" title={t('gateway_type')}>
                                <GatewayIcon kiosk={kiosk} />
                            </div>
                        )}
                        <div className="flex items-center gap-1.5" title={t('module_output_status')}>
                            {kiosk.modules.map(module => {
                                const hasHeartbeatOutput = module.heartbeatOutput !== undefined && module.heartbeatOutput !== null;
                                const outputOk = isV2Kiosk
                                    ? isModuleOnline(module, mockNow)
                                    : hasHeartbeatOutput
                                        ? module.heartbeatOutput === true
                                        : module.output === true;
                                const parsedModuleFw = Number(String(module.FW ?? '').trim());
                                const showModuleFw = parsedModuleFw === 1 || parsedModuleFw === 2;
                                const moduleFw = showModuleFw ? String(parsedModuleFw) : '';
                                const moduleStatus = outputOk ? t('online') : t('offline');
                                const showModuleChargeIndicator = !isV2Kiosk;
                                const moduleChargeEnabled = module?.chargeControl?.enabled !== false;
                                const moduleOperationalEnabled = module?.operationalEnabled !== false;
                                const moduleChargeStatus = moduleChargeEnabled ? 'Charging enabled' : 'Charging disabled';
                                const moduleTitle = `${module.id}: ${moduleOperationalEnabled ? moduleStatus : 'Rentals disabled'}${showModuleFw ? `, FW ${moduleFw}` : ''}${showModuleChargeIndicator ? `, ${moduleChargeStatus}` : ''}`;
                                const heartColorClass = !moduleOperationalEnabled
                                    ? 'text-gray-400'
                                    : outputOk ? 'text-green-700' : 'text-red-700';

                                return (
                                    <span
                                        key={module.id}
                                        className={`inline-flex w-5 shrink-0 flex-col items-center ${showModuleChargeIndicator ? 'h-7 justify-start' : 'h-5 justify-center'}`}
                                        title={moduleTitle}
                                        aria-label={moduleTitle}
                                        data-module-firmware={moduleFw || 'unknown'}
                                        data-heart-style={isV2Kiosk || moduleFw === '2' ? 'solid' : 'broken'}
                                        role="img"
                                    >
                                        <span className="relative inline-flex h-5 w-5 items-center justify-center">
                                            {isV2Kiosk || moduleFw === '2' ? (
                                                <HeartIcon aria-hidden="true" className={`h-5 w-5 ${heartColorClass}`} />
                                            ) : (
                                                <BrokenHeartIcon className={`h-5 w-5 ${heartColorClass}`} />
                                            )}
                                        </span>
                                        {showModuleChargeIndicator && (
                                            <BoltIcon
                                                aria-hidden="true"
                                                className={`-mt-0.5 h-3 w-3 ${moduleChargeEnabled ? 'text-green-500' : 'text-orange-500'}`}
                                            />
                                        )}
                                    </span>
                                );
                            })}
                        </div>
                        <div className="flex flex-col items-center">
                            {clientInfo.commands.reboot ? (
                                <button onClick={(e) => { e.stopPropagation(); onCommand(kiosk.stationid, 'reboot'); }} disabled={!isOnline} className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${isOnline ? 'text-green-500 hover:bg-green-100' : 'text-red-500'} disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed`} title={isOnline ? t('online') : t('offline')}>
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5.636 5.636a9 9 0 1012.728 0M12 3v9" />
                                    </svg>
                                </button>
                            ) : (
                                <div className={`w-3 h-3 rounded-full mt-1 ${isOnline ? 'bg-green-500' : 'bg-red-500'}`} title={isOnline ? t('online') : t('offline')}></div>
                            )}
                        </div>
                        {canExpand && (
                            <button
                                type="button"
                                aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${kiosk.stationid}`}
                                aria-expanded={isExpanded}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    handleToggle();
                                }}
                            >
                                <svg className={`w-4 h-4 text-gray-400 transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
                            </button>
                        )}
                    </div>
                </div>
                {clientInfo.features.stationid && (cardLocationText || stationControls) && (
                    <div
                        className="-mt-2 mb-2 flex flex-wrap items-center gap-1"
                        data-kiosk-location-row={showCardLocation ? kiosk.stationid : undefined}
                        data-kiosk-place-row={kiosk.stationid}
                    >
                        {cardLocationText && <p className="min-w-0 break-words text-sm text-gray-500">{cardLocationText}</p>}
                        {stationControls}
                    </div>
                )}
                <div className={`grid ${clientInfo.commands.lock ? 'grid-cols-3' : 'grid-cols-3'} gap-2 text-center my-4`}>
                    <div>
                        <p className="text-2xl font-bold text-gray-700">{stats.total}</p>
                        <p className="text-xs text-gray-500">{t('total')}</p>
                    </div>
                    <div>
                        <p className="text-2xl font-bold text-green-600">{stats.full}</p>
                        <p className="text-xs text-gray-500">{t('full')} / {fullPowerThreshold}</p>
                    </div>
                     <div>
                        <p className="text-2xl font-bold text-blue-500">{stats.charging}</p>
                        <p className="text-xs text-gray-500">{t('charging')}</p>
                    </div>
                     <div>
                        <p className="text-2xl font-bold text-gray-400">{stats.slot}</p>
                        <p className="text-xs text-gray-500">{t('slot')}</p>
                    </div>
                    {clientInfo.commands.lock ? (
                        <div>
                            <p className="text-2xl font-bold text-red-500">{stats.locked}</p>
                            <p className="text-xs text-gray-500">{t('locked')}</p>
                        </div>
                    ) : (
                        <div></div>
                    )}
                    <div className="-mb-4 flex select-none items-end justify-end">
                        <span className="text-2xl font-black tracking-widest text-gray-300">{kiosk.stationModel || kiosk.hardware?.model || kiosk.hardware?.type}</span>
                    </div>
                </div>
                {kiosk.disabled && <div className="mt-2 p-2 bg-red-100 text-red-700 text-center rounded-md text-sm font-semibold">{t('kiosk_disabled')}</div>}
                <KioskStatusAlert
                    incidents={urgentIncidents}
                    isOnline={isOnline}
                    lastUpdated={kiosk.lastUpdated}
                    stationId={kiosk.stationid}
                    onNavigateToActivity={onNavigateToActivity}
                />
                {(clientInfo.features.rentals || clientInfo.commands.edit) && (
                    <div
                        className={`relative mt-4 ${isOnline ? 'border-t' : ''} pt-4`}
                        data-kiosk-rental-section={kiosk.stationid}
                    >
                        {!isV2Kiosk && (
                            <span
                                className={`absolute right-0 top-4 text-2xl font-black leading-none tracking-widest ${flowVersionIsBehind ? 'text-orange-400' : 'text-gray-300'}`}
                                data-kiosk-flow-version={kioskFlowVersion}
                                data-flow-version-match={flowVersionMatches ? 'true' : 'false'}
                                data-flow-version-status={flowVersionStatus}
                                title={`Kiosk flow ${kioskFlowVersion}; current server flow ${currentServerFlowVersion}`}
                            >
                                F:{kioskFlowVersion}
                            </span>
                        )}
                        <button
                            type="button"
                            data-kiosk-active-pill={kiosk.stationid}
                            data-kiosk-active={kioskIsActive ? 'true' : 'false'}
                            onClick={handleDeactivateKiosk}
                            disabled={!canDeactivateKiosk}
                            title={kioskIsActive
                                ? `Mark ${kiosk.stationid} inactive until its next heartbeat`
                                : `${kiosk.stationid} can only become active after a heartbeat`}
                            className={`mb-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-offset-1 ${
                                kioskIsActive
                                    ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 focus:ring-emerald-500 disabled:hover:bg-emerald-100'
                                    : 'cursor-not-allowed bg-gray-200 text-gray-500'
                            }`}
                        >
                            <span className={`h-2 w-2 rounded-full ${kioskIsActive ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden="true" />
                            {kioskIsActive ? t('active') : t('inactive')}
                        </button>
                        {clientInfo.features.rentals && (
                            <RentalStats
                                rentalData={rentalData}
                                dashboardStats={rentalDashboardStats}
                                clientInfo={clientInfo}
                                stationId={kiosk.stationid}
                                referenceTime={mockNow}
                                gatewayOptions={kiosk.hardware?.gatewayoptions}
                                t={t}
                                onShowRentalDetails={handleShowRentalPeriod}
                                hideTitle
                            />
                        )}
                    </div>
                )}
                {clientInfo.features.pricing && kiosk.pricing && (
                    <div className={`mt-4 ${isOnline ? 'border-t' : ''} pt-4 text-xs text-gray-600`}>
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <h4 className="font-semibold text-gray-700">{t('pricing_structure')}</h4>
                            {clientInfo.features.rentals && (
                                typeof onNavigateToActivity === 'function' && clientInfo.isAdmin ? (
                                    <button
                                        type="button"
                                        className="ml-auto inline-flex items-center gap-1.5 rounded-sm text-right font-semibold text-[#9D6B8F] underline decoration-[#D7B4CA] underline-offset-2 hover:text-[#7F536F] focus:outline-none focus:ring-2 focus:ring-[#B784A7]"
                                        aria-label={`View activity for ${kiosk.stationid}`}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onNavigateToActivity(kiosk.stationid);
                                        }}
                                    >
                                        <svg data-icon="activity-pulse" className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 12h4l2.25-6 4.5 12L16 12h5" />
                                        </svg>
                                        {t('activity')}
                                    </button>
                                ) : (
                                    <span className="ml-auto font-semibold text-gray-700">{t('activity')}</span>
                                )
                            )}
                        </div>
                        <div className="space-y-1">
                            <div className="flex justify-between">
                                <span>{t('profile')}:</span>
                                <span className="font-mono font-semibold">{kiosk.pricing?.text || 'N/A'}</span>
                            </div>
                            <div className="flex justify-between">
                                <span>{t('gateway_option')}:</span>
                                <span className="font-mono font-semibold">{kiosk.hardware?.gatewayoptions || 'N/A'}</span>
                            </div>
                            <div className="flex justify-between">
                                <span>{t('auth_amount')}:</span>
                                <span className="font-mono font-semibold">
                                    {kiosk.pricing?.symbol || '$'}{kiosk.mobileCheckout?.authorizationSource === 'dashboard_authamount' ? kiosk.pricing?.authamount : kiosk.hardware?.gatewayoptions === 'FULLPRICE' ? kiosk.pricing?.buyprice : (kiosk.pricing?.kioskmode === 'LEASE' ? '0' : kiosk.pricing?.authamount)}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span>{t('initial_rate')}:</span>
                                <span className="font-mono font-semibold">{kiosk.pricing?.symbol || '$'}{kiosk.pricing?.text === 'PURCHASE - HOURLY' ? kiosk.pricing?.hourlyprice : kiosk.pricing?.kioskmode === 'LEASE' ? '0' : kiosk.pricing?.authamount} / {kiosk.pricing?.text === 'PURCHASE - HOURLY' ? 1 : kiosk.pricing?.initialperiod} {t('hours')}</span>
                            </div>
                            <div className="flex justify-between items-center">
                                <div className="flex-1">
                                    <span>{t('daily_price')}:</span>
                                    <span className="font-mono font-semibold ml-2">{kiosk.pricing?.symbol || '$'}{kiosk.pricing?.dailyprice}</span>
                                </div>
                                <div className="flex-1 text-right">
                                    <span>{t('buy_price_short')}:</span>
                                    <span className="font-mono font-semibold ml-2">{kiosk.pricing?.symbol || '$'}{kiosk.pricing?.buyprice} / {kiosk.pricing?.overdue} {t('days')}</span>
                                </div>
                            </div>
                            {kiosk.pricing?.kioskmode === 'LEASE' && (
                                <div className="flex justify-between text-purple-600"><span className="font-semibold">{t('lease_amount')}:</span><span className="font-mono font-semibold">{kiosk.pricing?.symbol || '$'}{kiosk.pricing?.leaseamount}</span></div>
                            )}
                        </div>
                    </div>
                )}
            </div>
            <ScannerAdminBarcodeModal
                stationId={kiosk.stationid}
                isOpen={scannerBarcodeModalOpen}
                onClose={() => setScannerBarcodeModalOpen(false)}
            />
        </div>
    );
};

export default memo(KioskPanel);
