import assert from 'node:assert/strict';
import test from 'node:test';
import {acceptTunnelCheck, tunnelIsUp, verifiedTunnel} from '../src/utils/tunnelVerification.js';

for (const [type, station] of [['ssh', 'FR0074'], ['ssh', 'FR0139'], ['ngrok', 'CA1000']]) {
  const action = type + ' status';
  const reply = {action, requestId: 'current', status: 1, tunnelConnected: true};
  const pending = () => new Map([[action + station, {requestId: 'current', sent: 1000}]]);

  test(station + ' stored flags, generic connection and command acknowledgements are not proof', () => {
    const stored = {[type]: true, connected: true};
    assert.equal(verifiedTunnel(stored, 1500), false);
    assert.equal(verifiedTunnel({...reply, checkedAt: 0}, 1500), false);
    assert.equal(tunnelIsUp({...stored, tunnelConnected: false}), false);
    assert.equal(acceptTunnelCheck(pending(), {...reply, ...stored, tunnelConnected: undefined}, station, 1500), false);
  });

  test(station + ' only the pending, timely, successful check can verify the tunnel', () => {
    const checks = pending();
    for (const invalid of [{requestId: 'old'}, {status: 0}, {action: type + ' connect'}, {tunnelConnected: 'true'}]) {
      assert.equal(acceptTunnelCheck(checks, {...reply, ...invalid}, station, 1500), false);
    }
    assert.equal(acceptTunnelCheck(checks, reply, 'wrong', 1500), false);
    assert.equal(acceptTunnelCheck(checks, reply, station, 11001), false);
    assert.equal(acceptTunnelCheck(checks, reply, station, 1500), true);
    assert.equal(acceptTunnelCheck(checks, reply, station, 1501), false);
    const proof = {tunnelConnected: tunnelIsUp(reply), checkedAt: 1500};
    assert.equal(verifiedTunnel(proof, 1501), true);
    assert.equal(verifiedTunnel(proof, 71500), false);
    assert.equal(verifiedTunnel(proof, 1499), false);
  });
}
