import {normalizeText} from './text.js';
import {firstPresent, getAttemptTime, getVendAttemptStatus, hasAttemptSucceeded, normalizeProcessEvent, normalizeRentalLog, normalizeRentalStatusKey, safeToDate} from './rentalLogNormalization.js';
import {formatRentalChargeAmount, isReturnedRentalStatus, isSuccessfulRefundStatus} from './rentals.js';

const resolveDisplayTransactionId = (rental) => (
    String((
        normalizeRentalStatusKey(rental?.status) === 'declined'
            ? firstPresent(
                rental?.rawid,
                rental?.documentId,
                rental?.paymentAttemptId,
                rental?.transactionid,
                rental?.transactionId,
                rental?.paymentSessionId,
                rental?.orderid
            )
            : firstPresent(
                rental?.orderid,
                rental?.rawid,
                rental?.documentId,
                rental?.transactionid,
                rental?.transactionId,
                rental?.paymentSessionId
            )
    ) || '').trim()
);

const resolveCopyTransactionId = (rental) => (
    String((
        normalizeRentalStatusKey(rental?.status) === 'declined'
            ? firstPresent(
                rental?.rawid,
                rental?.documentId,
                rental?.paymentAttemptId,
                rental?.transactionid,
                rental?.transactionId,
                rental?.paymentSessionId,
                rental?.orderid
            )
            : firstPresent(
                rental?.transactionid,
                rental?.transactionId,
                rental?.paymentSessionId,
                rental?.rawid,
                rental?.documentId,
                rental?.paymentIntentId,
                rental?.orderid
            )
    ) || '').trim()
);

const formatTransactionId = (value) => {
    const transactionId = String(value || '').trim();

    if (transactionId.length <= 24) return transactionId;

    return `${transactionId.slice(0, 12)}...${transactionId.slice(-8)}`;
};

const formatLogTime = (timestamp) => {
    const date = safeToDate(timestamp);
    return date ? date.toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
    }) : '';
};

const humanizeCode = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';

    return raw
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/\b\w/g, character => character.toUpperCase());
};

const formatDetailParts = (...parts) => parts
    .filter(part => part !== null && part !== undefined && String(part).trim() !== '')
    .map(part => String(part));

const formatCentsAmount = (cents, symbol = '$') => {
    const value = Number(cents);
    if (!Number.isFinite(value)) return '';
    return `${symbol || '$'}${(value / 100).toFixed(2)}`;
};

const normalizeGatewayKey = (value) => (
    normalizeText(value).replace(/[^a-z0-9]+/g, '')
);

const isApolloGatewayValue = (value) => {
    const gateway = normalizeGatewayKey(value);
    return gateway === 'apollo' ||
        gateway === 'apo' ||
        gateway === 'apriva' ||
        gateway === 'paygasus' ||
        gateway === 'paygasusapollo';
};

const isApolloRental = (rental) => {
    if (!rental) return false;

    if (isApolloGatewayValue(firstPresent(
        rental.gateway,
        rental.hardware?.gateway,
        rental.paymentGateway,
        rental.gatewayoptions
    ))) {
        return true;
    }

    return Boolean(
        rental.apollo === true ||
        rental.isApollo === true ||
        rental.authorizationHostReference ||
        rental.aprivaHostTransactionId ||
        rental.host_transaction_id ||
        rental.cpsCancelStatusCode ||
        rental.cpsCancelLookupStatusCode ||
        rental.cpsCancelState ||
        rental.cpsCommitStatusCode ||
        rental.cpsCommitState
    );
};

const LOG_PHASE = {
    created: 10,
    payment: 20,
    request: 30,
    attempt: 40,
    verification: 45,
    vendOutcome: 50,
    usage: 60,
    settlement: 70,
    audit: 90,
};

const PROCESS_EVENT_PHASES = {
    'payment-approved': LOG_PHASE.payment,
    'payment-declined': LOG_PHASE.payment,
    'reservation-created': LOG_PHASE.payment,
    'dispense-command-queued': LOG_PHASE.request,
    'rental-returned': LOG_PHASE.usage,
    'payment-captured': LOG_PHASE.settlement,
    'payment-released': LOG_PHASE.settlement,
    'payment-refunded': LOG_PHASE.settlement,
    'apollo-authorization-created': LOG_PHASE.payment,
    'apollo-pending-timeout-detected': LOG_PHASE.attempt,
    'apollo-payment-action-queued': LOG_PHASE.settlement,
    'apollo-cancel-verified': LOG_PHASE.settlement,
    'apollo-authorization-cancelled': LOG_PHASE.settlement,
    'apollo-cancel-retry-needed': LOG_PHASE.settlement,
    'apollo-cancel-failed': LOG_PHASE.settlement,
    'apollo-authorization-cancel-retry-failed': LOG_PHASE.settlement,
    'apollo-commit-confirmed': LOG_PHASE.settlement,
    'apollo-commit-failed': LOG_PHASE.settlement,
    'dispense-requested': LOG_PHASE.request,
    'vend-act-timeout-detected': LOG_PHASE.attempt,
    'motor-error-detected': LOG_PHASE.attempt,
    'vend-timeout-confirmed-present': LOG_PHASE.verification,
    'vend-timeout-recovered': LOG_PHASE.vendOutcome,
    'motor-error-recovered': LOG_PHASE.vendOutcome,
    'charger-dispensed': LOG_PHASE.vendOutcome,
    'vend-failed': LOG_PHASE.vendOutcome,
    'physical-return-after-purchase': LOG_PHASE.usage,
    'heartbeat-return-detected-no-act': LOG_PHASE.usage,
    'heartbeat_return_detected_no_act': LOG_PHASE.usage,
};

const HIDDEN_PROCESS_EVENTS = new Set([
    'apollo-pending-lifecycle-migrated',
]);

const SWEEP_HEARTBEAT_RETURN_EVENTS = new Set([
    'heartbeat-return-detected-no-act',
    'heartbeat_return_detected_no_act',
]);

const isSweepHeartbeatReturnEvent = (event) => (
    SWEEP_HEARTBEAT_RETURN_EVENTS.has(event)
);

const INTERMEDIATE_PROCESS_EVENTS = new Set([
    'apollo-pending-timeout-detected',
    'dispense-requested',
    'vend-act-timeout-detected',
    'motor-error-detected',
    'vend-timeout-confirmed-present',
]);

const processLogHasEvent = (processLog, eventNames) => {
    const names = new Set(Array.isArray(eventNames) ? eventNames : [eventNames]);
    return processLog.some(entry => names.has(normalizeProcessEvent(entry)));
};

const normalizeMatchValue = (value) => String(value ?? '').trim();

const valuesMatch = (left, right) => {
    const normalizedLeft = normalizeMatchValue(left);
    const normalizedRight = normalizeMatchValue(right);
    return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
};

