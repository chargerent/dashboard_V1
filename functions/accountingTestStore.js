/* eslint-env node */
// Transactional in-memory adapter for accounting tests. No production connection.
function createAccountingTestStore() {
  let documents = new Map();
  let serial = Promise.resolve();
  let nextId = 0;
  const snap = (path, source = documents) => ({id: path.split("/").at(-1), exists: source.has(path), data: () => structuredClone(source.get(path))});
  function query(path, filters = [], maximum = Infinity) {
    return {path, filters, maximum,
      doc: (id = `auto_${++nextId}`) => reference(`${path}/${id}`),
      where: (field, op, value) => { if (!["==", "in"].includes(op)) throw new Error("Unsupported test query"); return query(path, [...filters, [field, op, value]], maximum); },
      orderBy() { return this; },
      limit: (n) => query(path, filters, n),
      async get() { return readQuery(this, documents); },
    };
  }
  function readQuery(ref, source) {
    return {docs: [...source.keys()].filter((key) => key.startsWith(`${ref.path}/`) && key.split("/").length === ref.path.split("/").length + 1)
      .filter((key) => ref.filters.every(([field, op, value]) => op === "in" ? value.includes(source.get(key)[field]) : source.get(key)[field] === value)).slice(0, ref.maximum).map((key) => snap(key, source))};
  }
  function reference(path) { return {path, id: path.split("/").at(-1), collection: (name) => query(`${path}/${name}`), get: async () => snap(path)}; }
  const db = {collection: (name) => query(name), runTransaction(handler) {
    const task = serial.then(async () => {
      const copy = structuredClone(documents);
      let writing = false;
      const transaction = {
        async get(ref) { if (writing) throw new Error("Firestore reads must precede writes"); return ref.filters ? readQuery(ref, copy) : snap(ref.path, copy); },
        set(ref, value, options = {}) { writing = true; copy.set(ref.path, options.merge ? {...copy.get(ref.path), ...structuredClone(value)} : structuredClone(value)); },
      };
      const result = await handler(transaction);
      documents = copy;
      return result;
    });
    serial = task.catch(() => {});
    return task;
  }};
  return {db, documents: () => [...documents].map(([path, value]) => ({path, ...structuredClone(value)}))};
}
module.exports = {createAccountingTestStore};
