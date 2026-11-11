import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
    collection,
    documentId,
    getDocs,
    limit,
    onSnapshot,
    orderBy,
    query,
    startAfter,
    where,
} from 'firebase/firestore';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { db } from '../firebase-config';
import { isKioskActive, isKioskOnline } from '../utils/helpers';
import DashboardPageActions from '../components/UI/DashboardPageActions.jsx';
import { localActivityDetails } from '../utils/localCheckoutActivity.js';
import { groupRentalActivity, summarizeRental, rentalEventLabel, rentalIdentities, formatActivityMoney, activityMillis, isReaderStandby, latestConfirmedRental } from '../utils/activityRentalSummary.js';

const HISTORY_BATCH_SIZE = 250;
const FIRESTORE_IN_QUERY_SIZE = 30;
const SEEN_STORAGE_KEY = 'chargerent:kiosk-activity-seen:v1';
const TELEMETRY_OVERDUE_TYPE = 'kiosk_telemetry_overdue';
const MQTT_DISCONNECTED_TYPE = 'mqtt_disconnected';
const MODULE_EVENT_TYPES = new Set([
    TELEMETRY_OVERDUE_TYPE,
    `${TELEMETRY_OVERDUE_TYPE}_resolved`,
    'module_connected',
    'module_disconnected',
    'module_telemetry_overdue',
    'module_telemetry_overdue_resolved',
]);
const CONNECTIVITY_EVENT_TYPES = new Set([
    'mqtt_connected',
    MQTT_DISCONNECTED_TYPE,
    `${MQTT_DISCONNECTED_TYPE}_resolved`,
    'kiosk_online',
    'kiosk_offline',
]);
const FILTERS = [
    ['all', 'All activity'],
    ['connectivity', 'Connectivity'],
    ['module', 'Modules'],
    ['interaction', 'Interactions'],
    ['admin', 'Admin'],
];
const DATE_RANGES = [
    ['today', 'Today', 1],
    ['3days', '3 days', 3],
    ['7days', '7 days', 7],
];

const SEVERITY_STYLES = {
    critical: 'border-red-300 bg-red-50 text-red-900',
    error: 'border-red-200 bg-red-50 text-red-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    info: 'border-slate-200 bg-white text-slate-700',
};
const RENTAL_INTERACTION_STYLE = 'border-emerald-200 bg-emerald-50 text-emerald-900';
const PURCHASED_RENTAL_STYLE = 'border-sky-200 bg-sky-50 text-sky-900';
const TRANSACTION_TIMELINE_EVENT_TYPES = new Set([
    'rental_paid',
    'payment_authorized',
    'charger_reserved',
    'reservation_released',
    'payment_timed_out',
    'payment_declined',
    'payment_approved',
    'charger_dispense_failed',
    'charger_dispensed',
    'charger_rented',
    'charger_returned',
    'charger_purchased',
    'rental_refunded',
    'rental_canceled',
    'rental_failed',
    'interaction_failed',
    'interaction_timed_out',
    'checkout_state_changed',
    'checkout_failed',
    'local_checkout_overdue',
    'local_checkout_overdue_resolved',
]);

const chunkValues = (values, size = FIRESTORE_IN_QUERY_SIZE) => {
    const chunks = [];
    for (let index = 0; index < values.length; index += size) {
        chunks.push(values.slice(index, index + size));
    }
    return chunks;
};

const isGenuineErrorEvent = (event) => (
    event?.type !== 'payment_declined' && ['critical', 'error'].includes(event?.severity)
);

const isRentalActivityEvent = (event) => {
    if (event?.type === 'payment_declined') return false;
    return TRANSACTION_TIMELINE_EVENT_TYPES.has(event?.type) ||
        ['rental', 'rent'].includes(String(event?.interactionKind || '').toLowerCase()) ||
        event?.source === 'rental' ||
        Boolean(event?.transactionId);
};

const eventTime = (event) => (
    event?.occurredAt?.toDate?.() ||
    event?.openedAt?.toDate?.() ||
    event?.updatedAt?.toDate?.() ||
    event?.occurredAt ||
    null
);

const unseenTime = (event) => (
    event?.receivedAt?.toDate?.() ||
    event?.updatedAt?.toDate?.() ||
    event?.openedAt?.toDate?.() ||
    eventTime(event)
);

const timeValue = activityMillis;

const activityTimeLabel = (value) => {
    if (!value) return 'Time unavailable';
    const normalized = value?.toDate?.() || (value instanceof Date ? value : new Date(value));
    if (Number.isNaN(normalized.getTime())) return 'Time unavailable';
    return normalized.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
    });
};

const eventTimeLabel = (event) => activityTimeLabel(eventTime(event));

const navigatorTimeLabel = (occurredAt) => {
    const normalized = new Date(occurredAt);
    if (Number.isNaN(normalized.getTime())) return 'Time unavailable';
    return normalized.toLocaleString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
};

const relativeTimeLabel = (timestamp, nowMs = Date.now()) => {
    const elapsedMs = Math.max(0, nowMs - timestamp);
    const elapsedMinutes = Math.floor(elapsedMs / 60_000);
    if (elapsedMinutes < 1) return 'just now';
    if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;
    const elapsedHours = Math.floor(elapsedMinutes / 60);
    if (elapsedHours < 24) return `${elapsedHours}h ${elapsedMinutes % 60}m ago`;
    const elapsedDays = Math.floor(elapsedHours / 24);
    return `${elapsedDays}d ${elapsedHours % 24}h ago`;
};

const formatDuration = (durationMs) => {
    if (Number(durationMs || 0) < 60000) return `${Math.max(0, Math.floor(Number(durationMs || 0) / 1000))}s`;
    const totalMinutes = Math.max(0, Math.floor(Number(durationMs || 0) / 60000));
    if (totalMinutes < 60) return `${totalMinutes}m`;
    return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
};

const matchesFilter = (event, filter) => {
    if (filter === 'all') return true;
    return event.category === filter;
};