const getAttemptModuleId = (attempt) => (
    firstPresent(attempt?.moduleid, attempt?.module, attempt?.requestedModuleid)
);

const getAttemptSlotId = (attempt) => (
    firstPresent(attempt?.requestedSlotid, attempt?.slotid, attempt?.board == null ? attempt?.slot : null)
);

const getProcessAttemptNumber = (entry, attempts = []) => {
    const explicitAttemptNumber = firstPresent(entry?.attemptNumber, entry?.attempt, entry?.try);
    if (explicitAttemptNumber) return explicitAttemptNumber;

    const requestedSn = firstPresent(entry?.requestedSn, entry?.chargerid, entry?.sn);
    const moduleId = firstPresent(entry?.moduleid, entry?.module, entry?.requestedModuleid);
    const slotId = firstPresent(entry?.slotid, entry?.slot, entry?.requestedSlotid);
    if (!requestedSn && !moduleId && slotId == null) return '';
    const matchedIndex = attempts.findIndex(attempt => (
        (
            !requestedSn ||
            valuesMatch(firstPresent(attempt?.requestedSn, attempt?.sn, attempt?.chargerid), requestedSn)
        ) &&
        (
            !moduleId ||
            valuesMatch(getAttemptModuleId(attempt), moduleId)
        ) &&
        (
            slotId == null ||
            valuesMatch(getAttemptSlotId(attempt), slotId)
        )
    ));

    if (matchedIndex < 0) return '';
    return firstPresent(attempts[matchedIndex]?.attemptNumber, matchedIndex + 1);
};

const processEntryMatchesAttempt = (entry, attempt) => {
    if (entry?.attemptNumber != null && attempt?.attemptNumber != null && !valuesMatch(entry.attemptNumber, attempt.attemptNumber)) return false;
    const entrySn = firstPresent(entry?.requestedSn, entry?.chargerid, entry?.sn);
    const entryModuleId = firstPresent(entry?.moduleid, entry?.module, entry?.requestedModuleid);
    const entrySlotId = firstPresent(entry?.slotid, entry?.slot, entry?.requestedSlotid);

    if (!entrySn && !entryModuleId && entrySlotId == null) return false;

    return (
        (
            !entrySn ||
            valuesMatch(firstPresent(attempt?.requestedSn, attempt?.sn, attempt?.chargerid), entrySn)
        ) &&
        (
            !entryModuleId ||
            valuesMatch(getAttemptModuleId(attempt), entryModuleId)
        ) &&
        (
            entrySlotId == null ||
            valuesMatch(getAttemptSlotId(attempt), entrySlotId)
        )
    );
};

const processLogHasAttemptEvent = (processLog, eventNames, attempt, attempts = []) => {
    const names = new Set(Array.isArray(eventNames) ? eventNames : [eventNames]);
    const matchingEntries = processLog.filter(entry => names.has(normalizeProcessEvent(entry)));

    if (matchingEntries.length === 0) return false;
    if (matchingEntries.some(entry => processEntryMatchesAttempt(entry, attempt))) return true;
    return attempts.length === 1 && matchingEntries.length === 1;
};

const shouldHideBackendProcessEntry = (entry) => (
    HIDDEN_PROCESS_EVENTS.has(normalizeProcessEvent(entry))
);

const getProcessEntryPhase = (entry) => (
    PROCESS_EVENT_PHASES[normalizeProcessEvent(entry)] || LOG_PHASE.audit
);

const resolveProcessEventTitle = (entry, t, attempts = []) => {
    const event = normalizeProcessEvent(entry);
    const action = humanizeCode(firstPresent(entry?.action, entry?.paymentAction));
    const attemptNumber = getProcessAttemptNumber(entry, attempts);

    if (event === 'payment-approved') return t('payment_authorized');
    if (event === 'payment-declined') return t('payment_declined');
    if (event === 'reservation-created') return t('charger_reserved');
    if (event === 'dispense-command-queued') return t('dispense_command_queued');
    if (event === 'rental-returned') return t('rental_returned');
    if (event === 'payment-captured') return t('payment_captured');
    if (event === 'payment-released') return t('payment_released');
    if (event === 'payment-refunded') return t('refund_recorded');

    if (event === 'apollo-authorization-created') return 'Apollo authorization created';
    if (event === 'apollo-payment-action-queued') return `Apollo ${action || 'payment'} queued`;
    if (event === 'apollo-payment-route-missing') return `Apollo ${action || 'payment'} route missing`;
    if (event === 'apollo-pending-timeout-detected') return 'Apollo pending rental timed out';
    if (event === 'apollo-cancel-verified' || event === 'apollo-authorization-cancelled') return 'Apollo authorization cancelled';
    if (event === 'apollo-cancel-retry-needed') return 'Apollo cancel retry scheduled';
    if (event === 'apollo-cancel-failed' || event === 'apollo-authorization-cancel-retry-failed') return 'Apollo cancel failed';
    if (event === 'apollo-commit-confirmed') return 'Apollo commit confirmed';
    if (event === 'apollo-commit-failed') return 'Apollo commit failed';
    if (event === 'physical-return-after-purchase') return 'Physical return after purchase';
    if (event === 'dispense-requested') return t('dispense_requested');
    if (event === 'charger-dispensed') {
        return attemptNumber
            ? `${t('attempt')} ${attemptNumber}: ${t('charger_dispensed')}`
            : t('charger_dispensed');
    }
    if (event === 'vend-act-timeout-detected') {
        return attemptNumber
            ? `${t('attempt')} ${attemptNumber}: Vend confirmation timeout`
            : 'Vend confirmation timeout';
    }
    if (event === 'motor-error-detected') {
        return attemptNumber
            ? `${t('attempt')} ${attemptNumber}: Motor error`
            : 'Motor error detected';
    }
    if (event === 'vend-timeout-confirmed-present') return 'Slot verified: charger still present';
    if (event === 'vend-timeout-recovered') return 'Dispense confirmed after timeout';
    if (event === 'motor-error-recovered') return 'Dispense confirmed after motor error';
    if (isSweepHeartbeatReturnEvent(event)) return 'Sweep return detected';
    if (event === 'vend-failed') return t('final_vend_failure');

    return humanizeCode(firstPresent(entry?.title, entry?.event, entry?.type)) || t('process_log');
};

