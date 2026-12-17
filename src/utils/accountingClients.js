export function applyClientToDraft(draft, client, isQuote = false) {
  if (!client) return {...draft, clientId: ''};
  const due = new Date(`${draft.issueDate}T12:00:00Z`); due.setUTCDate(due.getUTCDate() + client.termsDays);
  return {...draft, clientId: client.id, customerName: client.name, customerEmail: client.customerEmail || '', billingAddress: client.billingAddress, shippingAddress: client.shippingAddress, paymentTerms: client.termsDays ? `Net ${client.termsDays}` : 'Due on receipt', dueDate: isQuote ? draft.dueDate : due.toISOString().slice(0, 10)};
}
