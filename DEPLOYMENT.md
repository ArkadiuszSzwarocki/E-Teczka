# E-Teczka Deployment Guide

This guide covers deployment procedures for all E-Teczka services to production environments.

## Table of Contents

- [Pre-Deployment Checklist](#pre-deployment-checklist)
- [General Deployment Requirements](#general-deployment-requirements)
- [Backend Deployment](#backend-deployment)
- [Frontend Deployment](#frontend-deployment)
- [Central Accounts Deployment](#central-accounts-deployment)
- [Share Service Deployment](#share-service-deployment)
- [Desktop Application Deployment](#desktop-application-deployment)
- [Mobile Application Deployment](#mobile-application-deployment)
- [Production Configuration](#production-configuration)
- [Database Management](#database-management)
- [Monitoring & Logging](#monitoring--logging)
- [Backup & Recovery](#backup--recovery)
- [Rollback Procedures](#rollback-procedures)
- [Troubleshooting](#troubleshooting)

## Pre-Deployment Checklist

### Security Review

- [ ] All secrets and credentials removed from code
- [ ] API endpoints authenticated and authorized
- [ ] HTTPS enabled for all services
- [ ] CORS configured restrictively
- [ ] SQL injection vulnerabilities checked
- [ ] XSS vulnerabilities checked
- [ ] CSRF protection enabled
- [ ] Rate limiting configured
- [ ] Input validation implemented
- [ ] Security headers configured (CSP, HSTS, etc.)
- [ ] Sensitive logs removed
- [ ] Error messages don't leak sensitive info

### Code Quality

- [ ] All tests passing locally
- [ ] Code review completed
- [ ] No console.log statements in production code
- [ ] No TODO/FIXME comments left
- [ ] TypeScript strict mode enabled
- [ ] No `any` types used
- [ ] Linting passes without warnings
- [ ] Type checking passes

### Documentation

- [ ] README files updated
- [ ] API documentation current
- [ ] Database schema documented
- [ ] Configuration variables documented
- [ ] Deployment procedure documented

### Database

- [ ] Backups tested and verified
- [ ] Migration scripts tested in staging
- [ ] Database capacity verified
- [ ] Database authentication secured
- [ ] Replication/failover configured

### Infrastructure

- [ ] Load balancer configured
- [ ] SSL certificates valid and not expiring
- [ ] DNS configured
- [ ] Reverse proxy configured for HTTPS
- [ ] Firewall rules configured
- [ ] Network isolation verified
- [ ] Monitoring/alerting configured
- [ ] Log aggregation configured

### Services Specific

#### Central Accounts
- [ ] Network isolation verified (port 3001 not publicly exposed)
- [ ] Cloudflare connector configured (static IP, client header validation)
- [ ] Bot protection enabled (rate limiting, CAPTCHA)
- [ ] Email verification service configured
- [ ] OAuth credentials configured and tested
- [ ] Session management tested
- [ ] Password reset flow tested end-to-end

#### Share Service
- [ ] Master encryption key securely stored
- [ ] Publish secret securely stored
- [ ] Reverse proxy HTTPS termination configured
- [ ] Admin endpoints protected
- [ ] File storage permissions correct
- [ ] Encryption/decryption tested
- [ ] Single-instance requirement understood

## General Deployment Requirements

### Infrastructure Requirements

- **Linux Server** (Ubuntu 20.04 LTS or later recommended)
- **Node.js 18+** runtime
- **Docker & Docker Compose** for containerized services
- **PostgreSQL 12+** or MySQL 8.0+ for backend database
- **MariaDB 10.5+** for central accounts
- **Redis** (optional, for caching/sessions)
- **Reverse Proxy** (nginx/Apache) for HTTPS termination
- **Domain Name** with SSL certificate (Let's Encrypt recommended)
- **Email Server** (SMTP) for verification emails
- **Object Storage** (S3/compatible) for file storage (recommended)

### Network Architecture

```
┌─────────────────────────────────────────────────────────┐
│                  Internet (Public)                      │
└────────────────────┬────────────────────────────────────┘
                     │
         ┌───────────▼──────────────┐
         │  HTTPS Reverse Proxy     │
         │  (nginx/Apache)          │
         │  Port 443/80             │
         └────────┬─────────────────┘
                  │
      ┌───────────┼───────────┬──────────────┐
      │           │           │              │
      ▼           ▼           ▼              ▼
  ┌────────┐ ┌────────┐ ┌──────────┐ ┌────────────┐
  │Frontend│ │Backend │ │ Central  │ │   Share    │
  │ (SPA)  │ │API :80 │ │Accounts:80 │ Service:80│
  └────────┘ └────────┘ └──────────┘ └────────────┘
      │           │           │              │
      └───────────┼───────────┼──────────────┘
                  │           │
         ┌────────┴───────┬───┴──────────────┐
         │                │                 │
         ▼                ▼                 ▼
    ┌────────────┐  ┌──────────┐  ┌─────────────────┐
    │PostgreSQL  │  │ MariaDB  │  │  File Storage   │
    │Database    │  │(Accounts)│  │  (Local/S3)     │
    └────────────┘  └──────────┘  └─────────────────┘

Legend:
- Reverse proxy terminates HTTPS
- Services run on private network (no direct internet access)
- Only reverse proxy exposes ports to internet
```

## Backend Deployment

### Deployment Steps

#### 1. Build the Application

```bash
# Clone repository
git clone https://github.com/ArkadiuszSzwarocki/E-Teczka.git
cd E-Teczka/backend

# Install dependencies
npm ci  # Use ci for reproducible builds

# Run type check and build
npm run typecheck
npm run build
npm run build:dist

# Run tests
npm test
```

#### 2. Prepare Environment

Create production `.env` file:

```bash
# Database
DATABASE_URL=postgresql://user:password@db-host:5432/mojateczka?schema=public
# or MySQL:
# DATABASE_URL=mysql://user:password@db-host:3306/mojateczka

# API
PORT=3000
NODE_ENV=production

# External Services
MOJATECZKA_CENTRAL_ACCOUNT_URL=https://accounts.mojateczka.com
MOJATECZKA_SHARE_SERVICE_URL=https://share.mojateczka.com
MOJATECZKA_SHARE_SERVICE_SECRET=<your-share-service-secret>

# Security
JWT_SECRET=<strong-random-string-256-bits>

# File Storage
UPLOAD_DIR=/data/uploads
# Or S3-compatible:
# AWS_S3_BUCKET=mojateczka-uploads
# AWS_S3_REGION=us-east-1
# AWS_ACCESS_KEY_ID=<key>
# AWS_SECRET_ACCESS_KEY=<secret>

# Logging
LOG_LEVEL=info
LOG_FILE=/var/log/mojateczka/backend.log

# Features
MOJATECZKA_DEV_PLANS=0  # Disable dev features
```

#### 3. Deploy to Server

```bash
# Using Docker (recommended)
docker build -t mojateczka-backend:1.0.0 .
docker tag mojateczka-backend:1.0.0 registry.example.com/mojateczka-backend:latest

# Push to registry
docker push registry.example.com/mojateczka-backend:latest

# Or deploy directly
npm install --omit=dev
npm start
```

#### 4. Database Migration

```bash
# Generate Prisma client
npx prisma generate

# Run migrations
npx prisma migrate deploy

# Verify migration
npx prisma db seed  # If seed script exists
```

#### 5. Configure Reverse Proxy

**nginx Configuration** (`/etc/nginx/sites-available/mojateczka-api`):

```nginx
server {
    listen 80;
    server_name api.mojateczka.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name api.mojateczka.com;

    # SSL certificates
    ssl_certificate /etc/letsencrypt/live/api.mojateczka.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.mojateczka.com/privkey.pem;

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header X-XSS-Protection "1; mode=block" always;

    # Logging
    access_log /var/log/nginx/api.access.log;
    error_log /var/log/nginx/api.error.log;

    # Rate limiting
    limit_req_zone $binary_remote_addr zone=api_limit:10m rate=100r/s;
    limit_req zone=api_limit burst=200 nodelay;

    # Proxy settings
    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 90s;
        proxy_connect_timeout 90s;
    }

    # Health check endpoint (no auth required)
    location /health {
        proxy_pass http://localhost:3000;
        access_log off;
    }
}
```

Enable the site:
```bash
sudo ln -s /etc/nginx/sites-available/mojateczka-api /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx
```

### Process Management

**Using systemd** (create `/etc/systemd/system/mojateczka-backend.service`):

```ini
[Unit]
Description=E-Teczka Backend Service
After=network.target postgresql.service

[Service]
Type=simple
User=mojateczka
WorkingDirectory=/opt/mojateczka/backend
Environment="NODE_ENV=production"
EnvironmentFile=/opt/mojateczka/.env
ExecStart=/usr/bin/node dist/index.js
Restart=on-failure
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

Enable and start:
```bash
sudo systemctl daemon-reload
sudo systemctl enable mojateczka-backend
sudo systemctl start mojateczka-backend
sudo systemctl status mojateczka-backend
```

## Frontend Deployment

### Deployment Steps

#### 1. Build the Application

```bash
cd frontend

# Install dependencies
npm ci

# Build for production
npm run build

# This generates dist/ folder with optimized files
```

#### 2. Deploy to Static Hosting

**Option A: Self-hosted with nginx**

```bash
# Copy build files
sudo cp -r dist/* /var/www/mojateczka/

# nginx configuration
server {
    listen 80;
    server_name mojateczka.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name mojateczka.com;

    root /var/www/mojateczka;
    index index.html;

    # SSL and security headers
    ssl_certificate /etc/letsencrypt/live/mojateczka.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mojateczka.com/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;

    # Cache control
    location / {
        try_files $uri $uri/ /index.html;
        expires -1;
        add_header Cache-Control "public, max-age=0, must-revalidate";
    }

    # Cache static assets
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # API proxy
    location /api/ {
        proxy_pass https://api.mojateczka.com;
        proxy_set_header Host api.mojateczka.com;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

**Option B: CDN (Cloudflare, AWS CloudFront, etc.)**

```bash
# Build and upload to S3
npm run build
aws s3 sync dist/ s3://mojateczka-static/
aws cloudfront create-invalidation --distribution-id XXXXX --paths "/*"
```

#### 3. Environment Configuration

Create `.env` for build-time variables:

```bash
VITE_API_URL=https://api.mojateczka.com
VITE_SHARE_BASE_URL=https://share.mojateczka.com
VITE_CENTRAL_ACCOUNTS_URL=https://accounts.mojateczka.com
```

## Central Accounts Deployment

### Critical: Pre-Deployment Security Requirements

**⚠️ MUST COMPLETE BEFORE PRODUCTION:**

1. **Network Isolation**
   - Port 3001 must NOT be directly internet-facing
   - Only accessible through HTTPS reverse proxy
   - Restrict access to internal services

2. **Cloudflare Connector**
   - Configure static IP validation
   - Verify client header authenticity
   - Test connection with real Cloudflare setup

3. **Bot Protection**
   - Implement rate limiting per IP
   - Add CAPTCHA for repeated failures
   - Monitor for attack patterns
   - Configure fail2ban or similar

4. **Secret Management**
   - Use secrets manager (HashiCorp Vault, AWS Secrets Manager)
   - Never commit secrets to repository
   - Rotate secrets regularly
   - Enable audit logging for secret access

### Deployment Steps

#### 1. Build and Prepare

```bash
cd central-accounts
npm ci
npm run build  # if applicable
```

#### 2. Database Setup

```bash
# Create database
mysql -u root -p
CREATE DATABASE central_accounts CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'mojateczka_accounts'@'localhost' IDENTIFIED BY 'strong-password';
GRANT ALL PRIVILEGES ON central_accounts.* TO 'mojateczka_accounts'@'localhost';
FLUSH PRIVILEGES;

# Schema created automatically on startup
```

#### 3. Configure Environment

```bash
# .env
CENTRAL_MARIADB_HOST=localhost
CENTRAL_MARIADB_USER=mojateczka_accounts
CENTRAL_MARIADB_PASSWORD=strong-password
CENTRAL_MARIADB_DATABASE=central_accounts
CENTRAL_MARIADB_PORT=3306

# Email verification
CENTRAL_VERIFY_URL=https://accounts.mojateczka.com/verify
CENTRAL_SMTP_HOST=mail.example.com
CENTRAL_SMTP_PORT=587
CENTRAL_SMTP_USER=noreply@example.com
CENTRAL_SMTP_PASSWORD=smtp-password
CENTRAL_VERIFY_TIMEOUT_HOURS=24

# OAuth (if enabled)
GOOGLE_CLIENT_ID=xxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=xxxxx

# Security
SESSION_TIMEOUT_HOURS=24
PASSWORD_RESET_TIMEOUT_HOURS=1
MAX_LOGIN_ATTEMPTS=5
LOGIN_ATTEMPT_WINDOW_MINUTES=15

NODE_ENV=production
```

#### 4. Deploy Service

```bash
# Using systemd
sudo cp central-accounts.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable central-accounts
sudo systemctl start central-accounts
```

#### 5. Configure Reverse Proxy

**nginx** (`/etc/nginx/sites-available/mojateczka-accounts`):

```nginx
server {
    listen 80;
    server_name accounts.mojateczka.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name accounts.mojateczka.com;

    ssl_certificate /etc/letsencrypt/live/accounts.mojateczka.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/accounts.mojateczka.com/privkey.pem;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;

    # Rate limiting
    limit_req_zone $binary_remote_addr zone=accounts_limit:10m rate=50r/s;
    limit_req zone=accounts_limit burst=100 nodelay;

    location / {
        proxy_pass http://localhost:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
    }
}
```

## Share Service Deployment

### Critical: Pre-Deployment Security Requirements

**⚠️ MUST COMPLETE BEFORE PRODUCTION:**

1. **Master Key Management**
   - Generate: `openssl rand -hex 32`
   - Store in secrets manager, never in code
   - Key loss = unrecoverable encrypted documents

2. **Publish Secret**
   - Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
   - Store securely
   - Rotate periodically

3. **Subscription Verification**
   - Implement centralized verification
   - Don't rely on client-side secrets
   - Validate on each share creation

### Deployment with Docker

#### 1. Configure compose.yml

```yaml
version: '3.8'

services:
  share-service:
    image: mojateczka-share-service:1.0.0
    restart: unless-stopped
    environment:
      SHARE_PUBLIC_BASE: https://share.mojateczka.com
      SHARE_MASTER_KEY: ${SHARE_MASTER_KEY}
      SHARE_PUBLISH_SECRET: ${SHARE_PUBLISH_SECRET}
      NODE_ENV: production
      LOG_LEVEL: info
    volumes:
      - /data/share-service:/app/data
    networks:
      - internal
    # Port NOT exposed to internet - behind reverse proxy
    ports:
      - "127.0.0.1:3002:3000"

networks:
  internal:
    driver: bridge
```

#### 2. Create .env file

```bash
SHARE_MASTER_KEY=xxxx  # 64 hex characters
SHARE_PUBLISH_SECRET=xxxx  # 43 base64url characters
```

#### 3. Deploy

```bash
# Create data directory
mkdir -p /data/share-service
chmod 1000:1000 /data/share-service
chmod 755 /data/share-service

# Start service
docker-compose up -d

# Verify
docker-compose logs share-service
```

#### 4. Configure Reverse Proxy

```nginx
server {
    listen 443 ssl http2;
    server_name share.mojateczka.com;

    ssl_certificate /etc/letsencrypt/live/share.mojateczka.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/share.mojateczka.com/privkey.pem;

    # Security
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;

    # Restrict admin endpoint
    location /admin/ {
        deny all;  # Restrict at proxy level
    }

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
```

## Desktop Application Deployment

### Building Releases

#### Windows Release

```bash
npm run build:win
# Creates installer: release/MojaTeczka Setup 1.0.0.exe
```

**Configuration for auto-update**:
```json
// In electron-builder config
"publish": {
  "provider": "github",
  "owner": "ArkadiuszSzwarocki",
  "repo": "E-Teczka"
}
```

#### macOS Release

```bash
npm run build:mac
# Creates: release/MojaTeczka-1.0.0.dmg (Intel)
#          release/MojaTeczka-1.0.0-arm64.dmg (Apple Silicon)
```

### Distribution

**GitHub Releases** (recommended):
```bash
# Create GitHub release
# Upload installers to release assets
# Electron auto-updater will find latest release
```

**Manual Distribution**:
- Host installers on web server
- Provide download links
- Document system requirements

## Mobile Application Deployment

### iOS App Store

#### 1. Prepare

```bash
# Install EAS CLI
npm install -g eas-cli

# Configure EAS
eas build --platform ios

# This requires:
# - Apple Developer Account
# - Provisioning profiles
# - Signing certificates
```

#### 2. Build

```bash
eas build --platform ios --auto-submit
```

#### 3. Submit

- Upload to App Store Connect
- Fill metadata and screenshots
- Submit for review (typically 1-3 days)

### Google Play Store

#### 1. Prepare

```bash
# Generate keystore (one-time)
keytool -genkey -v -keystore release-key.jks -alias mojateczka \
  -keyalg RSA -keysize 2048 -validity 10000

# Store securely - loss means can't update app
```

#### 2. Build

```bash
eas build --platform android --auto-submit
```

#### 3. Submit

- Upload to Google Play Console
- Fill metadata and screenshots
- Submit for review (typically 1-2 hours)

## Production Configuration

### Recommended Settings

**Security**:
```bash
# Backend
NODE_ENV=production
JWT_SECRET=<256-bit-random-string>
CORS_ORIGIN=https://mojateczka.com
RATE_LIMIT_WINDOW_MS=900000  # 15 minutes
RATE_LIMIT_MAX_REQUESTS=1000
```

**Performance**:
```bash
# Backend
DB_CONNECTION_POOL_SIZE=20
DB_QUERY_TIMEOUT_MS=30000
LOG_LEVEL=info  # Reduce from debug

# Frontend
VITE_API_TIMEOUT=30000
```

**Logging**:
```bash
# Backend
LOG_FILE=/var/log/mojateczka/backend.log
LOG_RETENTION_DAYS=90
LOG_LEVEL=info
```

## Database Management

### PostgreSQL Setup

```bash
# Install
sudo apt-get install postgresql postgresql-contrib

# Create database and user
sudo -u postgres psql
CREATE DATABASE mojateczka;
CREATE USER mojateczka_user WITH PASSWORD 'strong-password';
ALTER ROLE mojateczka_user SET client_encoding TO 'utf8';
ALTER ROLE mojateczka_user SET default_transaction_isolation TO 'read committed';
GRANT ALL PRIVILEGES ON DATABASE mojateczka TO mojateczka_user;
\q

# Update PostgreSQL config
sudo nano /etc/postgresql/13/main/postgresql.conf
# Set: max_connections = 200
# Set: shared_buffers = 256MB

sudo systemctl restart postgresql
```

### MariaDB Setup

```bash
# Install
sudo apt-get install mariadb-server

# Secure installation
sudo mysql_secure_installation

# Create database and user
mysql -u root -p
CREATE DATABASE central_accounts CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'mojateczka'@'localhost' IDENTIFIED BY 'strong-password';
GRANT ALL PRIVILEGES ON central_accounts.* TO 'mojateczka'@'localhost';
FLUSH PRIVILEGES;
```

### Backup Strategy

**Daily Backups**:
```bash
#!/bin/bash
# /opt/backup/backup-databases.sh

BACKUP_DIR="/backups/mojateczka"
DATE=$(date +%Y-%m-%d_%H-%M-%S)

# PostgreSQL
pg_dump -U mojateczka_user mojateczka | gzip > $BACKUP_DIR/backend-$DATE.sql.gz

# MariaDB
mysqldump -u mojateczka -p$DB_PASSWORD central_accounts | gzip > $BACKUP_DIR/accounts-$DATE.sql.gz

# File uploads
tar czf $BACKUP_DIR/uploads-$DATE.tar.gz /data/uploads/

# Keep last 30 days
find $BACKUP_DIR -type f -mtime +30 -delete

# Upload to S3 (optional)
aws s3 sync $BACKUP_DIR s3://mojateczka-backups/ --delete
```

**Cron job**:
```bash
0 2 * * * /opt/backup/backup-databases.sh
```

## Monitoring & Logging

### Logging Setup

**Centralized Logging** (ELK Stack):

```yaml
# docker-compose.yml
  elasticsearch:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.0.0
    environment:
      - discovery.type=single-node

  logstash:
    image: docker.elastic.co/logstash/logstash:8.0.0

  kibana:
    image: docker.elastic.co/kibana/kibana:8.0.0
    ports:
      - "5601:5601"
```

**Application Logging**:
```typescript
// Backend logging
import winston from 'winston';

const logger = winston.createLogger({
  format: winston.format.json(),
  defaultMeta: { service: 'backend' },
  transports: [
    new winston.transports.File({ filename: '/var/log/mojateczka/error.log', level: 'error' }),
    new winston.transports.File({ filename: '/var/log/mojateczka/combined.log' }),
  ],
});
```

### Health Checks

**Backend endpoint** (`GET /health`):
```json
{
  "status": "ok",
  "timestamp": "2024-01-01T00:00:00Z",
  "version": "1.0.0",
  "database": "connected",
  "uptime": 86400
}
```

**Monitoring**:
```bash
# Check service health
curl https://api.mojateczka.com/health

# Set up monitoring
# - Prometheus for metrics
# - Grafana for dashboards
# - AlertManager for notifications
```

## Backup & Recovery

### Recovery from Backup

**Database Recovery**:
```bash
# PostgreSQL
zcat /backups/mojateczka/backend-2024-01-01.sql.gz | psql -U mojateczka_user mojateczka

# MariaDB
zcat /backups/mojateczka/accounts-2024-01-01.sql.gz | mysql -u mojateczka -p central_accounts
```

**Files Recovery**:
```bash
# Extract uploaded files backup
tar xzf /backups/mojateczka/uploads-2024-01-01.tar.gz -C /data/
```

### Recovery Time Objectives (RTO)

- Full system recovery: **4 hours**
- Database recovery: **1 hour**
- File recovery: **30 minutes**
- Service restart: **5 minutes**

## Rollback Procedures

### Application Rollback

```bash
# Docker rollback
docker pull registry.example.com/mojateczka-backend:1.0.0
docker stop mojateczka-backend
docker rm mojateczka-backend
docker run -d --name mojateczka-backend \
  registry.example.com/mojateczka-backend:1.0.0
```

### Database Rollback

**Only if rollback migrations exist**:
```bash
cd backend
npx prisma migrate resolve --rolled-back migrate_name
npx prisma migrate deploy
```

**Otherwise**: Restore from backup (see [Recovery](#recovery-from-backup))

## Troubleshooting

### Services Not Starting

**Check logs**:
```bash
journalctl -u mojateczka-backend -f
docker-compose logs -f share-service
```

**Common issues**:
- Port already in use: `lsof -i :3000`
- Database connection: Verify credentials and connectivity
- Permissions: `chown -R mojateczka:mojateczka /data/`

### High Memory/CPU Usage

```bash
# Check resource usage
docker stats mojateczka-backend

# Check database slow queries
mysql -u root -p
SET GLOBAL slow_query_log = 'ON';
SET GLOBAL long_query_time = 2;
```

### SSL Certificate Errors

```bash
# Check certificate expiry
openssl x509 -in /etc/letsencrypt/live/api.mojateczka.com/fullchain.pem -noout -dates

# Renew with Let's Encrypt
sudo certbot renew

# Check auto-renewal
sudo systemctl enable certbot.timer
```

---

**Last Updated**: 2026-12-29

For deployment support, refer to [README.md](./README.md) and [CONTRIBUTING.md](./CONTRIBUTING.md).
