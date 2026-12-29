# Disaster Recovery Runbook - Central Accounts Service

## Critical Scenarios & Recovery Procedures

### Scenario 1: Database Corruption (Accounts Table)

**Symptoms**: 
- Application reports "database error" on login
- CHECK TABLE returns errors
- Unexpected NULL values in critical fields

**Recovery Time**: ~1-4 hours | **Data Loss**: <1 hour

**Steps**:

1. **Alert & Notify** (5 min)
   ```
   Notify: On-call engineer, Database team, Product management
   Severity: P1 - Service Down
   Status Page: "Central Accounts - Investigating"
   ```

2. **Stop Application** (2 min)
   ```bash
   systemctl stop central-accounts
   # Prevent new corrupted writes
   ```

3. **Assess Damage** (10 min)
   ```bash
   mysql> SHOW ENGINE INNODB STATUS\G
   mysql> CHECK TABLE accounts;
   mysql> REPAIR TABLE accounts;  # Attempt repair
   ```

4. **If Repair Fails**: Point-in-Time Recovery (60-240 min)
   - Determine corruption time (check logs)
   - Restore from latest backup before corruption
   - Apply binary logs up to safe point
   - Verify: Row count, latest timestamp, sample data

5. **Restart & Verify** (10 min)
   ```bash
   systemctl start central-accounts
   curl https://accounts.example.com/health/live  # Health check
   # Monitor logs for errors
   tail -f /var/log/central-accounts.log
   ```

6. **Communication** (ongoing)
   - Update status page every 15 min
   - Notify customers: "Service restored at HH:MM UTC"
   - Schedule post-incident review

---

### Scenario 2: Replication Lag (Standby Offline)

**Symptoms**:
- Replication lag >5 minutes
- Standby server unreachable
- Failover unavailable

**Recovery Time**: ~30-60 min | **Data Loss**: 0 (no failover needed)

**Steps**:

1. **Monitor Lag** (immediate)
   ```bash
   mysql> SHOW SLAVE STATUS\G
   # Note: Seconds_Behind_Master value
   ```

2. **Diagnose Standby Issue** (10 min)
   ```bash
   # Connect to standby server
   ssh db-standby.internal.example.com
   
   # Check status
   systemctl status mariadb
   mysql -e "SHOW SLAVE STATUS\G"
   
   # Check disk space
   df -h
   ```

3. **If Standby is Down**:
   - **Restart replication**: `systemctl restart mariadb`
   - **If still down**: Restore from backup to standby
   - **Resync**: May take 30-60 min depending on data size

4. **Monitor Recovery** (until lag <60 sec)
   ```bash
   # Check lag every 10 seconds
   watch -n 10 'mysql -e "SHOW SLAVE STATUS\G" | grep "Seconds_Behind"'
   ```