const resolveProcessEventStatus = (entry) => {
    const status = normalizeText(firstPresent(entry?.status, entry?.paymentActionStatus));
    const event = normalizeProcessEvent(entry);

    if (event === 'dispense-requested' || event === 'dispense-command-queued') return 'pending';
    if (event === 'payment-declined') return 'info';
    if (isSweepHeartbeatReturnEvent(event)) return 'sweep';

    if (
        event === 'vend-act-timeout-detected' ||
        event === 'motor-error-detected' ||
        event === 'vend-timeout-confirmed-present' ||
        event === 'apollo-pending-timeout-detected'
    ) {
        return 'warning';
    }

    if (
        event === 'charger-dispensed' ||
        event === 'vend-timeout-recovered' ||
        event === 'motor-error-recovered' ||
        event === 'payment-approved' ||
        event === 'rental-returned' ||
        event === 'payment-captured' ||
        event === 'payment-released' ||
        event === 'payment-refunded'
    ) {
        return 'success';
    }

    if (event === 'vend-failed') return 'error';

    if (
        status.includes('fail') ||
        status.includes('error') ||
        status.includes('missing') ||
        event.includes('fail') ||
        event.includes('error') ||
        event.includes('missing')
    ) {
        return 'error';
    }

    if (['success', 'succeeded', 'approved', 'completed', 'dispensed', 'vended'].includes(status)) return 'success';
    if (['pending', 'requested', 'queued', 'sent', 'processing'].includes(status)) return 'pending';
    if (['warning', 'uncertain', 'verification_pending'].includes(status)) return 'warning';

    if (
        status.includes('retry') ||
        status.includes('pending') ||
        event.includes('retry')
    ) {
        return 'warning';
    }

    if (status.includes('queued') || event.includes('queued') || event.includes('sent')) {
        return 'pending';
    }

    if (
        status.includes('cancelled') ||
        status.includes('committed') ||
        status.includes('confirmed') ||
        event.includes('verified') ||
        event.includes('confirmed') ||
        event.includes('cancelled')
    ) {
        return 'success';
    }

    return 'info';
};

const processEntryCountsAsError = (entry) => {
    const event = normalizeProcessEvent(entry);
    if (INTERMEDIATE_PROCESS_EVENTS.has(event)) return false;
    return resolveProcessEventStatus(entry) === 'error';
};

const buildBackendProcessDetails = (entry, rental, t) => {
    const amountCents = firstPresent(entry?.amountCents, entry?.authorizedAmountCents, entry?.finalAmountCents);
    const event = normalizeProcessEvent(entry);
    const chargerSn = firstPresent(entry?.chargerid, entry?.sn, entry?.requestedSn);
    const hostReference = firstPresent(
        entry?.authorizationHostReference,
        entry?.aprivaHostTransactionId,
        entry?.host_transaction_id
    );

    if (isSweepHeartbeatReturnEvent(event)) {
        return formatDetailParts(
            entry?.stationid ? `${t('station')}: ${entry.stationid}` : '',
            entry?.moduleid ? `M: ${entry.moduleid}` : '',
            entry?.slotid != null ? `S: ${entry.slotid}` : '',
            chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
            entry?.returnType ? humanizeCode(entry.returnType) : '',
            entry?.reason ? `${t('reason')}: ${humanizeCode(entry.reason)}` : '',
            entry?.note || ''
        );
    }

    return formatDetailParts(
        entry?.stationid ? `${t('station')}: ${entry.stationid}` : '',
        entry?.moduleid ? `M: ${entry.moduleid}` : '',
        entry?.slotid != null ? `S: ${entry.slotid}` : '',
        entry?.board != null ? `${t('controller_board')}: ${entry.board}` : '',
        entry?.board != null && entry?.slot != null ? `${t('controller_slot')}: ${entry.slot}` : '',
        chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
        entry?.exitStatus != null ? `${t('exit_status')}: ${entry.exitStatus}` : '',
        entry?.solenoidStatus != null ? `${t('solenoid_status')}: ${entry.solenoidStatus}` : '',
        entry?.action ? `${t('actions')}: ${humanizeCode(entry.action)}` : '',
        entry?.status ? `${t('status')}: ${humanizeCode(entry.status)}` : '',
        entry?.state ? `State: ${entry.state}` : '',
        entry?.result ? `Result: ${entry.result}` : '',
        amountCents != null ? `${t('amount')}: ${formatCentsAmount(amountCents, rental.symbol)}` : '',
        entry?.statusCode != null ? `HTTP: ${entry.statusCode}` : '',
        entry?.lookupStatusCode != null ? `Lookup: ${entry.lookupStatusCode}` : '',
        entry?.terminalsn ? `Terminal: ${entry.terminalsn}` : '',
        entry?.rawid ? `Session: ${formatTransactionId(entry.rawid)}` : '',
        hostReference ? `Host ref: ${hostReference}` : '',
        entry?.note || entry?.reason || ''
    );
};

const isVendActTimeoutAttempt = (attempt) => {
    const status = normalizeText(attempt?.status);
    const reason = normalizeText(firstPresent(
        attempt?.reason,
        attempt?.failureReason,
        attempt?.lastVendFailureReason
    ));

    return status === 'no_act_timeout' || reason === 'vend_act_timeout';
};

const isMotorErrorAttempt = (attempt) => {
    const status = normalizeText(attempt?.status);
    const reason = normalizeText(firstPresent(
        attempt?.reason,
        attempt?.failureReason,
        attempt?.lastVendFailureReason
    ));

    return status === 'motor_error' || reason === 'motor_error';
};

const hasRecoveredVendEvidence = (rental, attempts = []) => {
    const status = normalizeRentalStatusKey(rental?.status);

    return (
        normalizeText(rental?.vendState) === 'dispensed' ||
        Boolean(rental?.rentedAt) ||
        status === 'rented' ||
        status === 'purchased' ||
        isReturnedRentalStatus(rental?.status) ||
        Boolean(rental?.returnTime) ||
        attempts.some(hasAttemptSucceeded) ||
        Number(rental?.exitStatus) === 1
    );
};

const isRecoveredVendActTimeoutAttempt = (attempt, rental, attempts = []) => (
    isVendActTimeoutAttempt(attempt) && hasRecoveredVendEvidence(rental, attempts)
);

const isRecoveredMotorErrorAttempt = (attempt, rental, attempts = []) => (
    isMotorErrorAttempt(attempt) && hasRecoveredVendEvidence(rental, attempts)
);

const humanizeVendFailureReason = (value) => {
    const reason = normalizeText(value);

    if (reason === 'motor_error_no_untried_charger') {
        return 'No untried charger remained after motor errors';
    }

    if (reason === 'motor_error_max_attempts_exhausted') {
        return 'Max attempts exhausted after motor errors';
    }

    if (reason === 'vend_act_timeout') {
        return 'Vend ACT timeout';
    }

    return humanizeCode(value);
};

