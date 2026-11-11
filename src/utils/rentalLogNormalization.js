import {normalizeText} from './text.js';

export const firstPresent = (...values) => values.find(value => (
    value !== null && value !== undefined && String(value).trim() !== ''
));

export const normalizeRentalStatusKey = value => normalizeText(value).replace(/[-\s]+/g, '_');

export const safeToDate = value => {
    if (value == null || value === '') return null;
    try {
        const seconds = value.seconds ?? value._seconds;
        const date = value instanceof Date ? value : typeof value.toDate === 'function' ? value.toDate()
            : seconds != null ? new Date(Number(seconds) * 1000 + Number(value.nanoseconds ?? value._nanoseconds ?? 0) / 1e6)
                : new Date(value);
        return Number.isFinite(date.getTime()) ? date : null;
    } catch {
        return null;
    }
};

const EVENT_ALIASES = {
    'vend-requested': 'dispense-requested',
    'vend-command-queued': 'dispense-command-queued',
    'vend-succeeded': 'charger-dispensed',
    'vend-success': 'charger-dispensed',
    'rental-dispensed': 'charger-dispensed',
    'charger-returned': 'rental-returned',
    'payment-authorized': 'payment-approved',
};

export const normalizeProcessEvent = entry => {
    const event = normalizeText(firstPresent(entry?.event, entry?.eventtype, entry?.eventType, entry?.type, entry?.title))
        .replace(/[_\s]+/g, '-');
    return EVENT_ALIASES[event] || event;
};

export const hasAttemptSucceeded = attempt => {
    if (!attempt || typeof attempt !== 'object') return false;
    // A recorded hardware failure must not become a success from a generic label.
    if (attempt.exitStatus != null && attempt.exitStatus !== '') return Number(attempt.exitStatus) === 1;
    const status = normalizeText(firstPresent(attempt.status, attempt.state));
    if (/fail|error|timeout|rejected|not_dispensed/.test(status)) return false;
    return ['succeeded', 'success', 'dispensed', 'vended'].includes(status) ||
        normalizeText(attempt.reason) === 'dispensed' || normalizeText(attempt.vendStatus) === 'vended';
};

export const getVendAttemptStatus = attempt => {
    if (hasAttemptSucceeded(attempt)) return 'success';
    const state = normalizeRentalStatusKey(firstPresent(attempt?.status, attempt?.state, attempt?.vendStatus));
    if (['pending', 'requested', 'sent', 'queued', 'started', 'retrying', 'verification_pending', 'awaiting_confirmation'].includes(state)) return 'pending';
    const reason = normalizeRentalStatusKey(firstPresent(attempt?.reason, attempt?.failureReason));
    if ((attempt?.exitStatus != null && attempt.exitStatus !== '') ||
        /fail|error|timeout|timed_out|rejected|not_dispensed/.test(`${state} ${reason}`)) return 'error';
    return 'info';
};

export const getAttemptTime = attempt => firstPresent(
    attempt?.respondedAt, attempt?.responseAt, attempt?.confirmedAt, attempt?.completedAt,
    attempt?.occurredAt, attempt?.occurredat, attempt?.timestamp, attempt?.failedAt, attempt?.timedOutAt, attempt?.at,
    getVendAttemptStatus(attempt) === 'pending' ? firstPresent(attempt?.sentAt, attempt?.requestedAt, attempt?.createdAt) : null
);

const objects = value => Array.isArray(value) ? value.filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry)) : [];

const normalizeEntry = entry => ({
    ...entry,
    event: normalizeProcessEvent(entry),
    timestamp: firstPresent(entry.timestamp, entry.occurredat, entry.occurredAt, entry.time, entry.createdAt, entry.at),
    status: firstPresent(entry.status, entry.paymentActionStatus, entry.vendstatus, entry.paymentstatus),
    moduleid: firstPresent(entry.moduleid, entry.moduleId, entry.module, entry.requestedModuleid),
    slotid: firstPresent(entry.requestedSlotid, entry.slotid, entry.slotnumber, entry.slot),
    chargerid: firstPresent(entry.requestedSn, entry.chargerid, entry.chargerId, entry.sn),
});

const sameValue = (left, right) => left == null || right == null || String(left) === String(right);

const recordedAttemptCharger = attempt => firstPresent(attempt.requestedSn, attempt.chargerid, attempt.chargerId, attempt.sn);
const recordedAttemptModule = attempt => firstPresent(attempt.moduleid, attempt.moduleId, attempt.module, attempt.requestedModuleid);
const recordedAttemptSlot = attempt => firstPresent(attempt.requestedSlotid, attempt.slotid, attempt.board == null ? attempt.slot : null);
const recordedAttemptRequest = attempt => firstPresent(attempt.requestId, attempt.requestid, attempt.commandId, attempt.commandid, attempt.attemptId);
const isAuditAttempt = attempt => Boolean(attempt.eventid || attempt.eventId);
const definedFields = entry => Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null && value !== ''));

const sameRecordedDispense = (left, right) => {
    if (!hasAttemptSucceeded(left) || !hasAttemptSucceeded(right)) return false;
    if (!sameValue(recordedAttemptRequest(left), recordedAttemptRequest(right))) return false;
    const charger = recordedAttemptCharger(left);
    if (charger == null || String(charger) !== String(recordedAttemptCharger(right))) return false;
    if (!sameValue(left.stationid, right.stationid) ||
        !sameValue(recordedAttemptModule(left), recordedAttemptModule(right)) ||
        !sameValue(recordedAttemptSlot(left), recordedAttemptSlot(right)) ||
        !sameValue(left.board, right.board) ||
        (left.board != null && right.board != null && !sameValue(left.slot, right.slot))) return false;

    const leftEvent = firstPresent(left.eventid, left.eventId);
    const rightEvent = firstPresent(right.eventid, right.eventId);
    if (leftEvent && rightEvent) return String(leftEvent) === String(rightEvent);
    // An audit projection may receive the next array index as its attempt number.
    // Different physical attempt numbers or command IDs still represent retries.
    if (!isAuditAttempt(left) && !isAuditAttempt(right) && !sameValue(left.attemptNumber, right.attemptNumber)) return false;
    const time = safeToDate(getAttemptTime(left))?.getTime();
    return time != null && time === safeToDate(getAttemptTime(right))?.getTime();
};

