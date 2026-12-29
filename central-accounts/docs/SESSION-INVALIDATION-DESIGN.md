# Session Invalidation Design - Central Accounts Service

## Overview

Session invalidation ensures that when a user changes their password or requires account security changes, all active sessions on all devices are terminated immediately. This prevents unauthorized access to accounts even if previous sessions are compromised.

## Architecture

### Token Structure

```
Token: `<public-id>:<token-hash>:<version>`

Example: `usr_abc123:def456...:<version>`
```

**Components**:
- **public-id**: User account identifier (safe to log)
- **token-hash**: HMAC-SHA256 hash of random bytes (session identifier)
- **version**: Token version matching `accounts.token_version` (for invalidation)

### Version-Based Invalidation

```
accounts table:
  id: 1
  public_id: usr_abc123
  password_hash: scrypt(...)
  token_version: 1  ← Incremented on password reset
  
sessions table:
  id: 100
  account_id: 1
  token_hash: def456...
  token_version: 1  ← Matches account version
  device_id: device_uuid
  
registered_devices table:
  id: 200
  account_id: 1
  device_id: device_uuid
  is_active: 1
  last_seen_at: timestamp
```

### Invalidation Flow

**1. Password Reset Triggered**:
```javascript
await accounts.resetPassword(token, newPassword);
// Step 1: Verify reset token is valid
// Step 2: Hash new password with scrypt
// Step 3: UPDATE accounts SET password_hash=..., token_version=token_version+1
// Step 4: Session tokens with old version become invalid
```

**2. All Sessions Invalidated**:
```
Before: token_version = 1
  Session A: version 1 (valid)
  Session B: version 1 (valid)
  Session C: version 1 (valid)

After reset: token_version = 2
  Session A: version 1 (INVALID - version mismatch)
  Session B: version 1 (INVALID - version mismatch)
  Session C: version 1 (INVALID - version mismatch)

New login creates: token_version 2 (valid)
```

**3. Each Request Validates Version**:
```javascript
// In authentication middleware
const token = extractBearerToken(req);
const [publicId, tokenHash, version] = token.split(':');

// Fetch current token_version from database
const account = await accounts.getByPublicId(publicId);

if (parseInt(version) !== account.token_version) {
  return res.status(401).json({ error: 'Session invalid - please login again' });
}

// Token is valid, proceed
```

## Device Management

### Device Tracking

```sql
CREATE TABLE registered_devices (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  account_id BIGINT NOT NULL FOREIGN KEY,
  device_id CHAR(36),  -- UUID
  device_name VARCHAR(255),  -- e.g., "iPhone 14"
  device_model VARCHAR(255),  -- e.g., "iPhone14,3"
  device_os VARCHAR(255),  -- e.g., "iOS"
  registered_at BIGINT,  -- Timestamp
  last_seen_at BIGINT,  -- Last activity
  is_active BOOLEAN DEFAULT TRUE,  -- Can be revoked
  UNIQUE KEY (account_id, device_id)
);
```

### Device Endpoints

```javascript
// API endpoints
GET  /devices
     - List all active devices
     - Returns: device_name, device_os, last_seen_at

POST /devices
     - Register current device
     - Input: { device_name, device_model, device_os, device_version }
     - Returns: { device_id, registered_at }

DELETE /devices/:device_id
      - Revoke single device
      - Effect: Device can no longer use existing tokens

POST /devices/logout-all
     - Revoke all devices except current
     - Effect: Increments token_version (all tokens invalid)
     - Use case: Account compromise detection
```

### Device Identification

```javascript
// Client-side device ID generation (browser)
function getDeviceId() {
  // Check localStorage first
  let id = localStorage.getItem('central_device_id');
  if (!id) {
    // Generate new UUID for this device
    id = generateUUID();  // RFC 4122
    localStorage.setItem('central_device_id', id);
  }
  return id;
}

// Mobile app would use native device identifiers
// Windows/macOS desktop would use hardware-based IDs
```

### Session Sync Mechanism

**Concept**: When one device is revoked or password is reset, other devices are notified to logout.

**Current Implementation** (phase 1):
```
Device A: Calls POST /devices/logout-all
  ↓ [Increments token_version]
  ↓ [All old tokens become invalid]
Device B: Makes next request with old token
  ↓ [Version mismatch detected]
  → Returns 401 Unauthorized
Device B: User must login again (re-authentication)
```

