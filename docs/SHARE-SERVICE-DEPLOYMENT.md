# Share Service Production Deployment Guide

## Overview

This guide covers everything needed to deploy the Share Service to production with security, scalability, and reliability.

---

## Infrastructure Requirements

### Minimum Setup

| Component | Specification | Rationale |
|-----------|---------------|-----------|
| **API Server** | 2 CPU, 4GB RAM, 2 instances (HA) | Handle concurrent requests, failover |
| **Database** | PostgreSQL 14+, 2 vCPU, 8GB RAM | Metadata, audit logs, encryption keys |
| **Storage** | PostgreSQL BLOB or S3 (100GB initial) | Share file storage, encrypted |
| **Cache** | Redis 7+ or in-memory (single instance) | Rate limiting, session storage |
| **Network** | Load Balancer (ALB), VPN | Distribute traffic, secure access |
| **Monitoring** | CloudWatch/Prometheus + Alerting | Detect issues early |
| **Backup** | AWS Backup or PostgreSQL backups (daily) | Disaster recovery |

### Recommended Production Setup

```
┌─────────────────────────────────────────────────────────┐
│                   CloudFront / CDN                       │
└────────────────────┬────────────────────────────────────┘
                     │
┌────────────────────▼────────────────────────────────────┐
│          Application Load Balancer (ALB)                 │
│  - SSL/TLS termination                                   │
│  - Request routing                                       │
│  - Health checks                                         │
└────────┬──────────────────────────┬──────────────────────┘
         │                          │
    ┌────▼─────┐             ┌──────▼──────┐
    │  API #1   │             │   API #2    │
    │  Node.js  │             │  Node.js    │
    │  2 CPU    │             │  2 CPU      │
    │  4GB RAM  │             │  4GB RAM    │
    └────┬──────┘             └──────┬──────┘
         │                          │
    ┌────▼──────────────────────────▼──────┐
    │   RDS PostgreSQL 14+                  │
    │   - Multi-AZ failover                │
    │   - Automated backups                 │
    │   - Encryption at rest                │
    │   - 2 vCPU, 8GB RAM                  │
    └────┬──────────────────────────┬──────┘
         │                          │
    ┌────▼──────┐          ┌────────▼────┐
    │  Backups   │          │  ElastiCache│
    │  (AWS      │          │  Redis (HA) │
    │   Backup)  │          │  cache_tier │
    └────────────┘          └─────────────┘
         │
    ┌────▼──────────────────────────┐
    │  S3 Bucket                      │
    │  - Encrypted storage            │
    │  - Versioning enabled           │
    │  - MFA delete protection        │
    │  - Audit logging                │
    └─────────────────────────────────┘
```

---

## Database Setup

### PostgreSQL Installation

```bash
#!/bin/bash
# 1. Install PostgreSQL 14
sudo apt-get update
sudo apt-get install -y postgresql-14 postgresql-contrib-14

# 2. Enable SSL
sudo systemctl start postgresql
sudo systemctl enable postgresql

# 3. Create application database
sudo -u postgres createdb share_service
sudo -u postgres createuser -P share_app

# 4. Grant permissions
sudo -u postgres psql <<EOF
GRANT ALL PRIVILEGES ON DATABASE share_service TO share_app;
ALTER DATABASE share_service OWNER TO share_app;
EOF

# 5. Apply schema
psql -U share_app -d share_service < db/schema.sql

# 6. Enable SSL connections
sudo cp /etc/postgresql/14/main/postgresql.conf{,.bak}
sudo sed -i "s/#ssl = off/ssl = on/" /etc/postgresql/14/main/postgresql.conf
sudo systemctl restart postgresql
```

### Database Schema (Prisma Migration)

```bash
# Generate migration
npx prisma migrate dev --name init

# Apply to production
npx prisma migrate deploy

# Create backups
pg_dump -U postgres share_service > backup-$(date +%Y%m%d).sql

# Restore from backup
psql -U postgres share_service < backup-20240101.sql
```

