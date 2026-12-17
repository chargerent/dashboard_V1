import {verifyPasswordResetCode, confirmPasswordReset} from 'firebase/auth';
import {auth} from './firebase-config';

const requestForm = document.getElementById('request-form');
const passwordForm = document.getElementById('password-form');
const status = document.getElementById('status');
const title = document.getElementById('title');
const description = document.getElementById('description');
let code = '';
let linkVersion = 0;
const showStatus = (message, error = false) => {status.hidden = false; status.textContent = message; status.classList.toggle('error', error);};
const expired = () => {
  passwordForm.hidden = true; requestForm.hidden = false;
  title.textContent = 'Request a fresh password link';
  description.textContent = 'Your dashboard setup is saved. You can request another password link below.';
  showStatus('This password link has expired or has already been used. Request a fresh one below, or sign in if you already chose a password.', true);
};
requestForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = requestForm.querySelector('button'); button.disabled = true;
  try {
    const response = await fetch('https://us-central1-node-red-alerts.cloudfunctions.net/partnerOnboarding_requestAccessEmail', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(45000),
      body: JSON.stringify({data: {username: document.getElementById('username').value.trim().toLowerCase(), contactEmail: document.getElementById('contact-email').value.trim().toLowerCase()}}),
    });
    const result = await response.json();
    if (!response.ok || result.error) throw new Error('Request failed');
    showStatus('If these details match an active partner account, a fresh link will be emailed to its saved contact address. Check your inbox and junk folder. Use only the newest email and open it promptly. Wait one minute before requesting another.');
  } catch { showStatus('We could not request the email. Please try again, or contact george@charge.rent for help.', true); }
  finally {button.disabled = false;}
});
passwordForm.addEventListener('submit', async event => {
  event.preventDefault();
  const password = document.getElementById('password'); const confirmation = document.getElementById('confirm-password');
  if (password.value !== confirmation.value) {showStatus('The passwords do not match. Please enter them again.', true); return;}
  const button = passwordForm.querySelector('button'); button.disabled = true;
  try {
    await confirmPasswordReset(auth, code, password.value);
    passwordForm.reset(); passwordForm.hidden = true; title.textContent = 'Your password is ready';
    description.textContent = 'Return to the dashboard and sign in with your dashboard username and your new password.';
    showStatus('Password saved. You can now sign in.');
  } catch (error) {
    if (['auth/expired-action-code', 'auth/invalid-action-code'].includes(error.code)) expired();
    else showStatus(error.code === 'auth/weak-password' || error.code === 'auth/password-does-not-meet-requirements' ? 'Please choose a stronger password that meets the account password requirements.' : 'Your password could not be saved. Please try again or request a fresh link.', true);
  } finally {password.value = ''; confirmation.value = ''; button.disabled = false;}
});
async function checkLink() {
  const incoming = new URLSearchParams(window.location.hash.slice(1)).get('code');
  if (!incoming) return;
  code = incoming;
  const version = ++linkVersion;
  // Keep the single-use token out of subsequent navigation and referrers.
  window.history.replaceState(null, '', window.location.pathname);
  passwordForm.reset(); passwordForm.hidden = true;
  requestForm.hidden = true; showStatus('Checking your secure password link…');
  try {
    await verifyPasswordResetCode(auth, code);
    if (version !== linkVersion) return;
    status.hidden = true; title.textContent = 'Choose your dashboard password';
    description.textContent = 'This link can be used once. Your business details, agreement, and payout setup stay saved.';
    passwordForm.hidden = false;
  } catch (error) {
    if (version !== linkVersion) return;
    if (['auth/expired-action-code', 'auth/invalid-action-code'].includes(error.code)) expired();
    else {requestForm.hidden = false; showStatus('The password link could not be checked. Please try opening it again, or request a fresh link below.', true);}
  }
}
window.addEventListener('hashchange', () => {void checkLink();});
void checkLink();
