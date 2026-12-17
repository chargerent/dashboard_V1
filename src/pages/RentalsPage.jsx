import {hasPartner} from '../../functions/locationPartnerShares.mjs';
import {stationRentalScopes} from '../utils/clientStationWorkspace.js';
import {stripeOfflineRefundId, stripeOfflineAmountPending} from '../utils/stripeOfflinePayments.js';
// src/pages/RentalsPage.jsx

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    collection,
    getDoc,
    getDocs,
    limit,
    orderBy,
    query,
    startAfter,
    where,
    doc,
} from 'firebase/firestore';
import { formatDateTime, formatDuration, formatDate } from '../utils/dateFormatter';
import { normalizeText, textEquals, textIncludes } from '../utils/text';
import {
    applyRefundConfirmationToRental,
    applyRefundConfirmationToRentals,
    formatRentalChargeAmount,
    hasRefundRequest,
    isFailedRefundStatus,
    isPendingRefundStatus,
    isRecognizedRefundStatus,
    isReturnedRentalStatus,
    isSuccessfulRefundStatus,
    rentalMatchesRefundConfirmation,
    replaceLoadedRentalDocument,
    rentalGuestIdentity,
    rentalPhoneSearchValue,
    isReturnedAfterPurchaseCutoff,
    rentalCardStatus,
    resolveRefundConfirmationStatus,
    resolveRentalRefundStatus,
} from '../utils/rentals.js';
import {
    buildRentalFilterQueryStreams,
    buildStationVersionKey,
    createStationVersionMap,
    rentalHasLogError,
    rentalMatchesActiveFilters,
    rentalMatchesSearchTerm,
} from '../utils/rentalQueryFilters.js';
import RentalProcessLog from '../components/Dashboard/RentalProcessLog.jsx';
import {firstPresent, formatTransactionId, hasAttemptSucceeded, normalizeRentalStatusKey, resolveCopyTransactionId, resolveDisplayTransactionId, safeToDate} from '../utils/rentalProcessLog.js';
import {resolveRentalTerminalType} from '../utils/rentalTerminalType.js';
import {rentalLibraryBarcode} from '../utils/libraryRental.js';
import { isV2Kiosk } from '../utils/helpers.js';
import { db } from '../firebase-config';
import RefundModal from '../components/UI/RefundModal.jsx';
import StripeRefundModal from '../components/UI/StripeRefundModal.jsx';
import {isStripeRental, canRefundStripeRental, canOpenStripeRefund} from '../utils/stripeRentalRefunds.js';
import ConfirmationModal from '../components/UI/ConfirmationModal.jsx';
import CommandStatusToast from '../components/UI/CommandStatusToast';
import CardBrandIcon from '../components/UI/CardBrandIcon.jsx';
import DashboardPageActions, { DashboardLanguageToggle } from '../components/UI/DashboardPageActions.jsx';
import {callFunctionWithAuth} from '../utils/callableRequest.js';

const RENTALS_PER_PAGE = 30;
const RENTAL_QUERY_BATCH_SIZE = 50;
const RENTAL_FILTER_MATCH_TARGET = RENTALS_PER_PAGE;
const RENTAL_FILTER_MAX_QUERY_ROUNDS = 40;
const RENTAL_SEARCH_DEBOUNCE_MS = 400;
const RENTAL_SEARCH_RESULT_LIMIT = 50;
const RENTAL_QUERY_TIMEOUT_MS = 15_000;
const REFUND_REFRESH_RETRY_DELAYS_MS = [0, 750, 2_000, 5_000];
const RENTAL_SEARCH_FIELDS = [
    'rawid',
    'orderid',
    'transactionid',
    'transactionId',
    'paymentSessionId',
    'paymentAttemptId',
    'card_last4',
    'guestPhone',
    'sn',
    'chargerid',
    'rentalStationid',
];

const uniqueStrings = (values) => [...new Set(
    values
        .map(value => String(value || '').trim())
        .filter(Boolean)
)];

const withRentalQueryTimeout = (queryPromise) => {
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => {
            const error = new Error('Rental query timed out.');
            error.code = 'rentals/query-timeout';
            reject(error);
        }, RENTAL_QUERY_TIMEOUT_MS);
    });

    return Promise.race([queryPromise, timeoutPromise])
        .finally(() => window.clearTimeout(timeoutId));
};

const mapRentalSnapshot = (documentSnapshot) => {
    const data = documentSnapshot.data();
    return {
        ...data,
        rawid: data?.rawid || documentSnapshot.id,
        documentId: documentSnapshot.id,
    };
};

const mergeRentalDocuments = (...rentalGroups) => {
    const merged = new Map();
    rentalGroups.flat().forEach((rental) => {
        const key = rental.documentId || rental.rawid || rental.orderid;
        if (key) merged.set(String(key), rental);
    });
    return Array.from(merged.values()).sort((left, right) => {
        const rightTime = getRentalActivityDate(right)?.getTime() ?? 0;
        const leftTime = getRentalActivityDate(left)?.getTime() ?? 0;
        return rightTime - leftTime;
    });
};

const getPeriodStart = (period, referenceTime) => {
    const now = safeToDate(referenceTime) || new Date();
    const startDate = new Date(now);

    if (period === 'today') {
        startDate.setHours(0, 0, 0, 0);
    } else if (period === '30days') {
        startDate.setDate(startDate.getDate() - 30);
        startDate.setMinutes(0, 0, 0);
    } else {
        startDate.setDate(startDate.getDate() - 7);
        startDate.setMinutes(0, 0, 0);
    }

    return startDate.toISOString();
};

const buildSearchValues = (searchTerm) => {
    const raw = String(searchTerm || '').trim();
    const values = [raw];
    if (raw.toUpperCase() !== raw) values.push(raw.toUpperCase());
    if (raw.toLowerCase() !== raw) values.push(raw.toLowerCase());
    if (/^\d+$/.test(raw)) values.push(Number(raw));
    return [...new Set(values)];
};

const resolveRefundTransactionId = (rental) => (
    rental?.stripeOffline === true ? stripeOfflineRefundId(rental) : String(
        rental?.orderid ||
        rental?.transactionid ||
        rental?.transactionId ||
        rental?.paymentSessionId ||
        rental?.rawid ||
        ''
    ).trim()
);

const resolveRefundGateway = (rental, station) => (
    String(rental?.gateway || station?.hardware?.gateway || '').trim()
);

const getRentalActivityTimestamp = (rental) => (
    firstPresent(
        rental?.rentalTime,
        rental?.failedAt,
        rental?.lastUpdate,
        rental?.returnTime,
        rental?.purchaseTime,
        rental?.purchasedAt,
        rental?.refundDate
    )
);

const getRentalActivityDate = (rental) => (
    safeToDate(getRentalActivityTimestamp(rental))
);

const copyToClipboard = async (value) => {
    const text = String(value || '').trim();
    if (!text) return false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            // Fall through to the textarea fallback below.
        }
    }

    if (typeof document === 'undefined') return false;

    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.setAttribute('readonly', '');
    textArea.style.position = 'fixed';
    textArea.style.top = '-9999px';
    document.body.appendChild(textArea);
    textArea.select();

    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        document.body.removeChild(textArea);
    }
};