### Backup Strategy

```bash
#!/bin/bash
# Daily backup script: /usr/local/bin/backup-share-service.sh

BACKUP_DIR="/var/backups/share-service"
RETENTION_DAYS=30
DATE=$(date +%Y%m%d_%H%M%S)

# Create backup
mkdir -p "$BACKUP_DIR"
pg_dump -U share_app -d share_service | gzip > "$BACKUP_DIR/pg-$DATE.sql.gz"

# Upload to S3
aws s3 cp "$BACKUP_DIR/pg-$DATE.sql.gz" s3://share-service-backups/postgresql/

# Cleanup old backups
find "$BACKUP_DIR" -name "pg-*.sql.gz" -mtime +$RETENTION_DAYS -delete

# Verify backup integrity
gzip -t "$BACKUP_DIR/pg-$DATE.sql.gz"
if [ $? -eq 0 ]; then
  echo "Backup successful: $BACKUP_DIR/pg-$DATE.sql.gz"
else
  echo "Backup failed!" | mail -s "Share Service Backup Alert" ops@example.com
fi
```

### Cron Schedule

```bash
# Add to crontab
crontab -e

# Daily backup at 2 AM
0 2 * * * /usr/local/bin/backup-share-service.sh

# Weekly verification
0 3 * * 0 /usr/local/bin/verify-backups.sh

# Monthly restore test
0 4 1 * * /usr/local/bin/test-restore.sh
```

---

## Encryption Key Management

### Key Generation & Rotation

```bash
#!/bin/bash
# Generate master key
openssl rand -base64 32 > /etc/share-service/master-key.txt

# Set permissions
chmod 600 /etc/share-service/master-key.txt
chown share-service:share-service /etc/share-service/master-key.txt

# Generate KEK (Key Encryption Key) for key rotation
openssl rand -base64 32 > /etc/share-service/kek.txt
chmod 600 /etc/share-service/kek.txt

# Store in HSM or AWS KMS
aws kms encrypt \
  --key-id arn:aws:kms:region:account:key/id \
  --plaintext file:///etc/share-service/master-key.txt \
  --output text \
  --query CiphertextBlob > master-key-encrypted.txt
```

### Key Rotation Implementation

```typescript
// backend/services/keyRotationService.ts
export class KeyRotationService {
  /**
   * Rotate encryption keys (quarterly)
   */
  async rotateKeys(): Promise<KeyRotationReport> {
    const report: KeyRotationReport = {
      startedAt: new Date(),
      completedAt: null,
      keysRotated: 0,
      errors: []
    };

    try {
      // 1. Generate new key
      const newKey = crypto.randomBytes(32);
      const keyVersion = await this.createKeyVersion(newKey);

      // 2. Mark old key as deprecated
      const oldKey = await db.encryptionKey.findFirst({
        where: { isActive: true }
      });

      await db.encryptionKey.update({
        where: { id: oldKey.id },
        data: { isActive: false, deprecatedAt: new Date() }
      });

      // 3. Re-encrypt all shares with new key
      const shares = await db.shareRecord.findMany({
        where: { isDeleted: false }
      });

      for (const share of shares) {
        try {
          // Decrypt with old key
          const plaintext = await this.decryptShare(share, oldKey);

          // Encrypt with new key
          const encrypted = await this.encryptShare(plaintext, newKey);

          // Update share
          await db.shareRecord.update({
            where: { id: share.id },
            data: {
              encryptedData: encrypted.ciphertext,
              iv: encrypted.iv,
              authTag: encrypted.authTag,
              keyVersion: keyVersion.id
            }
          });

          report.keysRotated++;
        } catch (error) {
          report.errors.push({
            shareId: share.id,
            error: error.message
          });
        }
      }

      report.completedAt = new Date();
      return report;
    } catch (error) {
      report.errors.push({
        error: error.message
      });
      throw error;
    }
  }

  /**
   * Create new key version
   */
  private async createKeyVersion(key: Buffer): Promise<EncryptionKey> {
    return await db.encryptionKey.create({
      data: {
        keyVersion: await this.getNextKeyVersion(),
        isActive: true,
        isRotated: false,
        keyMaterial: await this.encryptKey(key),
        createdAt: new Date()
      }
    });
  }
}
```