const pageVisitSummary = (value) => {
    const normalized = String(value || '').trim();
    if (!normalized) return 'Unknown page';
    const exactSummary = {
        startpage: 'Returned to start page',
        returninfopage: 'Return information page',
        returntypage: 'Return complete page',
        waitpage: 'Please wait page',
        loadingpage: 'Loading page',
        thankyoupage: 'Thank you page',
        declinedpage: 'Payment declined page',
        ooopage: 'Out of order page',
        remotepage: 'Remote support page',
        loginpage: 'Admin login page',
    }[normalized.toLowerCase()];
    if (exactSummary) return exactSummary;
    const pageName = normalized
        .replace(/page$/i, '')
        .replaceAll('_', ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return `${pageName.charAt(0).toUpperCase()}${pageName.slice(1)} page`;
};

const kioskInteractionSurface = (kiosk) => {
    const uiMode = String(kiosk?.ui?.mode || '').trim().toLowerCase();
    return uiMode === 'ui' ? 'ui' : 'terminal';
};

const eventInteractionSurface = (event, fallbackSurface = 'ui') => {
    const explicit = String(event.sourceSurface || '').toLowerCase();
    if (explicit === 'ui' || explicit === 'terminal') return explicit;
    return fallbackSurface;
};

const interactionSequence = (event) => {
    const state = String(event.page || event.currentValue || '').trim().toLowerCase();
    if (event.type === 'ui_state_changed' && /^button[ _-]*pressed$/.test(state)) return 10;
    if (event.type === 'customer_button_state_changed' && state === 'disabled') return 20;
    return 50;
};

const normalizeActivityEvent = (event, fallbackSurface) => {
    const type = String(event.type || '');
    if (type === 'payment_declined') {
        return {
            ...event,
            category: 'interaction',
            severity: 'info',
            summary: event.summary || 'Payment declined',
        };
    }
    const isResolvedHeartbeat = type === `${TELEMETRY_OVERDUE_TYPE}_resolved`;
    if (type === TELEMETRY_OVERDUE_TYPE || isResolvedHeartbeat) {
        return {
            ...event,
            category: 'module',
            summary: isResolvedHeartbeat ? 'Heartbeat restored' : 'Overdue heartbeat',
        };
    }
    if (type === 'ui_state_changed') {
        const page = String(event.page || event.currentValue || '').trim();
        const isButtonPress = /^button[ _-]*pressed$/i.test(page);
        const sourceSurface = eventInteractionSurface(event, isButtonPress ? fallbackSurface : 'ui');
        return {
            ...event,
            category: 'interaction',
            sourceSurface,
            summary: isButtonPress
                ? sourceSurface === 'terminal' ? 'Terminal button pressed' : 'Button pressed'
                : pageVisitSummary(page),
        };
    }
    if (type === 'customer_button_state_changed') {
        return {
            ...event,
            category: 'interaction',
            severity: 'info',
            sourceSurface: eventInteractionSurface(event, 'terminal'),
        };
    }
    if (event.category === 'terminal' || type === 'terminal_state_entered') {
        return { ...event, category: 'interaction', sourceSurface: 'terminal' };
    }
    if (type === 'module_disconnected' || type === 'module_connected') {
        const moduleId = String(event.moduleId || '').trim();
        return {
            ...event,
            category: 'module',
            summary: `Module${moduleId ? ` ${moduleId}` : ''} ${type === 'module_connected' ? 'connected' : 'disconnected'}`,
        };
    }
    if (MODULE_EVENT_TYPES.has(type)) return { ...event, category: 'module' };
    if (CONNECTIVITY_EVENT_TYPES.has(type)) return { ...event, category: 'connectivity' };
    return event;
};

const matchesInteractionSurface = (event, kioskSurface) => {
    if (event.category !== 'interaction') return true;
    if (TRANSACTION_TIMELINE_EVENT_TYPES.has(event.type)) return true;

    const eventSurface = String(event.sourceSurface || '').trim().toLowerCase();
    if (eventSurface !== 'ui' && eventSurface !== 'terminal') return true;
    return eventSurface === kioskSurface;
};

const verifiedEventTransactionId = (event) => (
    TRANSACTION_TIMELINE_EVENT_TYPES.has(event.type)
        ? event.transactionId || event.details?.transactionId || ''
        : ''
);

const eventDetailLabels = (event) => [
    !event.details?.localState && verifiedEventTransactionId(event) && `Transaction ${verifiedEventTransactionId(event)}`,
    (event.reservationId || event.details?.reservationId) && `Reservation ${event.reservationId || event.details.reservationId}`,
    event.moduleId && `Module ${event.moduleId}`,
    (event.slotId ?? event.slot) != null && `Slot ${event.slotId ?? event.slot}`,
    event.chargerId && `Charger ${event.chargerId}`,
    !event.details?.localState && event.page && `Screen: ${event.page}`,
    event.terminalState && `Terminal: ${String(event.terminalState).replaceAll('_', ' ')}`,
    !event.details?.failure && (event.error || event.errorMessage || event.failureReason || event.details?.failureReason),
].filter(Boolean);

const uniqueTimelineEvents = (events) => [...new Map(events.map(event => [event.id, event])).values()].sort((left, right) => (
    timeValue(eventTime(left)) - timeValue(eventTime(right)) ||
    (left.details?.sequence ?? 0) - (right.details?.sequence ?? 0) ||
    interactionSequence(left) - interactionSequence(right)
));

const groupInteractionEvents = groupRentalActivity;

const activityStateKey = (event) => {
    if (event.type === 'module_disconnected' || event.type === 'module_connected') {
        return `module:${event.type}:${String(event.moduleId || '').trim()}`;
    }
    if (event.incidentKey) return `${event.incidentKey}:${event.state || event.type}`;
    return [
        event.type,
        event.moduleId,
        event.page,
        event.terminalState,
        event.currentValue,
        event.summary,
    ].map((value) => String(value ?? '')).join(':');
};

const collapseRepeatedStates = (activityEvents) => activityEvents.reduce((collapsed, event) => {
    const previous = collapsed.at(-1);
    if (!event.details?.localState && !event.transactionId && previous && activityStateKey(previous) === activityStateKey(event)) return collapsed;
    collapsed.push(event);
    return collapsed;
}, []);

const RELATED_STATE_WINDOW_MS = 2 * 60 * 1000;
const relatedStateExists = (events, event, types, moduleSpecific = false) => {
    const eventMs = timeValue(eventTime(event));
    return events.some((candidate) => {
        if (candidate === event || !types.has(candidate.type)) return false;
        if (moduleSpecific && String(candidate.moduleId || '') !== String(event.moduleId || '')) return false;
        const candidateMs = timeValue(eventTime(candidate));
        return eventMs > 0 && candidateMs > 0 && Math.abs(candidateMs - eventMs) <= RELATED_STATE_WINDOW_MS;
    });
};

const collapseRelatedModuleStates = (activityEvents) => activityEvents.filter((event) => {
    if (event.type === 'module_disconnected_resolved') return false;
    if (event.type === 'module_telemetry_overdue') {
        return !relatedStateExists(activityEvents, event, new Set(['module_disconnected']), true);
    }
    if (event.type === 'module_telemetry_overdue_resolved') {
        return !relatedStateExists(activityEvents, event, new Set(['module_connected', 'module_disconnected_resolved']), true);
    }
    if (event.kioskGeneration === 'v2' && event.type === TELEMETRY_OVERDUE_TYPE) {
        return !relatedStateExists(activityEvents, event, new Set(['module_disconnected', 'module_telemetry_overdue']));
    }
    if (event.kioskGeneration === 'v2' && event.type === `${TELEMETRY_OVERDUE_TYPE}_resolved`) {
        return !relatedStateExists(activityEvents, event, new Set(['module_connected', 'module_disconnected_resolved', 'module_telemetry_overdue_resolved']));
    }
    return true;
});

function ActivityDiagnosticDetails({event}) {
    const labels = localActivityDetails(event);
    if (!labels.length) return null;
    return <details open={Boolean(event.details?.failure)} className="mt-1 text-[11px]">
        <summary className="cursor-pointer font-semibold opacity-75">{event.details?.failure ? 'Failure details' : 'Technical details'}</summary>
        <p className="mt-1 whitespace-pre-wrap break-words font-mono opacity-80">{labels.join('\n')}</p>
    </details>;
}

function ActivityRow({ event, open = false, onNavigateToDashboard }) {
    const style = SEVERITY_STYLES[event.severity] || SEVERITY_STYLES.info;

    return (
        <article className={`rounded-lg border p-3 sm:p-4 ${style}`}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <button
                        type="button"
                        className="text-xs font-bold uppercase tracking-wide hover:underline"
                        onClick={() => onNavigateToDashboard(event.stationId)}
                        aria-label={`Show ${event.stationId || 'unknown kiosk'} on dashboard`}
                    >
                        {event.stationId || 'Unknown kiosk'}
                    </button>
                    <p className="mt-1 text-sm font-semibold leading-5">{event.summary || event.type}</p>
                </div>
                <span className="shrink-0 rounded-full bg-white/70 px-2 py-1 font-mono text-[10px] font-bold uppercase">
                    {open ? 'Open' : event.severity || 'Info'}
                </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] opacity-75">
                <span>{eventTimeLabel(event)}</span>
                {event.durationMs > 0 && <span>{formatDuration(event.durationMs)}</span>}
                {eventDetailLabels(event).map((label) => <span key={label}>{label}</span>)}
            </div>
            <ActivityDiagnosticDetails event={event} />
        </article>
    );
}

