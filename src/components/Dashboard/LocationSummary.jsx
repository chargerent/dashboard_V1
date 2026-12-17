// src/components/Dashboard/LocationSummary.jsx

import { memo, useCallback, useMemo } from 'react';
import { getKioskInfoAddress, getKioskPowerThreshold, isKioskOnline } from '../../utils/helpers';
import { aggregateRentalDashboardStats } from '../../utils/rentalDashboardStats';
import RentalStats from './RentalStats';
import {visiblePartnerPercent} from '../../../functions/locationPartnerShares.mjs';

// Helper component for progress bars
const RectangularProgress = memo(function RectangularProgress({ percentage, color, value, label, subLabel }) {
    return (
        <div className="flex flex-col w-full bg-gray-50 p-3 rounded-lg border border-gray-200">
            <div className="flex justify-between items-baseline mb-1">
                <span className="text-sm font-semibold text-gray-700">{label}</span>
                <span className="text-2xl font-bold text-gray-800">{value}</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2">
                <div 
                    className="h-2 rounded-full" 
                    style={{ width: `${percentage}%`, backgroundColor: color }}
                ></div>
            </div>
            {subLabel && <p className="text-xs text-gray-500 mt-1 text-right">{subLabel}</p>}
        </div>
    );
});

// Helper component for simple stat displays
const StatDisplay = memo(function StatDisplay({ value, label }) {
    return (
    <div className="flex flex-col w-full bg-gray-50 p-3 rounded-lg border border-gray-200">
        <div className="flex justify-between items-baseline">
            <span className="text-sm font-semibold text-gray-700">{label}</span>
            <span className="text-2xl font-bold text-gray-800">{value}</span>
        </div>
    </div>
    );
});

const CommissionStatBox = memo(function CommissionStatBox({ title, revenue, period }) {
    return (
        <div className="flex flex-col justify-start text-center md:text-left">
            <h3 className="font-bold text-gray-800 mb-2 text-base">{title} ({period})</h3>
            <div className="bg-gray-100 p-2 rounded-md text-center">
                <p className="text-xl font-bold text-green-600 leading-tight">${revenue.toFixed(2)}</p>
                <p className="text-xs text-gray-500 mt-1">{period}</p>
            </div>
        </div>
    );
});

// Combined Commission Stats component, styled like RentalStats
const CommissionStats = ({ clientInfo, accountMTD, accountYTD, repMTD, repYTD, showAccount, showRep, t }) => {
    return (
        <div className="grid grid-cols-2 gap-4">
            {showAccount && <CommissionStatBox title={t('client_commission_short')} revenue={accountMTD} period="MTD" />}
            {showAccount && clientInfo.isAdmin && <CommissionStatBox title={t('client_commission_short')} revenue={accountYTD} period="YTD" />}
            
            {showRep && <CommissionStatBox title={t('rep_commission_short')} revenue={repMTD} period="MTD" />}
            {showRep && clientInfo.isAdmin && <CommissionStatBox title={t('rep_commission_short')} revenue={repYTD} period="YTD" />}
        </div>
    );
};

import {useCommissionTotals} from '../../utils/useCommissionTotals.js';

