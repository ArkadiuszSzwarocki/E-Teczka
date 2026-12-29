# Database Access Control - Central Accounts Service

## User Roles & Privileges

### Application User (`central_app`)

**Purpose**: Runtime database access for the service

```sql
CREATE USER 'central_app'@'10.0.1.%' IDENTIFIED BY 'random-password';

GRANT SELECT, INSERT, UPDATE, DELETE ON E-Teczka.* TO 'central_app'@'10.0.1.%';
GRANT EXECUTE ON E-Teczka.* TO 'central_app'@'10.0.1.%';

-- Specific tables
GRANT SELECT, INSERT, UPDATE ON E-Teczka.accounts TO 'central_app'@'10.0.1.%';
GRANT SELECT, INSERT, UPDATE ON E-Teczka.sessions TO 'central_app'@'10.0.1.%';
GRANT SELECT, INSERT, UPDATE ON E-Teczka.verifications TO 'central_app'@'10.0.1.%';
GRANT SELECT, INSERT, UPDATE ON E-Teczka.rate_limits TO 'central_app'@'10.0.1.%';

-- Deny dangerous operations
GRANT LOCK TABLES ON E-Teczka.* TO 'central_app'@'10.0.1.%';
```

### Backup User (`central_backup`)

**Purpose**: Backup and recovery operations

```sql
CREATE USER 'central_backup'@'10.0.1.%' IDENTIFIED BY 'secure-backup-password';

GRANT SELECT ON E-Teczka.* TO 'central_backup'@'10.0.1.%';
GRANT SHOW VIEW ON E-Teczka.* TO 'central_backup'@'10.0.1.%';
GRANT RELOAD, LOCK TABLES, REPLICATION CLIENT ON *.* TO 'central_backup'@'10.0.1.%';
```

### Admin User (`central_admin`)

**Purpose**: Manual administration and debugging (use sparingly)

```sql
CREATE USER 'central_admin'@'10.0.3.5' IDENTIFIED BY 'admin-password';  -- Bastion host only
GRANT ALL PRIVILEGES ON E-Teczka.* TO 'central_admin'@'10.0.3.5';
REQUIRE SSL;
REQUIRE X509;  # Certificate-based authentication
```

### Read-Only User (`central_readonly`)

**Purpose**: Analytics and monitoring

```sql
CREATE USER 'central_readonly'@'10.0.0.0/255.255.0.0' IDENTIFIED BY 'readonly-password';
GRANT SELECT ON E-Teczka.* TO 'central_readonly'@'10.0.0.0/255.255.0.0';
```

## Connection Security

### Enforce TLS

```ini
# /etc/mysql/mariadb.conf.d/50-security.cnf
[mysqld]
require_secure_transport = ON  # Require SSL for all connections
ssl-ca = /etc/mysql/certs/ca.pem
ssl-cert = /etc/mysql/certs/server-cert.pem
ssl-key = /etc/mysql/certs/server-key.pem
```

### Password Policy

```sql
SET GLOBAL validate_password.policy='STRONG';  # Enforce strong passwords
INSTALL PLUGIN simple_password_check SONAME 'simple_password_check.so';
```

### IP Restrictions

**Service network only** (10.0.1.0/24):
```sql
CREATE USER 'central_app'@'10.0.1.%' ...  -- Wildcard matches any .1 host
-- Deny access from other networks
CREATE USER 'central_app'@'%' IDENTIFIED BY '...';
GRANT USAGE ON *.* TO 'central_app'@'%';  # Empty privileges
```

## Audit Logging

### Enable Binary Logging

```ini
[mysqld]
log-bin = /var/log/mysql/mysql-bin
server-id = 1
binlog-format = ROW  # Log individual row changes
binlog-row-image = FULL  # Log complete rows
```

### Monitor User Activity

```sql
-- View recent connections
SHOW PROCESSLIST;

-- View slow queries
SELECT * FROM mysql.slow_log WHERE start_time > NOW() - INTERVAL 1 HOUR;

-- View failed login attempts (if audit plugin installed)
SELECT * FROM mysql.audit_log WHERE error_code != 0 ORDER BY timestamp DESC LIMIT 100;
```

## Password Rotation

```bash
#!/bin/bash
# rotate-db-password.sh

MYSQL_USER="central_app"
MYSQL_HOST="db.internal.example.com"

# Generate new password
NEW_PASSWORD=$(openssl rand -base64 32)

# Update in database
mysql -h $MYSQL_HOST -u root << EOF
ALTER USER '$MYSQL_USER'@'10.0.1.%' IDENTIFIED BY '$NEW_PASSWORD';
FLUSH PRIVILEGES;
EOF

# Update application configuration (via vault)
vault kv put secret/central-accounts db_password=$NEW_PASSWORD

# Restart service (loads new password from vault)
systemctl restart central-accounts

# Log rotation
echo "[$(date)] Password rotated for $MYSQL_USER" >> /var/log/db-password-rotation.log
```

**Schedule**: Rotate every 90 days (cron job)

```bash
# /etc/cron.d/db-password-rotation
0 2 1 */3 * root /opt/central-accounts/scripts/rotate-db-password.sh
```

## References

- MariaDB User Management: https://mariadb.com/kb/en/create-user/
- SSL Configuration: https://mariadb.com/kb/en/secure-connections-overview/
- Privilege Reference: `index.js` line 27, `mariadb/database.js`
