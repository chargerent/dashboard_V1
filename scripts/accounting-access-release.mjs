import {ACCOUNTING_ADMIN_UID, canAccessAccounting} from '../src/utils/accountingAccess.js';

const identifier = '[A-Za-z_$][A-Za-z0-9_$]*';
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const prelude = `// Restricted Accounting access policy\nconst ACCOUNTING_ADMIN_UID = ${JSON.stringify(ACCOUNTING_ADMIN_UID)};\n${canAccessAccounting.toString()}\n`;
const legacyPrelude = `// Restricted Accounting access policy\nconst ACCOUNTING_ADMIN_UID = ${JSON.stringify(ACCOUNTING_ADMIN_UID)};\nfunction canAccessAccounting(user) {\n  return user?.uid === ACCOUNTING_ADMIN_UID && user?.isAdmin === true && String(user?.username || '').trim().toLowerCase() === 'chargerent';\n}\n`;
export function preserveAccountingLogin(name, source) {
  if (!name.startsWith('App-')) return source;
  const patched = new RegExp(`(${identifier})\\.supportTicketId\\?"support-case":\\1\\.page==="accounting"\\?"accounting":"dashboard"`, 'g');
  if ([...source.matchAll(patched)].length === 1) return source;
  const pattern = new RegExp(`(${identifier})\\.supportTicketId\\?"support-case":"dashboard"`, 'g');
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw new Error('Expected one post-login page selector.');
  return source.replace(pattern, (_match, navigation) => `${navigation}.supportTicketId?"support-case":${navigation}.page==="accounting"?"accounting":"dashboard"`);
}
export function enableAccountingDeepLink(name, source) {
  if (!name.startsWith('App-')) return source;
  const pattern = new RegExp(`(${identifier})==="admin"\\?"admin":\\1==="demos"`, 'g');
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw new Error('Expected one initial dashboard page selector.');
  const binding = matches[0][1];
  const target = `${binding}==="accounting"?"accounting":${matches[0][0]}`;
  return source.includes(target) ? source : source.replace(pattern, target);
}
export function restrictAccountingModule(name, source) {
  if (!/^(App|AdminPage)-/.test(name)) return source;
  const priorPrelude = source.startsWith(prelude) ? prelude : source.startsWith(legacyPrelude) ? legacyPrelude : '';
  if (source.includes('// Restricted Accounting access policy') && !priorPrelude) throw new Error('Accounting policy changed; re-audit the live bundle.');
  let code = priorPrelude ? source.slice(priorPrelude.length) : source;
  if (name.startsWith('App-')) {
    const callbacks = [...code.matchAll(new RegExp(`onNavigateToAccounting:\\(\\)=>(?:canAccessAccounting\\(${identifier}\\)&&)?(${identifier})\\("accounting"\\),`, 'g'))];
    if (callbacks.length !== 1) throw new Error('Expected one Accounting navigation callback.');
    const callback = callbacks[0];
    const user = code.slice(callback.index + callback[0].length, callback.index + callback[0].length + 600).match(new RegExp(`currentUser:(${identifier})[,}]`))?.[1];
    if (!user) throw new Error('Cannot identify the live Accounting user binding.');
    const route = new RegExp(`case"accounting":return (?:${identifier}|canAccessAccounting\\(${escape(user)}\\))\\?`, 'g');
    if ([...code.matchAll(route)].length !== 1) throw new Error('Expected one Accounting route guard.');
    code = code.replace(route, `case"accounting":return canAccessAccounting(${user})?`);
    code = code.replace(callback[0], `onNavigateToAccounting:()=>canAccessAccounting(${user})&&${callback[1]}("accounting"),`);
  } else {
    const props = [...code.matchAll(new RegExp(`onNavigateToAccounting:(${identifier}),.{0,500}?currentUser:(${identifier})[,}]`, 'g'))];
    if (props.length !== 1) throw new Error('Cannot identify the live admin Accounting props.');
    const [, callback, user] = props[0];
    const button = new RegExp(`(?:${identifier}|canAccessAccounting\\(${escape(user)}\\))&&(${identifier}\\.jsx\\("button",\\{onClick:${escape(callback)},className:"[^"]*",title:"Accounting")`, 'g');
    if ([...code.matchAll(button)].length !== 1) throw new Error('Expected one Accounting navigation button.');
    code = code.replace(button, (_match, element) => `canAccessAccounting(${user})&&${element}`);
  }
  return prelude + code;
}