function rentalPaymentLabels(summary, events, rentalRecord) {
    const money = summary.payment;
    const voided = !rentalRecord && events.some(event => event.details?.localState === 'payment_voided');
    const refunded = !rentalRecord && events.some(event => event.details?.localState === 'payment_refunded');
    return summary.noPayment ? ['No payment created'] : summary.idle ? ['No customer payment yet'] :
        voided ? ['Authorization canceled · no charge'] : refunded ? ['Payment refunded'] : [
        `Charged ${formatActivityMoney(money.chargedCents, money.currency)}`,
        money.heldCents > 0 && `Hold ${formatActivityMoney(money.heldCents, money.currency)}`,
        money.releasedCents > 0 && `Hold released ${formatActivityMoney(money.releasedCents, money.currency)}`,
        money.refundedCents > 0 && `Refunded ${formatActivityMoney(money.refundedCents, money.currency)}`,
        money.pending && 'Payment settlement pending',
    ].filter(Boolean);
}

function InteractionCard({ events, cardEvent, rentalRecord, kiosk, onNavigateToDashboard }) {
    const displayEvent = cardEvent || events[0];
    const summary = summarizeRental(events, rentalRecord, kiosk);
    const style = summary.tone === 'error' ? SEVERITY_STYLES.error : summary.tone === 'neutral' ? SEVERITY_STYLES.info : summary.purchased ? PURCHASED_RENTAL_STYLE : RENTAL_INTERACTION_STYLE;
    const identifiers = [...new Set(events.flatMap(rentalIdentities))];
    const money = summary.payment;
    const paymentLabels = rentalPaymentLabels(summary, events, rentalRecord);
    return (
        <details className={`group rounded-lg border ${style}`} data-rental-entry={summary.idle ? undefined : summary.reference || displayEvent.id}
            data-reader-session={summary.idle ? summary.reference : undefined}
            data-payment-currency={money.currency} data-payment-settlement={rentalRecord?.paymentSettlement?.status || 'unavailable'}
>
            <summary className="cursor-pointer list-none p-3 marker:hidden sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                        <button type="button" className="text-xs font-bold uppercase tracking-wide hover:underline"
                            onClick={event => { event.preventDefault(); onNavigateToDashboard(displayEvent.stationId); }}
                            aria-label={`Show ${displayEvent.stationId || 'unknown kiosk'} on dashboard`}>{displayEvent.stationId || 'Unknown kiosk'}</button>
                        <p className="mt-1 text-sm font-semibold leading-5">{summary.idle ? 'Reader standby — next customer' : <>{summary.physical.confirmed ? 'Rental' : 'Checkout attempt'} · <span className="font-mono">Reference {summary.reference}</span></>}</p>
                    </div>
                    <span className="rounded-full bg-white/70 px-2 py-1 text-xs font-bold" data-rental-status>{summary.label}</span>
                </div>
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold" data-rental-payments>
                    {paymentLabels.map(label => <span key={label}>{label}</span>)}
                </p>
                <p className="mt-2 text-xs" data-dispense-status>
                    {summary.physical.confirmed ? '✓ Dispense confirmed' : summary.idle ? 'Ready for the next customer' : 'Dispense not confirmed'}
                    {!summary.idle && summary.slot && ` · Slot ${summary.slot}`}{!summary.idle && summary.chargerId && ` · Power bank ${summary.chargerId}`}
                </p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] opacity-75">
                    <span>{eventTimeLabel(displayEvent)}</span>
                    {summary.rentedAt && <span>Dispensed {activityTimeLabel(summary.rentedAt)}</span>}
                    {summary.returnedAt && <span>Returned {activityTimeLabel(summary.returnedAt)}</span>}
                    {summary.purchased && rentalRecord?.overdueTime && <span>Overdue {activityTimeLabel(rentalRecord.overdueTime)}</span>}
                    {summary.rentedAt && summary.returnedAt && <span>Rental duration {formatDuration(timeValue(summary.returnedAt) - timeValue(summary.rentedAt))}</span>}
                    <span className="font-semibold group-open:hidden">View {events.length} reported states</span>
                </div>
                {summary.failure && (summary.tone === 'error' || summary.idle) && <p className="mt-2 text-xs font-semibold">{summary.idle && 'Reader diagnostic · '}{[summary.failure.stage, summary.failure.code, summary.failure.message].filter(Boolean).join(' · ')}</p>}
            </summary>
            <div className="border-t border-current/10 px-3 py-3 sm:px-4">
                <p className="mb-3 text-xs font-bold">All {events.length} reported states</p>
                <ol className="border-l border-current/20 pl-4">
                    {events.map(event => <li key={event.id} className="relative pb-3 last:pb-0">
                        <span className="absolute -left-[1.18rem] top-1.5 h-2 w-2 rounded-full bg-current" />
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                            <p className="text-sm font-semibold">{rentalEventLabel(event, rentalRecord)}</p>
                            <time className="text-[11px] opacity-70">{eventTimeLabel(event)}</time>
                        </div>
                        {eventDetailLabels(event).length > 0 && <p className="mt-0.5 text-[11px] opacity-75">{eventDetailLabels(event).join(' · ')}</p>}
                        <ActivityDiagnosticDetails event={event} />
                    </li>)}
                </ol>
                <details className="mt-3 text-xs"><summary className="cursor-pointer font-semibold">{summary.idle ? 'Reader session identifiers' : 'Transaction identifiers'}</summary>
                    {identifiers.map(id => <p key={id} className="mt-1 break-all font-mono">{id}</p>)}
                </details>
            </div>
        </details>
    );
}

