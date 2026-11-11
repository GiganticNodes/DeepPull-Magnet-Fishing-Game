import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_LOCAL_RPC_URL, localRpcPort, localRpcUrl } from '../../tasks/local-rpc.ts';

void describe('local node address', function () {
  void it('defaults to port 8545 on this machine', function () {
    assert.equal(localRpcUrl({}), DEFAULT_LOCAL_RPC_URL);
    assert.equal(localRpcUrl({ LOCAL_RPC_URL: '  ' }), DEFAULT_LOCAL_RPC_URL);
    assert.equal(localRpcPort({}), 8545);
  });

  void it('moves to the port of LOCAL_RPC_URL', function () {
    const environment = { LOCAL_RPC_URL: 'http://127.0.0.1:8547' };
    assert.equal(localRpcUrl(environment), 'http://127.0.0.1:8547');
    assert.equal(localRpcPort(environment), 8547);
  });

  void it('refuses an address on another machine', function () {
    assert.throws(() => localRpcPort({ LOCAL_RPC_URL: 'http://10.0.0.5:8545' }), /this machine/);
  });
});