### AWS KMS Integration

```bash
#!/bin/bash
# Use AWS KMS for key management

# Create KMS key
aws kms create-key --description "Share Service Master Key"

# Create alias
aws kms create-alias --alias-name alias/share-service-master --target-key-id key-id

# Encrypt master key
aws kms encrypt \
  --key-id alias/share-service-master \
  --plaintext file:///tmp/master-key.txt \
  --output text \
  --query CiphertextBlob > master-key-encrypted.txt

# Decrypt during startup
aws kms decrypt \
  --ciphertext-blob file://master-key-encrypted.txt \
  --output text \
  --query Plaintext | base64 --decode > /tmp/master-key.txt
```

---

## Application Deployment

### Docker Container Build

```dockerfile
# Dockerfile
FROM node:18-alpine

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy application
COPY . .

# Build TypeScript
RUN npm run build

# Create non-root user
RUN addgroup -g 1001 -S nodejs
RUN adduser -S nodejs -u 1001

USER nodejs

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node healthcheck.js

EXPOSE 8080

CMD ["node", "dist/server.js"]
```

### Docker Compose for Production

```yaml
# docker-compose.prod.yml
version: '3.9'

services:
  api:
    image: share-service:latest
    container_name: share-service-api
    restart: always
    ports:
      - "8080:8080"
    environment:
      NODE_ENV: production
      DATABASE_URL: postgresql://share_app:password@db:5432/share_service
      REDIS_URL: redis://cache:6379/0
      MASTER_KEY: ${MASTER_KEY}
      TLS_CERT: /etc/ssl/certs/server.crt
      TLS_KEY: /etc/ssl/private/server.key
    volumes:
      - ./logs:/app/logs
      - /etc/ssl/certs:/etc/ssl/certs:ro
      - /etc/ssl/private:/etc/ssl/private:ro
    depends_on:
      - db
      - cache
    networks:
      - share-service
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"

  db:
    image: postgres:14-alpine
    container_name: share-service-db
    restart: always
    environment:
      POSTGRES_DB: share_service
      POSTGRES_USER: share_app
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_INITDB_ARGS: "-c ssl=on"
    volumes:
      - db-data:/var/lib/postgresql/data
      - ./ssl:/var/lib/postgresql/ssl
    networks:
      - share-service
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"

  cache:
    image: redis:7-alpine
    container_name: share-service-cache
    restart: always
    command: redis-server --requirepass ${REDIS_PASSWORD} --appendonly yes
    volumes:
      - cache-data:/data
    networks:
      - share-service
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"

volumes:
  db-data:
    driver: local
  cache-data:
    driver: local

networks:
  share-service:
    driver: bridge
```

### Deployment Steps

```bash
#!/bin/bash
# 1. Pull latest code
git clone https://github.com/ArkadiuszSzwarocki/E-Teczka.git
cd E-Teczka

# 2. Set environment variables
cp .env.prod.template .env.prod
# Edit with actual values
vi .env.prod

# 3. Build and test
docker build -t share-service:latest .
docker run --rm share-service:latest npm test

# 4. Stop old containers
docker-compose -f docker-compose.prod.yml down

# 5. Deploy
docker-compose -f docker-compose.prod.yml up -d

# 6. Run migrations
docker-compose exec api npx prisma migrate deploy

# 7. Verify deployment
curl -I https://share-service.example.com/health
```

---

## License System Integration

### License Verification Middleware

