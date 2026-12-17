/* eslint-env node */
const assert = require("node:assert/strict");
class NotificationFakeDb {
  constructor() { this.rows = new Map(); this.tail = Promise.resolve(); }
  snapshot(ref) { const data = this.rows.get(ref.path); return {id: ref.id, ref,
    exists: data !== undefined, data: () => structuredClone(data)}; }
  collection(path) {
    const db = this;
    const query = (filters = [], sort = "", limit = Infinity) => ({
      where: (name, op, value) => query([...filters, [name, op, value]], sort, limit),
      orderBy: name => query(filters, name, limit), limit: n => query(filters, sort, n),
      async get() {
        let docs = [...db.rows.keys()].filter(key => key.startsWith(path + "/") &&
          key.split("/").length === path.split("/").length + 1)
            .map(key => db.snapshot(db.collection(path).doc(key.split("/").at(-1))))
            .filter(doc => filters.every(([name, op, expected]) => {
              const actual = doc.data()[name];
              if (op === "==") return actual === expected;
              if (op === "in") return expected.includes(actual);
              if (op === "<=") return typeof actual === typeof expected && actual <= expected;
              throw new Error(`Unexpected query operator ${op}`);
            }));
        if (sort) docs.sort((a, b) => String(a.data()[sort]).localeCompare(String(b.data()[sort])));
        docs = docs.slice(0, limit); return {docs, size: docs.length, empty: !docs.length};
      },
    });
    return {...query(), doc(id) {
      const ref = {id, path: path + "/" + id, get: async () => db.snapshot(ref),
        collection: name => db.collection(path + "/" + id + "/" + name),
        set: async (value, options = {}) => db.rows.set(ref.path,
            structuredClone(options.merge ? {...db.rows.get(ref.path), ...value} : value)),
      }; return ref;
    }};
  }
  runTransaction(callback) {
    const run = this.tail.then(async () => {
      const writes = [];
      const tx = {get: async ref => { assert.equal(writes.length, 0); return this.snapshot(ref); },
        set: (ref, value, options = {}) => writes.push([ref.path,
          structuredClone(options.merge ? {...this.rows.get(ref.path), ...value} : value)]),
        update: (ref, value) => writes.push([ref.path, structuredClone({...this.rows.get(ref.path), ...value})])};
      const result = await callback(tx);
      for (const [key, value] of writes) this.rows.set(key, value);
      return result;
    });
    this.tail = run.catch(() => {}); return run;
  }
}
module.exports = {NotificationFakeDb};
