# Session Invalidation System: Deployment Guide

## Overview

This guide covers the deployment, operation, and rollback procedures for the Password Reset Session Invalidation System for E-Teczka. This system ensures that all active sessions across all devices are invalidated when a user resets their password.

## Architecture Summary

- **Token Versioning**: Each account has a `token_version` integer that increments on password reset
- **Device Registration**: Devices register themselves with unique IDs and metadata
- **Session Validation**: All API requests validate that the client's token version matches the account's current version
- **Cross-Device Sync**: Version mismatches trigger immediate session invalidation

## Pre-Deployment Checklist

- [ ] Database backup created
- [ ] central-accounts service backed up
- [ ] backend service backed up
- [ ] Mobile app build tested with new centralAccount.ts
- [ ] All tests passing (unit, integration, stress tests)
- [ ] Monitoring and alerting configured
- [ ] Rollback plan reviewed and tested
- [ ] Team trained on operational procedures

## Deployment Steps

### Phase 1: Database Migration (central-accounts)

**Timeline**: Low risk, requires minimal downtime

1. **Backup the database**
   ```bash
   # On the host running MariaDB
   mysqldump -u central_accounts_user -p central_accounts_db > central_accounts_backup_$(date +%Y%m%d_%H%M%S).sql
   ```

2. **Apply the migration**
   ```bash
   # Run the migration file
   mysql -u central_accounts_user -p central_accounts_db < mariadb/002_token_versioning.sql
   ```

   **What this does:**
   - Adds `token_version INT DEFAULT 1` column to `central_accounts` table
   - Creates `registered_devices` table with indices on:
     - `account_id` (lookup devices for account)
     - `device_id` (lookup device details)
     - `is_active` (filter active devices)
   - Sets `token_version = 1` for all existing accounts

3. **Verify migration success**
   ```sql
   -- Should return columns including token_version
   SHOW COLUMNS FROM central_accounts LIKE 'token_version';
   
   -- Should return table structure
   SHOW CREATE TABLE registered_devices;
   
   -- Should show all accounts have version 1
   SELECT COUNT(*) as count_version_1 FROM central_accounts WHERE token_version = 1;
   ```

### Phase 2: central-accounts Service Update

**Timeline**: ~5-10 minutes downtime or blue-green deployment

1. **Stop the current central-accounts service**
   ```bash
   # Docker
   docker-compose down
   
   # Or systemd
   systemctl stop central-accounts
   ```

2. **Deploy updated code**
   - emailAccounts.js: resetPassword() now increments token_version
   - accountService.js: Integrates deviceService
   - httpApp.js: New device management endpoints
   - deviceService.js: Device registration, tracking, revocation
   - deviceService test: Comprehensive test coverage

3. **Start the service**
   ```bash
   # Docker
   docker-compose up -d
   
   # Or systemd
   systemctl start central-accounts
   ```

4. **Verify service health**
   ```bash
   # Check status
   curl -s http://localhost:5000/health | jq .
   
   # Test device registration endpoint (requires auth token)
   curl -X POST http://localhost:5000/device/register \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"device_id":"test-123","device_name":"Test"}'
   ```

### Phase 3: Backend Service Update

**Timeline**: ~5 minutes downtime or zero-downtime deployment

1. **Build new backend**
   ```bash
   cd backend
   npm run build:dist
   ```

2. **Deploy code**
   - middleware/tokenVersionValidation.ts: Added
   - routes/centralAccount.ts: Device management endpoints added

3. **Restart backend service**
   ```bash
   systemctl restart backend
   # Or if using Docker
   docker-compose restart backend
   ```

4. **Verify endpoints**
   ```bash
   # Check central account routes
   curl -s http://localhost:3000/health | jq .
   
   # Test token version validation middleware
   curl -X GET http://localhost:3000/api/data \
     -H "Authorization: Bearer TOKEN" \
     -H "x-token-version: 1"
   ```

### Phase 4: Mobile App Update

**Timeline**: Progressive rollout recommended

1. **Build new mobile app** with updated centralAccount.ts
   - Includes device registration on login
   - Includes token version in sessions
   - Includes "Logout all devices" UI

2. **Test scenarios:**
   - Login on new device → device registers
   - Password reset on one device → all devices invalidated
   - Logout all devices → all inactive, can't use cache
   - Offline device reconnects → validation checks version

3. **Progressive rollout**
   - Deploy to 10% of users first
   - Monitor error rates and crashes
   - Wait 24 hours
   - Deploy to 50% of users
   - Wait 24 hours  
   - Deploy to 100%

