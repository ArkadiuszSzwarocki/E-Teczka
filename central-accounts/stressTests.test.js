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
  const email = `stress-test-${Date.now()}-${Math.random()}@example.com`;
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

test('Stress: Many devices concurrent registration', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const DEVICE_COUNT = 50;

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

  await t.test(`Register ${DEVICE_COUNT} devices concurrently`, async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-device-${i}-${Date.now()}`,
          device_name: `Stress Device ${i}`,
          device_model: `Model${i % 5}`,
          device_os: `OS${i % 3}`
        })
      );
    }

    const results = await Promise.all(promises);
    const duration = Date.now() - start;

    assert.strictEqual(results.length, DEVICE_COUNT, `${DEVICE_COUNT} registrations completed`);
    console.log(`  Registered ${DEVICE_COUNT} devices in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per device)`);

    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, DEVICE_COUNT, `${DEVICE_COUNT} devices in database`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: Rapid password resets', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const RESET_COUNT = 20;

  await t.test('Setup', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    // Register 5 devices
    for (let i = 0; i < 5; i++) {
      await deviceService.registerDevice(accountId, {
        device_id: `stress-rapid-${i}-${Date.now()}`,
        device_name: `Device ${i}`,
        device_model: 'TestModel',
        device_os: 'TestOS'
      });
    }
  });

  await t.test(`Perform ${RESET_COUNT} password resets rapidly`, async () => {
    const start = Date.now();
    
    for (let i = 0; i < RESET_COUNT; i++) {
      await accounts.resetPassword(accountId);
    }

    const duration = Date.now() - start;
    const finalVersion = await deviceService.getAccountTokenVersion(accountId);

    assert.strictEqual(finalVersion, RESET_COUNT + 1, `Final token version is ${RESET_COUNT + 1}`);
    console.log(`  Performed ${RESET_COUNT} password resets in ${duration}ms (${(duration / RESET_COUNT).toFixed(2)}ms per reset)`);
  });

  await t.test('All devices invalidated after rapid resets', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices inactive after resets');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: Session issuance with many devices', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const DEVICE_COUNT = 30;

  await t.test('Setup: Register many devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-session-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Issue sessions for ${DEVICE_COUNT} devices concurrently`, async () => {
    const devices = await deviceService.listDevices(accountId);
    const start = Date.now();

    const sessionPromises = devices.map(device =>
      accounts.issueSession(accountId, device.device_id)
    );

    const sessions = await Promise.all(sessionPromises);
    const duration = Date.now() - start;

    assert.strictEqual(sessions.length, DEVICE_COUNT, `${DEVICE_COUNT} sessions issued`);
    assert(sessions.every(s => s.token && s.expiresAt), 'All sessions have tokens and expiry');
    
    console.log(`  Issued ${DEVICE_COUNT} sessions in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per session)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: Device revocation with many devices', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const DEVICE_COUNT = 25;

  await t.test('Setup: Register many devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-revoke-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Revoke ${DEVICE_COUNT} devices concurrently`, async () => {
    const devices = await deviceService.listDevices(accountId);
    const start = Date.now();

    const revokePromises = devices.map(device =>
      deviceService.revokeDevice(accountId, device.device_id)
    );

    await Promise.all(revokePromises);
    const duration = Date.now() - start;

    console.log(`  Revoked ${DEVICE_COUNT} devices in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per revocation)`);

    const remaining = await deviceService.listDevices(accountId);
    const activeCount = remaining.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices revoked');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: Logout all with many devices', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const DEVICE_COUNT = 40;

  await t.test('Setup: Register many devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-logout-all-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Logout all ${DEVICE_COUNT} devices`, async () => {
    const start = Date.now();
    const result = await deviceService.logoutAllDevices(accountId);
    const duration = Date.now() - start;

    assert.strictEqual(result.invalidated_count, DEVICE_COUNT, `${DEVICE_COUNT} devices invalidated`);
    console.log(`  Logged out ${DEVICE_COUNT} devices in ${duration}ms`);
  });

  await t.test('Verify all inactive and version incremented', async () => {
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

test('Stress: Interleaved operations (high concurrency)', async (t) => {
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

  await t.test('Mix registrations, sessions, revocations, and resets', async () => {
    const start = Date.now();
    
    const operations = [];
    
    // Add 20 concurrent operations
    for (let i = 0; i < 20; i++) {
      if (i % 4 === 0) {
        // Register device
        operations.push(
          deviceService.registerDevice(accountId, {
            device_id: `stress-mixed-${i}-${Date.now()}`,
            device_name: `Device ${i}`,
            device_model: 'TestModel',
            device_os: 'TestOS'
          })
        );
      } else if (i % 4 === 1) {
        // Issue session
        operations.push(
          (async () => {
            const devices = await deviceService.listDevices(accountId);
            if (devices.length > 0) {
              return await accounts.issueSession(accountId, devices[0].device_id);
            }
            return null;
          })()
        );
      } else if (i % 4 === 2) {
        // List devices
        operations.push(deviceService.listDevices(accountId));
      } else {
        // Password reset every 5 operations
        if (i === 15) {
          operations.push(accounts.resetPassword(accountId));
        }
      }
    }

    const results = await Promise.all(operations);
    const duration = Date.now() - start;

    console.log(`  Completed 20 mixed operations in ${duration}ms`);
    
    // Verify system is in consistent state
    const devices = await deviceService.listDevices(accountId);
    assert.ok(devices.length > 0, 'Devices registered');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: List and filter with many devices', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;
  const DEVICE_COUNT = 100;

  await t.test('Setup: Register 100 devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-list-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: `Model${i % 10}`,
          device_os: `OS${i % 3}`
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test('List all devices 50 times concurrently', async () => {
    const start = Date.now();
    
    const listPromises = Array(50).fill(null).map(() =>
      deviceService.listDevices(accountId)
    );

    const results = await Promise.all(listPromises);
    const duration = Date.now() - start;

    assert(results.every(r => r.length === DEVICE_COUNT), 'All queries returned correct count');
    console.log(`  Listed ${DEVICE_COUNT} devices 50 times in ${duration}ms (${(duration / 50).toFixed(2)}ms per list)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});

test('Stress: Password reset performance with device cleanup', async (t) => {
  const pool = await setupTestDb();
  let accountId;
  let accounts;
  let deviceService;

  await t.test('Setup: Register 50 devices', async () => {
    accounts = createMariaEmailAccounts({
      pool,
      sendVerification: async () => {},
      sendPasswordReset: async () => {},
      now: () => Date.now()
    });
    deviceService = createDeviceService(pool);
    accountId = await setupTestAccount(pool, accounts);
    
    const promises = [];
    for (let i = 0; i < 50; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-perf-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test('Password reset with 50 devices (marks all inactive)', async () => {
    const start = Date.now();
    await accounts.resetPassword(accountId);
    const duration = Date.now() - start;

    console.log(`  Password reset with 50 devices took ${duration}ms`);

    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices marked inactive');

    // This should be reasonably fast (< 1 second for 50 devices)
    assert(duration < 1000, `Reset performance acceptable (${duration}ms)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(pool, accountId);
    await pool.end();
  });
});


test('Stress: Many devices concurrent registration', async (t) => {
  let accountId;
  const DEVICE_COUNT = 50;

  await t.test('Setup', async () => {
    accountId = await setupTestAccount();
  });

  await t.test(`Register ${DEVICE_COUNT} devices concurrently`, async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-device-${i}-${Date.now()}`,
          device_name: `Stress Device ${i}`,
          device_model: `Model${i % 5}`,
          device_os: `OS${i % 3}`
        })
      );
    }

    const results = await Promise.all(promises);
    const duration = Date.now() - start;

    assert.strictEqual(results.length, DEVICE_COUNT, `${DEVICE_COUNT} registrations completed`);
    console.log(`  Registered ${DEVICE_COUNT} devices in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per device)`);

    const devices = await deviceService.listDevices(accountId);
    assert.strictEqual(devices.length, DEVICE_COUNT, `${DEVICE_COUNT} devices in database`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Rapid password resets', async (t) => {
  let accountId;
  const RESET_COUNT = 20;

  await t.test('Setup', async () => {
    accountId = await setupTestAccount();
    
    // Register 5 devices
    for (let i = 0; i < 5; i++) {
      await deviceService.registerDevice(accountId, {
        device_id: `stress-rapid-${i}-${Date.now()}`,
        device_name: `Device ${i}`,
        device_model: 'TestModel',
        device_os: 'TestOS'
      });
    }
  });

  await t.test(`Perform ${RESET_COUNT} password resets rapidly`, async () => {
    const start = Date.now();
    
    for (let i = 0; i < RESET_COUNT; i++) {
      await resetPassword(accountId);
    }

    const duration = Date.now() - start;
    const finalVersion = await deviceService.getAccountTokenVersion(accountId);

    assert.strictEqual(finalVersion, RESET_COUNT + 1, `Final token version is ${RESET_COUNT + 1}`);
    console.log(`  Performed ${RESET_COUNT} password resets in ${duration}ms (${(duration / RESET_COUNT).toFixed(2)}ms per reset)`);
  });

  await t.test('All devices invalidated after rapid resets', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices inactive after resets');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Session issuance with many devices', async (t) => {
  let accountId;
  const DEVICE_COUNT = 30;

  await t.test('Setup: Register many devices', async () => {
    accountId = await setupTestAccount();
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-session-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Issue sessions for ${DEVICE_COUNT} devices concurrently`, async () => {
    const devices = await deviceService.listDevices(accountId);
    const start = Date.now();

    const sessionPromises = devices.map(device =>
      issueSession(accountId, device.device_id)
    );

    const sessions = await Promise.all(sessionPromises);
    const duration = Date.now() - start;

    assert.strictEqual(sessions.length, DEVICE_COUNT, `${DEVICE_COUNT} sessions issued`);
    assert(sessions.every(s => s.token && s.expiresAt), 'All sessions have tokens and expiry');
    
    console.log(`  Issued ${DEVICE_COUNT} sessions in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per session)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Device revocation with many devices', async (t) => {
  let accountId;
  const DEVICE_COUNT = 25;

  await t.test('Setup: Register many devices', async () => {
    accountId = await setupTestAccount();
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-revoke-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Revoke ${DEVICE_COUNT} devices concurrently`, async () => {
    const devices = await deviceService.listDevices(accountId);
    const start = Date.now();

    const revokePromises = devices.map(device =>
      deviceService.revokeDevice(accountId, device.device_id)
    );

    await Promise.all(revokePromises);
    const duration = Date.now() - start;

    console.log(`  Revoked ${DEVICE_COUNT} devices in ${duration}ms (${(duration / DEVICE_COUNT).toFixed(2)}ms per revocation)`);

    const remaining = await deviceService.listDevices(accountId);
    const activeCount = remaining.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices revoked');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Logout all with many devices', async (t) => {
  let accountId;
  const DEVICE_COUNT = 40;

  await t.test('Setup: Register many devices', async () => {
    accountId = await setupTestAccount();
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-logout-all-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test(`Logout all ${DEVICE_COUNT} devices`, async () => {
    const start = Date.now();
    const result = await deviceService.logoutAllDevices(accountId);
    const duration = Date.now() - start;

    assert.strictEqual(result.invalidated_count, DEVICE_COUNT, `${DEVICE_COUNT} devices invalidated`);
    console.log(`  Logged out ${DEVICE_COUNT} devices in ${duration}ms`);
  });

  await t.test('Verify all inactive and version incremented', async () => {
    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices inactive');

    const tokenVersion = await deviceService.getAccountTokenVersion(accountId);
    assert.strictEqual(tokenVersion, 2, 'Token version incremented');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Interleaved operations (high concurrency)', async (t) => {
  let accountId;

  await t.test('Setup', async () => {
    accountId = await setupTestAccount();
  });

  await t.test('Mix registrations, sessions, revocations, and resets', async () => {
    const start = Date.now();
    
    const operations = [];
    
    // Add 20 concurrent operations
    for (let i = 0; i < 20; i++) {
      if (i % 4 === 0) {
        // Register device
        operations.push(
          deviceService.registerDevice(accountId, {
            device_id: `stress-mixed-${i}-${Date.now()}`,
            device_name: `Device ${i}`,
            device_model: 'TestModel',
            device_os: 'TestOS'
          })
        );
      } else if (i % 4 === 1) {
        // Issue session
        operations.push(
          (async () => {
            const devices = await deviceService.listDevices(accountId);
            if (devices.length > 0) {
              return await issueSession(accountId, devices[0].device_id);
            }
            return null;
          })()
        );
      } else if (i % 4 === 2) {
        // List devices
        operations.push(deviceService.listDevices(accountId));
      } else {
        // Password reset every 5 operations
        if (i === 15) {
          operations.push(resetPassword(accountId));
        }
      }
    }

    const results = await Promise.all(operations);
    const duration = Date.now() - start;

    console.log(`  Completed 20 mixed operations in ${duration}ms`);
    
    // Verify system is in consistent state
    const devices = await deviceService.listDevices(accountId);
    assert.ok(devices.length > 0, 'Devices registered');
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: List and filter with many devices', async (t) => {
  let accountId;
  const DEVICE_COUNT = 100;

  await t.test('Setup: Register 100 devices', async () => {
    accountId = await setupTestAccount();
    
    const promises = [];
    for (let i = 0; i < DEVICE_COUNT; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-list-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: `Model${i % 10}`,
          device_os: `OS${i % 3}`
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test('List all devices 50 times concurrently', async () => {
    const start = Date.now();
    
    const listPromises = Array(50).fill(null).map(() =>
      deviceService.listDevices(accountId)
    );

    const results = await Promise.all(listPromises);
    const duration = Date.now() - start;

    assert(results.every(r => r.length === DEVICE_COUNT), 'All queries returned correct count');
    console.log(`  Listed ${DEVICE_COUNT} devices 50 times in ${duration}ms (${(duration / 50).toFixed(2)}ms per list)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});

test('Stress: Password reset performance with device cleanup', async (t) => {
  let accountId;

  await t.test('Setup: Register 50 devices', async () => {
    accountId = await setupTestAccount();
    
    const promises = [];
    for (let i = 0; i < 50; i++) {
      promises.push(
        deviceService.registerDevice(accountId, {
          device_id: `stress-perf-${i}-${Date.now()}`,
          device_name: `Device ${i}`,
          device_model: 'TestModel',
          device_os: 'TestOS'
        })
      );
    }
    await Promise.all(promises);
  });

  await t.test('Password reset with 50 devices (marks all inactive)', async () => {
    const start = Date.now();
    await resetPassword(accountId);
    const duration = Date.now() - start;

    console.log(`  Password reset with 50 devices took ${duration}ms`);

    const devices = await deviceService.listDevices(accountId);
    const activeCount = devices.filter(d => d.is_active === 1).length;
    assert.strictEqual(activeCount, 0, 'All devices marked inactive');

    // This should be reasonably fast (< 1 second for 50 devices)
    assert(duration < 1000, `Reset performance acceptable (${duration}ms)`);
  });

  await t.test('Cleanup', async () => {
    await cleanupTestAccount(accountId);
  });
});