function ActivityTimeNavigator({ items, stationsById, onJump, rangeStartMs, rangeEndMs }) {
    const [hoverMarker, setHoverMarker] = useState(null);
    const rangeDurationMs = Math.max(1, rangeEndMs - rangeStartMs);
    const ticks = useMemo(() => items.map((item) => ({
        key: item.key,
        label: navigatorTimeLabel(item.occurredAt),
        occurredAt: item.occurredAt,
        position: Math.min(100, Math.max(0, ((rangeEndMs - item.occurredAt) / rangeDurationMs) * 100)),
        tone: (item.type === 'interaction' ? item.events : [item.event]).some(isGenuineErrorEvent)
            ? 'error'
            : (item.type !== 'interaction' || !summarizeRental(item.events, item.rentalRecord, stationsById?.get(item.cardEvent?.stationId)).idle) &&
                (item.type === 'interaction' ? item.events : [item.event]).some(isRentalActivityEvent)
                ? 'rental'
                : 'default',
    })), [items, stationsById, rangeDurationMs, rangeEndMs]);
    if (ticks.length < 2) return null;

    const markerFromPointer = (event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const position = Math.min(100, Math.max(0, ((event.clientY - bounds.top) / bounds.height) * 100));
        const timestamp = rangeEndMs - (rangeDurationMs * position / 100);
        return {
            position,
            timestamp,
            label: `${navigatorTimeLabel(timestamp)} · ${relativeTimeLabel(timestamp, rangeEndMs)}`,
        };
    };

    const jumpToPointerTime = (event) => {
        const marker = markerFromPointer(event);
        const nearestIndex = ticks.reduce((nearest, tick, index) => (
            Math.abs(tick.occurredAt - marker.timestamp) < Math.abs(ticks[nearest].occurredAt - marker.timestamp)
                ? index
                : nearest
        ), 0);
        onJump(nearestIndex);
    };

    return (
        <aside className="sticky top-24 h-[calc(100vh-7rem)] w-11 shrink-0 overflow-visible sm:w-14" aria-label="Activity time navigator">
            <div
                className="absolute inset-x-0 inset-y-4 overflow-visible"
                onPointerMove={(event) => setHoverMarker(markerFromPointer(event))}
                onPointerLeave={() => setHoverMarker(null)}
            >
                <div className="absolute inset-y-0 right-2.5 w-px rounded-full bg-slate-300 sm:right-3.5" />
                <button
                    type="button"
                    className="absolute inset-y-0 right-0 z-0 w-8 cursor-ns-resize bg-transparent focus:outline-none focus:ring-2 focus:ring-[#B784A7]/40 sm:w-10"
                    onClick={jumpToPointerTime}
                    aria-label="Jump to the nearest activity at this time"
                />
                {ticks.map((tick, index) => {
                    if (tick.tone === 'default') return null;
                    const isError = tick.tone === 'error';
                    return (
                        <button
                            key={tick.key}
                            type="button"
                            onClick={() => onJump(index)}
                            className="group absolute right-0 z-10 flex h-5 w-8 -translate-y-1/2 items-center justify-end focus:outline-none sm:w-10"
                            style={{ top: `${tick.position}%` }}
                            aria-label={`Jump to ${tick.label}${tick.tone === 'error' ? ', error' : tick.tone === 'rental' ? ', rental activity' : ''}`}
                            title={`${tick.label} · ${relativeTimeLabel(tick.occurredAt, rangeEndMs)}`}
                        >
                            <span className={`rounded-full transition-all group-hover:w-8 sm:group-hover:w-9 ${isError ? 'h-1 w-7 bg-red-500 sm:w-8' : 'h-0.5 w-5 bg-emerald-500 sm:w-6'}`} />
                        </button>
                    );
                })}
                {hoverMarker && (
                    <div
                        className="pointer-events-none absolute right-8 hidden -translate-y-1/2 whitespace-nowrap rounded-md bg-[#B784A7] px-2 py-1 text-[10px] font-semibold text-white shadow-sm sm:block"
                        style={{ top: `${hoverMarker.position}%` }}
                    >
                        {hoverMarker.label}
                    </div>
                )}
            </div>
        </aside>
    );
}

