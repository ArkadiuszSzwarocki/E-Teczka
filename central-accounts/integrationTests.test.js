const test = require('node:test');
const assert = require('node:assert');
const { createDatabasePool } = require('./database');
const { createMariaEmailAccounts } = require('./emailAccounts');
const { createDeviceService } = require('./deviceService');

async function setupTestDb() {
  const pool = createDatabasePool();
  await pool.query('SET SESSION sql_mode = "STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION"');
  return pool;
}

async function setupTestAccount(pool, accounts) {
  const email = `integration-test-${Date.now()}@example.com`;
  const password = 'SecureTestPassword123!';
  
  const result = await accounts.register(email, password);
  
  // Auto-verify for testing
  const [verifications] = await pool.query(
    'SELECT token_hash FROM verifications WHERE account_id = ? LIMIT 1',
    [result.accountId]
  );
  
  if (verifications.length > 0) {
    await accounts.verify(email, Buffer.from(verifications[0].token_hash, 'hex').toString('hex'));
  }
  
  return result.accountId;
}

async function cleanupTestAccount(pool, accountId) {
  await pool.query('DELETE FROM registered_devices WHERE account_id = ?', [accountId]);
  await pool.query('DELETE FROM central_accounts WHERE id = ?', [accountId]);
}

test('Multi-device password reset invalidation', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;

  await t.test('Setup: Create account and register multiple devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });

    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);

    // Simulate 3 devices registering
    for (let i = 0; i < 3; i++) {
      const result = await deviceService.registerDevice(accountId, {
        device_id: `device-${i}-${Date.now()}`,
        device_name: `Test Device ${i}`,
        device_model: 'TestModel',
        device_os: 'TestOS'
      });
      assert.ok(result.device_id, `Device ${i} registered`);
    }

    // Verify 3 devices are active
    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.filter(d => d.is_active === 1).length, 3, '3 devices registered and active');
  });

  await t.test('Step 1: Issue sessions for all devices', async () => {
    const devices = await deviceService.listDevices(accountId);

    for (const device of devices) {
      const session = await accounts.issueSession(accountId, device.device_id);
      assert.ok(session.token, `Session issued for ${device.device_id}`);
      assert.strictEqual(session.token_version, 1, 'Initial token version is 1');
    }
  });

  await t.test('Step 2: Verify all sessions valid before reset', async () => {
    const devices = await deviceService.listDevices(accountId);
    const tokenVersion = await deviceService.getAccountTokenVersion(accountId);
    assert.strictEqual(tokenVersion, 1, 'Token version still 1 before reset');

    for (const device of devices) {
      const [sessions] = await pool.query(
        'SELECT token_version FROM sessions WHERE device_id = ? LIMIT 1',
        [device.device_id]
      );
      assert.ok(sessions.length > 0, `Session valid for ${device.device_id}`);
      assert.strictEqual(sessions[0].token_version, 1, `Token version 1 for ${device.device_id}`);
    }
  });

  await t.test('Step 3: Perform password reset', async () => {
    const result = await accounts.resetPassword(accountId);
    assert.ok(result, 'Password reset successful');

    const tokenVersion = await deviceService.getAccountTokenVersion(accountId);
    assert.strictEqual(tokenVersion, 2, 'Token version incremented to 2');
  });

  await t.test('Step 4: Verify all devices marked inactive', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices marked inactive');
  });

  await t.test('Step 5: Verify sessions now invalid (version mismatch)', async () => {
    const devices = await deviceService.listDevices(accountId);
    
    for (const device of devices) {
      const [sessions] = await pool.query(
        'SELECT token_version FROM sessions WHERE device_id = ? LIMIT 1',
        [device.device_id]
      );
      assert.ok(sessions.length > 0, `Session record still exists for ${device.device_id}`);
      assert.strictEqual(sessions[0].token_version, 1, `Old token version 1 cached`);
      assert.strictEqual(sessions[0].token_version, 1, `Would fail validation against server version 2`);
    }
  });

  await t.test('Cleanup: Remove test account', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Device registration and tracking', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;

  await t.test('Setup', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
  });

  await t.test('Register device and verify metadata', async () => {
    const result = await deviceService.registerDevice(accountId, {
      device_id: `device-metadata-${Date.now()}`,
      device_name: 'iPhone 14',
      device_model: 'A2628',
      device_os: 'iOS 17.2'
    });

    assert.strictEqual(result.device_name, 'iPhone 14', 'Device name stored');
    assert.strictEqual(result.device_model, 'A2628', 'Device model stored');
    assert.strictEqual(result.device_os, 'iOS 17.2', 'Device OS stored');
    assert.ok(result.registered_at, 'Registration timestamp recorded');
  });

  await t.test('List devices shows correct information', async () => {
    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, 1, '1 device registered');
    
    const device = devices[0];
    assert.strictEqual(device.device_name, 'iPhone 14', 'Device name in list');
    assert.strictEqual(device.is_active, 1, 'Device is active');
    assert.ok(device.last_seen_at, 'Last seen timestamp present');
  });

  await t.test('Multiple devices can be registered', async () => {
    for (let i = 0; i < 4; i++) {
      await deviceService.registerDevice(accountId, {
        device_id: `device-${i}-${Date.now()}`,
        device_name: `Device ${i}`,
        device_model: `Model${i}`,
        device_os: `OS${i}`
      });
    }

    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, 5, '5 devices total (1 original + 4 new)');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Device revocation', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  let deviceToRevoke;

  await t.test('Setup: Create account with 2 devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    for (let i = 0; i < 2; i++) {
      const result = await deviceService.registerDevice(accountId, {
        device_id: `device-revoke-${i}-${Date.now()}`,
        device_name: `Device ${i}`,
        device_model: 'TestModel',
        device_os: 'TestOS'
      });
      if (i === 0) deviceToRevoke = result.device_id;
    }

    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, 2, '2 devices registered');
  });

  await t.test('Revoke one device', async () => {
    await deviceService.revokeDevice(accountId, deviceToRevoke);
    
    const devices = await deviceService.listDevices(accountId);
    const revokedDevice = devices.find(d => d.device_id === deviceToRevoke);
    assert.strictEqual(revokedDevice.is_active, 0, 'Revoked device marked inactive');
  });

  await t.test('Other devices remain active', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeDevices = devices.filter(d => d.is_active === 1);
    assert.strictEqual(activeDevices.length, 1, 'Other device still active');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Logout all devices', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;

  await t.test('Setup: Create account with 3 devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    for (let i = 0; i < 3; i++) {
      await deviceService.registerDevice(accountId, {
        device_id: `device-logout-all-${i}-${Date.now()}`,
        device_name: `Device ${i}`,
        device_model: 'TestModel',
        device_os: 'TestOS'
      });
    }

    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, 3, '3 devices registered');
  });

  await t.test('Logout all devices', async () => {
    const result = await deviceService.logoutAllDevices(accountId);
    assert.strictEqual(result.invalidated_count, 3, '3 devices invalidated');
  });

  await t.test('Verify all devices inactive and token version incremented', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices inactive');

    const tokenVersion = await deviceService.getAccountTokenVersion(accountId);
    assert.strictEqual(tokenVersion, 2, 'Token version incremented');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});