const mergeRecordedAttempts = attempts => {
    const merged = [];
    for (const attempt of attempts) {
        const index = merged.findIndex(other => sameRecordedDispense(other, attempt));
        if (index < 0) merged.push(attempt);
        else {
            const previous = merged[index];
            // Keep the physical attempt's number and hardware results, adding
            // the audit identity so its timeline event can inherit those details.
            const [primary, secondary] = isAuditAttempt(previous) && !isAuditAttempt(attempt)
                ? [attempt, previous] : [previous, attempt];
            merged[index] = {...definedFields(secondary), ...definedFields(primary)};
        }
    }
    return merged;
};

export const normalizeRentalLog = (rental = {}) => {
    rental = rental && typeof rental === 'object' ? rental : {};
    const audit = objects(rental.rentalEvents);
    const process = [...objects(rental.processLog), ...audit, ...audit.flatMap(entry => objects(entry.processLog))]
        .map(normalizeEntry).filter(entry => entry.event);
    const processLog = [];
    for (const entry of process) {
        const time = safeToDate(entry.timestamp)?.getTime();
        const duplicate = processLog.findIndex(other => (
            other.event === entry.event && time != null && safeToDate(other.timestamp)?.getTime() === time &&
            ['attemptNumber', 'moduleid', 'slotid', 'chargerid'].every(key => sameValue(other[key], entry[key]))
        ));
        if (duplicate < 0) processLog.push(entry);
        else {
            const previous = processLog[duplicate];
            processLog[duplicate] = {...previous, ...Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null && value !== ''))};
        }
    }
    const vendAttempts = mergeRecordedAttempts(objects(rental.vendAttempts)).map((attempt, index) => {
        const chargerid = firstPresent(attempt.requestedSn, attempt.chargerid, attempt.chargerId, attempt.sn);
        const succeeded = hasAttemptSucceeded(attempt);
        const proof = succeeded ? processLog.find(entry => entry.event === 'charger-dispensed' &&
            chargerid != null && String(entry.chargerid) === String(chargerid)) : null;
        // Local board/slot coordinates differ from dashboard module/global-slot coordinates.
        // Use the matching audit event or final recorded location; never guess offsets.
        const finalCharger = succeeded && chargerid != null && String(chargerid) === String(firstPresent(rental.chargerid, rental.sn));
        return {
            ...attempt,
            attemptNumber: firstPresent(attempt.attemptNumber, index + 1),
            requestedSn: chargerid,
            moduleid: firstPresent(attempt.moduleid, attempt.moduleId, attempt.module, attempt.requestedModuleid, proof?.moduleid, finalCharger ? rental.rentalModuleid : null),
            requestedSlotid: firstPresent(attempt.requestedSlotid, attempt.slotid, attempt.board != null ? proof?.slotid : attempt.slot,
                finalCharger ? rental.rentalSlotid : null),
            respondedAt: firstPresent(getAttemptTime(attempt), proof?.timestamp,
                finalCharger ? firstPresent(rental.rentedAt, rental.vendTime,
                    attempt.board != null && String(rental.vendConfirmationSource || '').startsWith('local_') ? rental.rentalTime : null) : null),
        };
    });
    const enrichedProcessLog = processLog.map(entry => {
        const candidates = vendAttempts.filter(attempt => (
            entry.chargerid != null && String(attempt.requestedSn) === String(entry.chargerid) &&
            sameValue(attempt.moduleid, entry.moduleid) && sameValue(attempt.requestedSlotid, entry.slotid) &&
            sameValue(attempt.attemptNumber, entry.attemptNumber) &&
            (entry.event !== 'charger-dispensed' || hasAttemptSucceeded(attempt))
        ));
        const eventId = firstPresent(entry.eventid, entry.eventId);
        const time = safeToDate(entry.timestamp)?.getTime();
        const match = candidates.find(attempt => eventId && String(firstPresent(attempt.eventid, attempt.eventId)) === String(eventId)) ||
            candidates.find(attempt => time != null && safeToDate(getAttemptTime(attempt))?.getTime() === time) ||
            (candidates.length === 1 ? candidates[0] : null);
        return {
            ...(match ? Object.fromEntries(['attemptNumber', 'exitStatus', 'solenoidStatus', 'board', 'slot', 'moduleid', 'requestedSlotid']
                .filter(key => match[key] != null).map(key => [key, match[key]])) : {}),
            ...entry,
            timestamp: firstPresent(entry.timestamp, entry.event === 'charger-dispensed' ? firstPresent(match?.respondedAt, rental.vendTime, rental.rentedAt)
                : entry.event === 'rental-returned' ? rental.returnTime : null),
            moduleid: firstPresent(entry.moduleid, match?.moduleid),
            slotid: firstPresent(entry.slotid, match?.requestedSlotid),
            stationid: firstPresent(entry.stationid, entry.event === 'rental-returned' ? rental.returnStationid : rental.rentalStationid),
        };
    });
    return {...rental, processLog: enrichedProcessLog, vendAttempts};
};
