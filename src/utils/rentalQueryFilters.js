import {
    isRefundedRental,
    isReturnedRentalStatus,
    rentalPhoneSearchValue,
} from './rentals.js';
import {countRentalLogErrors} from './rentalProcessLog.js';
import { normalizeText, textEquals, textIncludes } from './text.js';

const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;

const DIRECT_STATUS_FILTERS = new Set([
    'rented',
    'returned',
    'purchased',
    'pending',
    'payment_approved',
    'declined',
    'vend_failed',
]);

const normalizeStatusKey = (status) => (
    normalizeText(status).replace(/[-\s]+/g, '_')
);

const STATION_VERSION_ENTRY_SEPARATOR = '\u001e';
const STATION_VERSION_RECORD_SEPARATOR = '\u001f';

export const buildStationVersionKey = (stations, getVersion) => (
    (stations || [])
        .map(station => [
            String(station?.stationid || '').trim(),
            getVersion(station),
        ])
        .filter(([stationId]) => stationId)
        .map(([stationId, version]) => (
            `${stationId}${STATION_VERSION_ENTRY_SEPARATOR}${version}`
        ))
        .sort()
        .join(STATION_VERSION_RECORD_SEPARATOR)
);

export const createStationVersionMap = (stationVersionKey) => new Map(
    stationVersionKey
        ? stationVersionKey.split(STATION_VERSION_RECORD_SEPARATOR).map(entry => (
            entry.split(STATION_VERSION_ENTRY_SEPARATOR)
        ))
        : []
);

// Use exactly the same entries as the visible log and its error badge.
export const rentalHasLogError = rental => countRentalLogErrors(rental) > 0;

export const buildRentalFilterQueryStreams = (filters = {}) => {
    const status = normalizeStatusKey(filters.status);

    if (status === 'refunded') {
        return [
            { key: 'status:refunded', field: 'status', value: 'refunded' },
            { key: 'refund:approved', field: 'refundStatus', value: 'approved' },
            { key: 'refund:refunded', field: 'refundStatus', value: 'refunded' },
            { key: 'refund:succeeded', field: 'refundStatus', value: 'succeeded' },
        ];
    }

    if (status === 'short_rental') {
        return [
            { key: 'status:returned', field: 'status', value: 'returned' },
            { key: 'status:refunded', field: 'status', value: 'refunded' },
        ];
    }

    if (DIRECT_STATUS_FILTERS.has(status)) {
        return [{ key: `status:${status}`, field: 'status', value: status }];
    }

    if (filters.gateway && filters.gateway !== 'all') {
        const normalizedGateway = normalizeText(filters.gateway);
        return [...new Set([
            normalizedGateway,
            normalizedGateway.toUpperCase(),
        ])].map(value => ({
            key: `gateway:${value}`,
            field: 'gateway',
            value,
        }));
    }

    if (filters.returnType && filters.returnType !== 'all') {
        return [{
            key: `return:${filters.returnType}`,
            field: 'returnType',
            value: filters.returnType,
        }];
    }

    return [{ key: 'all' }];
};

export const rentalMatchesActiveFilters = (
    rental,
    filters = {},
    {
        getStationVersion = () => '',
        hasLogError = () => false,
    } = {}
) => {
    const status = normalizeStatusKey(filters.status);

    if (
        filters.version &&
        filters.version !== 'all' &&
        getStationVersion(rental) !== filters.version
    ) {
        return false;
    }

    if (
        filters.gateway &&
        filters.gateway !== 'all' &&
        normalizeText(rental?.gateway) !== normalizeText(filters.gateway)
    ) {
        return false;
    }

    if (
        filters.returnType &&
        filters.returnType !== 'all' &&
        rental?.returnType !== filters.returnType
    ) {
        return false;
    }

    if (!status || status === 'all') return true;

    if (status === 'short_rental') {
        return (
            isReturnedRentalStatus(rental?.status) &&
            Number(rental?.rentalPeriod) > 0 &&
            Number(rental?.rentalPeriod) < FIVE_MINUTES_IN_MS
        );
    }

    if (status === 'refunded') return isRefundedRental(rental);
    if (status === 'error') return hasLogError(rental);

    return normalizeStatusKey(rental?.status) === status;
};

export const rentalMatchesSearchTerm = (rental, searchTerm) => {
    const normalizedSearch = normalizeText(searchTerm);
    if (!normalizedSearch) return true;
    const phoneSearch = rentalPhoneSearchValue(searchTerm);
    if (phoneSearch && phoneSearch === rental?.guestPhone) return true;

    if (/^\d{4}$/.test(normalizedSearch)) {
        return textEquals(rental?.card_last4, normalizedSearch);
    }

    return (
        textIncludes(rental?.rentalLocation, normalizedSearch) ||
        textIncludes(rental?.rentalPlace, normalizedSearch) ||
        textIncludes(rental?.rentalStationid, normalizedSearch) ||
        textIncludes(rental?.card_last4, normalizedSearch) ||
        textIncludes(rental?.sn, normalizedSearch) ||
        textIncludes(rental?.chargerid, normalizedSearch) ||
        textIncludes(rental?.rawid, normalizedSearch) ||
        textIncludes(rental?.documentId, normalizedSearch) ||
        textIncludes(rental?.orderid, normalizedSearch) ||
        textIncludes(rental?.transactionid, normalizedSearch) ||
        textIncludes(rental?.transactionId, normalizedSearch) ||
        textIncludes(rental?.paymentSessionId, normalizedSearch) ||
        textIncludes(rental?.paymentAttemptId, normalizedSearch) ||
        textIncludes(rental?.vendState, normalizedSearch) ||
        textIncludes(rental?.failureReason, normalizedSearch) ||
        textIncludes(rental?.lastVendFailureReason, normalizedSearch) ||
        (Array.isArray(rental?.vendAttempts) && rental.vendAttempts.some(attempt => (
            textIncludes(attempt?.reason, normalizedSearch) ||
            textIncludes(attempt?.exitStatus, normalizedSearch) ||
            textIncludes(attempt?.solenoidStatus, normalizedSearch)
        )))
    );
};