5. **Verify** (after lag resolved)
   - Run test failover (don't execute)
   - Check row counts match between primary and standby

---

### Scenario 3: Primary Database Server Failure

**Symptoms**:
- Application unable to connect to database
- Network connection timeout
- Server is offline/unreachable

**Recovery Time**: ~5-15 min | **Data Loss**: <1 minute

**Steps**:

1. **Activate Standby** (2 min)
   ```bash
   # Connect to standby server
   ssh db-standby.internal.example.com
   
   # Promote standby to primary
   mysql> STOP SLAVE;
   mysql> RESET SLAVE;
   
   # Verify it's ready
   mysql> SHOW MASTER STATUS\G
   ```

2. **Update Application** (1 min)
   ```bash
   # Update configuration to use standby as primary
   # Option 1: Update DNS
   nslookup db.internal.example.com  # Should point to standby IP
   
   # Option 2: Update application .env
   CENTRAL_MARIADB_HOST=db-standby.internal.example.com
   
   # Restart service
   systemctl restart central-accounts
   ```

3. **Verify Failover** (2 min)
   ```bash
   curl https://accounts.example.com/health/live
   # Should respond: { "status": "ok" }
   ```

4. **Rebuild Primary** (after service is stable)
   - Restore backup to new server
   - Set up replication from new primary (standby)

5. **Failback** (optional, when primary is repaired)
   - Reestablish replication from repaired primary
   - Fail back to primary (reverse of failover)

---

### Scenario 4: Ransomware / Data Deletion

**Symptoms**:
- Large numbers of accounts/sessions deleted
- Unexpected data modifications
- Attacker demand message in logs

**Recovery Time**: ~4 hours | **Data Loss**: ~1 hour

**Steps**:

1. **Isolate Database** (immediate)
   ```bash
   # Disconnect standby replication (prevent spread)
   mysql> STOP SLAVE;
   
   # Stop application
   systemctl stop central-accounts
   
   # Isolate network (if possible)
   # firewall-cmd --remove-source-zone=production --zone=internal
   ```

2. **Assess Damage** (10 min)
   ```bash
   mysql> SELECT COUNT(*) FROM accounts;  # Compare with known good count
   mysql> SELECT COUNT(*) FROM sessions;
   
   # Check for suspicious activity
   mysql> SHOW PROCESSLIST;
   mysql> SELECT * FROM mysql.audit_log WHERE error_code != 0 ORDER BY timestamp DESC LIMIT 100;
   ```

3. **Restore from Clean Backup** (60-120 min)
   - Identify last clean backup (before attack)
   - Download and decrypt from S3
   - Restore to database
   - Apply binary logs only up to safe point (stop BEFORE attack)

4. **Security Investigation** (ongoing in parallel)
   - Review access logs: Who modified the data? From which IP?
   - Check for compromised credentials
   - Review Cloudflare Tunnel logs
   - File incident report with security team

5. **Notify Customers** (immediately)
   - Determine which customers were affected
   - Send notifications per privacy policy
   - Offer password reset links for security
   - Credit any affected accounts if needed

6. **Preventive Measures** (after recovery)
   - Rotate all database passwords
   - Rotate API keys and secrets
   - Audit application code for vulnerabilities
   - Enhance access controls and monitoring

---

### Scenario 5: Credential Compromise

**Symptoms**:
- Unauthorized database access
- Unusual query patterns
- Attacker tools detected in logs

**Recovery Time**: ~30 min | **Data Loss**: 0 (no data loss, only access)

**Steps**:

1. **Revoke Compromised Credentials** (immediate)
   ```bash
   # Identify which user(s) are compromised
   mysql> SHOW PROCESSLIST;  # Look for unusual queries
   
   # Revoke access
   mysql> DROP USER 'central_app'@'10.0.1.%';
   mysql> DROP USER 'central_backup'@'10.0.1.%';
   ```

2. **Create New Users** (5 min)
   - Generate new secure passwords
   - Create new user accounts with new credentials
   - Grant same privileges as old accounts

3. **Rotate Application Secrets** (5 min)
   ```bash
   # Update vault with new password
   vault kv put secret/central-accounts db_password=<new-password>
   
   # Restart application (loads new password)
   systemctl restart central-accounts
   ```

4. **Rotate Backup User Credentials** (5 min)
   - Update backup scripts with new password
   - Test backup runs successfully

5. **Investigate Compromise** (ongoing)
   - Review access logs: When was first unauthorized access?
   - Check for data exfiltration
   - Review network logs for suspicious connections
   - File incident report

6. **Preventive Measures**
   - Rotate rate-limit key (invalidates password reset tokens)
   - Rotate all API keys (Google, Cloudflare, SMTP)
   - Implement certificate-based authentication for admin user
   - Increase monitoring and alerting

---

## Recovery Checklists

### Pre-Incident Preparation

- [ ] Backup scripts tested and passing
- [ ] Recovery procedures documented and reviewed
- [ ] On-call rotation configured and trained
- [ ] Recovery drill completed in past 90 days
- [ ] Disaster recovery documentation up to date
- [ ] Vault access credentials stored securely
- [ ] S3 backup bucket access verified
- [ ] Standby database replication healthy
- [ ] Network connectivity between primary/standby tested

### During Incident

- [ ] Severity level assigned (P1/P2/P3)
- [ ] Incident commander designated
- [ ] Status page updated
- [ ] Customers notified (if applicable)
- [ ] Recovery procedures executed in documented order
- [ ] Backups verified after recovery
- [ ] Application health checks passing
- [ ] Monitoring confirms normal operation

### After Incident

- [ ] Root cause analysis documented
- [ ] Recovery procedures updated (if needed)
- [ ] Preventive measures implemented
- [ ] Incident review meeting held
- [ ] Team trained on lessons learned
- [ ] Recovery drill scheduled for 30 days
- [ ] All temporary changes reverted
- [ ] All credentials rotated

---

## Key Contacts

| Role | Name | Contact | On-Call |
|------|------|---------|---------|
| Database Admin | [Name] | [Email/Phone] | Yes |
| Infrastructure Lead | [Name] | [Email/Phone] | Yes |
| Security Team | [Name] | [Email/Phone] | As needed |
| Product Manager | [Name] | [Email/Phone] | For communication |

---

## Related Documents

- DATABASE-BACKUP.md - Backup and recovery procedures
- DATABASE-ACCESS-CONTROL.md - User access control
- DEPLOYMENT-CHECKLIST.md - Pre-deployment verification