```typescript
// Activate all license checks
app.use(licenseVerificationMiddleware);
app.use(rateLimitMiddleware);
app.use(quotaEnforcementMiddleware);
```

### Configure License Plans

```bash
# Insert license tiers
curl -X POST http://localhost:8080/admin/licenses \
  -H "Authorization: Bearer admin-token" \
  -d '{
    "plan": "starter",
    "requestsPerDay": 100,
    "storageQuotaMB": 500,
    "maxShares": 10,
    "maxFileSizeMB": 50
  }'

curl -X POST http://localhost:8080/admin/licenses \
  -H "Authorization: Bearer admin-token" \
  -d '{
    "plan": "pro",
    "requestsPerDay": 1000,
    "storageQuotaMB": 5000,
    "maxShares": 100,
    "maxFileSizeMB": 500
  }'
```

---

## Monitoring & Alerting

### CloudWatch Dashboards

```bash
# Create dashboard
aws cloudwatch put-dashboard --dashboard-name ShareServiceDashboard \
  --dashboard-body file://dashboard-config.json
```

### Key Metrics to Monitor

```json
{
  "metrics": [
    "share-service:RequestCount",
    "share-service:ErrorRate",
    "share-service:LatencyP99",
    "share-service:ActiveLicenses",
    "share-service:StorageUsage",
    "share-service:RateLimitExceeds",
    "share-service:DecryptionFailures",
    "RDS:CPUUtilization",
    "RDS:DatabaseConnections",
    "RDS:DiskQueueDepth"
  ],
  "alarms": [
    {
      "name": "HighErrorRate",
      "threshold": 5,
      "comparison": "GreaterThanThreshold"
    },
    {
      "name": "HighLatency",
      "threshold": 1000,
      "comparison": "GreaterThanThreshold"
    },
    {
      "name": "DatabaseConnectionLimit",
      "threshold": 90,
      "comparison": "GreaterThanThreshold"
    }
  ]
}
```

### Logging Strategy

```bash
# Centralized logging with ELK Stack
docker run -d --name elasticsearch \
  -e "discovery.type=single-node" \
  -p 9200:9200 \
  docker.elastic.co/elasticsearch/elasticsearch:7.14.0

docker run -d --name kibana \
  -p 5601:5601 \
  docker.elastic.co/kibana/kibana:7.14.0

# Configure Filebeat
cat > filebeat.yml <<EOF
filebeat.inputs:
- type: log
  enabled: true
  paths:
    - /var/log/share-service/*.log

output.elasticsearch:
  hosts: ["localhost:9200"]
EOF
```

---

## Disaster Recovery

### Recovery Time Objectives (RTO) & Recovery Point Objectives (RPO)

| Scenario | RTO | RPO | Procedure |
|----------|-----|-----|-----------|
| **Single Server Failure** | 5 min | 0 min | Auto-failover to standby |
| **Database Failure** | 15 min | 1 min | Promote read replica |
| **Regional Outage** | 1 hour | 1 hour | Failover to backup region |
| **Data Corruption** | 2 hours | 1 day | Restore from daily backup |
| **Complete Disaster** | 24 hours | 1 day | Restore from offsite backup |

### Automated Failover

```bash
#!/bin/bash
# AWS RDS Multi-AZ failover
aws rds describe-db-instances --query 'DBInstances[0].{Endpoint:Endpoint.Address,Port:Endpoint.Port,Status:DBInstanceStatus}'

# Manual failover test
aws rds reboot-db-instance \
  --db-instance-identifier share-service-db \
  --force-failover
```

### Backup Restoration Test

