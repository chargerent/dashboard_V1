export const localActivityDetails = (event) => {
    const detail = event.details || {};
    const failure = detail.failure;
    const labels = [
        detail.localState && `State: ${detail.localState}`,
        detail.sequence != null && `Sequence: ${detail.sequence}`,
        detail.elapsedMs != null && `Previous step: ${(detail.elapsedMs / 1000).toFixed(1)}s`,
        detail.appVersion && `APK: ${detail.appVersion}`,
        detail.paymentIntentId && `Stripe: ${detail.paymentIntentId}`,
        detail.board != null && `Board: ${detail.board}`,
        detail.physicalSlot != null && `Physical slot: ${detail.physicalSlot}`,
        detail.attemptNumber > 0 && `Attempt: ${detail.attemptNumber}`,
        detail.requestId && `Command: ${detail.requestId}`,
        detail.hardwareCode != null && `Module result: ${detail.hardwareCode}`,
        failure?.stage && `Failed operation: ${failure.stage}`,
        failure?.code && `Error: ${failure.code}`,
        failure?.category && `Category: ${failure.category}`,
        failure?.message,
        ...(failure?.causes || []).map(cause => [cause.type, cause.code, cause.message].filter(Boolean).join(': ')),
    ];
    return [...new Set(labels.filter(Boolean))];
};

export const localActivityReference = (event) => {
    const id = event.details?.localTransactionId || (event.source === 'android' || event.source === 'backend' ? event.transactionId : '');
    return id ? String(id).slice(-10).toUpperCase() : '';
};