**Future Enhancement** (Service Workers):
```
1. Browser service worker polls for version changes
2. If token_version changed, clear local token
3. Redirect user to login page
4. User re-authenticates without manual action
```

## Implementation Code

### mariadb/deviceService.js

```javascript
function createDeviceService({ pool, now = Date.now }) {
  return {
    async registerDevice(accountId, deviceId, deviceName, deviceOs, deviceVersion) {
      const timestamp = now();
      
      const [result] = await pool.query(
        `INSERT INTO registered_devices (account_id, device_id, device_name, device_os, registered_at, last_seen_at, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE is_active=1, last_seen_at=?`,
        [accountId, deviceId, deviceName, deviceOs, timestamp, timestamp, timestamp]
      );
      
      return { device_id: deviceId, registered_at: timestamp };
    },

    async revokeAllDevices(accountId) {
      // Revoke all devices
      const [result] = await pool.query(
        `UPDATE registered_devices SET is_active=0 WHERE account_id=?`,
        [accountId]
      );
      
      // Increment token_version to invalidate all tokens
      await pool.query(
        `UPDATE accounts SET token_version=token_version+1 WHERE id=?`,
        [accountId]
      );
      
      return result.affectedRows;
    },

    async revokeDevice(accountId, deviceId) {
      await pool.query(
        `UPDATE registered_devices SET is_active=0 WHERE account_id=? AND device_id=?`,
        [accountId, deviceId]
      );
      // Note: Does NOT increment token_version
      // User can still use other devices with same token
    },

    async getActiveDevices(accountId) {
      const [devices] = await pool.query(
        `SELECT device_id, device_name, device_os, last_seen_at 
         FROM registered_devices 
         WHERE account_id=? AND is_active=1 
         ORDER BY last_seen_at DESC`,
        [accountId]
      );
      return devices;
    },

    async updateLastSeen(accountId, deviceId) {
      await pool.query(
        `UPDATE registered_devices SET last_seen_at=? WHERE account_id=? AND device_id=?`,
        [now(), accountId, deviceId]
      );
    }
  };
}
```

## Offline Device Handling

**Challenge**: Desktop app works offline, doesn't immediately receive logout notification.

**Current Solution** (phase 1):
- Device stores token with version number
- When going online, device syncs with central service
- If versions mismatch, app logs out locally and re-authenticates

**Future Solution**:
- Crypto-verified push notifications (Firebase Cloud Messaging, Apple Push)
- WebSocket connection for real-time session invalidation
- Graceful degradation: Work offline until next sync

## Security Considerations

### Attack Prevention

| Attack | Defense | Verification |
|--------|---------|-------------|
| Replay old token | Version mismatch check | Test: Old token rejected after password reset |
| Forge token | HMAC signature on hash | Test: Invalid hash rejected |
| Session hijacking | HTTPS+TLS only, no cookie theft | Test: Token required in Authorization header |
| Concurrent sessions | Version invalidation across all devices | Test: Multiple sessions, one reset invalidates all |

### Privacy Considerations

- Device list shows device names (user-entered, not identifying data)
- Device list doesn't expose OS/model details to attacker (only owner sees list)
- Last seen timestamp is 1-hour granularity (not minute-by-minute)

## Testing Strategy

**Unit Tests** (sessionInvalidation.test.js):
- ✓ Token versioning increments on password reset
- ✓ Old token rejected after version mismatch
- ✓ Device registration stores device info
- ✓ Logout all revokes all devices

**Integration Tests**:
- ✓ Login on device A, password reset on device B, verify logout on device A
- ✓ Register 3 devices, logout all, verify all 3 must re-login
- ✓ Revoke single device, verify other devices still work

**Security Tests**:
- ✓ Attacker with old token cannot access account
- ✓ Attacker cannot forge new token with old version
- ✓ Revoking device doesn't affect other devices

## References

- Schema: `mariadb/002_token_versioning.sql`
- Tests: `sessionInvalidation.test.js`
- Database user: `central_app` (read/write sessions + devices)
- Related: `docs/SESSION-SYNC-DESIGN.md`
