# Password Reset Session Invalidation System Design

## Executive Summary

This document describes the Password Reset Session Invalidation System designed to address a critical security vulnerability where local device sessions remain valid after a user's password is reset.

**Vulnerability:** Users could reset their password on one device, but devices with previously-issued session tokens would continue to work indefinitely without being logged out.

**Solution:** Implement token versioning where each account has a version number that increments on every password reset. All API requests validate that the client's token version matches the account's current version. Mismatched versions result in immediate session invalidation across all devices.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     Password Reset Event                    │
├─────────────────────────────────────────────────────────────┤
│  User changes password via /reset-password endpoint         │
└───────────────────────────┬─────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│          Central Account Service (central-accounts)         │
├─────────────────────────────────────────────────────────────┤
│  1. Validate token & password                               │
│  2. Hash new password                                       │
│  3. UPDATE accounts SET token_version = token_version + 1  │
│  4. DELETE FROM sessions WHERE account_id = ?              │
│  5. DELETE FROM registered_devices WHERE account_id = ?    │
│  6. Return success                                          │
└───────────────────────────┬─────────────────────────────────┘
                            │
                            ▼
                   ┌────────────────────┐
                   │  Device Receives   │
                   │  API Response 401  │
                   │  (token_version    │
                   │   mismatch)        │
                   └────────────────────┘
                            │
              ┌─────────────┼─────────────┐
              │             │             │
              ▼             ▼             ▼
        ┌──────────┐  ┌──────────┐  ┌──────────┐
        │ Device A │  │ Device B │  │ Device C │
        └──────────┘  └──────────┘  └──────────┘
              │             │             │
              └─────────────┼─────────────┘
                            │
                 ┌──────────▼──────────┐
                 │  All Devices Clear  │
                 │  Local Sessions &   │
                 │  Show Login Screen  │
                 └────────────────────┘
```

## System Components

### 1. Token Versioning Strategy

**Account Token Version:**
- Added to `accounts` table as `token_version` (INT, default 1)
- Incremented on every password reset, password change, or explicit session revocation
- Immutable for the lifetime of the account (never decrements)
- Part of session creation and validation

**Session Token Structure:**
- Existing JWT structure unchanged
- Session response now includes current `token_version`
- Clients store `token_version` locally alongside session token

**Validation Flow:**
```
Client makes API request with Bearer token
         │
         ▼
Backend extracts token & validates signature
         │
         ▼
Backend queries account's current token_version
         │
         ▼
Backend compares client's version with account's version
         │
    ┌────┴────┐
    │          │
 MATCH    MISMATCH
    │          │
    ▼          ▼
 Process   Return 401
 Request   with version
           in response
    │          │
    └────┬────┘
         │
    ┌────▼────┐
    │ Client   │
    │ Clears   │
    │ Session  │
    └─────────┘
```

### 2. Device Registration & Tracking

**Purpose:**
- Track all active devices per account
- Enable individual device revocation
- Support "log out all devices" feature
- Audit trail for security investigations

**Data Model:**
```
registered_devices:
  - id (PK)
  - account_id (FK)
  - device_id (UUID, generated locally)
  - device_name (friendly name)
  - device_model (e.g., "iPhone 14")
  - device_os (e.g., "iOS 17.1")
  - last_seen_at (BIGINT, milliseconds)
  - registered_at (BIGINT, milliseconds)
  - is_active (BOOLEAN)
```

**Device ID Generation:**
- Generated locally on client using `crypto.randomUUID()`
- Not transmitted during authentication
- Persistent: stored in device's SecureStore
- Unique per physical device

**Registration Process:**
1. Client logs in successfully
2. Backend returns session with `token_version` and `device_id` (optional)
3. Client registers device: `POST /devices/register` with device_id, device_name, device_model, device_os
4. Backend stores registration and returns device_id confirmation
5. Client stores device_id locally for future reference

### 3. Cross-Device Session Sync Mechanism

**Synchronization Strategy: Validation on Each Request**

Design rationale:
- **Simple:** No complex event systems or message queues
- **Reliable:** Works even if device was offline during password reset
- **Immediate:** Device detects invalidation on next API call
- **Stateless:** No server-side connection tracking needed

**Flow:**
1. Device stores session token + token_version locally
2. On API request, device sends token in Authorization header
3. Backend validates token signature and queries current account token_version
4. If versions match: process request normally
5. If versions don't match:
   - Return 401 Unauthorized
   - Response includes `code: "SESSION_INVALIDATED"` and current `token_version`
   - Device receives 401, clears local session, redirects to login
6. Device can re-authenticate to get new session with new token_version

**Advantages:**
- Catches all types of session invalidation (password reset, explicit revocation, etc.)
- Works for offline devices: invalidation detected when device reconnects
- Minimal server overhead (one additional DB query per request)
- Backward compatible: devices without version validation still work temporarily

**Optional: Background Polling**

For even faster catch (devices don't have to wait for API request):
- Device runs background task that polls `GET /status` periodically
- Returns current `token_version` and account state
- If version mismatches locally stored version, clear session immediately
- Recommend 5-15 minute polling interval to balance timeliness with server load

**Endpoints:**

```
GET /status (public, no auth required)
  Returns: { token_version: 42, session_state: 'active'|'invalidated' }

