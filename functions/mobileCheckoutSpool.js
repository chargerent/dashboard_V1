/* eslint-env node */
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
// A local fsynced outbox protects timestamp-free MQTT return observations while
// Firestore or the network is unavailable. It contains hardware events, no cards/contact data.
function createReturnSpool(directory) {
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  function save(report) {
    const id = crypto.createHash('sha256').update(JSON.stringify(report)).digest('hex');
    const target = path.join(directory, `${id}.json`);
    if (!fs.existsSync(target)) {
      const temporary = `${target}.tmp`, fd = fs.openSync(temporary, 'w', 0o600);
      try {fs.writeFileSync(fd, JSON.stringify(report)); fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
      fs.renameSync(temporary, target);
      const parent = fs.openSync(directory, 'r'); try {fs.fsyncSync(parent);} finally {fs.closeSync(parent);}
    }
    return id;
  }
  function pending() {return fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).slice(0, 100)
    .map(name => ({id: name.slice(0, -5), report: JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))}));}
  function acknowledge(id) {if (/^[a-f0-9]{64}$/.test(id)) fs.rmSync(path.join(directory, `${id}.json`), {force: true});}
  return {save, pending, acknowledge};
}
module.exports = {createReturnSpool};