function IncidentCard({ incident, onSelectStation, onNavigateToDashboard }) {
    const style = SEVERITY_STYLES[incident.severity] || SEVERITY_STYLES.warning;

    return (
        <article className={`relative min-w-0 rounded-md border p-2 text-left transition-shadow hover:shadow-sm ${style}`}>
            <button
                type="button"
                className="absolute inset-0 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                onClick={() => onSelectStation(incident.stationId)}
                aria-label={`View activity for ${incident.stationId || 'unknown kiosk'}: ${incident.summary || incident.type}`}
            />
            <div className="pointer-events-none relative z-10 flex min-w-0 items-center justify-between gap-1.5">
                <button
                    type="button"
                    className="pointer-events-auto truncate text-[11px] font-bold uppercase tracking-wide hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500"
                    onClick={() => onNavigateToDashboard(incident.stationId)}
                    aria-label={`Show ${incident.stationId || 'unknown kiosk'} on dashboard`}
                >
                    {incident.stationId || 'Unknown'}
                </button>
                <span className="shrink-0 rounded-full bg-white/70 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase">Open</span>
            </div>
            <p className="pointer-events-none relative z-10 mt-1 truncate text-xs font-semibold" title={incident.summary || incident.type}>{incident.summary || incident.type}</p>
            <div className="pointer-events-none relative z-10 mt-1 flex items-center justify-between gap-1 text-[9px] opacity-70">
                <span className="truncate">{eventTimeLabel(incident)}</span>
                {incident.durationMs > 0 && <span className="shrink-0">{formatDuration(incident.durationMs)}</span>}
            </div>
        </article>
    );
}