function LocationSummary({ location, kiosks, _chargerThreshold, clientInfo, rentalData, rentalDashboardStatsByStationId, useRentalDashboardSummaries = false, referenceTime, t, onNavigateToRentals, onCommand }) {
    const totals = useCommissionTotals(kiosks, clientInfo, referenceTime);
    const clientRevShare = useMemo(() => {
        const value = Number(clientInfo?.revShare ?? clientInfo?.commission);
        return Number.isFinite(value) ? value : 0;
    }, [clientInfo]);

    const summary = useMemo(() => {
        const leaseKiosks = kiosks.filter(k => k.pricing?.kioskmode === 'LEASE');
        const totalLeaseRevenue = leaseKiosks.reduce((sum, k) => sum + (Number(k.pricing?.leaseamount) || 0), 0);
        const currencySymbol = kiosks[0]?.pricing?.symbol || '$';

        const onlineKiosks = kiosks.filter(k => isKioskOnline(k, referenceTime)).length;
        let totalChargers = 0;
        let fullChargers = 0;

        kiosks.forEach(kiosk => {
            const fullThreshold = getKioskPowerThreshold(kiosk);
            (kiosk.modules || []).forEach(module => {
                totalChargers += module.slots?.filter(s => s.sn && s.sn !== 0).length || 0;
                fullChargers += module.slots?.filter(s => s.sn && s.sn !== 0 && s.batteryLevel >= fullThreshold && !s.isLocked).length || 0;
            });
        });
        
        const stationIdsInLocation = new Set(kiosks.map(k => k.stationid));
        const locationRentalDashboardTotals = useRentalDashboardSummaries
            ? aggregateRentalDashboardStats(
                rentalDashboardStatsByStationId,
                [...stationIdsInLocation],
                referenceTime,
                currencySymbol
            )
            : null;
        const now = new Date(referenceTime.endsWith('Z') ? referenceTime : referenceTime + 'Z');
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const yearStart = new Date(now.getFullYear(), 0, 1);
        const nowMillis = now.getTime();
        const monthStartMillis = monthStart.getTime();
        const yearStartMillis = yearStart.getTime();
        const locationRentals = [];
        const mtdRevenueByStation = new Map();
        const ytdRevenueByStation = new Map();
        let rentedChargers = locationRentalDashboardTotals?.statusCounts?.rented || 0;
        let missingChargers = locationRentalDashboardTotals?.statusCounts?.lost || 0;

        if (!useRentalDashboardSummaries) (rentalData || []).forEach((rental) => {
            if (!stationIdsInLocation.has(rental.rentalStationid)) return;
            if (!clientInfo.isAdmin) {
                const belongsToClient = clientInfo.role === 'partner'
                    ? stationIdsInLocation.has(rental.rentalStationid)
                    : rental.clientId === clientInfo.clientId;
                if (!belongsToClient) return;
            }

            locationRentals.push(rental);
            if (rental.status === 'rented') rentedChargers += 1;
            if (rental.status === 'lost') missingChargers += 1;
            if (!rental.rentalTime) return;

            const normalizedRentalTime = rental.rentalTime.endsWith('Z')
                ? rental.rentalTime
                : `${rental.rentalTime}Z`;
            const rentalMillis = Date.parse(normalizedRentalTime);
            if (!Number.isFinite(rentalMillis) || rentalMillis > nowMillis || rentalMillis < yearStartMillis) return;

            const revenue = Number(rental.totalCharged) || 0;
            const stationid = rental.rentalStationid;
            ytdRevenueByStation.set(stationid, (ytdRevenueByStation.get(stationid) || 0) + revenue);
            if (rentalMillis >= monthStartMillis) {
                mtdRevenueByStation.set(stationid, (mtdRevenueByStation.get(stationid) || 0) + revenue);
            }
        });

        if (useRentalDashboardSummaries) {
            kiosks.forEach((kiosk) => {
                const stationTotals = aggregateRentalDashboardStats(
                    rentalDashboardStatsByStationId,
                    [kiosk.stationid],
                    referenceTime,
                    kiosk.pricing?.symbol || currencySymbol
                );
                mtdRevenueByStation.set(kiosk.stationid, stationTotals.monthToDate.revenue);
                ytdRevenueByStation.set(kiosk.stationid, stationTotals.yearToDate.revenue);
            });
        }

        let accountCommissionMTD = 0;
        let repCommissionMTD = 0;
        let accountCommissionYTD = 0;
        let repCommissionYTD = 0;

        kiosks.forEach(kiosk => {
            const isLeaseKiosk = kiosk.pricing?.kioskmode === 'LEASE';
            const kioskMtdRevenue = mtdRevenueByStation.get(kiosk.stationid) || 0;
            const kioskYtdRevenue = ytdRevenueByStation.get(kiosk.stationid) || 0;

            const accountPercent = (!clientInfo.isAdmin && clientInfo.role !== 'partner')
                ? clientRevShare
                : (Number(kiosk.info.accountpercent) || 0);

            if (accountPercent > 0) {
                accountCommissionMTD += kioskMtdRevenue * (accountPercent / 100);
                accountCommissionYTD += kioskYtdRevenue * (accountPercent / 100);
            }

            const repPercent = visiblePartnerPercent(kiosk.info, clientInfo);
            if (repPercent) {
                if (isLeaseKiosk) {
                    // For lease kiosks, rep commission is based on lease amount, not rental revenue.
                    const leaseCommission = (Number(kiosk.pricing?.leaseamount) || 0) * (repPercent / 100);
                    // MTD is the monthly lease commission.
                    repCommissionMTD += leaseCommission;
                    // YTD is the monthly commission multiplied by the number of months passed this year.
                    repCommissionYTD += leaseCommission * (now.getMonth() + 1);
                } else {
                    // For non-lease kiosks, commission is based on rental revenue.
                    repCommissionMTD += kioskMtdRevenue * (repPercent / 100);
                    repCommissionYTD += kioskYtdRevenue * (repPercent / 100);
                }
            }
        });

        const addressInfo = kiosks.length > 0 ? `${getKioskInfoAddress(kiosks[0].info)}, ${kiosks[0].info.city}, ${kiosks[0].info.zip}` : '';

        // Calculate rep commission specifically from lease revenue
        const repLeaseCommission = leaseKiosks.reduce((sum, k) => {
            return sum + ((Number(k.pricing?.leaseamount) || 0) * visiblePartnerPercent(k.info, clientInfo) / 100);
        }, 0);

        return { onlineKiosks, totalChargers, fullChargers, rentedChargers, missingChargers, addressInfo, locationRentals, rentalDashboardTotals: locationRentalDashboardTotals, accountCommissionMTD, repCommissionMTD, accountCommissionYTD, repCommissionYTD, totalLeaseRevenue, currencySymbol, repLeaseCommission };
    }, [clientInfo, clientRevShare, kiosks, referenceTime, rentalDashboardStatsByStationId, rentalData, useRentalDashboardSummaries]);

    const kioskOnlinePercent = kiosks.length > 0 ? (summary.onlineKiosks / kiosks.length) * 100 : 0;
    const kioskStatusColor = summary.onlineKiosks === kiosks.length ? '#22c55e' : '#ef4444';
    
    const chargerFullPercent = useMemo(() => {
        if (summary.totalChargers === 0) return 0;
        return (summary.fullChargers / summary.totalChargers) * 100;
    }, [summary.fullChargers, summary.totalChargers]);

    const chargerStatusColor = useMemo(() => {
        if (chargerFullPercent >= 50) return '#22c55e'; // Green for 50% or more
        if (chargerFullPercent >= 10) return '#f59e0b'; // Yellow for 10% to 49%
        return '#ef4444'; // Red for less than 10%
    }, [chargerFullPercent]);
    
    const canShowRentalInfo = clientInfo.features.rentals || clientInfo.features.lease_revenue || clientInfo.features.rental_counts || clientInfo.features.rental_revenue;
    const canViewRentalDetails = clientInfo.isAdmin || clientInfo.features.rentals;
    const stationIds = useMemo(() => kiosks.map(kiosk => kiosk.stationid), [kiosks]);
    const activeKiosks = useMemo(() => kiosks.filter(kiosk => kiosk.active !== false), [kiosks]);
    const locationIsActive = activeKiosks.length > 0;
    const canDeactivateLocation = clientInfo.commands.edit && locationIsActive && typeof onCommand === 'function';
    const handleShowRentalDetails = useCallback((period) => {
        onNavigateToRentals?.({ period, stationIds });
    }, [onNavigateToRentals, stationIds]);
    const handleDeactivateLocation = useCallback(() => {
        if (!canDeactivateLocation) return;

        activeKiosks.forEach((kiosk) => {
            onCommand(kiosk.stationid, 'activechange', null, kiosk.provisionid, null, {
                kiosk: { active: false },
            });
        });
    }, [activeKiosks, canDeactivateLocation, onCommand]);

    const showAccountCommission = clientInfo.isAdmin
        ? kiosks.some(k => Number(k.info.accountpercent) > 0)
        : clientInfo.role !== 'partner' && clientInfo.features.client_commission && clientRevShare > 0;
    const showRepCommission = (clientInfo.features.rep_commission || clientInfo.isAdmin) && (totals.active || kiosks.some(k => visiblePartnerPercent(k.info, clientInfo) > 0));

    return (
        <div className="bg-white p-6 rounded-lg shadow-md mb-8">
            <div className="flex items-start justify-between mb-4">
                <div>
                    {clientInfo.features.location !== false && <h2 className="text-2xl font-bold text-gray-800">{location}</h2>}
                    {clientInfo.features.address && <p className="text-sm text-gray-500 mt-1">{summary.addressInfo}</p>}
                </div>
                <button
                    type="button"
                    data-location-active-pill={location}
                    data-location-active={locationIsActive ? 'true' : 'false'}
                    onClick={handleDeactivateLocation}
                    disabled={!canDeactivateLocation}
                    title={locationIsActive
                        ? `Mark all kiosks at ${location} inactive until each kiosk sends a heartbeat`
                        : `Kiosks at ${location} can only become active after a heartbeat`}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-offset-1 ${
                        locationIsActive
                            ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 focus:ring-emerald-500 disabled:hover:bg-emerald-100'
                            : 'cursor-not-allowed bg-gray-200 text-gray-500'
                    }`}
                >
                    <span className={`h-2 w-2 rounded-full ${locationIsActive ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden="true" />
                    {locationIsActive ? t('active') : t('inactive')}
                </button>
            </div>
            <div className={`grid grid-cols-1 md:grid-cols-2 ${canShowRentalInfo ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-4`}>
                <RectangularProgress
                    percentage={kioskOnlinePercent}
                    color={kioskStatusColor}
                    value={kiosks.length}
                    label={t('assets_deployed')}
                    subLabel={`${summary.onlineKiosks} ${t('online')}`}
                />
                <RectangularProgress
                    percentage={chargerFullPercent}
                    color={chargerStatusColor}
                    value={summary.totalChargers}
                    label={t('chargers_in_system')}
                    subLabel={`${summary.fullChargers} ${t('full')}`}
                />
                {canShowRentalInfo && (
                    <>
                        <StatDisplay
                            value={summary.rentedChargers}
                            label={t('currently_rented')}
                        />
                        <StatDisplay
                            value={summary.missingChargers}
                            label={t('missing_chargers')}
                        />
                    </>
                )}
            </div>
            {canShowRentalInfo && (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2 gap-6 mt-6">
                    <div className="md:col-span-1">
                        <RentalStats 
                            rentalData={summary.locationRentals} 
                            dashboardStats={summary.rentalDashboardTotals}
                            clientInfo={clientInfo} 
                            referenceTime={referenceTime}
                            leaseRevenue={summary.totalLeaseRevenue}
                            repLeaseCommission={summary.repLeaseCommission}
                            kiosks={kiosks}
                            t={t}
                            onShowRentalDetails={canViewRentalDetails ? handleShowRentalDetails : undefined}
                        />
                    </div>
                    {(showAccountCommission || showRepCommission) && (
                        <div className="md:col-span-1">
                            {totals.active && !totals.ready ? <p role="status">{totals.message}</p> : <CommissionStats
                                accountMTD={summary.accountCommissionMTD}
                                accountYTD={summary.accountCommissionYTD}
                                repMTD={totals.active ? totals.month : summary.repCommissionMTD}
                                repYTD={totals.active ? totals.year : summary.repCommissionYTD}
                                showAccount={showAccountCommission}
                                showRep={showRepCommission}
                                clientInfo={clientInfo}
                                t={t}
                            />}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default memo(LocationSummary);
