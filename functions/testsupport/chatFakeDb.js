/* eslint-env node */
const assert = require("node:assert/strict");

class ChatFakeDb {
  constructor() { this.rows = new Map(); this.tail = Promise.resolve(); this.watchers = new Set(); }
  snapshot(ref) {
    const value = this.rows.get(ref.path);
    return {id: ref.id, ref, exists: value !== undefined, data: () => structuredClone(value)};
  }
  changed() { for (const publish of this.watchers) queueMicrotask(publish); }
  collection(path) {
    const db = this;
    const query = (field, direction, maximum = 300, filters = [], cursor = null) => ({
      limit(n) { return query(field, direction, n, filters, cursor); },
      orderBy(name, order) { return query(name, order, maximum, filters, cursor); },
      startAfter(snapshot) { return query(field, direction, maximum, filters, snapshot); },
      where(name, operator, value) { assert.equal(operator, "=="); return query(field, direction, maximum, [...filters, [name, value]], cursor); },
      async get() {
        const depth = path.split("/").length + 1;
        const compare = (a, b) => (String(a.data()[field] || "").localeCompare(String(b.data()[field] || "")) ||
          Buffer.compare(Buffer.from(a.id), Buffer.from(b.id))) * (direction === "desc" ? -1 : 1);
        const docs = [...db.rows.keys()].filter((key) => key.startsWith(path + "/") && key.split("/").length === depth)
            .map((key) => db.snapshot(db.collection(path).doc(key.split("/").at(-1))))
            .filter(doc => filters.every(([name, value]) => name.split(".").reduce((row, key) => row?.[key], doc.data()) === value))
            .filter(doc => !cursor || compare(doc, cursor) > 0)
            .sort(compare)
            .slice(0, maximum);
        return {docs};
      },
      onSnapshot(callback) {
        const publish = () => this.get().then(callback);
        db.watchers.add(publish); queueMicrotask(publish);
        return () => db.watchers.delete(publish);
      },
    });
    return {orderBy: (field, direction) => query(field, direction),
      where: (field, operator, value) => query().where(field, operator, value),
      doc(id) {
        const ref = {id, path: path + "/" + id,
          async get() { return db.snapshot(ref); },
          async set(value, options = {}) {
            db.rows.set(ref.path, structuredClone(options.merge ? {...db.rows.get(ref.path), ...value} : value)); db.changed();
          },
          collection(name) { return db.collection(ref.path + "/" + name); },
          onSnapshot(callback) {
            const publish = () => callback(db.snapshot(ref));
            db.watchers.add(publish); queueMicrotask(publish);
            return () => db.watchers.delete(publish);
          }};
        return ref;
      }};
  }
  runTransaction(callback) {
    const operation = this.tail.then(async () => {
      const writes = [];
      const result = await callback({
        get: async (ref) => { assert.equal(writes.length, 0); return this.snapshot(ref); },
        set: (ref, value) => writes.push([ref.path, structuredClone(value)]),
        update: (ref, value) => writes.push([ref.path, structuredClone({...this.rows.get(ref.path), ...value})]),
      });
      for (const [path, value] of writes) this.rows.set(path, value);
      this.changed(); return result;
    });
    this.tail = operation.catch(() => {}); return operation;
  }
}
const fakeAdmin = {firestore: {FieldValue: {serverTimestamp: () => "server-time"},
  Timestamp: {fromMillis: (value) => value}}};
module.exports = {ChatFakeDb, fakeAdmin};