export const RentalCard = ({ rental, t, onRefund, refundDisabled = false, onMatch, matchDisabled = false, matchPending = false, isMatched = false, onLockClick, canLock, onNavigateToChargers, onNavigateToDashboard }) => {
    const guestIdentity = rentalGuestIdentity(rental);
    const [smsStatus, setSmsStatus] = useState('');
    const [smsBusy, setSmsBusy] = useState(false);
    const smsRequestId = useRef(null);
    const remindGuest = async () => {
        if (smsBusy) return;
        smsRequestId.current ||= crypto.randomUUID();
        setSmsBusy(true); setSmsStatus('');
        try {
            await callFunctionWithAuth('rentalSms_requestReminder', {rentalId: rental.documentId || rental.rawid || rental.id || rental.transactionid, requestId: smsRequestId.current});
            setSmsStatus('Reminder queued.');
        } catch (error) { setSmsStatus(error.message || 'Unable to queue reminder.'); }
        finally { setSmsBusy(false); }
    };
    const [copiedTransaction, setCopiedTransaction] = useState(false);
    const displayTransactionId = resolveDisplayTransactionId(rental);
    const copyTransactionId = resolveCopyTransactionId(rental);
    const customerReference = String(rental.customerReference || '').trim();
    const terminalType = resolveRentalTerminalType(rental, rental.stationGateway);
    const chargerId = String(firstPresent(rental.sn, rental.chargerid) || '').trim();
    const libraryBarcode = rentalLibraryBarcode(rental);
    const libraryBarcodeTitle = libraryBarcode ? `${t('library_item_barcode')}: ${libraryBarcode}` : '';
    const rentalActivityTimestamp = getRentalActivityTimestamp(rental);
    const normalizedRefundStatus = resolveRentalRefundStatus(rental);
    const rentalStatusKey = normalizeRentalStatusKey(rentalCardStatus(rental));
    const returnedAfterPurchaseCutoff = isReturnedAfterPurchaseCutoff(rental);
    const isDeclined = rentalStatusKey === 'declined';
    const rentalStationId = String(rental.rentalStationid || '').trim();
    const returnStationId = String(
        firstPresent(rental.returnStationid, rental.returnStationId) || ''
    ).trim();
    const returnedToDifferentStation = (
        Boolean(returnStationId) &&
        normalizeText(returnStationId) !== normalizeText(rentalStationId)
    );
    const hasSuccessfulVendEvidence = (
        rentalStatusKey === 'rented' ||
        Boolean(rental.rentedAt) ||
        normalizeText(rental.vendState) === 'dispensed' ||
        Number(rental.exitStatus) === 1 ||
        (Array.isArray(rental.vendAttempts) && rental.vendAttempts.some(hasAttemptSucceeded))
    );
    const isOpenSuccessfulRental = (
        !rental.returnTime &&
        !isReturnedRentalStatus(rental.status) &&
        rentalStatusKey !== 'purchased' &&
        hasSuccessfulVendEvidence
    );
    const returnTimeLabel = rental.returnTime
        ? formatDateTime(rental.returnTime)
        : (isOpenSuccessfulRental ? t('in_use') : 'N/A');
    const statusClass = rentalStatusKey === 'rented' ? 'bg-blue-100 text-blue-800' :
                        rentalStatusKey === 'purchased' ? 'bg-purple-100 text-purple-800' :
                        rentalStatusKey === 'refunded' ? 'bg-green-100 text-green-800' :
                        rentalStatusKey === 'payment_approved' ? 'bg-orange-100 text-orange-800' :
                        rentalStatusKey === 'pending' ? 'bg-orange-100 text-orange-800' :
                        rentalStatusKey === 'declined' ? 'bg-gray-100 text-gray-800' :
                        rentalStatusKey === 'vend_failed' ? 'bg-red-100 text-red-800' :
                        rentalStatusKey === 'returned' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800';

    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const isShortRental = isReturnedRentalStatus(rental.status) && rental.rentalPeriod && rental.rentalPeriod < FIVE_MINUTES_IN_MS;
    const cardBgClass = isShortRental ? 'bg-red-50' : 'bg-white';

    const refundStatusClass = isPendingRefundStatus(normalizedRefundStatus) ? 'text-orange-700' :
                              isSuccessfulRefundStatus(normalizedRefundStatus) ? 'text-green-700' :
                              isFailedRefundStatus(normalizedRefundStatus) ? 'text-red-700' :
                              'text-gray-700';

    const lockButtonColor = rental.isLocked ? 'text-red-600 bg-red-100' : 'text-gray-400 hover:text-red-600 hover:bg-red-100';

    const handleCopyTransactionId = async () => {
        if (!copyTransactionId) return;

        const didCopy = await copyToClipboard(copyTransactionId);
        if (!didCopy) return;

        setCopiedTransaction(true);
        if (typeof window !== 'undefined') {
            window.setTimeout(() => setCopiedTransaction(false), 1400);
        }
    };

    const handleChargerClick = () => {
        if (!chargerId || !onNavigateToChargers) return;
        onNavigateToChargers(chargerId);
    };

    const handleStationClick = () => {
        if (!rental.rentalStationid || !onNavigateToDashboard) return;
        onNavigateToDashboard(rental.rentalStationid);
    };

    return (
        <div className={`${cardBgClass} shadow-md rounded-lg p-4 flex flex-col justify-between`}>
            <div className="flex justify-between items-start">
                <div>
                    <h3 className="font-bold text-sm text-gray-800 truncate" title={`${rental.rentalStationid} - ${rental.rentalLocation}`}>
                        <button
                            type="button"
                            onClick={handleStationClick}
                            className="text-blue-700 transition-colors hover:text-blue-900 hover:underline"
                            title={`${t('go_to_kiosk')}: ${rental.rentalStationid}`}
                            aria-label={`${t('go_to_kiosk')}: ${rental.rentalStationid}`}
                        >
                            {rental.rentalStationid}
                        </button>
                        {' - '}{rental.rentalLocation}
                    </h3>
                    <p className="text-xs text-gray-500">{rental.rentalPlace || ' '}</p>
                </div>
                <div className="flex items-center gap-2">
                    <div className={`px-2 py-1 text-xs font-semibold rounded-full ${statusClass}`}>
                        {t(rentalStatusKey || rental.status)}
                    </div>
                </div>
            </div>
            {returnedAfterPurchaseCutoff && (
                <p className="mt-2 text-xs font-semibold text-purple-800" data-testid="returned-after-purchase-cutoff">
                    {t('returned_after_purchase_cutoff')}: {returnTimeLabel}
                </p>
            )}
            {rental.stripeOffline === true && (
                <p className={`mt-2 rounded px-2 py-1 text-xs ${rental.paymentResolution === 'declined' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                    {rental.paymentResolution === 'declined' ? 'Offline card payment declined after dispensing' :
                        rental.paymentResolution === 'pending' ? 'Offline card payment awaiting bank approval' : 'Card payment collected offline'}
                </p>
            )}
            {customerReference && (
                <p className="mt-3 text-xs text-gray-500">
                    {t('rental_reference')}{' '}
                    <span className="font-mono font-semibold text-gray-800">{customerReference}</span>
                </p>
            )}
            <div className="mt-4 grid grid-cols-3 gap-x-4 gap-y-2 text-xs">
                <div>
                    <p className="text-gray-500">{t('order_id')}</p>
                    <button
                        type="button"
                        onClick={handleCopyTransactionId}
                        disabled={!copyTransactionId}
                        className={`block max-w-full truncate text-left font-mono transition-colors disabled:cursor-default disabled:text-gray-800 disabled:hover:no-underline ${copiedTransaction ? 'text-green-700' : 'text-blue-700 hover:text-blue-900 hover:underline'}`}
                        title={copyTransactionId ? `${copiedTransaction ? t('copied_transaction_id') : t('copy_transaction_id')}: ${copyTransactionId}` : ''}
                        aria-label={copyTransactionId ? `${t('copy_transaction_id')}: ${copyTransactionId}` : t('order_id')}
                    >
                        {formatTransactionId(displayTransactionId || copyTransactionId)}
                    </button>
                </div>
                {!isDeclined && (
                    <div>
                        <p className="text-gray-500">{t('charger_sn')}</p>
                        {chargerId && onNavigateToChargers ? (
                            <button
                                type="button"
                                onClick={handleChargerClick}
                                className="block max-w-full truncate text-left font-mono text-blue-700 transition-colors hover:text-blue-900 hover:underline"
                                title={libraryBarcodeTitle || `${t('open_charger')}: ${chargerId}`}
                                aria-label={`${t('open_charger')}: ${chargerId}`}
                            >
                                {chargerId}
                            </button>
                        ) : (
                            <p className="font-mono text-gray-800 truncate" title={libraryBarcodeTitle || chargerId}>{chargerId}</p>
                        )}
                    </div>
                )}
                <div>
                    <p className="text-gray-500">{t(guestIdentity.labelKey)}</p>
                    <div className="flex min-w-0 items-center gap-1.5">
                        <p className={`${guestIdentity.isPhone ? 'break-all' : 'truncate'} font-mono text-gray-800`} title={guestIdentity.value}>{guestIdentity.value}</p>
                        {!guestIdentity.isPhone && <CardBrandIcon rental={rental} />}
                    </div>
                </div>
                <div>
                    <p className="text-gray-500">{t('rental')}</p>
                    <p className="text-gray-800">{formatDateTime(rentalActivityTimestamp)}</p>
                    {!isDeclined && rental.rentalModuleid && rental.rentalSlotid && (
                        <p className="text-gray-600 text-[10px]">
                            M: {rental.rentalModuleid} S: {rental.rentalSlotid} @ {rental.rentPower}%
                        </p>
                    )}
                </div>
                {!isDeclined && (
                    <>
                        <div>
                            <p className="text-gray-500">{t('return')}</p>
                            <p className="text-gray-800">{returnTimeLabel}</p>
                            {returnedToDifferentStation && (
                                <p className="text-gray-600 text-[10px]">
                                    {t('station')}: {returnStationId}
                                </p>
                            )}
                            {rental.returnModuleid && rental.returnSlotid && (
                                <p className="text-gray-600 text-[10px]">
                                    M: {rental.returnModuleid} S: {rental.returnSlotid} @ {rental.returnPower}%
                                </p>
                            )}
                        </div>
                        <div>
                            <p className="text-gray-500">{t('period')}</p>
                            <p className="text-gray-800">{formatDuration(rental.rentalTime, rental.returnTime)}</p>
                        </div>
                    </>
                )}
                <div>
                    <p className="text-gray-500">{t('payment_terminal')}</p>
                    <p className="text-gray-800">{terminalType || 'N/A'}</p>
                </div>
                <div>
                    <p className="text-gray-500">{t('amount')}</p>
                    <p className="font-mono text-base font-bold text-gray-800">
                        {(isReturnedRentalStatus(rental.status) || rentalStatusKey === 'purchased')
                            ? stripeOfflineAmountPending(rental) ? rental.paymentResolution === 'declined' ? 'Declined' : 'Pending' : formatRentalChargeAmount(rental)
                            : ''}
                    </p>
                </div>
                {rental.returnType === 'sweep-return' && (
                    <div className="col-span-2 flex justify-end items-end" title={t('sweep-return')}>
                        <svg fill="currentColor" className="h-5 w-5 text-gray-400" viewBox="0 0 50 50" xmlns="http://www.w3.org/2000/svg">
                            <path d="M46.4375 -0.03125C46.269531 -0.0390625 46.097656 -0.0234375 45.9375 0C45.265625 0.09375 44.6875 0.421875 44.28125 1.03125L44.25 1.09375L44.21875 1.125L35.65625 17.21875C34.691406 16.859375 33.734375 16.648438 32.84375 16.625C31.882813 16.601563 30.976563 16.75 30.15625 17.09375C28.574219 17.753906 27.378906 19.046875 26.59375 20.6875C26.558594 20.738281 26.527344 20.789063 26.5 20.84375C26.496094 20.851563 26.503906 20.867188 26.5 20.875C26.488281 20.894531 26.476563 20.917969 26.46875 20.9375C26.457031 20.976563 26.445313 21.019531 26.4375 21.0625C25.894531 22.417969 25.269531 23.636719 24.5625 24.71875C24.554688 24.730469 24.539063 24.738281 24.53125 24.75C24.441406 24.828125 24.367188 24.925781 24.3125 25.03125C24.308594 25.039063 24.316406 25.054688 24.3125 25.0625C24.277344 25.113281 24.246094 25.164063 24.21875 25.21875C21.832031 28.636719 18.722656 30.695313 15.78125 31.96875C11.773438 33.703125 7.9375 33.886719 7.09375 33.8125C6.691406 33.773438 6.304688 33.976563 6.113281 34.332031C5.925781 34.6875 5.964844 35.125 6.21875 35.4375C17.613281 49.5 34.375 50 34.375 50C34.574219 50.003906 34.769531 49.949219 34.9375 49.84375C34.9375 49.84375 37.007813 48.53125 39.5 45.40625C41.371094 43.058594 43.503906 39.664063 45.34375 34.96875C45.355469 34.957031 45.363281 34.949219 45.375 34.9375C45.605469 34.722656 45.722656 34.410156 45.6875 34.09375C45.6875 34.082031 45.6875 34.074219 45.6875 34.0625C46.171875 32.753906 46.640625 31.378906 47.0625 29.875C47.078125 29.8125 47.089844 29.75 47.09375 29.6875C47.09375 29.675781 47.09375 29.667969 47.09375 29.65625C48.425781 26.21875 46.941406 22.433594 43.75 20.78125L49.9375 3.625L49.9375 3.59375L49.96875 3.5625C50.171875 2.851563 49.9375 2.167969 49.5625 1.625C49.207031 1.113281 48.6875 0.710938 48.0625 0.4375L48.0625 0.40625C48.042969 0.398438 48.019531 0.414063 48 0.40625C47.988281 0.402344 47.980469 0.378906 47.96875 0.375C47.480469 0.144531 46.945313 -0.0117188 46.4375 -0.03125 Z M 46.3125 2.0625C46.539063 2.027344 46.835938 2.027344 47.15625 2.1875L47.1875 2.21875L47.21875 2.21875C47.542969 2.347656 47.8125 2.566406 47.9375 2.75C48.0625 2.933594 48.027344 3.042969 48.03125 3.03125L41.9375 19.9375C41.203125 19.605469 40.695313 19.371094 39.65625 18.90625C38.882813 18.558594 38.148438 18.222656 37.5 17.9375L45.9375 2.15625C45.929688 2.164063 46.085938 2.097656 46.3125 2.0625 Z M 4 8C1.800781 8 0 9.800781 0 12C0 14.199219 1.800781 16 4 16C6.199219 16 8 14.199219 8 12C8 9.800781 6.199219 8 4 8 Z M 4 10C5.117188 10 6 10.882813 6 12C6 13.117188 5.117188 14 4 14C2.882813 14 2 13.117188 2 12C2 10.882813 2.882813 10 4 10 Z M 13 11C11.894531 11 11 11.894531 11 13C11 14.105469 11.894531 15 13 15C14.105469 15 15 14.105469 15 13C15 11.894531 14.105469 11 13 11 Z M 11.5 18C8.472656 18 6 20.472656 6 23.5C6 26.527344 8.472656 29 11.5 29C14.527344 29 17 26.527344 17 23.5C17 20.472656 14.527344 18 11.5 18 Z M 32.8125 18.625C33.507813 18.644531 34.269531 18.785156 35.125 19.125C35.144531 19.136719 35.167969 19.148438 35.1875 19.15625C35.414063 19.511719 35.839844 19.6875 36.25 19.59375C36.363281 19.640625 36.351563 19.636719 36.46875 19.6875C37.144531 19.980469 37.996094 20.339844 38.84375 20.71875C40.085938 21.273438 40.871094 21.613281 41.59375 21.9375C41.613281 21.960938 41.632813 21.980469 41.65625 22C41.871094 22.296875 42.230469 22.453125 42.59375 22.40625C42.605469 22.40625 42.613281 22.40625 42.625 22.40625C45.015625 23.5 46.070313 26.105469 45.25 28.625C44.855469 28.613281 44.554688 28.632813 43.8125 28.46875C43.257813 28.347656 42.71875 28.152344 42.3125 27.90625C41.90625 27.660156 41.671875 27.417969 41.5625 27.09375C41.476563 26.8125 41.269531 26.585938 40.996094 26.472656C40.726563 26.355469 40.417969 26.367188 40.15625 26.5C39.820313 26.667969 38.972656 26.605469 38.21875 26.21875C37.84375 26.027344 37.507813 25.757813 37.28125 25.53125C37.054688 25.304688 36.992188 25.089844 37 25.125C36.945313 24.832031 36.765625 24.578125 36.503906 24.433594C36.246094 24.289063 35.933594 24.269531 35.65625 24.375C35.628906 24.386719 35.296875 24.417969 34.90625 24.34375C34.515625 24.269531 34.0625 24.109375 33.625 23.90625C33.1875 23.703125 32.785156 23.457031 32.53125 23.25C32.277344 23.042969 32.253906 22.828125 32.28125 23.09375C32.214844 22.566406 31.75 22.179688 31.21875 22.21875C30.214844 22.3125 29.273438 21.574219 28.71875 21.09375C29.304688 20.105469 30.03125 19.316406 30.9375 18.9375C31.492188 18.707031 32.117188 18.605469 32.8125 18.625 Z M 11.5 20C13.445313 20 15 21.554688 15 23.5C15 25.445313 13.445313 27 11.5 27C9.554688 27 8 25.445313 8 23.5C8 21.554688 9.554688 20 11.5 20 Z M 27.8125 22.96875C28.507813 23.46875 29.472656 23.988281 30.625 24.09375C30.808594 24.363281 31.007813 24.582031 31.25 24.78125C31.683594 25.140625 32.21875 25.457031 32.78125 25.71875C33.34375 25.980469 33.933594 26.199219 34.53125 26.3125C34.839844 26.371094 35.15625 26.253906 35.46875 26.25C35.617188 26.476563 35.683594 26.777344 35.875 26.96875C36.28125 27.375 36.765625 27.71875 37.3125 28C38.125 28.417969 39.101563 28.5625 40.0625 28.4375C40.390625 28.929688 40.785156 29.34375 41.25 29.625C41.933594 30.035156 42.679688 30.285156 43.375 30.4375C43.863281 30.542969 44.308594 30.589844 44.71875 30.625C44.441406 31.523438 44.140625 32.367188 43.84375 33.1875C43.484375 33.175781 43.042969 33.15625 42.5625 33.0625C41.46875 32.851563 40.433594 32.367188 40 31.53125C39.765625 31.09375 39.246094 30.894531 38.78125 31.0625C38.285156 31.238281 37.386719 31.164063 36.625 30.8125C35.863281 30.460938 35.285156 29.851563 35.15625 29.40625C35.074219 29.136719 34.878906 28.914063 34.621094 28.796875C34.367188 28.675781 34.074219 28.671875 33.8125 28.78125C33.570313 28.882813 32.625 28.855469 31.84375 28.5C31.0625 28.144531 30.558594 27.546875 30.5 27.21875C30.449219 26.941406 30.285156 26.703125 30.046875 26.554688C29.808594 26.40625 29.519531 26.363281 29.25 26.4375C28.304688 26.691406 27.566406 26.355469 26.96875 25.90625C26.761719 25.753906 26.609375 25.585938 26.46875 25.4375C26.953125 24.667969 27.402344 23.851563 27.8125 22.96875 Z M 25.3125 27.09375C25.460938 27.230469 25.601563 27.363281 25.78125 27.5C26.519531 28.054688 27.65625 28.449219 28.9375 28.375C29.402344 29.246094 30.15625 29.914063 31.03125 30.3125C31.894531 30.707031 32.816406 30.832031 33.71875 30.71875C34.21875 31.535156 34.914063 32.226563 35.78125 32.625C36.707031 33.050781 37.746094 33.160156 38.75 33C39.683594 34.167969 41.011719 34.804688 42.1875 35.03125C42.5 35.089844 42.808594 35.128906 43.09375 35.15625C41.429688 39.175781 39.566406 42.117188 37.9375 44.15625C35.851563 46.769531 34.441406 47.757813 34.125 47.96875C33.769531 47.953125 31.164063 47.769531 27.5 46.75C27.800781 46.554688 28.125 46.351563 28.46875 46.09375C30.136719 44.84375 32.320313 42.804688 34.4375 39.65625C34.660156 39.332031 34.675781 38.910156 34.472656 38.574219C34.269531 38.234375 33.890625 38.046875 33.5 38.09375C33.207031 38.125 32.945313 38.285156 32.78125 38.53125C30.796875 41.484375 28.753906 43.375 27.25 44.5C25.820313 45.570313 24.992188 45.902344 24.90625 45.9375C22.65625 45.144531 20.164063 44.058594 17.625 42.53125C17.992188 42.410156 18.382813 42.25 18.8125 42.0625C20.710938 41.234375 23.25 39.6875 25.84375 36.78125C26.15625 36.46875 26.226563 35.988281 26.019531 35.601563C25.808594 35.210938 25.371094 35.003906 24.9375 35.09375C24.707031 35.132813 24.496094 35.257813 24.34375 35.4375C21.9375 38.128906 19.683594 39.496094 18.03125 40.21875C16.378906 40.941406 15.4375 41 15.4375 41C15.394531 41.007813 15.351563 41.019531 15.3125 41.03125C13.238281 39.570313 11.167969 37.792969 9.21875 35.65625C11.121094 35.507813 13.570313 35.121094 16.59375 33.8125C19.578125 32.519531 22.761719 30.410156 25.3125 27.09375Z"/>
                        </svg>
                    </div>
                )}
            </div>
            <RentalProcessLog rental={rental} t={t} />
            <div className="mt-4 pt-2 border-t border-gray-100 flex justify-between items-center">
                {normalizedRefundStatus ? (
                     <div className="text-xs text-gray-600 space-x-2">
                        <span>{t('refund_status')}: <span className={`font-semibold ${refundStatusClass}`}>
                            {t(normalizedRefundStatus)}</span>
                        </span>
                        {rental.refundAmount != null && (
                            <span>{t('amount')}: <span className="font-semibold">
                                {rental.refundAmount === 'full' 
                                    ? t('full_refund') 
                                    : `${rental.symbol || ''}${Number(rental.refundAmount)?.toFixed(2)}`}
                            </span></span>
                        )}
                        {rental.refundDate && (
                            <span>{t('date')}: <span className="font-semibold">{formatDate(rental.refundDate)}</span></span>
                        )}
                     </div>
                ) : (
                    <div>
                        <span className="text-xs text-gray-500">{t('refund')}: {t('none')}</span>
                    </div>
                )}
                <div className="flex items-center gap-2">
                    {onMatch && (
                        <button
                            type="button"
                            onClick={() => onMatch(rental)}
                            disabled={matchDisabled || isMatched}
                            className="text-xs bg-emerald-600 hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300 text-white font-semibold py-1 px-3 rounded-md"
                        >
                            {isMatched ? 'Matched' : matchPending ? 'Matching…' : 'Match rental'}
                        </button>
                    )}
                    {canLock && (
                        <button
                            onClick={onLockClick}
                            className={`p-2 rounded-full ${lockButtonColor} transition-colors`}
                            title={rental.isLocked ? t('unlock_slot') : t('lock_slot')}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z" clipRule="evenodd" />
                            </svg>
                        </button>
                    )}
                    {rental.checkoutMethod === 'phone' && rental.status === 'rented' && !rental.returnTime && <button type="button" onClick={remindGuest} disabled={smsBusy || smsStatus === 'Reminder queued.'} className="rounded-md bg-cyan-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40">{smsBusy ? 'Queuing…' : 'Text return reminder'}</button>}
                    {(smsStatus || rental.smsReturn?.state || rental.smsReminder?.state) && <span role="status" className="text-xs text-gray-600">{smsStatus || `Text: ${rental.smsReturn?.state || rental.smsReminder?.state}`}</span>}
                    {onRefund && (isStripeRental(rental) ? canOpenStripeRefund(rental) : !hasRefundRequest(rental)) && (
                        <button
                            type="button"
                            onClick={() => onRefund(rental)}
                            disabled={refundDisabled || rental.stripeOffline === true && !stripeOfflineRefundId(rental)}
                            className="text-xs bg-blue-500 hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-blue-300 text-white font-semibold py-1 px-3 rounded-md"
                        >
                            {t('refund')}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default function RentalsPage({ onNavigateToDashboard, onNavigateToAdmin, onNavigateToChargers, clientInfo, allStationsData, t, language, setLanguage, onLogout, onCommand, commandStatus, setCommandStatus, refundConfirmation, referenceTime, initialPeriod = '7days', initialStationIds = [], initialSearch = '', initialRentals = [] }) {
    const canViewRentalDetails = Boolean(clientInfo?.isAdmin || clientInfo?.features?.rentals === true);
    const [activeFilters, setActiveFilters] = useState({ period: initialPeriod, status: 'all', returnType: 'all', version: 'all', gateway: 'all' });
    const [searchTerm, setSearchTerm] = useState(initialSearch);
    const [committedSearch, setCommittedSearch] = useState(initialSearch.trim());
    const [currentPage, setCurrentPage] = useState(1);
    const [showRefundModal, setShowRefundModal] = useState(false);
    const [rentalToRefund, setRentalToRefund] = useState(null);
    const [commandDetails, setCommandDetails] = useState(null);
    const [commandModalOpen, setCommandModalOpen] = useState(false);
    const seededRentals = useMemo(() => mergeRentalDocuments(initialRentals), [initialRentals]);
    const [loadedRentals, setLoadedRentals] = useState(() => seededRentals);
    const [rentalsLoading, setRentalsLoading] = useState(seededRentals.length === 0);
    const [rentalsLoadingMore, setRentalsLoadingMore] = useState(false);
    const [rentalsError, setRentalsError] = useState('');
    const [hasMoreRentals, setHasMoreRentals] = useState(false);
    const requestGenerationRef = useRef(0);
    const periodCursorsRef = useRef(new Map());
    const searchCursorsRef = useRef(new Map());
    const allStationsDataRef = useRef(allStationsData);
    const loadedRentalsRef = useRef(loadedRentals);

    useEffect(() => {
        allStationsDataRef.current = allStationsData;
    }, [allStationsData]);

    useEffect(() => {
        loadedRentalsRef.current = loadedRentals;
    }, [loadedRentals]);

    useEffect(() => {
        if (!refundConfirmation) return undefined;

        setLoadedRentals(previous => mergeRentalDocuments(
            applyRefundConfirmationToRentals(previous, refundConfirmation)
        ));

        const matchingRental = loadedRentalsRef.current.find(rental => (
            rentalMatchesRefundConfirmation(rental, refundConfirmation)
        ));
        const documentId = matchingRental?.documentId || refundConfirmation.rentalId || refundConfirmation.documentId;
        if (!documentId) return undefined;

        let cancelled = false;
        const retryTimers = new Set();
        const expectedStatus = resolveRefundConfirmationStatus(refundConfirmation);

        const refreshMatchesConfirmation = (refreshedRental) => {
            const refreshedStatus = resolveRentalRefundStatus(refreshedRental);
            if (isSuccessfulRefundStatus(expectedStatus)) {
                return isSuccessfulRefundStatus(refreshedStatus);
            }
            if (isFailedRefundStatus(expectedStatus)) {
                return isFailedRefundStatus(refreshedStatus);
            }
            if (isPendingRefundStatus(expectedStatus)) {
                return isRecognizedRefundStatus(refreshedStatus);
            }
            return refreshedStatus !== '';
        };

        const scheduleRetry = (attemptIndex) => {
            const nextAttemptIndex = attemptIndex + 1;
            if (cancelled || nextAttemptIndex >= REFUND_REFRESH_RETRY_DELAYS_MS.length) return;
            const timerId = window.setTimeout(() => {
                retryTimers.delete(timerId);
                refreshRental(nextAttemptIndex);
            }, REFUND_REFRESH_RETRY_DELAYS_MS[nextAttemptIndex]);
            retryTimers.add(timerId);
        };

        const refreshRental = async (attemptIndex) => {
            try {
                const documentSnapshot = await getDoc(doc(db, 'rentals', documentId));
                if (cancelled) return;
                if (!documentSnapshot.exists()) {
                    scheduleRetry(attemptIndex);
                    return;
                }

                const refreshedRental = mapRentalSnapshot(documentSnapshot);
                const refreshComplete = refreshMatchesConfirmation(refreshedRental);
                const displayRental = refreshComplete
                    ? refreshedRental
                    : applyRefundConfirmationToRental(refreshedRental, refundConfirmation);
                setLoadedRentals(previous => mergeRentalDocuments(
                    replaceLoadedRentalDocument(previous, displayRental)
                ));

                if (!refreshComplete) scheduleRetry(attemptIndex);
            } catch (error) {
                if (!cancelled) {
                    console.error('Unable to refresh refunded rental:', error);
                    scheduleRetry(attemptIndex);
                }
            }
        };

        refreshRental(0);
        return () => {
            cancelled = true;
            retryTimers.forEach(timerId => window.clearTimeout(timerId));
        };
    }, [refundConfirmation]);

    const availableStationIdsKey = useMemo(() => (
        uniqueStrings((allStationsData || []).map(station => station.stationid))
            .sort()
            .join('\u001f')
    ), [allStationsData]);
    const availableStationIds = useMemo(() => (
        availableStationIdsKey ? availableStationIdsKey.split('\u001f') : []
    ), [availableStationIdsKey]);
    const requestedStationIds = useMemo(() => uniqueStrings(initialStationIds), [initialStationIds]);
    const scopedStationIds = useMemo(() => {
        if (requestedStationIds.length > 0) {
            const available = new Set(availableStationIds);
            return requestedStationIds.filter(stationId => available.has(stationId));
        }
        return clientInfo?.isAdmin ? [] : availableStationIds;
    }, [availableStationIds, clientInfo?.isAdmin, requestedStationIds]);
    const isGlobalAdminScope = Boolean(clientInfo?.isAdmin && requestedStationIds.length === 0);
    const ownershipBoundaryKey = (allStationsData || []).map(station => `${station.stationid}:${station.clientAssignment?.assignedAt || ''}`).join('|');
    const stationQueryScopes = useMemo(() => isGlobalAdminScope ? [] : stationRentalScopes(scopedStationIds, allStationsData || [], clientInfo), [isGlobalAdminScope, scopedStationIds, ownershipBoundaryKey, clientInfo?.isAdmin, clientInfo?.role, clientInfo?.partner]);
    const stationScopeChunks = useMemo(() => stationQueryScopes.map(scope => scope.stationIds), [stationQueryScopes]);
    const stationVersionKey = useMemo(() => (
        buildStationVersionKey(
            allStationsData,
            station => (isV2Kiosk(station) ? 'v2' : 'v1')
        )
    ), [allStationsData]);
    const stationVersionById = useMemo(
        () => createStationVersionMap(stationVersionKey),
        [stationVersionKey]
    );

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setCommittedSearch(searchTerm.trim());
            setCurrentPage(1);
        }, RENTAL_SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [searchTerm]);

    const fetchPeriodBatch = useCallback(async ({ reset }) => {
        if (!canViewRentalDetails || (!isGlobalAdminScope && stationScopeChunks.length === 0)) {
            setLoadedRentals([]);
            setHasMoreRentals(false);
            setRentalsLoading(false);
            setRentalsLoadingMore(false);
            return;
        }

        const requestGeneration = ++requestGenerationRef.current;
        if (reset) {
            periodCursorsRef.current = new Map();
            setRentalsLoading(true);
            setRentalsLoadingMore(false);
            setRentalsError('');
        } else {
            setRentalsLoadingMore(true);
        }

        try {
            const rentalsCollection = collection(db, 'rentals');
            const periodStart = getPeriodStart(activeFilters.period);
            const scopes = isGlobalAdminScope
                ? [{ key: 'all', stationIds: [] }]
                : stationQueryScopes.map(scope => ({...scope, key: `${scope.stationIds.join('|')}:${scope.since}`}));
            const streams = buildRentalFilterQueryStreams(activeFilters);
            const nextCursors = reset ? new Map() : new Map(periodCursorsRef.current);
            const matchingRentals = new Map();
            let queryRounds = 0;
            let hasOpenStreams = true;

            while (
                matchingRentals.size < RENTAL_FILTER_MATCH_TARGET &&
                hasOpenStreams &&
                queryRounds < RENTAL_FILTER_MAX_QUERY_ROUNDS
            ) {
                const requests = [];

                scopes.forEach(({ key: scopeKey, stationIds, since = '' }) => {
                    streams.forEach((stream) => {
                        const cursorKey = `${scopeKey}::${stream.key}`;
                        const cursorState = nextCursors.get(cursorKey);
                        if (cursorState?.exhausted) return;

                        const constraints = [];
                        if (stationIds.length === 1) {
                            constraints.push(where('rentalStationid', '==', stationIds[0]));
                        } else if (stationIds.length > 1) {
                            constraints.push(where('rentalStationid', 'in', stationIds));
                        }
                        if (stream.field) {
                            constraints.push(where(stream.field, '==', stream.value));
                        }
                        constraints.push(
                            where('rentalTime', '>=', since > periodStart ? since : periodStart),
                            orderBy('rentalTime', 'desc')
                        );
                        if (cursorState?.cursor) {
                            constraints.push(startAfter(cursorState.cursor));
                        }
                        constraints.push(limit(RENTAL_QUERY_BATCH_SIZE));
                        requests.push({
                            cursorKey,
                            promise: getDocs(query(rentalsCollection, ...constraints)),
                        });
                    });
                });

                if (requests.length === 0) {
                    hasOpenStreams = false;
                    break;
                }

                const snapshots = await withRentalQueryTimeout(Promise.all(
                    requests.map(request => request.promise)
                ));
                if (requestGeneration !== requestGenerationRef.current) return;

                snapshots.forEach((snapshot, index) => {
                    const { cursorKey } = requests[index];
                    const nextCursor = snapshot.docs[snapshot.docs.length - 1] || null;
                    nextCursors.set(cursorKey, {
                        cursor: nextCursor,
                        exhausted: snapshot.size < RENTAL_QUERY_BATCH_SIZE,
                    });

                    snapshot.docs.forEach((documentSnapshot) => {
                        const rental = mapRentalSnapshot(documentSnapshot);
                        if (!rentalMatchesActiveFilters(rental, activeFilters, {
                            getStationVersion: item => (
                                stationVersionById.get(String(item?.rentalStationid || '')) ||
                                (isV2Kiosk({ stationid: item?.rentalStationid }) ? 'v2' : 'v1')
                            ),
                            hasLogError: rentalHasLogError,
                        })) {
                            return;
                        }

                        const rentalKey = rental.documentId || rental.rawid || rental.orderid;
                        if (rentalKey) matchingRentals.set(String(rentalKey), rental);
                    });
                });

                hasOpenStreams = scopes.some(({ key: scopeKey }) => (
                    streams.some(stream => !nextCursors.get(`${scopeKey}::${stream.key}`)?.exhausted)
                ));
                queryRounds += 1;
            }

            periodCursorsRef.current = nextCursors;
            const nextRentals = Array.from(matchingRentals.values());
            setLoadedRentals(previous => (
                reset
                    ? mergeRentalDocuments(nextRentals)
                    : mergeRentalDocuments(previous, nextRentals)
            ));
            setHasMoreRentals(hasOpenStreams);
            setRentalsError('');
        } catch (error) {
            if (requestGeneration !== requestGenerationRef.current) return;
            console.error('Unable to load bounded rental page:', error);
            setRentalsError(t('rentals_load_error'));
            if (reset) setLoadedRentals([]);
        } finally {
            if (requestGeneration === requestGenerationRef.current) {
                setRentalsLoading(false);
                setRentalsLoadingMore(false);
            }
        }
    }, [
        activeFilters.period,
        activeFilters.gateway,
        activeFilters.returnType,
        activeFilters.status,
        activeFilters.version,
        canViewRentalDetails,
        isGlobalAdminScope,
        stationVersionById,
        stationScopeChunks,
        stationQueryScopes,
        t,
    ]);

    const fetchSearchResults = useCallback(async (term, {reset = true} = {}) => {
        if (!term) return;
        if (!canViewRentalDetails || (!isGlobalAdminScope && stationScopeChunks.length === 0)) {
            setLoadedRentals([]);
            setHasMoreRentals(false);
            setRentalsLoading(false);
            setRentalsLoadingMore(false);
            return;
        }

        const requestGeneration = ++requestGenerationRef.current;
        if (reset) {
            searchCursorsRef.current = new Map();
            setRentalsLoading(true);
            setRentalsLoadingMore(false);
            setRentalsError('');
            setHasMoreRentals(false);
        } else {
            setRentalsLoadingMore(true);
        }

        try {
            const rentalsCollection = collection(db, 'rentals');
            const searchValues = buildSearchValues(term);
            const periodStart = getPeriodStart(activeFilters.period, referenceTime);
            const scopes = isGlobalAdminScope
                ? [{ stationIds: [] }]
                : stationQueryScopes;
            const streams = [];

            scopes.forEach(({ stationIds, since = '' }, scopeIndex) => {
                RENTAL_SEARCH_FIELDS.forEach((fieldName) => {
                    if (stationIds.length > 0 && fieldName === 'rentalStationid') return;
                    const values = fieldName === 'guestPhone' ? [rentalPhoneSearchValue(term)].filter(Boolean) : searchValues;
                    values.forEach((searchValue) => {
                        const constraints = [];
                        if (stationIds.length === 1) {
                            constraints.push(where('rentalStationid', '==', stationIds[0]));
                        } else if (stationIds.length > 1) {
                            constraints.push(where('rentalStationid', 'in', stationIds));
                        }
                        constraints.push(
                            where(fieldName, '==', searchValue)
                        );
                        if (fieldName === 'card_last4' || fieldName === 'guestPhone') {
                            constraints.push(orderBy('rentalTime', 'desc'));
                        }
                        streams.push({
                            key: `field:${scopeIndex}:${fieldName}:${typeof searchValue}:${searchValue}`,
                            constraints,
                            since,
                        });
                    });
                });
            });

            const normalizedTerm = normalizeText(term);
            const allowedStations = isGlobalAdminScope ? null : new Set(scopedStationIds);
            const locationStationIds = availableStationIds.filter((stationId) => {
                if (allowedStations && !allowedStations.has(stationId)) return false;
                const station = (allStationsDataRef.current || []).find(item => item.stationid === stationId);
                return (
                    textIncludes(stationId, normalizedTerm) ||
                    textIncludes(station?.info?.location, normalizedTerm) ||
                    textIncludes(station?.info?.place, normalizedTerm)
                );
            });
            const filterStreams = buildRentalFilterQueryStreams(activeFilters);
            stationRentalScopes(locationStationIds, allStationsDataRef.current || [], clientInfo).forEach(({stationIds, since}, scopeIndex) => {
                const stationConstraint = stationIds.length === 1
                    ? where('rentalStationid', '==', stationIds[0])
                    : where('rentalStationid', 'in', stationIds);
                filterStreams.forEach(stream => {
                    streams.push({
                        key: `location:${scopeIndex}:${stationIds.join('|')}:${stream.key}`,
                        since,
                        constraints: [
                            stationConstraint,
                            ...(stream.field ? [where(stream.field, '==', stream.value)] : []),
                            where('rentalTime', '>=', since > periodStart ? since : periodStart),
                            orderBy('rentalTime', 'desc'),
                        ],
                    });
                });
            });

            const cursors = reset ? new Map() : new Map(searchCursorsRef.current);
            const matches = new Map();
            if (isGlobalAdminScope && /^[^/]{1,150}$/.test(term)) {
                const exact = await getDoc(doc(rentalsCollection, term));
                if (requestGeneration !== requestGenerationRef.current) return;
                if (exact.exists()) {
                    const rental = mapRentalSnapshot(exact);
                    const rentalDate = getRentalActivityDate(rental);
                    if (rentalDate && rentalDate >= new Date(periodStart) &&
                        rentalMatchesActiveFilters(rental, activeFilters, {
                            getStationVersion: item => stationVersionById.get(String(item?.rentalStationid || '')) || '',
                            hasLogError: rentalHasLogError,
                        })) {
                        matches.set(rental.documentId, rental);
                    }
                }
            }

            let rounds = 0;
            while (matches.size < RENTAL_FILTER_MATCH_TARGET && rounds < RENTAL_FILTER_MAX_QUERY_ROUNDS) {
                const requests = streams.filter(stream => !cursors.get(stream.key)?.exhausted).map(stream => {
                    const cursor = cursors.get(stream.key)?.cursor;
                    return {
                        stream,
                        promise: getDocs(query(rentalsCollection, ...stream.constraints,
                            ...(cursor ? [startAfter(cursor)] : []), limit(RENTAL_SEARCH_RESULT_LIMIT))),
                    };
                });
                if (requests.length === 0) break;
                const snapshots = await withRentalQueryTimeout(Promise.all(requests.map(request => request.promise)));
                if (requestGeneration !== requestGenerationRef.current) return;
                snapshots.forEach((snapshot, index) => {
                    const {stream} = requests[index];
                    cursors.set(stream.key, {
                        cursor: snapshot.docs[snapshot.docs.length - 1] || null,
                        exhausted: snapshot.size < RENTAL_SEARCH_RESULT_LIMIT,
                    });
                    snapshot.docs.forEach(documentSnapshot => {
                        const rental = mapRentalSnapshot(documentSnapshot);
                        if (allowedStations && !allowedStations.has(String(rental.rentalStationid || ''))) return;
                        if (stream.since && String(rental.rentalTime || '') < stream.since) return;
                        const station = (allStationsDataRef.current || []).find(item => item.stationid === rental.rentalStationid);
                        const enriched = {
                            ...rental,
                            rentalLocation: rental.rentalLocation || station?.info?.location,
                            rentalPlace: rental.rentalPlace || station?.info?.place,
                        };
                        const rentalDate = getRentalActivityDate(rental);
                        if (!rentalDate || rentalDate < new Date(periodStart) ||
                            !rentalMatchesSearchTerm(enriched, normalizedTerm) ||
                            !rentalMatchesActiveFilters(rental, activeFilters, {
                                getStationVersion: item => stationVersionById.get(String(item?.rentalStationid || '')) || '',
                                hasLogError: rentalHasLogError,
                            })) return;
                        matches.set(rental.documentId, rental);
                    });
                });
                rounds += 1;
            }

            searchCursorsRef.current = cursors;
            const hasMore = streams.some(stream => !cursors.get(stream.key)?.exhausted);
            setLoadedRentals(previous => reset
                ? mergeRentalDocuments(Array.from(matches.values()))
                : mergeRentalDocuments(previous, Array.from(matches.values())));
            setHasMoreRentals(hasMore);
            setRentalsError('');
        } catch (error) {
            if (requestGeneration !== requestGenerationRef.current) return;
            console.error('Unable to search rentals:', error);
            if (reset) setLoadedRentals([]);
            setRentalsError(t('rentals_search_error'));
        } finally {
            if (requestGeneration === requestGenerationRef.current) {
                setRentalsLoading(false);
                setRentalsLoadingMore(false);
            }
        }
    }, [
        activeFilters.period,
        activeFilters.gateway,
        activeFilters.returnType,
        activeFilters.status,
        activeFilters.version,
        availableStationIds,
        canViewRentalDetails,
        clientInfo?.isAdmin,
        clientInfo?.clientId,
        clientInfo?.role,
        isGlobalAdminScope,
        scopedStationIds,
        stationVersionById,
        stationScopeChunks,
        stationQueryScopes,
        t,
    ]);

    useEffect(() => {
        if (committedSearch) return undefined;
        setCurrentPage(1);
        fetchPeriodBatch({ reset: true });
        return () => {
            requestGenerationRef.current += 1;
        };
    }, [committedSearch, fetchPeriodBatch]);

    useEffect(() => {
        if (!committedSearch) return undefined;
        setCurrentPage(1);
        fetchSearchResults(committedSearch, {reset: true});
        return () => {
            requestGenerationRef.current += 1;
        };
    }, [committedSearch, fetchSearchResults]);

    const chargerLocations = useMemo(() => {
        const map = new Map();
        (allStationsData || []).forEach(kiosk => {
            (kiosk.modules || []).forEach(module => {
                (module.slots || []).forEach(slot => {
                    if (slot.sn && slot.sn !== 0) {
                        map.set(String(slot.sn), {
                            stationId: kiosk.stationid,
                            moduleId: module.id,
                            slotId: slot.position,
                            isLocked: !!slot.isLocked,
                            lockReason: slot.lockReason || '',
                        });
                    }
                });
            });
        });
        return map;
    }, [allStationsData]);

    const filteredRentals = useMemo(() => {
        const stationToClientMap = new Map();
        // We need to map both client and rep to correctly filter for partners.
        (allStationsData || []).forEach(station => {
            stationToClientMap.set(station.stationid, {
                clientId: station.info?.client,
                rep: station.info?.rep,
                location: station.info?.location,
                place: station.info?.place,
                version: isV2Kiosk(station) ? 'v2' : 'v1',
                gateway: station.hardware?.gateway,
            });
        });

        const boundaries = new Map((allStationsData || []).map(station => [station.stationid, station.clientAssignment?.assignedAt || '']));
        const currentClient = clientInfo && !clientInfo.isAdmin && clientInfo.role !== 'partner' && clientInfo.partner !== true;
        let rentals = loadedRentals.filter(rental => !currentClient || !boundaries.get(rental.rentalStationid) || rental.rentalTime >= boundaries.get(rental.rentalStationid)).map(rental => {
            const chargerId = firstPresent(rental.sn, rental.chargerid);
            const chargerLocation = chargerLocations.get(String(chargerId || ''));
            const stationInfo = stationToClientMap.get(rental.rentalStationid);
            const stationVersion = stationInfo?.version || (isV2Kiosk({ stationid: rental.rentalStationid }) ? 'v2' : 'v1');
            return {
                ...rental, // Keep original rental data
                // Enrich with station info, but don't overwrite existing rental fields
                clientId: rental.clientId || rental.clientid || stationInfo?.clientId,
                repId: stationInfo?.rep || rental.repId,
                location: chargerLocation,
                isLocked: chargerLocation?.isLocked || false,
                rentalLocation: rental.rentalLocation || stationInfo?.location,
                rentalPlace: rental.rentalPlace || stationInfo?.place,
                stationVersion,
                stationGateway: stationInfo?.gateway,
            };
        });

        if (clientInfo && !clientInfo.isAdmin) {
            if (clientInfo.role === 'partner') {
                rentals = rentals.filter(r => hasPartner((allStationsData || []).find(station => station.stationid === r.rentalStationid)?.info, clientInfo.clientId));
            } else {
                rentals = rentals.filter(r => textEquals(r.clientId, clientInfo.clientId));
            }
        }

        if (initialStationIds.length > 0) {
            const scopedStationIds = new Set(initialStationIds.map(stationId => String(stationId)));
            rentals = rentals.filter(rental => scopedStationIds.has(String(rental.rentalStationid)));
        }

        const lowercasedSearch = normalizeText(searchTerm);
        if (lowercasedSearch) {
            rentals = rentals.filter(rental => (
                rentalMatchesSearchTerm(rental, lowercasedSearch)
            ));
        }

        if (!referenceTime) return []; // Guard against undefined referenceTime

        const now = safeToDate(referenceTime) || new Date();
        let startDate;
        switch (activeFilters.period) {
            case 'today':
                startDate = new Date(now);
                startDate.setHours(0, 0, 0, 0);
                break;
            case '30days':
                startDate = new Date(now);
                startDate.setDate(startDate.getDate() - 30);
                startDate.setMinutes(0, 0, 0);
                break;
            case '7days':
                startDate = new Date(now);
                startDate.setDate(startDate.getDate() - 7);
                startDate.setMinutes(0, 0, 0);
                break;
            default: // Default to 'today'
                startDate = new Date(now);
                startDate.setHours(0, 0, 0, 0);
                break;
        }

        rentals = rentals.filter(r => {
            const rentalDate = getRentalActivityDate(r);
            return rentalDate && rentalDate >= startDate;
        });

        rentals = rentals.filter(rental => (
            rentalMatchesActiveFilters(rental, activeFilters, {
                getStationVersion: item => item?.stationVersion || '',
                hasLogError: rentalHasLogError,
            })
        ));

        // Sort by most recent
        return rentals.sort((a, b) => {
            const bTime = getRentalActivityDate(b)?.getTime() ?? 0;
            const aTime = getRentalActivityDate(a)?.getTime() ?? 0;
            return bTime - aTime;
        });

    }, [loadedRentals, allStationsData, clientInfo, activeFilters, searchTerm, referenceTime, chargerLocations, initialStationIds]);

    const totalPages = Math.max(1, Math.ceil(filteredRentals.length / RENTALS_PER_PAGE));
    const visiblePage = Math.min(currentPage, totalPages);
    const pageStartIndex = filteredRentals.length === 0 ? 0 : ((visiblePage - 1) * RENTALS_PER_PAGE) + 1;
    const pageEndIndex = Math.min(visiblePage * RENTALS_PER_PAGE, filteredRentals.length);
    const paginatedRentals = useMemo(() => {
        const startIndex = (visiblePage - 1) * RENTALS_PER_PAGE;
        return filteredRentals.slice(startIndex, startIndex + RENTALS_PER_PAGE);
    }, [filteredRentals, visiblePage]);

    const handleFilterChange = (type, value) => {
        setActiveFilters(prev => ({ ...prev, [type]: value }));
        setCurrentPage(1);
    };

    const handleSearchChange = (event) => {
        setSearchTerm(event.target.value);
        setCurrentPage(1);
    };

    const handlePreviousPage = () => {
        setCurrentPage(page => Math.max(1, page - 1));
    };

    const handleNextPage = () => {
        setCurrentPage(page => Math.min(totalPages, page + 1));
    };

    const handleRefreshRentals = () => {
        if (committedSearch) {
            fetchSearchResults(committedSearch);
        } else {
            fetchPeriodBatch({ reset: true });
        }
    };

    const handleLoadMoreRentals = () => {
        if (!rentalsLoading && !rentalsLoadingMore) {
            if (committedSearch) fetchSearchResults(committedSearch, {reset: false});
            else fetchPeriodBatch({ reset: false });
        }
    };

    const handleRefundClick = (rental) => {
        setRentalToRefund(rental);
        setShowRefundModal(true);
    };

    const handleConfirmRefund = (amount) => {
        if (rentalToRefund) {
            const station = allStationsData.find(s => s.stationid === rentalToRefund.rentalStationid);
            const gateway = resolveRefundGateway(rentalToRefund, station);
            const transactionid = resolveRefundTransactionId(rentalToRefund);
            if (!transactionid) return;
            // The onCommand function expects a different structure for refunds.
            // The 6th argument is used for the refund payload, which includes the transactionid.
            onCommand(rentalToRefund.rentalStationid, 'refund', null, null, null, { transactionid, orderId: transactionid, amount, gateway });
            setCommandStatus({ state: 'sending', message: t('sending_command') });
        }
        setShowRefundModal(false);
        setRentalToRefund(null);
    };

    const handleLockClick = (rental) => {
        if (!rental.location) return;
        const { stationId, moduleId, slotId, isLocked, lockReason } = rental.location;
        const action = isLocked ? 'unlock slot' : 'lock slot';
        const confirmationText = isLocked ? `${t('unlock_confirmation')} ${slotId}?` : `${t('lock_confirmation')} ${slotId}?`;
        
        setCommandDetails({
            stationid: stationId,
            moduleid: moduleId,
            slotid: slotId,
            action,
            confirmationText,
            lockReason: lockReason || '',
        });
        setCommandModalOpen(true);
    };

    const handleConfirmCommand = (reason = null) => {
        setCommandModalOpen(false);
        if (!commandDetails) return;

        const { stationid, action, moduleid, slotid } = commandDetails;
        onCommand(stationid, action, moduleid, null, null, { slotid, info: reason });
        setCommandStatus({ state: 'sending', message: t('sending_command') });
    };

    return (
        <div className="min-h-screen bg-gray-100">
            <CommandStatusToast status={commandStatus} onDismiss={() => setCommandStatus(null)} />
            {showRefundModal && isStripeRental(rentalToRefund) ? <StripeRefundModal
                key={rentalToRefund.documentId}
                rental={rentalToRefund}
                language={language}
                onClose={() => { setShowRefundModal(false); setRentalToRefund(null); }}
                onResult={async result => {
                    setCommandStatus({state: result.state === 'succeeded' ? 'success' : ['failed', 'partially_succeeded'].includes(result.state) ? 'error' : 'pending', message: result.message});
                    const confirmation = {
                        ...result,
                        action: 'refund',
                        rentalId: result.rentalId || rentalToRefund?.documentId,
                        refundProvider: 'STRIPE',
                        time: new Date().toISOString(),
                    };
                    setLoadedRentals(previous => mergeRentalDocuments(
                        applyRefundConfirmationToRentals(previous, confirmation)
                    ));
                    try {
                        const rentalId = confirmation.rentalId;
                        if (!rentalId) return;
                        const snapshot = await getDoc(doc(db, 'rentals', rentalId));
                        if (snapshot.exists()) {
                            const refreshedRental = mapRentalSnapshot(snapshot);
                            const refreshedStatus = resolveRentalRefundStatus(refreshedRental);
                            const expectedStatus = resolveRefundConfirmationStatus(confirmation);
                            const refreshComplete = (
                                isSuccessfulRefundStatus(expectedStatus) && isSuccessfulRefundStatus(refreshedStatus)
                            ) || (
                                isFailedRefundStatus(expectedStatus) && isFailedRefundStatus(refreshedStatus)
                            ) || (
                                isPendingRefundStatus(expectedStatus) && isRecognizedRefundStatus(refreshedStatus)
                            );
                            setLoadedRentals(previous => mergeRentalDocuments(replaceLoadedRentalDocument(
                                previous,
                                refreshComplete
                                    ? refreshedRental
                                    : applyRefundConfirmationToRental(refreshedRental, confirmation)
                            )));
                        }
                    } catch { /* A later refresh reads the persisted processor result. */ }
                }}
            /> : <RefundModal
                isOpen={showRefundModal}
                onClose={() => setShowRefundModal(false)}
                onConfirm={handleConfirmRefund}
                rental={rentalToRefund}
                t={t}
            />}
            <ConfirmationModal 
                isOpen={commandModalOpen} 
                onClose={() => setCommandModalOpen(false)}
                onConfirm={handleConfirmCommand}
                details={commandDetails}
                t={t}
            />
            <header className="bg-white shadow-sm">
                <div className="max-w-screen-xl mx-auto py-4 px-4 sm:px-6 lg:px-8 flex justify-between items-center">
                    <DashboardLanguageToggle language={language} setLanguage={setLanguage} />
                    <DashboardPageActions
                        onNavigateToDashboard={onNavigateToDashboard}
                        onNavigateToAdmin={onNavigateToAdmin}
                        onLogout={onLogout}
                        t={t}
                    />
                </div>
            </header>
            <main className="max-w-screen-xl mx-auto py-6 sm:px-4 lg:px-6">
                {/* Filter Panel */}
                <div className="bg-white p-4 rounded-lg shadow-md mb-8">
                    <div className="flex flex-wrap items-center gap-4">
                        {['today', '7days', '30days'].map(period => (
                            <button key={period} onClick={() => handleFilterChange('period', period)}
                                className={`px-3 py-1 text-sm font-semibold rounded-full transition-colors ${activeFilters.period === period ? 'bg-blue-600 text-white shadow' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}`}>
                                {t(period)}
                            </button>
                        ))}
                        <div className="flex-grow"></div>
                        <div className="text-right">
                            <span className="text-lg font-bold text-gray-800">{filteredRentals.length}{committedSearch && hasMoreRentals ? '+' : ''}</span>
                            <span className="text-sm text-gray-500 ml-2">
                                {committedSearch ? t('rental_search_results') : t('rentals_loaded')}
                            </span>
                            {filteredRentals.length > RENTALS_PER_PAGE && (
                                <p className="text-xs text-gray-500">
                                    {t('showing')} {pageStartIndex}-{pageEndIndex}
                                </p>
                            )}
                            <button
                                type="button"
                                onClick={handleRefreshRentals}
                                disabled={rentalsLoading || rentalsLoadingMore}
                                className="mt-1 block text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:text-gray-400"
                            >
                                {t('refresh')}
                            </button>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-4">
                        {['all', 'rented', 'returned', 'purchased', 'refunded', 'declined', 'uid', 'divider', 'pending', 'payment_approved', 'vend_failed', 'short_rental', 'error'].map(status => (
                            status === 'divider' ? (
                                <span
                                    key={status}
                                    className="mx-1 h-7 w-px self-center bg-gray-300"
                                    aria-hidden="true"
                                />
                            ) : (
                            <button key={status} onClick={() => {
                                if (status === 'uid') {
                                    handleFilterChange('gateway', activeFilters.gateway === 'uid' ? 'all' : 'uid');
                                    return;
                                }

                                handleFilterChange('status', status);
                            }}
                                className={`px-3 py-1 text-sm font-semibold rounded-full transition-colors ${
                                    (status === 'uid' ? activeFilters.gateway === 'uid' : activeFilters.status === status)
                                        ? (['pending', 'payment_approved', 'vend_failed', 'short_rental', 'error'].includes(status)
                                            ? 'bg-red-600 text-white shadow'
                                            : 'bg-blue-600 text-white shadow')
                                        : (['pending', 'payment_approved', 'vend_failed', 'short_rental', 'error'].includes(status)
                                            ? 'bg-red-50 text-red-700 hover:bg-red-100 border border-red-100'
                                            : 'bg-gray-200 text-gray-700 hover:bg-gray-300')
                                }`}>
                                {status === 'error' ? t('log_errors_filter') : status === 'uid' ? 'UID' : t(status)}
                            </button>
                            )
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-4 border-t pt-4">
                        {['all', 'auto-return', 'sweep-return'].map(returnType => (
                            <button key={returnType} onClick={() => handleFilterChange('returnType', returnType)}
                                className={`px-3 py-1 text-sm font-semibold rounded-full transition-colors ${activeFilters.returnType === returnType ? 'bg-blue-600 text-white shadow' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}`}>
                                {t(returnType)}
                            </button>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-4 border-t pt-4">
                        {['all', 'v1', 'v2'].map(version => (
                            <button key={version} onClick={() => handleFilterChange('version', version)}
                                className={`px-3 py-1 text-sm font-semibold rounded-full transition-colors ${activeFilters.version === version ? 'bg-blue-600 text-white shadow' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}`}>
                                {version === 'all' ? t('all') : version.toUpperCase()}
                            </button>
                        ))}
                    </div>
                    <div className="relative mt-4">
                        <input
                            type="text"
                            placeholder={t('rentals_search_placeholder')}
                            value={searchTerm}
                            onChange={handleSearchChange}
                            className="w-full pl-9 pr-9 py-1.5 border border-gray-300 rounded-full focus:ring-2 focus:ring-blue-500 focus:outline-none"
                        />
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        {searchTerm && (
                            <button
                                onClick={() => setSearchTerm('')}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-800"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        )}
                    </div>
                </div>

                {!rentalsLoading && !rentalsError && totalPages > 1 && (
                    <div className="mb-6 flex items-center justify-between gap-4">
                        <button
                            onClick={handlePreviousPage}
                            disabled={visiblePage === 1}
                            className="px-4 py-2 text-sm font-semibold rounded-md bg-white text-gray-700 shadow-sm border border-gray-200 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {t('previous')}
                        </button>
                        <div className="text-sm font-medium text-gray-600">
                            {t('page')} {visiblePage} / {totalPages}
                        </div>
                        <button
                            onClick={handleNextPage}
                            disabled={visiblePage === totalPages}
                            className="px-4 py-2 text-sm font-semibold rounded-md bg-white text-gray-700 shadow-sm border border-gray-200 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {t('next')}
                        </button>
                    </div>
                )}

                {/* Rentals Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
                    {rentalsLoading ? (
                        <div className="col-span-full flex min-h-48 flex-col items-center justify-center rounded-lg bg-white p-8 text-center shadow-md">
                            <div className="h-10 w-10 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600"></div>
                            <p className="mt-4 font-semibold text-gray-700">
                                {committedSearch ? t('searching_rentals') : t('loading_recent_rentals')}
                            </p>
                            <p className="mt-1 text-sm text-gray-500">{t('please_wait')}</p>
                        </div>
                    ) : rentalsError ? (
                        <div className="col-span-full rounded-lg border border-red-200 bg-red-50 p-8 text-center shadow-md">
                            <p className="font-semibold text-red-700">{rentalsError}</p>
                            <button
                                type="button"
                                onClick={handleRefreshRentals}
                                className="mt-4 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
                            >
                                {t('try_again')}
                            </button>
                        </div>
                    ) : filteredRentals.length > 0 ? (
                        paginatedRentals.map(rental => {
                            const canLock = clientInfo?.commands?.lock && isReturnedRentalStatus(rental.status) && rental.location;
                            return <RentalCard 
                                key={`${rental.orderid}-${rental.status}-${getRentalActivityTimestamp(rental)}`}
                                rental={rental} t={t} 
                                onRefund={(isStripeRental(rental) ? canRefundStripeRental(clientInfo) : clientInfo?.features?.rentals) ? handleRefundClick : null}
                                onLockClick={() => handleLockClick(rental)}
                                canLock={canLock}
                                onNavigateToChargers={onNavigateToChargers}
                                onNavigateToDashboard={onNavigateToDashboard} />;
                        })
                    ) : (
                        <div className="col-span-full text-center text-gray-500 mt-10 bg-white p-8 rounded-lg shadow-md">
                            {t('no_rentals_found')}
                        </div>
                    )}
                </div>

                {!rentalsLoading && !rentalsError && hasMoreRentals && (
                    <div className="mt-8 flex justify-center">
                        <button
                            type="button"
                            onClick={handleLoadMoreRentals}
                            disabled={rentalsLoadingMore}
                            className="rounded-md bg-blue-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-wait disabled:bg-blue-300"
                        >
                            {rentalsLoadingMore ? t('loading_more_rentals') : t('load_more_rentals')}
                        </button>
                    </div>
                )}
            </main>
        </div>
    );
}