4. **Monitor**
   - Session invalidation errors
   - Device registration failures
   - API version validation rejections

## Post-Deployment Verification

### Central Accounts

1. **Verify database state**
   ```sql
   -- Should show token versions
   SELECT id, email, token_version FROM central_accounts LIMIT 5;
   
   -- Should show registered devices
   SELECT COUNT(*) as total_devices FROM registered_devices;
   ```

2. **Test password reset flow**
   ```bash
   # 1. Register device
   curl -X POST http://localhost:5000/device/register \
     -H "Authorization: Bearer SESSION_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"device_id":"test-device","device_name":"Test Device"}'
   
   # 2. Record initial token version
   curl -X POST http://localhost:5000/device/token-version \
     -H "Authorization: Bearer SESSION_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{}' | jq .token_version
   
   # 3. Trigger password reset
   # (through normal flow or API)
   
   # 4. Verify version incremented
   curl -X POST http://localhost:5000/device/token-version \
     -H "Authorization: Bearer SESSION_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{}' | jq .token_version
   
   # 5. Verify device inactive
   curl -X POST http://localhost:5000/device/list \
     -H "Authorization: Bearer SESSION_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{}' | jq '.devices[] | select(.device_id=="test-device") | .is_active'
   ```

3. **Test device management endpoints**
   ```bash
   # List all devices
   curl -X POST http://localhost:5000/device/list \
     -H "Authorization: Bearer SESSION_TOKEN" -d '{}'
   
   # Revoke specific device
   curl -X DELETE http://localhost:5000/device/DEVICE_ID \
     -H "Authorization: Bearer SESSION_TOKEN"
   
   # Logout all devices
   curl -X POST http://localhost:5000/device/logout-all \
     -H "Authorization: Bearer SESSION_TOKEN" -d '{}'
   ```

### Backend

1. **Verify middleware integration**
   ```bash
   # Request with valid token version
   curl -X GET http://localhost:3000/api/data \
     -H "Authorization: Bearer TOKEN" \
     -H "x-token-version: 1"
   # Should succeed (200)
   
   # Request with invalid token version
   curl -X GET http://localhost:3000/api/data \
     -H "Authorization: Bearer TOKEN" \
     -H "x-token-version: 999"
   # Should fail with 401 SESSION_INVALIDATED
   ```

2. **Check logs for validation errors**
   ```bash
   tail -f /var/log/backend/app.log | grep -i "token_version"
   ```

### Mobile App

1. **Test device registration**
   - Install app
   - Login
   - Check central-accounts logs: should see `/device/register` call
   - Verify device appears in device list

2. **Test password reset scenario**
   - Device 1: Login, store session
   - Device 2: Login
   - Change password on Device 1
   - Verify Device 2: Session invalidated (401 or redirect to login)
   - Verify both devices: Can't use old token

3. **Test offline scenario**
   - Device 1: Login, enable airplane mode
   - Device 2: Password reset
   - Device 1: Go online
   - Verify Device 1: Attempts API call, gets 401 SESSION_INVALIDATED
   - App should redirect to login

## Monitoring and Alerting

### Key Metrics to Monitor

1. **Token validation failures**
   ```
   metric: api.token_validation_failures
   alert: > 10 per minute
   ```

2. **Device registration errors**
   ```
   metric: device.registration_errors
   alert: > 5 per minute
   ```

3. **Password reset duration**
   ```
   metric: password_reset_duration_ms
   alert: > 500ms (indicates slow device update)
   ```

4. **Active devices per account**
   ```
   metric: account.active_devices
   alert: > 100 (unusual activity)
   ```

### Sample Prometheus Queries

```prometheus
# Token validation failures
rate(api_token_validation_failures_total[5m]) > 0.1

# Device registration success rate
rate(device_registration_success_total[5m]) / rate(device_registration_attempts_total[5m]) < 0.95

# Session invalidation errors
rate(session_invalidation_errors_total[5m]) > 0.05
```

### Sample Alert Rules (Alertmanager)

```yaml
groups:
  - name: session_invalidation
    rules:
      - alert: HighTokenValidationFailureRate
        expr: rate(api_token_validation_failures_total[5m]) > 0.1
        for: 5m
        annotations:
          summary: "High token validation failures ({{ $value }}% per second)"
      
      - alert: DeviceRegistrationFailure
        expr: rate(device_registration_errors_total[5m]) > 0.05
        for: 10m
        annotations:
          summary: "Device registration failures detected"
      
      - alert: PasswordResetSlowness
        expr: histogram_quantile(0.95, password_reset_duration_ms) > 500
        for: 5m
        annotations:
          summary: "Password resets taking > 500ms (p95)"
```