export default function ActivityPage({
    onLogout,
    onNavigateToDashboard,
    onNavigateToAdmin,
    allStationsData = [],
    initialStationId = '',
    onStationChange,
}) {
    const [selectedStation, setSelectedStation] = useState(initialStationId);
    const [stationInput, setStationInput] = useState(initialStationId);
    const [filter, setFilter] = useState('all');
    const [dateRange, setDateRange] = useState('today');
    const [incidents, setIncidents] = useState([]);
    const [events, setEvents] = useState([]);
    const [relatedTimelineEvents, setRelatedTimelineEvents] = useState([]);
    const [rentalRecords, setRentalRecords] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [referenceTime, setReferenceTime] = useState(() => new Date().toISOString());
    const loadRequestRef = useRef(0);
    const recentActivityRef = useRef([]);
    const [seenActivity, setSeenActivity] = useState(() => {
        try {
            return JSON.parse(localStorage.getItem(SEEN_STORAGE_KEY) || '{}');
        } catch {
            return {};
        }
    });

    const allowedStationKey = allStationsData
        .filter((station) => isKioskActive(station, referenceTime))
        .map((station) => String(station.stationid || '').trim())
        .filter(Boolean)
        .sort()
        .join('\u0000');
    const allowedStationIds = useMemo(() => new Set(
        allowedStationKey ? allowedStationKey.split('\u0000') : []
    ), [allowedStationKey]);
    const stationOptions = useMemo(() => [...allowedStationIds].sort(), [allowedStationIds]);
    const stationsById = useMemo(() => new Map(
        allStationsData
            .filter((station) => isKioskActive(station, referenceTime))
            .map((station) => [String(station.stationid || '').trim(), station])
    ), [allStationsData, referenceTime]);
    const selectedStationSurface = useMemo(() => {
        const selectedKiosk = allStationsData.find((station) => (
            String(station.stationid || '').trim() === selectedStation
        ));
        return kioskInteractionSurface(selectedKiosk);
    }, [allStationsData, selectedStation]);
    const historyStartMs = useMemo(() => {
        const days = DATE_RANGES.find(([value]) => value === dateRange)?.[2] || 1;
        const start = new Date(referenceTime);
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - (days - 1));
        return start.getTime();
    }, [dateRange, referenceTime]);

    const selectStation = useCallback((stationId = '') => {
        const normalized = String(stationId || '').trim().toUpperCase();
        setSelectedStation(normalized);
        setStationInput(normalized);
        onStationChange(normalized);
    }, [onStationChange]);

    useEffect(() => {
        setSelectedStation(initialStationId);
        setStationInput(initialStationId);
    }, [initialStationId]);

    useEffect(() => {
        if (allStationsData.length > 0 && selectedStation && !allowedStationIds.has(selectedStation)) {
            selectStation('');
        }
    }, [allStationsData.length, allowedStationIds, selectStation, selectedStation]);

    useEffect(() => {
        const timer = window.setInterval(() => setReferenceTime(new Date().toISOString()), 30_000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        const incidentsQuery = query(
            collection(db, 'kioskIncidents'),
            where('state', '==', 'open'),
        );
        return onSnapshot(incidentsQuery, (snapshot) => {
            setIncidents(snapshot.docs
                .map((document) => ({ id: document.id, ...document.data() }))
                .filter((incident) => allowedStationIds.has(incident.stationId)));
        }, (snapshotError) => {
            console.error('Unable to load open kiosk incidents', snapshotError);
            setError('Open incidents are temporarily unavailable.');
        });
    }, [allowedStationIds]);

    const loadEvents = useCallback(async () => {
        const requestId = loadRequestRef.current + 1;
        loadRequestRef.current = requestId;
        if (!selectedStation) {
            setEvents([]);
            setRelatedTimelineEvents([]);
            setRentalRecords({});
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const eventDocuments = [];
            let nextCursor = null;
            let batchSize = 0;
            do {
                const constraints = [
                    where('stationId', '==', selectedStation),
                    where('occurredAt', '>=', new Date(historyStartMs)),
                    orderBy('occurredAt', 'desc'),
                ];
                if (nextCursor) constraints.push(startAfter(nextCursor));
                constraints.push(limit(HISTORY_BATCH_SIZE));
                const snapshot = await getDocs(query(collection(db, 'kioskEvents'), ...constraints));
                if (loadRequestRef.current !== requestId) return;
                eventDocuments.push(...snapshot.docs);
                batchSize = snapshot.size;
                nextCursor = snapshot.docs.at(-1) || null;
            } while (batchSize === HISTORY_BATCH_SIZE && nextCursor);

            const nextEvents = eventDocuments
                .map((document) => ({ id: document.id, ...document.data() }))
                .filter((event) => allowedStationIds.has(event.stationId))
                .map((event) => normalizeActivityEvent(event, selectedStationSurface));
            const returnTransactionIds = [...new Set(nextEvents
                .filter((event) => event.type === 'charger_returned')
                .map((event) => event.transactionId)
                .filter(Boolean))];

            let nextRelatedEvents = [];
            if (returnTransactionIds.length > 0) {
                try {
                    const relatedSnapshots = await Promise.all(chunkValues(returnTransactionIds).map((transactionIds) => getDocs(query(
                        collection(db, 'kioskEvents'),
                        where('transactionId', 'in', transactionIds),
                    ))));
                    if (loadRequestRef.current !== requestId) return;
                    nextRelatedEvents = relatedSnapshots.flatMap((snapshot) => snapshot.docs)
                        .map((document) => ({ id: document.id, ...document.data() }))
                        .filter((event) => event.stationId === selectedStation)
                        .map((event) => normalizeActivityEvent(event, selectedStationSurface));
                } catch (timelineError) {
                    console.warn('Unable to enrich returned rental timelines', timelineError);
                }
            }
            if (loadRequestRef.current !== requestId) return;
            setEvents(uniqueTimelineEvents([...nextEvents, ...recentActivityRef.current.filter(event => event.stationId === selectedStation)]));
            setRelatedTimelineEvents(previous => uniqueTimelineEvents([...previous.filter(event => event.stationId === selectedStation), ...nextRelatedEvents]));
        } catch (loadError) {
            if (loadRequestRef.current !== requestId) return;
            console.error('Unable to load kiosk activity history', loadError);
            setError('Activity history is temporarily unavailable.');
        } finally {
            if (loadRequestRef.current === requestId) setLoading(false);
        }
    }, [allowedStationIds, historyStartMs, selectedStation, selectedStationSurface]);

    useEffect(() => {
        setEvents([]);
        setRelatedTimelineEvents([]);
        setRentalRecords({});
        loadEvents();
    }, [loadEvents]);

    useEffect(() => {
        recentActivityRef.current = [];
        if (!selectedStation || !allowedStationIds.has(selectedStation)) return undefined;
        const liveQuery = query(collection(db, 'kioskEvents'), where('stationId', '==', selectedStation),
            where('occurredAt', '>=', new Date(historyStartMs)), orderBy('occurredAt', 'desc'), limit(HISTORY_BATCH_SIZE));
        return onSnapshot(liveQuery, snapshot => {
            const incoming = snapshot.docs.map(document => normalizeActivityEvent({id: document.id, ...document.data()}, selectedStationSurface));
            recentActivityRef.current = incoming;
            setEvents(previous => uniqueTimelineEvents([...previous.filter(event => event.stationId === selectedStation && timeValue(eventTime(event)) >= historyStartMs), ...incoming]));
        }, () => setError('Live activity updates are temporarily unavailable. Saved history is still shown.'));
    }, [allowedStationIds, historyStartMs, selectedStation, selectedStationSurface]);

    const rentalIdentityKey = useMemo(() => [...new Set([...events, ...relatedTimelineEvents].flatMap(rentalIdentities))].sort().join('\u0000'), [events, relatedTimelineEvents]);
    useEffect(() => {
        if (!selectedStation || !rentalIdentityKey) return undefined;
        const identities = rentalIdentityKey.split('\u0000');
        const buckets = new Map();
        const listeners = [];
        // Existing document IDs serve V1 and Stripe rentals. UUID queries also
        // observe a local rental that is created after its first native states.
        for (const field of [documentId(), 'localTransactionId']) {
            const values = field === 'localTransactionId' ? identities.filter(id => /^[a-f0-9-]{36}$/i.test(id)) : identities;
            for (const ids of chunkValues(values)) {
                const key = `${String(field)}:${ids.join(',')}`;
                listeners.push(onSnapshot(query(collection(db, 'rentals'), where(field, 'in', ids)), snapshot => {
                    buckets.set(key, snapshot.docs.map(document => ({id: document.id, ...document.data()})));
                    const records = [...buckets.values()].flat().filter(record =>
                        record.rentalStationid === selectedStation || record.returnStationid === selectedStation);
                    setRentalRecords(Object.fromEntries(records.map(record => [record.id, record])));
                }, () => setError('Rental payment updates are temporarily unavailable. Amounts may be pending.')));
            }
        }
        return () => listeners.forEach(unsubscribe => unsubscribe());
    }, [rentalIdentityKey, selectedStation, historyStartMs]);

    const linkedHistoryKey = useMemo(() => [...new Set(Object.values(rentalRecords).flatMap(record =>
        [record.id, record.localTransactionId].filter(Boolean)))].sort().join('\u0000'), [rentalRecords]);
    useEffect(() => {
        if (!selectedStation || !linkedHistoryKey) return undefined;
        let active = true;
        Promise.all(chunkValues(linkedHistoryKey.split('\u0000')).map(ids => getDocs(query(
            collection(db, 'kioskEvents'), where('transactionId', 'in', ids),
        )))).then(snapshots => {
            if (!active) return;
            const incoming = snapshots.flatMap(snapshot => snapshot.docs)
                .map(document => ({id: document.id, ...document.data()}))
                .filter(event => event.stationId === selectedStation)
                .map(event => normalizeActivityEvent(event, selectedStationSurface));
            setRelatedTimelineEvents(previous => uniqueTimelineEvents([...previous, ...incoming]));
        }).catch(() => { /* Keep the already loaded audit trail if enrichment is unavailable. */ });
        return () => { active = false; };
    }, [linkedHistoryKey, selectedStation, selectedStationSurface]);

    const operationalIncidents = useMemo(() => {
        const byStation = new Map();
        incidents.forEach((incident) => {
            const stationIncidents = byStation.get(incident.stationId) || [];
            stationIncidents.push(incident);
            byStation.set(incident.stationId, stationIncidents);
        });

        return [...byStation.entries()].flatMap(([stationId, stationIncidents]) => {
            const kiosk = stationsById.get(stationId);
            const hasV2ModuleDisconnect = stationIncidents.some((incident) => (
                incident.kioskGeneration === 'v2' && incident.type === 'module_disconnected'
            ));
            if (hasV2ModuleDisconnect) {
                return stationIncidents.filter((incident) => ![
                    TELEMETRY_OVERDUE_TYPE,
                    MQTT_DISCONNECTED_TYPE,
                    'module_telemetry_overdue',
                ].includes(incident.type));
            }
            const telemetryIncident = stationIncidents.find((incident) => incident.type === TELEMETRY_OVERDUE_TYPE);
            if (!kiosk || !telemetryIncident || isKioskOnline(kiosk, referenceTime)) return stationIncidents;

            const offlineAt = kiosk.lastUpdated || telemetryIncident.openedAt;
            const offlineDate = offlineAt?.toDate?.() || new Date(offlineAt);
            const offlineDurationMs = Number.isFinite(offlineDate.getTime())
                ? Math.max(0, new Date(referenceTime).getTime() - offlineDate.getTime())
                : telemetryIncident.durationMs;
            const otherIncidents = stationIncidents.filter((incident) => (
                incident.type !== TELEMETRY_OVERDUE_TYPE && incident.type !== MQTT_DISCONNECTED_TYPE
            ));

            return [{
                ...telemetryIncident,
                type: 'kiosk_offline',
                category: 'connectivity',
                summary: 'Kiosk offline',
                openedAt: offlineAt,
                durationMs: offlineDurationMs,
            }, ...otherIncidents];
        });
    }, [incidents, referenceTime, stationsById]);

    const visibleIncidents = useMemo(() => operationalIncidents
        .filter((incident) => !selectedStation || incident.stationId === selectedStation)
        .sort((left, right) => Number(eventTime(right)) - Number(eventTime(left))), [operationalIncidents, selectedStation]);
    const surfaceEvents = useMemo(() => events.filter((event) => (
        matchesInteractionSurface(event, selectedStationSurface)
    )), [events, selectedStationSurface]);
    const visibleEvents = useMemo(() => collapseRelatedModuleStates(collapseRepeatedStates([...surfaceEvents].sort((left, right) => (
        timeValue(eventTime(right)) - timeValue(eventTime(left)) ||
        interactionSequence(left) - interactionSequence(right)
    ))))
        .filter((event) => matchesFilter(event, filter)), [filter, surfaceEvents]);
    const visibleActivityItems = useMemo(() => groupInteractionEvents(
        visibleEvents,
        relatedTimelineEvents,
        rentalRecords,
    ), [relatedTimelineEvents, rentalRecords, visibleEvents]);
    const latestRental = useMemo(() => selectedStation ? latestConfirmedRental(groupRentalActivity(
        surfaceEvents.filter(event => event.stationId === selectedStation), relatedTimelineEvents, rentalRecords,
    )) : null, [selectedStation, surfaceEvents, relatedTimelineEvents, rentalRecords]);
    const activityListRef = useRef(null);
    const [activityListOffset, setActivityListOffset] = useState(0);
    const getActivityKey = useCallback((index) => {
        const item = visibleActivityItems[index];
        return item?.type === 'interaction' ? `interaction:${item.key}` : item?.key || index;
    }, [visibleActivityItems]);
    const activityVirtualizer = useWindowVirtualizer({
        count: visibleActivityItems.length,
        estimateSize: () => 112,
        getItemKey: getActivityKey,
        overscan: 6,
        scrollMargin: activityListOffset,
    });

    useLayoutEffect(() => {
        const activityList = activityListRef.current;
        if (!activityList) return undefined;
        const updateOffset = () => {
            const nextOffset = activityList.getBoundingClientRect().top + window.scrollY;
            setActivityListOffset((previous) => previous === nextOffset ? previous : nextOffset);
        };
        updateOffset();
        window.addEventListener('resize', updateOffset, { passive: true });
        return () => window.removeEventListener('resize', updateOffset);
    }, [visibleActivityItems.length]);

    const virtualActivityItems = activityVirtualizer.getVirtualItems();
    const jumpToActivity = useCallback((index) => {
        activityVirtualizer.scrollToIndex(index, { align: 'center', behavior: 'smooth' });
    }, [activityVirtualizer]);
    const seenScope = selectedStation || 'all-kiosks';
    const newestActivityByFilter = useMemo(() => Object.fromEntries(FILTERS.map(([filterValue]) => {
        const newest = [...visibleIncidents, ...surfaceEvents]
            .filter((event) => matchesFilter(event, filterValue))
            .reduce((latest, event) => Math.max(latest, timeValue(unseenTime(event))), 0);
        return [filterValue, newest];
    })), [surfaceEvents, visibleIncidents]);
    const unseenFilters = useMemo(() => new Set(FILTERS
        .filter(([filterValue]) => newestActivityByFilter[filterValue] > Number(seenActivity?.[seenScope]?.[filterValue] || 0))
        .map(([filterValue]) => filterValue)), [newestActivityByFilter, seenActivity, seenScope]);

    const chooseFilter = useCallback((nextFilter) => {
        setFilter(nextFilter);
        setSeenActivity((previous) => {
            const next = {
                ...previous,
                [seenScope]: {
                    ...(previous[seenScope] || {}),
                    [nextFilter]: newestActivityByFilter[nextFilter] || Date.now(),
                },
            };
            try {
                localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(next));
            } catch {
                // Seen indicators are a browser convenience; the activity page still works without storage.
            }
            return next;
        });
    }, [newestActivityByFilter, seenScope]);

    const handleStationSubmit = (event) => {
        event.preventDefault();
        selectStation(stationInput);
    };

    return (
        <div className="min-h-screen bg-slate-100 text-slate-900">
            <header className="sticky top-0 z-20 border-b bg-white/95 shadow-sm backdrop-blur">
                <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-3 py-3 sm:px-6">
                    <div className="min-w-0">
                        <h1 className="truncate text-lg font-bold sm:text-xl">Kiosk activity</h1>
                        <p className="hidden text-xs text-slate-500 sm:block">Operational incidents and kiosk interactions</p>
                    </div>
                    <DashboardPageActions
                        onNavigateToDashboard={onNavigateToDashboard}
                        onNavigateToAdmin={onNavigateToAdmin}
                        onLogout={onLogout}
                    />
                </div>
            </header>

            <main className="mx-auto max-w-6xl space-y-5 px-3 py-5 sm:px-6">
                <section className="rounded-xl bg-white p-3 shadow-sm sm:p-4">
                    <form onSubmit={handleStationSubmit} className="flex flex-col gap-2 sm:flex-row">
                        <label className="sr-only" htmlFor="activity-station">Kiosk ID</label>
                        <input
                            id="activity-station"
                            list="activity-stations"
                            value={stationInput}
                            onChange={(event) => setStationInput(event.target.value)}
                            placeholder="Search kiosk ID"
                            className="min-h-11 flex-1 rounded-md border border-slate-300 px-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                        />
                        <datalist id="activity-stations">
                            {stationOptions.map((stationId) => <option key={stationId} value={stationId} />)}
                        </datalist>
                        <div className="flex gap-2">
                            <button type="submit" className="min-h-11 flex-1 rounded-md bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 sm:flex-none">View kiosk</button>
                            {selectedStation && (
                                <button type="button" onClick={() => selectStation('')} className="min-h-11 flex-1 rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:flex-none">All kiosks</button>
                            )}
                        </div>
                    </form>
                </section>

                {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

                {latestRental && <section className={`rounded-lg border p-4 ${RENTAL_INTERACTION_STYLE}`} aria-label="Latest confirmed rental">
                    <p className="text-xs font-bold uppercase">Latest confirmed rental</p>
                    <p className="mt-2 text-sm font-semibold">Receipt / bank reference</p>
                    <p className="mt-1 font-mono text-xl font-bold" data-customer-reference>{latestRental.summary.reference}</p>
                    <p className="mt-1 text-sm font-semibold">{latestRental.summary.label}</p>
                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold">
                        {rentalPaymentLabels(latestRental.summary, latestRental.events, latestRental.rentalRecord).map(label => <span key={label}>{label}</span>)}
                    </p>
                    <p className="mt-2 text-xs">✓ Dispense confirmed{latestRental.summary.slot && ` · Slot ${latestRental.summary.slot}`}{latestRental.summary.chargerId && ` · Power bank ${latestRental.summary.chargerId}`}</p>
                    {latestRental.summary.rentedAt && <p className="mt-1 text-xs">Dispensed {activityTimeLabel(latestRental.summary.rentedAt)}</p>}
                </section>}

                {selectedStation && stationsById.get(selectedStation)?.localCheckout && (() => {
                    const kiosk = stationsById.get(selectedStation), current = kiosk.localCheckout, standby = isReaderStandby(kiosk);
                    return <section className="rounded-lg border bg-white p-4" aria-label="Current kiosk checkout state">
                        <p className="text-xs font-bold uppercase text-slate-500">{standby ? 'Reader status' : 'Current checkout state'}</p>
                        <p className="mt-1 font-semibold">{standby ? 'Ready — waiting for the next customer' : current.summary || current.currentValue}</p>
                        {standby && <p className="mt-1 text-sm text-slate-600">No customer payment yet. Rental references appear with the confirmed rentals.</p>}
                        <p className="mt-1 text-xs text-slate-600">Entered {activityTimeLabel(current.enteredAt)} · {timeValue(current.enteredAt) ? formatDuration(Math.max(0, timeValue(referenceTime) - timeValue(current.enteredAt))) : 'Unknown duration'} in state</p>
                        {current.transactionId && (standby ? <details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold">Reader session diagnostics</summary><p className="mt-1 break-all font-mono">{current.transactionId}</p></details> :
                            <p className="mt-1 font-mono text-xs">Reference {String(current.details?.customerReference || current.transactionId).slice(-10).toUpperCase()}</p>)}
                        {current.details?.failureReason && <p className="mt-1 text-xs text-red-700">{current.details.failureReason}</p>}
                    </section>;
                })()}

                <section>
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="flex items-center gap-2 text-base font-bold">
                            <ExclamationTriangleIcon className="h-5 w-5 text-red-600" />
                            Open incidents
                        </h2>
                        <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-700">{visibleIncidents.length}</span>
                    </div>
                    {visibleIncidents.length > 0 ? (
                        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                            {visibleIncidents.map((incident) => <IncidentCard key={incident.id} incident={incident} onSelectStation={selectStation} onNavigateToDashboard={onNavigateToDashboard} />)}
                        </div>
                    ) : (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">No open incidents in this view.</div>
                    )}
                </section>

                {selectedStation && <section>
                    <div className="mb-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="text-base font-bold">Activity history{selectedStation ? ` · ${selectedStation}` : ''}</h2>
                            <div className="flex rounded-lg bg-white p-1 shadow-sm" aria-label="Activity date range">
                                {DATE_RANGES.map(([value, label]) => (
                                    <button key={value} type="button" onClick={() => setDateRange(value)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${dateRange === value ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="flex gap-1 overflow-x-auto pb-1 sm:justify-end">
                            {FILTERS.map(([value, label]) => (
                                <button key={value} type="button" onClick={() => chooseFilter(value)} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${filter === value ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-200'}`}>
                                    {label}
                                    {unseenFilters.has(value) && filter !== value && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-label="Unseen activity" />}
                                </button>
                            ))}
                        </div>
                        <div className="flex justify-end gap-3 text-[10px] font-semibold text-slate-500" aria-label="Activity navigator legend">
                            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded-full bg-emerald-500" />Rental activity</span>
                            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded-full bg-red-500" />Error</span>
                        </div>
                    </div>
                    {loading ? (
                        <p className="rounded-lg bg-white p-6 text-center text-sm text-slate-500">Loading the complete activity range…</p>
                    ) : visibleActivityItems.length > 0 ? (
                        <div className="flex items-start gap-1 sm:gap-3">
                            <div
                                ref={activityListRef}
                                className="relative min-w-0 flex-1"
                                style={{ height: `${activityVirtualizer.getTotalSize()}px` }}
                            >
                                {virtualActivityItems.map((virtualItem) => {
                                    const item = visibleActivityItems[virtualItem.index];
                                    return (
                                    <div
                                        data-index={virtualItem.index}
                                        ref={activityVirtualizer.measureElement}
                                        key={virtualItem.key}
                                        className="absolute left-0 top-0 w-full pb-3"
                                        style={{ transform: `translateY(${virtualItem.start - activityListOffset}px)` }}
                                    >
                                        {item.type === 'interaction'
                                            ? <InteractionCard key={`interaction:${item.key}`} events={item.events} cardEvent={item.cardEvent} cardKind={item.cardKind} rentalRecord={item.rentalRecord} kiosk={stationsById.get(selectedStation)} onNavigateToDashboard={onNavigateToDashboard} />
                                            : <ActivityRow key={item.key} event={item.event} onNavigateToDashboard={onNavigateToDashboard} />}
                                    </div>
                                    );
                                })}
                            </div>
                            <ActivityTimeNavigator
                                items={visibleActivityItems}
                                stationsById={stationsById}
                                onJump={jumpToActivity}
                                rangeStartMs={historyStartMs}
                                rangeEndMs={timeValue(referenceTime)}
                            />
                        </div>
                    ) : (
                        <p className="rounded-lg bg-white p-6 text-center text-sm text-slate-500">No matching activity recorded.</p>
                    )}
                </section>}
            </main>
        </div>
    );
}
