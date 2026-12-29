'use strict';
const { hash, first, execute, transaction } = require('./dbHelpers');

function createDeviceService({ pool, now = Date.now }) {
  return {
    async registerDevice(accountId, deviceId, deviceName, deviceModel, deviceOs) {
      if (!deviceId || typeof deviceId !== 'string' || !/^[a-f0-9-]{36}$/.test(deviceId)) {
        throw new Error('INVALID_DEVICE_ID');
      }
      if (deviceName && (typeof deviceName !== 'string' || deviceName.length > 255)) {
        throw new Error('INVALID_DEVICE_NAME');
      }
      
      const timestamp = now();
      try {
        await execute(pool, 
          `INSERT INTO registered_devices 
           (account_id, device_id, device_name, device_model, device_os, registered_at, last_seen_at, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE 
           is_active = 1, last_seen_at = ?`,
          [accountId, deviceId, deviceName || null, deviceModel || null, deviceOs || null, timestamp, timestamp, timestamp]
        );
      } catch (error) {
        if (error.code === 'ER_NO_REFERENCED_ROW_2') throw new Error('ACCOUNT_NOT_FOUND');
        throw error;
      }
      
      return { device_id: deviceId, registered_at: timestamp };
    },

    async listDevices(accountId) {
      const rows = await pool.query(
        `SELECT device_id, device_name, device_model, device_os, registered_at, last_seen_at, is_active
         FROM registered_devices
         WHERE account_id = ?
         ORDER BY last_seen_at DESC`,
        [accountId]
      );
      return rows[0] || [];
    },

    async updateLastSeen(accountId, deviceId) {
      const timestamp = now();
      await execute(pool, 
        `UPDATE registered_devices 
         SET last_seen_at = ?, is_active = 1
         WHERE account_id = ? AND device_id = ?`,
        [timestamp, accountId, deviceId]
      );
    },

    async revokeDevice(accountId, deviceId) {
      await transaction(pool, async db => {
        // Verify device belongs to account
        const device = await first(db, 
          'SELECT id FROM registered_devices WHERE account_id = ? AND device_id = ? FOR UPDATE',
          [accountId, deviceId]
        );
        if (!device) throw new Error('DEVICE_NOT_FOUND');

        // Mark device as inactive
        await execute(db, 
          'UPDATE registered_devices SET is_active = 0 WHERE account_id = ? AND device_id = ?',
          [accountId, deviceId]
        );
      });
    },

    async revokeAllDevices(accountId) {
      await transaction(pool, async db => {
        // Increment token_version to invalidate all sessions
        await execute(db,
          'UPDATE accounts SET token_version = token_version + 1 WHERE id = ?',
          [accountId]
        );
        
        // Mark all devices as inactive
        const result = await execute(db,
          'UPDATE registered_devices SET is_active = 0 WHERE account_id = ?',
          [accountId]
        );
        
        return result.affectedRows;
      });
    },

    async getAccountTokenVersion(accountId) {
      const row = await first(pool,
        'SELECT token_version FROM accounts WHERE id = ?',
        [accountId]
      );
      if (!row) throw new Error('ACCOUNT_NOT_FOUND');
      return row.token_version;
    },

    async cleanupInactiveDevices(accountId, retentionMs = 90 * 24 * 60 * 60 * 1000) {
      const cutoff = now() - retentionMs;
      const result = await execute(pool,
        'DELETE FROM registered_devices WHERE account_id = ? AND is_active = 0 AND registered_at < ?',
        [accountId, cutoff]
      );
      return result.affectedRows;
    },

    async cleanupAllInactiveDevices(retentionMs = 90 * 24 * 60 * 60 * 1000) {
      const cutoff = now() - retentionMs;
      const result = await execute(pool,
        'DELETE FROM registered_devices WHERE is_active = 0 AND registered_at < ?',
        [cutoff]
      );
      return result.affectedRows;
    }
  };
}

module.exports = { createDeviceService };
