import visa from '../assets/payment-acceptance/payment_mark_visa.svg';
import mastercard from '../assets/payment-acceptance/payment_mark_mastercard.svg';
import amex from '../assets/payment-acceptance/payment_mark_amex.svg';
import applePay from '../assets/payment-acceptance/payment_mark_apple_pay.svg';
import googlePay from '../assets/payment-acceptance/payment_mark_google_pay.svg';
import samsungPay from '../assets/payment-acceptance/payment_mark_samsung_pay.svg';

// Matched light badges from https://github.com/richiehug/payment-icons.
const marks = [
  ['Visa',visa],
  ['Mastercard',mastercard],
  ['American Express',amex],
  ['Apple Pay',applePay],
  ['Google Pay',googlePay],
  ['Samsung Pay',samsungPay],
];

const labels = {en:'Accepted payment methods',fr:'Modes de paiement acceptés',es:'Métodos de pago aceptados'};

export default function PaymentAcceptanceMarks({language}) {
  return <div className="ms-checkout-payment-marks" role="group" aria-label={labels[language] || labels.en}>
    {marks.map(([name,src])=><img key={name} src={src} alt={name}/>)}
  </div>;
}