```bash
#!/bin/bash
# Monthly restore test
# 1. Create restore point
aws rds create-db-snapshot \
  --db-instance-identifier share-service-db \
  --db-snapshot-identifier share-service-backup-test-$(date +%Y%m%d)

# 2. Restore to test environment
aws rds restore-db-instance-from-db-snapshot \
  --db-instance-identifier share-service-db-test \
  --db-snapshot-identifier share-service-backup-test-20240101

# 3. Run tests
npm run test:recovery

# 4. Cleanup
aws rds delete-db-instance \
  --db-instance-identifier share-service-db-test \
  --skip-final-snapshot
```

---

## Security Hardening

### SSL/TLS Configuration

```bash
# Generate self-signed certificate (for testing)
openssl req -x509 -newkey rsa:4096 -keyout server.key -out server.crt -days 365

# Production: Use AWS Certificate Manager
aws acm request-certificate \
  --domain-name share-service.example.com \
  --validation-method DNS
```

### Security Headers

```typescript
// Express middleware
app.use((req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Content-Security-Policy', "default-src 'self'");
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
```

### Network Security

```bash
# AWS Security Group
aws ec2 authorize-security-group-ingress \
  --group-id sg-xxxxxxxx \
  --protocol tcp \
  --port 443 \
  --cidr 0.0.0.0/0  # Only allow from load balancer

aws ec2 authorize-security-group-ingress \
  --group-id sg-xxxxxxxx \
  --protocol tcp \
  --port 5432 \
  --source-group sg-xxxxxxxx  # Only from app servers
```

---

## Production Checklist

### Pre-Deployment
- [ ] Security audit completed
- [ ] Penetration testing passed
- [ ] All tests passing (100% critical paths)
- [ ] Performance tested under load
- [ ] Disaster recovery tested
- [ ] Backups verified
- [ ] Monitoring configured
- [ ] Alerting thresholds set
- [ ] Documentation complete
- [ ] Runbook created for common issues

### Deployment Day
- [ ] Maintenance window scheduled
- [ ] Rollback plan documented
- [ ] Team on standby
- [ ] Database backed up
- [ ] Deployment executed
- [ ] Health checks passed
- [ ] Load tests run
- [ ] Smoke tests pass
- [ ] Monitoring active

### Post-Deployment
- [ ] All services healthy
- [ ] Logging working
- [ ] Alerts configured
- [ ] Team debrief completed
- [ ] Issues tracked
- [ ] Deployment documented
- [ ] Team briefed on status

---

## Troubleshooting Guide

### Application Won't Start

```bash
# Check logs
docker-compose logs api

# Verify environment variables
docker-compose exec api env | grep SHARE_SERVICE

# Test database connection
docker-compose exec api psql $DATABASE_URL -c "SELECT 1"

# Check port availability
netstat -tlnp | grep 8080
```

### High Error Rate

```bash
# Check error logs
docker-compose logs api | grep -i error

# Monitor metrics
aws cloudwatch get-metric-statistics \
  --namespace share-service \
  --metric-name ErrorRate \
  --start-time 2024-01-01T00:00:00Z \
  --end-time 2024-01-01T23:59:59Z \
  --period 300 \
  --statistics Average

# Check database performance
docker-compose exec db psql -U share_app -c "SELECT * FROM pg_stat_statements ORDER BY calls DESC LIMIT 10"
```

### Database Connection Issues

```bash
# Check connections
docker-compose exec db psql -U share_app -c "SELECT usename, count(*) FROM pg_stat_activity GROUP BY usename"

# Kill idle connections
docker-compose exec db psql -U share_app -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state='idle' AND query_start < NOW() - INTERVAL '1 hour'"

# Check for locks
docker-compose exec db psql -U share_app -c "SELECT * FROM pg_locks"
```

---

## References

- [AWS Best Practices](https://aws.amazon.com/architecture/well-architected/)
- [PostgreSQL Administration](https://www.postgresql.org/docs/current/admin.html)
- [Node.js Production](https://nodejs.org/en/docs/guides/nodejs-docker-webapp/)
- [OWASP Deployment Security](https://owasp.org/www-project-secure-coding-practices-quick-reference-guide/)
