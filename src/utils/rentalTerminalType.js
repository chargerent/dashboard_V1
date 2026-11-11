const terminalLabel = value => {
    const gateway = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (['p68', 'payter', 'payterp68'].includes(gateway)) return 'P68';
    if (['apo', 'apollo', 'apriva', 'paygasus', 'paygasusapollo'].includes(gateway)) return 'Apollo';
    if (['stripe', 'stripeterminal'].includes(gateway)) return 'Stripe';
    return '';
};

export const resolveRentalTerminalType = (rental, stationGateway) => (
    terminalLabel(rental?.gateway) ||
    terminalLabel(rental?.hardware?.gateway) ||
    terminalLabel(rental?.paymentGateway) ||
    terminalLabel(stationGateway)
);