const formatVendAttemptTitle = ({ attempt, rental, attempts, succeeded, fallbackTitle, t }) => {
    if (succeeded) return t('charger_dispensed');

    if (isRecoveredVendActTimeoutAttempt(attempt, rental, attempts)) {
        return 'Vend confirmation timeout';
    }

    if (isRecoveredMotorErrorAttempt(attempt, rental, attempts)) {
        return 'Motor error reported';
    }

    return fallbackTitle || t('dispense_failed');
};

const isTerminalVendAttemptSummary = (attempt, rental) => {
    const attemptReason = normalizeText(firstPresent(
        attempt?.reason,
        attempt?.failureReason,
        attempt?.lastVendFailureReason
    ));
    const finalFailureReason = normalizeText(firstPresent(
        rental?.failureReason,
        rental?.lastVendFailureReason
    ));
    const vendStatus = normalizeText(attempt?.vendStatus);

    if (!attemptReason || !finalFailureReason || attemptReason !== finalFailureReason) {
        return false;
    }

    if (!vendStatus.includes('fail') && !vendStatus.includes('error')) {
        return false;
    }

    return !(
        attempt?.status ||
        attempt?.at ||
        attempt?.exitStatus != null ||
        attempt?.solenoidStatus != null ||
        attempt?.slotLocked != null ||
        attempt?.lockedSlotnumber != null ||
        attempt?.lockedModuleid != null
    );
};

const getEarliestTimestamp = (...timestamps) => {
    let earliest = null;
    let earliestTime = Number.POSITIVE_INFINITY;

    timestamps.flat().forEach((timestamp) => {
        const time = safeToDate(timestamp)?.getTime();
        if (Number.isFinite(time) && time < earliestTime) {
            earliest = timestamp;
            earliestTime = time;
        }
    });

    return earliest;
};

const isYyzStripePurchase = (rental) => {
    const capturedCents = firstPresent(rental?.stripeFinancials?.capturedCents, rental?.paymentSettlement?.capturedCents);
    const hasVendProblem = (rental?.vendAttempts || []).some(attempt => !hasAttemptSucceeded(attempt)) ||
        (rental?.processLog || []).some(entry => /fail|error|timeout/.test(normalizeProcessEvent(entry)));
    return normalizeRentalStatusKey(rental?.status) === 'purchased' &&
        normalizeGatewayKey(rental?.gateway) === 'stripe' &&
        rental?.rentalLocation === 'YYZ' &&
        rental?.pricingAtStart?.kioskmode === 'LEASE' &&
        rental?.pricingAtStart?.currency === 'CAN' &&
        Number(capturedCents) > 0 && !hasVendProblem && !rental?.lastVendFailure &&
        (!rental?.refundStatus || isSuccessfulRefundStatus(rental.refundStatus)) &&
        (!rental?.paymentSettlement?.status || rental.paymentSettlement.status === 'completed');
};

const buildYyzStripePurchaseLog = (rental, t) => {
    const entries = [];
    const add = (title, timestamp, status, details = []) => {
        const time = safeToDate(timestamp)?.getTime();
        entries.push({
            id: `yyz-${entries.length}`,
            title,
            timestamp,
            displayTime: formatLogTime(timestamp),
            sortTime: Number.isFinite(time) ? time : null,
            phase: entries.length,
            order: entries.length,
            status,
            countAsError: false,
            details: formatDetailParts(...details),
        });
    };
    const chargerSn = firstPresent(rental.sn, rental.chargerid);
    const moduleId = rental.rentalModuleid;
    const slotId = rental.rentalSlotid;
    const vend = (rental.processLog || []).find(entry => normalizeProcessEvent(entry) === 'charger-dispensed');
    const capturedCents = firstPresent(rental.stripeFinancials?.capturedCents,
        rental.paymentSettlement?.capturedCents, rental.totalCaptured != null ? Math.round(Number(rental.totalCaptured) * 100) : null);
    const refundedCents = firstPresent(rental.stripeFinancials?.refundedCents,
        rental.paymentSettlement?.refundCents, rental.totalRefunded != null ? Math.round(Number(rental.totalRefunded) * 100) : null);

    add(t('rental_created'), rental.rentalTime, 'info', [
        chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
        moduleId ? `M: ${moduleId}` : '',
        slotId != null ? `S: ${slotId}` : '',
    ]);
    if (vend || Number(rental.exitStatus) === 1) {
        add(t('charger_dispensed'), firstPresent(vend?.timestamp, vend?.occurredat, rental.vendTime, rental.rentedAt), 'success', [
            chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
            moduleId ? `M: ${moduleId}` : '',
            slotId != null ? `S: ${slotId}` : '',
        ]);
    }
    const deadline = safeToDate(rental.overdueTime);
    const returnedAt = safeToDate(rental.returnTime);
    if (deadline && (!returnedAt || returnedAt > deadline)) {
        add(t('return_deadline_passed'), rental.overdueTime, 'info', [t('no_return_recorded_by_deadline')]);
    }
    if (Number(capturedCents) > 0) {
        const captureEvent = (rental.processLog || []).find(entry => normalizeProcessEvent(entry) === 'payment-captured');
        add(t('payment_captured'), firstPresent(rental.paymentCapturedAt, captureEvent?.timestamp), 'success', [
            `${t('amount')}: ${formatCentsAmount(capturedCents, rental.symbol)}`,
        ]);
    }
    if (rental.returnTime) {
        add(t('rental_returned'), rental.returnTime, 'success', [
            rental.returnStationid ? `${t('station')}: ${rental.returnStationid}` : '',
            rental.returnModuleid ? `M: ${rental.returnModuleid}` : '',
            rental.returnSlotid != null ? `S: ${rental.returnSlotid}` : '',
        ]);
    }
    if (Number(refundedCents) > 0 && isSuccessfulRefundStatus(rental.refundStatus)) {
        add(t('refund_recorded'), firstPresent(rental.refundDate, rental.stripeRefund?.updatedAt), 'success', [
            `${t('amount')}: ${formatCentsAmount(refundedCents, rental.symbol)}`,
        ]);
    }
    return entries;
};