## Operational Procedures

### Password Reset Troubleshooting

**Issue**: Users report being logged out unexpectedly

1. **Verify token_version incremented**
   ```sql
   SELECT id, email, token_version FROM central_accounts WHERE email = 'user@example.com';
   ```

2. **Check device status**
   ```sql
   SELECT device_id, device_name, is_active FROM registered_devices 
   WHERE account_id = 'USER_ACCOUNT_ID' 
   ORDER BY last_seen_at DESC;
   ```

3. **If devices still active after password reset**
   - Manually mark inactive: `UPDATE registered_devices SET is_active = 0 WHERE account_id = 'ID'`
   - Check logs for resetPassword errors

### Manual Device Logout

**If a device needs immediate logout:**

```bash
# Via API (use admin token)
curl -X DELETE http://localhost:5000/device/DEVICE_ID \
  -H "Authorization: Bearer ADMIN_TOKEN"

# Via SQL (emergency only)
UPDATE registered_devices SET is_active = 0 WHERE device_id = 'DEVICE_ID';
```

### Checking Session Status

```bash
# From central-accounts
mysql -e "SELECT device_id, is_active, last_seen_at FROM registered_devices WHERE account_id = 'USER_ID';"

# From backend (check if middleware would reject)
curl -H "Authorization: Bearer TOKEN" -H "x-token-version: 1" http://localhost:3000/api/data
```

## Rollback Procedures

### Quick Rollback (< 5 minutes)

If critical issue discovered immediately:

1. **Stop new services**
   ```bash
   systemctl stop central-accounts backend
   ```

2. **Restart previous versions**
   ```bash
   systemctl start central-accounts@previous
   systemctl start backend@previous
   ```

3. **Notify users**
   - Brief service interruption
   - No data loss

### Database Rollback

**If database migration must be reverted:**

```bash
# Restore from backup
mysql -u root -p < central_accounts_backup_YYYYMMDD_HHMMSS.sql

# Verify
SELECT COUNT(*) FROM central_accounts WHERE token_version > 1;
# Should return 0
```

**Note**: After database rollback, all existing sessions will work but new password resets won't invalidate sessions until redeployed.

### Feature Rollback (Gradual)

If issues found during progressive mobile app rollout:

1. **Stop new app deployments**
2. **Existing new app versions continue working** (graceful fallback)
   - `token_version` checking in middleware returns 401 → app redirects to login
   - Devices without token_version still work (backward compatible)
3. **Revert backend/central-accounts**
   - Remove tokenVersionValidation middleware
   - Remove device endpoints
   - Existing new apps can't register devices but still work

## Running Tests

### Unit Tests

```bash
cd central-accounts
npm test -- sessionInvalidation.test.js
```

**Expected**: All token versioning, device registration, and session invalidation tests pass.

### Integration Tests

```bash
cd central-accounts
npm test -- integrationTests.test.js
```

**Tests**:
- Multi-device password reset invalidation
- Device registration and tracking
- Device revocation
- Logout all devices
- Offline device reconnection scenario
- Token version progression

### Stress Tests

```bash
cd central-accounts
npm test -- stressTests.test.js
```

**Tests** (performance targets in ms):
- 50 concurrent device registrations: < 1000ms
- 20 rapid password resets: < 500ms
- 30 concurrent session issuances: < 1000ms
- 25 concurrent device revocations: < 1000ms
- 100 concurrent device listings: < 500ms (50x)

## Maintenance

### Regular Tasks

**Daily**:
- Monitor alert dashboards
- Check error logs

**Weekly**:
- Review device registration metrics
- Audit devices marked inactive

**Monthly**:
- Analyze session invalidation patterns
- Review and update runbooks
- Plan for next optimization

### Cleanup Job (Scheduled)

After 90 days, delete devices marked inactive:

```sql
DELETE FROM registered_devices 
WHERE is_active = 0 
AND last_seen_at < DATE_SUB(NOW(), INTERVAL 90 DAY);
```

### Database Maintenance

```bash
# Optimize table after many deletes
OPTIMIZE TABLE registered_devices;

# Check table integrity
CHECK TABLE central_accounts, registered_devices;
```

## Conclusion

The Password Reset Session Invalidation System is designed to be:
- **Secure**: Impossible to miss a session - simple integer versioning
- **Reliable**: Works offline, catches up on reconnect
- **Performant**: Negligible impact on password reset/API latency
- **Maintainable**: Clear procedures, automated tests, good logging

For support or questions, refer to `docs/SESSION-INVALIDATION-DESIGN.md` for the complete architecture documentation.
