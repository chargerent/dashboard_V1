/* eslint-env node */
const crypto = require('node:crypto');
const LINES = ['+19179939355', '+13655443855'];
const VARIABLES = new Set(['customer_name', 'first_name', 'brand', 'reference', 'station_id', 'charger_id', 'card_last_four']);
function createSupportSnippetService({db, admin, clock}) {
  function access(auth, numbers) {
    if (!auth?.uid) throw new Error('Sign in to use snippets.');
    return {uid: auth.uid, lines: numbers == null ? LINES : LINES.filter(n => numbers.includes(n))};
  }
  const personalKey = uid => 'user-' + crypto.createHash('sha256').update(uid).digest('hex');
  function reference(scope, supportNumber, actor) {
    if (scope === 'personal') return db.collection('supportMessageSnippets').doc(personalKey(actor.uid));
    if (scope !== 'team' || !actor.lines.includes(supportNumber)) throw new Error('This support line is not available to you.');
    return db.collection('supportMessageSnippets').doc('line-' + supportNumber.slice(1));
  }
  function summary(row, actor) {
    return {id: row.id, title: row.title, body: row.body, language: row.language, scope: row.scope,
      supportNumber: row.supportNumber || null, canEdit: row.ownerUid === actor.uid};
  }
  async function list(actor) {
    const refs = [reference('personal', null, actor), ...actor.lines.map(line => reference('team', line, actor))];
    const docs = await Promise.all(refs.map(ref => ref.get()));
    const snippets = docs.flatMap(doc => (doc.data()?.snippets || []).map(row => summary(row, actor)))
        .sort((a, b) => a.title.localeCompare(b.title));
    return {ok: true, snippets, supportNumbers: actor.lines};
  }
  async function run(data, auth, numbers) {
    const actor = access(auth, numbers);
    if (data.action === 'list_snippets') return list(actor);
    const scope = data.scope, supportNumber = data.supportNumber || null;
    const ref = reference(scope, supportNumber, actor);
    const id = data.id || (data.action === 'save_snippet' ? crypto.randomUUID() : '');
    if (!/^[a-zA-Z0-9_-]{16,100}$/.test(id)) throw new Error('A valid snippet identity is required.');
    let next;
    if (data.action === 'save_snippet') {
      const title = typeof data.title === 'string' ? data.title.trim() : '';
      const body = typeof data.body === 'string' ? data.body.trim() : '';
      if (!title || title.length > 100 || !body || body.length > 4000 || Buffer.byteLength(body) > 8000) {
        throw new Error('Add a title up to 100 characters and a reply up to 4,000 characters.');
      }
      if (!['en', 'fr', 'es'].includes(data.language)) throw new Error('Choose a snippet language.');
      for (const match of body.matchAll(/\{\{([^{}]+)\}\}/g)) {
        if (!VARIABLES.has(match[1])) throw new Error('Unknown snippet variable: ' + match[1]);
      }
      next = {id, title, body, language: data.language, scope, supportNumber: scope === 'team' ? supportNumber : null,
        ownerUid: actor.uid, updatedAtIso: clock().toISOString()};
    } else if (data.action !== 'delete_snippet') throw new Error('Unknown snippet action.');
    await db.runTransaction(async tx => {
      const document = await tx.get(ref), rows = document.data()?.snippets || [];
      const existing = rows.find(row => row.id === id);
      if (existing && existing.ownerUid !== actor.uid) throw new Error('Only the snippet creator can edit or delete this reply.');
      const remaining = rows.filter(row => row.id !== id);
      if (next && remaining.length >= 50) throw new Error('This library already has 50 snippets. Remove an unused reply first.');
      tx.set(ref, {snippets: next ? [...remaining, next] : remaining, updatedAt: admin.firestore.FieldValue.serverTimestamp()});
    });
    return list(actor);
  }
  return {run};
}
module.exports = {createSupportSnippetService};