const buildRentalProcessLog = (record, t = key => key) => {
    const rental = normalizeRentalLog(record);
    if (isYyzStripePurchase(rental)) return buildYyzStripePurchaseLog(rental, t);
    const entries = [];
    const backendProcessLog = Array.isArray(rental.processLog) ? rental.processLog : [];
    const visibleBackendProcessLog = backendProcessLog.filter(entry => (
        !shouldHideBackendProcessEntry(entry)
    ));
    const attempts = Array.isArray(rental.vendAttempts) ? rental.vendAttempts : [];
    const terminalAttemptSummaries = attempts.filter(attempt => (
        isTerminalVendAttemptSummary(attempt, rental)
    ));
    const physicalAttempts = attempts.filter(attempt => (
        !isTerminalVendAttemptSummary(attempt, rental)
    ));
    const processAttemptLoggedByBackend = (attempt) => {
        if (hasAttemptSucceeded(attempt)) {
            return processLogHasAttemptEvent(
                visibleBackendProcessLog,
                'charger-dispensed',
                attempt,
                physicalAttempts
            );
        }

        if (isMotorErrorAttempt(attempt)) {
            return processLogHasAttemptEvent(
                visibleBackendProcessLog,
                'motor-error-detected',
                attempt,
                physicalAttempts
            );
        }

        if (isVendActTimeoutAttempt(attempt)) {
            return processLogHasAttemptEvent(
                visibleBackendProcessLog,
                ['vend-act-timeout-detected', 'vend-timeout-recovered'],
                attempt,
                physicalAttempts
            );
        }

        return false;
    };
    const displayAttempts = physicalAttempts.filter(attempt => (
        !processAttemptLoggedByBackend(attempt)
    ));
    const terminalFailureSummary = terminalAttemptSummaries[terminalAttemptSummaries.length - 1];
    const hasBackendEvent = (eventNames) => processLogHasEvent(backendProcessLog, eventNames);
    const recoveredVendTimeoutAttempt = !physicalAttempts.some(hasAttemptSucceeded) && physicalAttempts.find(attempt => (
        isRecoveredVendActTimeoutAttempt(attempt, rental, physicalAttempts)
    ));
    const recoveredMotorErrorAttempt = !physicalAttempts.some(hasAttemptSucceeded) && physicalAttempts.find(attempt => (
        isRecoveredMotorErrorAttempt(attempt, rental, physicalAttempts)
    ));
    const addEntry = ({
        title,
        timestamp,
        status = 'info',
        details = [],
        countAsError = true,
        phase = LOG_PHASE.audit,
    }) => {
        const time = safeToDate(timestamp)?.getTime();
        entries.push({
            id: `${entries.length}-${title}`,
            title,
            timestamp,
            displayTime: formatLogTime(timestamp),
            sortTime: Number.isFinite(time) ? time : null,
            phase,
            order: entries.length,
            status,
            countAsError,
            details: formatDetailParts(...details),
        });
    };

    const chargerSn = firstPresent(rental.sn, rental.chargerid);
    const displayTransactionId = resolveDisplayTransactionId(rental);
    const fullTransactionId = resolveCopyTransactionId(rental);
    const initialStatus = normalizeRentalStatusKey(rental.status);
    const isDeclined = initialStatus === 'declined';
    const transactionStartedAt = getEarliestTimestamp(
        rental.rentalTime,
        rental.createdAt,
        rental.paymentAuthorizedAt,
        backendProcessLog.map(entry => entry.timestamp),
        rental.failedAt,
        rental.lastUpdate,
        attempts.map(getAttemptTime),
        attempts.map(attempt => firstPresent(attempt.sentAt, attempt.requestedAt, attempt.createdAt)),
        getAttemptTime(rental.currentVendAttempt)
    );
    const rentalDetails = formatDetailParts(
        fullTransactionId ? `${t('order_id')}: ${fullTransactionId}` : '',
        isDeclined && rental.paymentAttemptId ? `Payment attempt: ${rental.paymentAttemptId}` : '',
        rental.card_last4 ? `${t('card')}: ${rental.card_last4}` : '',
        !isDeclined && chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
        rental.rentalStationid ? `${t('station')}: ${rental.rentalStationid}` : '',
        !isDeclined && rental.rentalModuleid ? `M: ${rental.rentalModuleid}` : '',
        !isDeclined && rental.rentalSlotid != null ? `S: ${rental.rentalSlotid}` : '',
        !isDeclined && rental.rentPower != null ? `${rental.rentPower}%` : '',
        rental.gateway ? `Gateway: ${rental.gateway}` : '',
        firstPresent(rental.paymentResolution, rental.paymentStatus) ? `${t('current_payment_status')}: ${humanizeCode(firstPresent(rental.paymentResolution, rental.paymentStatus))}` : '',
        isDeclined && firstPresent(rental.failureReason, rental.declineReason) ? `${t('reason')}: ${humanizeCode(firstPresent(rental.failureReason, rental.declineReason))}` : '',
        displayTransactionId && fullTransactionId && displayTransactionId !== fullTransactionId ? `Short ID: ${displayTransactionId}` : ''
    );
    const apolloRental = isApolloRental(rental);

    addEntry({
        title: initialStatus === 'declined' ? t('payment_declined') : t('rental_created'),
        timestamp: initialStatus === 'declined'
            ? firstPresent(rental.declinedAt, rental.rentalTime, rental.lastUpdate)
            : firstPresent(transactionStartedAt, rental.rentalTime, rental.failedAt, rental.lastUpdate),
        status: initialStatus === 'pending' ? 'pending' : 'info',
        phase: LOG_PHASE.created,
        details: rentalDetails,
    });

    const authorizationReference = firstPresent(
        rental.authorizationHostReference,
        rental.aprivaHostTransactionId,
        rental.host_transaction_id
    );
    if (apolloRental && (authorizationReference || rental.authorizedAmountCents || rental.terminalTxnId) && !hasBackendEvent('apollo-authorization-created')) {
        addEntry({
            title: 'Apollo authorization created',
            timestamp: firstPresent(rental.paymentAuthorizedAt, rental.rentalTime),
            status: 'info',
            phase: LOG_PHASE.payment,
            details: formatDetailParts(
                authorizationReference ? `Host ref: ${authorizationReference}` : '',
                rental.terminalTxnId ? `Terminal txn: ${rental.terminalTxnId}` : '',
                rental.authorizedAmountCents != null ? `${t('amount')}: ${formatCentsAmount(rental.authorizedAmountCents, rental.symbol)}` : '',
                rental.paymentTerminalSn || rental.terminalsn ? `Terminal: ${firstPresent(rental.paymentTerminalSn, rental.terminalsn)}` : ''
            ),
        });
    }

    displayAttempts.forEach((attempt, index) => {
        const succeeded = hasAttemptSucceeded(attempt);
        const recoveredVendTimeout = isRecoveredVendActTimeoutAttempt(attempt, rental, physicalAttempts);
        const recoveredMotorError = isRecoveredMotorErrorAttempt(attempt, rental, physicalAttempts);
        const physicalAttemptIndex = physicalAttempts.indexOf(attempt);
        const attemptNumber = firstPresent(attempt.attemptNumber, physicalAttemptIndex >= 0 ? physicalAttemptIndex + 1 : index + 1);
        const requestedSn = firstPresent(attempt.requestedSn, attempt.sn, attempt.chargerid, attempt.chargerId);
        const responseSn = firstPresent(attempt.responseSn, attempt.batterySN);
        const moduleId = getAttemptModuleId(attempt);
        const slotId = getAttemptSlotId(attempt);
        const reason = humanizeVendFailureReason(firstPresent(attempt.reason, attempt.status));
        const attemptTitle = getVendAttemptStatus(attempt) === 'pending' ? t('dispense_requested') : formatVendAttemptTitle({
            attempt,
            rental,
            attempts: physicalAttempts,
            succeeded,
            fallbackTitle: reason,
            t,
        });

        addEntry({
            title: `${t('attempt')} ${attemptNumber}: ${attemptTitle}`,
            timestamp: getAttemptTime(attempt),
            status: (recoveredVendTimeout || recoveredMotorError) ? 'warning' : getVendAttemptStatus(attempt),
            phase: succeeded ? LOG_PHASE.vendOutcome : LOG_PHASE.attempt,
            details: formatDetailParts(
                requestedSn ? `${t('requested')}: ${requestedSn}` : '',
                responseSn && String(responseSn) !== String(requestedSn) ? `${t('response')}: ${responseSn}` : '',
                attempt.stationid ? `${t('station')}: ${attempt.stationid}` : '',
                moduleId ? `M: ${moduleId}` : '',
                slotId != null ? `S: ${slotId}` : '',
                attempt.board != null ? `${t('controller_board')}: ${attempt.board}` : '',
                attempt.board != null && attempt.slot != null ? `${t('controller_slot')}: ${attempt.slot}` : '',
                attempt.exitStatus != null ? `${t('exit_status')}: ${attempt.exitStatus}` : '',
                attempt.solenoidStatus != null ? `${t('solenoid_status')}: ${attempt.solenoidStatus}` : '',
                attempt.slotLocked ? `${t('locked')}: ${humanizeCode(attempt.slotLockReason) || 'Yes'}` : '',
                recoveredVendTimeout ? `${t('reason')}: ${reason}` : '',
                recoveredMotorError ? `${t('reason')}: ${reason}` : '',
                !succeeded && !recoveredVendTimeout && !recoveredMotorError && reason && reason !== attemptTitle ? `${t('reason')}: ${reason}` : ''
            ),
        });
    });

    if (recoveredVendTimeoutAttempt && !hasBackendEvent(['vend-timeout-recovered', 'charger-dispensed'])) {
        addEntry({
            title: 'Dispense confirmed after timeout',
            timestamp: firstPresent(
                rental.rentedAt,
                rental.vendTime,
                rental.popupConfirmedAt,
                rental.rentalTime,
                recoveredVendTimeoutAttempt.timedOutAt
            ),
            status: 'success',
            phase: LOG_PHASE.vendOutcome,
            details: formatDetailParts(
                rental.rentalStationid ? `${t('station')}: ${rental.rentalStationid}` : '',
                rental.rentalModuleid ? `M: ${rental.rentalModuleid}` : '',
                rental.rentalSlotid != null ? `S: ${rental.rentalSlotid}` : '',
                chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
                rental.retryVerification ? `Verification: ${humanizeCode(rental.retryVerification)}` : ''
            ),
        });
    }

    if (recoveredMotorErrorAttempt && !hasBackendEvent(['motor-error-recovered', 'charger-dispensed'])) {
        addEntry({
            title: 'Dispense confirmed after motor error',
            timestamp: firstPresent(
                rental.rentedAt,
                rental.vendTime,
                rental.popupConfirmedAt,
                rental.rentalTime,
                recoveredMotorErrorAttempt.at
            ),
            status: 'success',
            phase: LOG_PHASE.vendOutcome,
            details: formatDetailParts(
                rental.rentalStationid ? `${t('station')}: ${rental.rentalStationid}` : '',
                rental.rentalModuleid ? `M: ${rental.rentalModuleid}` : '',
                rental.rentalSlotid != null ? `S: ${rental.rentalSlotid}` : '',
                chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
                rental.retryVerification ? `Verification: ${humanizeCode(rental.retryVerification)}` : ''
            ),
        });
    }

    if (physicalAttempts.length === 0 && rental.exitStatus != null) {
        const succeeded = Number(rental.exitStatus) === 1;
        const legacyExitAlreadyLogged = succeeded
            ? hasBackendEvent('charger-dispensed')
            : hasBackendEvent('vend-failed');

        if (!legacyExitAlreadyLogged) {
            addEntry({
                title: succeeded ? t('charger_dispensed') : t('dispense_failed'),
                timestamp: firstPresent(rental.popupConfirmedAt, rental.vendTime, rental.rentedAt, rental.rentalTime),
                status: succeeded ? 'success' : 'error',
                phase: succeeded ? LOG_PHASE.vendOutcome : LOG_PHASE.attempt,
                details: formatDetailParts(
                    chargerSn ? `${t('charger_sn')}: ${chargerSn}` : '',
                    rental.exitStatus != null ? `${t('exit_status')}: ${rental.exitStatus}` : '',
                    rental.solenoidStatus != null ? `${t('solenoid_status')}: ${rental.solenoidStatus}` : ''
                ),
            });
        }
    }

    const currentAttempt = rental.currentVendAttempt;
    if (currentAttempt && normalizeText(rental.status) === 'pending' && !hasBackendEvent('dispense-requested')) {
        addEntry({
            title: `${t('attempt')} ${firstPresent(currentAttempt.attemptNumber, physicalAttempts.length + 1)}: ${t('dispense_requested')}`,
            timestamp: firstPresent(currentAttempt.sentAt, currentAttempt.createdAt, rental.rentalTime),
            status: normalizeText(rental.vendState) === 'retrying' ? 'warning' : 'pending',
            phase: LOG_PHASE.request,
            details: formatDetailParts(
                currentAttempt.sn ? `${t('charger_sn')}: ${currentAttempt.sn}` : '',
                currentAttempt.moduleid ? `M: ${currentAttempt.moduleid}` : '',
                currentAttempt.slotid != null ? `S: ${currentAttempt.slotid}` : '',
                currentAttempt.batteryLevel != null ? `${currentAttempt.batteryLevel}%` : ''
            ),
        });
    } else if (normalizeText(rental.status) === 'pending' && physicalAttempts.length === 0 && rental.exitStatus == null && !hasBackendEvent('dispense-requested')) {
        addEntry({
            title: t('waiting_for_vend_confirmation'),
            timestamp: rental.rentalTime,
            status: 'pending',
            phase: LOG_PHASE.request,
            details: formatDetailParts(
                rental.rentalModuleid ? `M: ${rental.rentalModuleid}` : '',
                rental.rentalSlotid != null ? `S: ${rental.rentalSlotid}` : '',
                rental.rentPower != null ? `${rental.rentPower}%` : ''
            ),
        });
    }

    if (rental.lastVendFailure && physicalAttempts.length === 0 && !hasBackendEvent('vend-failed')) {
        const failure = rental.lastVendFailure;
        addEntry({
            title: t('dispense_failed'),
            timestamp: firstPresent(failure.respondedAt, failure.failedAt),
            status: hasRecoveredVendEvidence(rental, physicalAttempts) ? 'warning' : 'error',
            phase: LOG_PHASE.attempt,
            details: formatDetailParts(
                failure.requestedSn ? `${t('requested')}: ${failure.requestedSn}` : '',
                failure.responseSn ? `${t('response')}: ${failure.responseSn}` : '',
                failure.exitStatus != null ? `${t('exit_status')}: ${failure.exitStatus}` : '',
                failure.solenoidStatus != null ? `${t('solenoid_status')}: ${failure.solenoidStatus}` : '',
                firstPresent(failure.reason, rental.lastVendFailureReason)
                    ? `${t('reason')}: ${humanizeVendFailureReason(firstPresent(failure.reason, rental.lastVendFailureReason))}`
                    : ''
            ),
        });
    }

    const rentalStatus = normalizeRentalStatusKey(rental.status);
    const hasSuccessfulVend = (
        hasRecoveredVendEvidence(rental, physicalAttempts)
    );
    const hasCompletedVend = (
        hasSuccessfulVend ||
        rentalStatus === 'rented' ||
        rentalStatus === 'purchased' ||
        isReturnedRentalStatus(rental.status) ||
        Boolean(rental.returnTime)
    );
    const finalFailureReason = firstPresent(rental.failureReason, rental.lastVendFailureReason);
    const failedPhysicalAttemptCount = physicalAttempts.filter(attempt => (
        !hasAttemptSucceeded(attempt)
    )).length;
    const shouldShowFinalFailure = (
        rentalStatus !== 'declined' &&
        (rentalStatus === 'vend_failed' || (finalFailureReason && !hasCompletedVend))
    );

    if (shouldShowFinalFailure && !hasBackendEvent('vend-failed')) {
        addEntry({
            title: t('final_vend_failure'),
            timestamp: firstPresent(rental.failedAt, rental.lastUpdate, rental.rentalTime),
            status: 'error',
            phase: LOG_PHASE.vendOutcome,
            countAsError: failedPhysicalAttemptCount === 0,
            details: formatDetailParts(
                finalFailureReason ? `${t('reason')}: ${humanizeVendFailureReason(finalFailureReason)}` : '',
                failedPhysicalAttemptCount > 0 ? `${t('attempts')}: ${failedPhysicalAttemptCount}` : '',
                terminalFailureSummary?.requestedSn ? `Last ${t('requested').toLowerCase()}: ${terminalFailureSummary.requestedSn}` : '',
                terminalFailureSummary?.moduleid ? `M: ${terminalFailureSummary.moduleid}` : '',
                terminalFailureSummary?.requestedSlotid != null ? `S: ${terminalFailureSummary.requestedSlotid}` : ''
            ),
        });
    }

    if (normalizeText(rental.status) === 'purchased') {
        addEntry({
            title: t('purchase_recorded'),
            timestamp: firstPresent(rental.purchaseTime, rental.purchasedAt, rental.returnTime, rental.rentalTime),
            status: 'success',
            phase: LOG_PHASE.usage,
            details: formatDetailParts(formatRentalChargeAmount(rental)),
        });
    }

    if (rental.returnTime && !hasBackendEvent('rental-returned')) {
        addEntry({
            title: t('rental_returned'),
            timestamp: rental.returnTime,
            status: 'success',
            phase: LOG_PHASE.usage,
            details: formatDetailParts(
                rental.returnStationid ? `${t('station')}: ${rental.returnStationid}` : '',
                rental.returnModuleid ? `M: ${rental.returnModuleid}` : '',
                rental.returnSlotid != null ? `S: ${rental.returnSlotid}` : '',
                rental.returnType ? humanizeCode(rental.returnType) : ''
            ),
        });
    }

    if (rentalStatus === 'rented' && !rental.returnTime) {
        addEntry({
            title: t('in_use'),
            timestamp: firstPresent(rental.lastUpdate, rental.rentalTime),
            status: 'pending',
            phase: LOG_PHASE.usage,
            details: formatDetailParts(
                rental.rentalStationid ? `${t('station')}: ${rental.rentalStationid}` : '',
                rental.rentalModuleid ? `M: ${rental.rentalModuleid}` : '',
                rental.rentalSlotid != null ? `S: ${rental.rentalSlotid}` : '',
                chargerSn ? `${t('charger_sn')}: ${chargerSn}` : ''
            ),
        });
    }

    if (!apolloRental) {
        const resolution = normalizeRentalStatusKey(rental.paymentResolution);
        const settlement = rental.paymentSettlement || {};
        const localSettlement = rental.localSettlement || {};
        const settlementState = normalizeRentalStatusKey(firstPresent(localSettlement.state, settlement.status));
        const paymentTitles = {captured: 'payment_captured', released: 'payment_released', canceled: 'payment_released',
            cancelled: 'payment_released', refunded: 'refund_recorded', not_required: 'payment_not_required', authorized: 'payment_authorized'};
        const failed = /fail|error/.test(settlementState);
        const unresolved = ['retry', 'verification_pending', 'pending', 'processing', 'awaiting_forwarding'].includes(settlementState);
        const legacySettled = settlementState === 'completed' && !resolution && localSettlement.targetCents != null;
        const showResult = failed || unresolved || legacySettled || (paymentTitles[resolution] &&
            !(resolution === 'refunded' && rental.refundStatus) &&
            !hasBackendEvent(`payment-${resolution}`));
        if (showResult) {
            const title = failed ? t('payment_settlement_failed') : unresolved ? t('payment_settlement_pending') : legacySettled ? t('payment_settled') : t(paymentTitles[resolution]);
            const paymentTime = resolution === 'authorized' ? rental.paymentAuthorizedAt
                : resolution === 'not_required' ? rental.rentalTime
                    : firstPresent(settlement.settledAt, localSettlement.completedAt, rental.paymentCapturedAt, rental.paymentUpdatedAt);
            addEntry({
                title,
                timestamp: paymentTime,
                status: failed ? 'error' : unresolved ? 'warning' : 'success',
                phase: ['authorized', 'not_required'].includes(resolution) ? LOG_PHASE.payment : LOG_PHASE.settlement,
                details: formatDetailParts(
                    firstPresent(settlement.finalChargeCents, legacySettled ? localSettlement.targetCents : null) != null
                        ? `${t('final_charge')}: ${formatCentsAmount(firstPresent(settlement.finalChargeCents, localSettlement.targetCents), rental.symbol)}` : '',
                    settlement.releasedCents != null ? `${t('released_amount')}: ${formatCentsAmount(settlement.releasedCents, rental.symbol)}` : '',
                    localSettlement.reason || localSettlement.lastError || ''
                ),
            });
        }
    }

    if (rental.refundStatus && !hasBackendEvent('payment-refunded') && !(apolloRental && normalizeText(rental.refundStatus) === 'cancelled' && hasBackendEvent(['apollo-cancel-verified', 'apollo-authorization-cancelled']))) {
        const status = isSuccessfulRefundStatus(rental.refundStatus) ? 'success' : /fail|error/.test(normalizeText(rental.refundStatus)) ? 'error' : 'warning';
        const isAuthorizationCancellation = normalizeText(rental.refundStatus) === 'cancelled';
        addEntry({
            title: isAuthorizationCancellation && apolloRental ? 'Apollo authorization cancelled' : t('refund_recorded'),
            timestamp: firstPresent(rental.refundDate, rental.lastUpdate, rental.returnTime),
            status,
            phase: LOG_PHASE.settlement,
            details: formatDetailParts(
                humanizeCode(rental.refundStatus),
                rental.refundAmount != null
                    ? `${t('amount')}: ${rental.refundAmount === 'full'
                        ? t('full_refund')
                        : `${rental.symbol || ''}${Number(rental.refundAmount)?.toFixed(2)}`}`
                    : ''
            ),
        });
    }

    if (apolloRental && rental.paymentAction && !hasBackendEvent('apollo-payment-action-queued')) {
        addEntry({
            title: `Apollo ${humanizeCode(rental.paymentAction)} queued`,
            timestamp: firstPresent(rental.paymentActionQueuedAt, rental.returnTime, rental.paymentUpdatedAt),
            status: normalizeText(rental.paymentActionStatus) === 'queued' ? 'pending' : resolveProcessEventStatus({
                status: rental.paymentActionStatus,
                event: `apollo-${rental.paymentAction}`,
            }),
            phase: LOG_PHASE.settlement,
            details: formatDetailParts(
                rental.paymentActionReason ? `${t('reason')}: ${humanizeCode(rental.paymentActionReason)}` : '',
                rental.paymentActionStatus ? `${t('status')}: ${humanizeCode(rental.paymentActionStatus)}` : '',
                rental.paymentAmountCents != null ? `${t('amount')}: ${formatCentsAmount(rental.paymentAmountCents, rental.symbol)}` : '',
                rental.paymentTerminalSn || rental.terminalsn ? `Terminal: ${firstPresent(rental.paymentTerminalSn, rental.terminalsn)}` : '',
                rental.paymentSessionId || rental.rawid ? `Session: ${formatTransactionId(firstPresent(rental.paymentSessionId, rental.rawid))}` : ''
            ),
        });
    }

    const hasCancelEvent = backendProcessLog.some(entry => ['apollo-cancel-verified', 'apollo-authorization-cancelled', 'apollo-cancel-failed', 'apollo-authorization-cancel-retry-failed'].includes(entry.event));
    if (apolloRental && (rental.cpsCancelStatusCode || rental.cpsCancelLookupStatusCode || rental.cpsCancelState) && !hasCancelEvent) {
        addEntry({
            title: rental.cpsCancelConfirmed ? 'Apollo authorization cancelled' : 'Apollo cancel not confirmed',
            timestamp: firstPresent(rental.cpsCancelVerifiedAt, rental.paymentUpdatedAt, rental.cpsCancelLastAttemptAt),
            status: rental.cpsCancelConfirmed ? 'success' : Number(rental.cpsCancelStatusCode) >= 400 ? 'error' : 'warning',
            phase: LOG_PHASE.settlement,
            details: formatDetailParts(
                rental.cpsCancelState ? `State: ${rental.cpsCancelState}` : '',
                rental.cpsCancelResult ? `Result: ${rental.cpsCancelResult}` : '',
                rental.cpsCancelStatusCode != null ? `HTTP: ${rental.cpsCancelStatusCode}` : '',
                rental.cpsCancelLookupStatusCode != null ? `Lookup: ${rental.cpsCancelLookupStatusCode}` : '',
                rental.paymentActionError || ''
            ),
        });
    }

    const hasCommitEvent = backendProcessLog.some(entry => ['apollo-commit-confirmed', 'apollo-commit-failed'].includes(entry.event));
    if (apolloRental && (rental.cpsCommitStatusCode || rental.cpsCommitState) && !hasCommitEvent) {
        addEntry({
            title: rental.cpsCommitConfirmed ? 'Apollo commit confirmed' : 'Apollo commit not confirmed',
            timestamp: firstPresent(rental.cpsCommitResponseAt, rental.paymentUpdatedAt, rental.purchaseCompletedAt),
            status: rental.cpsCommitConfirmed ? 'success' : Number(rental.cpsCommitStatusCode) >= 400 ? 'error' : 'warning',
            phase: LOG_PHASE.settlement,
            details: formatDetailParts(
                rental.cpsCommitState ? `State: ${rental.cpsCommitState}` : '',
                rental.cpsCommitResult ? `Result: ${rental.cpsCommitResult}` : '',
                rental.cpsCommitStatusCode != null ? `HTTP: ${rental.cpsCommitStatusCode}` : '',
                rental.paymentAmountCents != null ? `${t('amount')}: ${formatCentsAmount(rental.paymentAmountCents, rental.symbol)}` : '',
                rental.paymentActionError || ''
            ),
        });
    }

    visibleBackendProcessLog.forEach((entry) => {
        if (isDeclined && normalizeProcessEvent(entry) === 'payment-declined') return;
        addEntry({
            title: resolveProcessEventTitle(entry, t, physicalAttempts),
            timestamp: entry.timestamp,
            status: resolveProcessEventStatus(entry),
            phase: getProcessEntryPhase(entry),
            countAsError: normalizeProcessEvent(entry) === 'vend-failed' && physicalAttempts.some(attempt => getVendAttemptStatus(attempt) === 'error')
                ? false : processEntryCountsAsError(entry),
            details: buildBackendProcessDetails(entry, rental, t),
        });
    });

    return entries.sort((left, right) => {
        // Real event time takes precedence across all phases, including retries.
        const timeDifference = (left.sortTime ?? Infinity) - (right.sortTime ?? Infinity);
        if (timeDifference && !Number.isNaN(timeDifference)) return timeDifference;
        return left.phase - right.phase || left.order - right.order;
    });
};


export {buildRentalProcessLog, firstPresent, formatTransactionId, hasAttemptSucceeded, normalizeRentalStatusKey, resolveCopyTransactionId, resolveDisplayTransactionId, safeToDate};

export const countRentalLogErrors = (rental, entries = buildRentalProcessLog(rental)) => (
    normalizeRentalStatusKey(rental?.status) === 'declined' ? 0
        : entries.filter(entry => entry.status === 'error' && entry.countAsError !== false).length
);