GET /check-token-version (requires auth)
  Params: token_version (client's current version)
  Returns: { current_version: 42, matches: true|false }

POST /devices/register (requires auth)
  Body: { device_id, device_name, device_model, device_os }
  Returns: { device_id, registered_at }

GET /devices (requires auth)
  Returns: { devices: [...] }

DELETE /devices/:device_id (requires auth)
  Returns: { success: true }

POST /logout-all-devices (requires auth)
  Returns: { success: true, invalidated_count: 5 }
```

### 4. Device Revocation Flow

**Individual Device Revocation:**
```
Admin/User clicks "Remove Device"
         │
         ▼
Client: DELETE /devices/:device_id
         │
         ▼
Backend increments account token_version
         │
         ▼
Backend marks device as inactive
         │
         ▼
Client: Clears session on 401 response
         │
         ▼
Next API request from that device: 401
```

**Bulk Logout All Devices:**
```
User clicks "Logout All Devices"
         │
         ▼
Client: POST /logout-all-devices (with current session)
         │
         ▼
Backend increments account token_version
         │
         ▼
Backend marks ALL devices as inactive
         │
         ▼
Backend returns success (invalidates ALL sessions including current)
         │
         ▼
All devices receive 401 on next request
         │
         ▼
All devices clear sessions & redirect to login
```

## Implementation Details

### Database Schema (MariaDB)

```sql
-- Add token_version to existing accounts table
ALTER TABLE accounts ADD COLUMN token_version INT DEFAULT 1 NOT NULL;

-- Create registered_devices table (central-accounts)
CREATE TABLE registered_devices (
  id INT PRIMARY KEY AUTO_INCREMENT,
  account_id INT NOT NULL,
  device_id VARCHAR(36) NOT NULL,
  device_name VARCHAR(255),
  device_model VARCHAR(255),
  device_os VARCHAR(255),
  last_seen_at BIGINT NOT NULL,
  registered_at BIGINT NOT NULL,
  is_active BOOLEAN DEFAULT TRUE,
  UNIQUE KEY unique_device_per_account (account_id, device_id),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX idx_account_active ON registered_devices(account_id, is_active);

-- For backend (Prisma)
-- Model in prisma.schema:
model RegisteredDevice {
  id        Int     @id @default(autoincrement())
  userId    Int
  deviceId  String  @db.VarChar(36)
  deviceName String? @db.VarChar(255)
  deviceModel String? @db.VarChar(255)
  deviceOs  String? @db.VarChar(255)
  lastSeenAt BigInt
  registeredAt BigInt
  isActive  Boolean @default(true)
  user      User    @relation(fields: [userId], references: [id], onDelete: Cascade)
  
  @@unique([userId, deviceId])
  @@index([userId, isActive])
}
```

### Session Response Format

**Before (current):**
```json
{
  "id": "user_123",
  "email": "user@example.com",
  "token": "eyJhbGc...",
  "expiresAt": 1704067200000
}
```

**After (new):**
```json
{
  "id": "user_123",
  "email": "user@example.com",
  "token": "eyJhbGc...",
  "expiresAt": 1704067200000,
  "token_version": 42
}
```

### Error Response Format

**When token_version mismatches (401):**
```json
{
  "error": "Session invalidated. Please log in again.",
  "code": "SESSION_INVALIDATED",
  "current_token_version": 43,
  "client_token_version": 42
}
```

## Deployment Strategy

### Phase 1: Preparation
1. Create database schema (token_version column, registered_devices table)
2. Run migration on central-accounts database
3. Set initial token_version = 1 for all existing accounts
4. Deploy backend code without enforcement (log mismatches only)

### Phase 2: Backend Deployment
1. Deploy central-accounts changes (increment token_version on password reset)
2. Deploy backend middleware (validate token_version, handle mismatches)
3. Deploy device management endpoints (/devices, /logout-all-devices)
4. Monitor validation failure rates, false positives

### Phase 3: Mobile Deployment
1. Deploy client-side token_version validation
2. Deploy device registration on login
3. Deploy device management UI
4. Monitor for 401 error rates, session invalidation success

### Phase 4: Gradual Enforcement
1. Week 1: Monitor metrics, debug issues
2. Week 2: Enable enforcement for new sessions (old sessions still work)
3. Week 3: Enforce for all sessions (force re-login)
4. Week 4: Cleanup old unversioned sessions

## Monitoring & Alerting

**Key Metrics:**
- `session_invalidation_count` (number of sessions invalidated)
- `token_version_mismatch_rate` (% of requests with mismatches)
- `device_registration_success_rate`
- `password_reset_logout_success_rate`

**Alerts:**
- Alert if `token_version_mismatch_rate > 5%` (possible client bug)
- Alert if `session_invalidation_count` spikes unexpectedly
- Alert if device registration failures exceed 1%

## Testing Strategy

### Unit Tests
- Token version comparison logic
- Password reset increments version
- Session response includes version

### Integration Tests
```
Scenario 1: Multi-device password reset
  1. Device A, B, C logged in
  2. Device A resets password
  3. All devices' next API request returns 401
  4. All devices clear session and redirect to login

Scenario 2: Offline device during reset
  1. Device A offline, Device B, C online
  2. Device B/C reset password on Device B
  3. Device A comes online after 2 hours
  4. Device A's next API request returns 401
  5. Device A clears session and redirects to login

Scenario 3: Individual device revocation
  1. Device A, B, C logged in
  2. Device B revokes Device C
  3. Device C's next API request returns 401
  4. Device A and B continue working
  5. Device C logs back in with same account

Scenario 4: Logout all devices
  1. Device A, B, C logged in
  2. Device A clicks "Logout All Devices"
  3. All 3 devices receive 401 on next request
  4. All 3 devices redirect to login
  5. Device A can re-login normally
```

### Stress Tests
- 1000 rapid password resets
- 500 concurrent devices on same account
- High concurrency device registration/revocation

## Security Considerations

### Threat Model Addressed
1. **Physical device theft after password reset** ✓
   - Attacker steals device but user resets password
   - Attacker's sessions invalidated immediately
   - Attacker cannot access account without new password

2. **Compromised session token** ✓
   - Attacker steals old session token
   - User changes password
   - Old token becomes invalid
   - Attacker cannot use stolen token

3. **Malware creating persistent sessions** ✓
   - Malware stores session token in app cache
   - User resets password
   - Malware's sessions become invalid
   - Malware needs new credentials to maintain access

### Limitations
- Does not prevent new password compromise
- Does not detect compromised passwords proactively
- Requires user to notice unusual device list
- Offline device may not catch invalidation for extended time (until reconnect)

### Best Practices
- Devices should refresh token_version at least daily
- Encourage users to review device list regularly
- Implement rate limiting on password reset attempts
- Log all password resets and device invalidations for audit trail
- Alert users to unusual account activity

## Rollback Plan

If critical issue discovered:

1. **Immediate:** Disable version validation in backend (log but don't enforce)
2. **Short-term:** Keep unversioned sessions working indefinitely
3. **Investigation:** Gather logs, identify root cause
4. **Fix:** Deploy corrected code
5. **Re-enable:** Gradually enable enforcement again

**Rollback commands:**
```bash
# Disable version validation (keep accepting old sessions)
# In backend middleware, change from throwing to logging:
if (clientVersion !== currentVersion) {
  logger.warn('Version mismatch', { clientVersion, currentVersion });
  // Don't throw, let request proceed
}

# Keep old sessions working
# Don't auto-clear session on version mismatch
```

## Migration Guide

### For Existing Sessions
1. Sessions created before this feature will have no stored `token_version`
2. Treat missing version as "not yet validated"
3. On first API request, return version and require re-auth if necessary
4. Send notification to user: "Please log in again for security update"
5. After 30 days, force re-login for all old sessions

### For Administrators
1. Create token_version column (all accounts start at version 1)
2. Create registered_devices table (initially empty)
3. Deploy changes gradually with monitoring
4. Update documentation and runbooks
5. Train support team on new features

## Operational Procedures

### Password Reset Investigation
```
If user reports "password reset didn't log out old devices":
  1. Check if password reset was successful: verify password_hash in DB changed
  2. Check if token_version was incremented: SELECT token_version FROM accounts WHERE id = ?
  3. Check device registrations: SELECT * FROM registered_devices WHERE account_id = ?
  4. Check if devices made API requests after reset: check logs for 401 responses
  5. If devices didn't get 401, restart them or notify user to restart app
```

### Revoking Specific Device
```
DELETE FROM registered_devices WHERE account_id = ? AND device_id = ?;
UPDATE accounts SET token_version = token_version + 1 WHERE id = ?;
```

## References

- OWASP Session Management: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- Token Versioning Pattern: Similar to "token versioning" in Okta, AWS IAM
- CWE-384: Session Fixation: https://cwe.mitre.org/data/definitions/384.html

## Document History

- v1.0 (2026-12-29): Initial design
  - Token versioning strategy
  - Device registration and tracking
  - Cross-device synchronization
  - Session invalidation flow
  - Implementation details
  - Deployment and monitoring strategies
