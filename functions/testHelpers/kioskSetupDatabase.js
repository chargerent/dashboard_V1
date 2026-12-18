/* eslint-env node */
const assert = require('node:assert/strict');
// Transactions stage writes and reject reads after the first write, as Firestore does.
function database() {
  const docs = new Map();
  const snapshot = ref => ({id: ref.id, ref, exists: docs.has(ref.path), data: () => structuredClone(docs.get(ref.path))});
  const collection = name => {
    const query = {name, filters: [], limit(max) {return {...this,max};}, where(field, operator, value) {return {...this, filters: [...this.filters, [field, operator, value]]};}};
    query.get = async function() {return read(this);};
    query.doc = id => {const ref={id, path: `${name}/${id}`}; ref.get=async()=>snapshot(ref); return ref;};
    return query;
  };
  const read = ref => ref.path ? snapshot(ref) : {docs: [...docs.keys()].filter(path => path.startsWith(ref.name + '/') && !path.slice(ref.name.length + 1).includes('/'))
      .filter(path => ref.filters.every(([key,operator,value]) => {
        const field = key.split('.').reduce((value, part) => value?.[part], docs.get(path));
        if (operator === '==') return field === value;
        if (operator === '>=') return field >= value;
        return field <= value;
      })).slice(0, ref.max || Infinity).map(path => snapshot({id:path.split('/')[1],path})), get empty() {return !this.docs.length;}};
  const db = {collection, batch() {const refs=[];return {delete:ref=>refs.push(ref),commit:async()=>refs.forEach(ref=>docs.delete(ref.path))};}, async runTransaction(fn) {
    const writes=[]; let writing=false;
    const tx={get: async ref=>{assert.equal(writing,false,'Firestore reads must precede writes');return read(ref);},
      set: (ref,data,opts={})=>{writing=true;writes.push(()=>docs.set(ref.path,{...(opts.merge?docs.get(ref.path):{}),...structuredClone(data)}));},
      update: (ref,data)=>{writing=true;writes.push(()=>{assert.ok(docs.has(ref.path));docs.set(ref.path,{...docs.get(ref.path),...structuredClone(data)});});},
      create: (ref,data)=>{writing=true;writes.push(()=>{assert.ok(!docs.has(ref.path),ref.path+' already exists');docs.set(ref.path,structuredClone(data));});},
      delete: ref=>{writing=true;writes.push(()=>docs.delete(ref.path));}};
    const result=await fn(tx); writes.forEach(write=>write()); return result;
  }};
  return {db,docs};
}
module.exports = {database};
