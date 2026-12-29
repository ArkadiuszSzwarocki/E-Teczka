# Network Isolation - Central Accounts Service

## Overview
Strict network isolation for the Central Accounts Service ensures authentication endpoints remain protected from unauthorized access. The service implements different isolation models for development and production.

## Development Environment

**Requirement**: Listen on `127.0.0.1` (loopback) only.

```env
CENTRAL_LISTEN_HOST=127.0.0.1
CENTRAL_MARIADB_HOST=127.0.0.1
```

**Validation**:
```bash
npm run dev  # Only accepts local connections
# Error on non-loopback: "Invalid listen host"
```

**Why**: Prevents accidental exposure of auth endpoints to network; enables secure local testing.

## Production Environment

### Cloudflare Tunnel (Recommended)

```
Internet → Cloudflare Edge → Encrypted Tunnel → Local Network → Service
```

**Configuration**:
```env
CENTRAL_LISTEN_HOST=0.0.0.0
CENTRAL_PORT=3001
CENTRAL_TRUSTED_CLOUDFLARED_IP=10.0.0.5  # Static connector IP
CENTRAL_RATE_LIMIT_KEY=<32-byte hex>
CENTRAL_PUBLIC_ORIGIN=https://accounts.example.com
```

**Service binds to `0.0.0.0` but only accepts requests from Cloudflare connector IP** (validated in `cloudflareGate.js`).

**Benefits**:
- No inbound firewall rules
- DDoS protection at Cloudflare edge
- Automatic TLS certificate management
- Zero Trust security model

### Trusted Proxy (Alternative)

```env
CENTRAL_LISTEN_HOST=0.0.0.0
CENTRAL_PORT=3001
CENTRAL_TRUSTED_PROXY_IP=192.168.1.100
CENTRAL_RATE_LIMIT_KEY=<32-byte hex>
CENTRAL_PUBLIC_ORIGIN=https://accounts.example.com
```

**Requirements**:
- Static IP or whitelisted CIDR range
- HTTPS-only with TLS 1.2+
- Preserves `CF-Connecting-IP` or `X-Forwarded-For` header

### Database Network Isolation

```
Central Accounts Service (10.0.1.0/24)
         ↓ [3306/TCP, SSL/TLS]
   MariaDB (10.0.2.0/24, Private Subnet)
         ↓ [Firewall restricted]
   Only service and backup systems can access
```

**Firewall Rules**:
- Allow: Service → MariaDB (port 3306)
- Allow: Backup system → MariaDB (port 3306)
- Deny: Everything else

**Connection String**:
```env
CENTRAL_MARIADB_HOST=db.internal.example.com
CENTRAL_MARIADB_SSL_MODE=REQUIRED
```

**Verification**:
```bash
# From service host (should work):
mysql -h db.internal.example.com -u central_app -p --ssl-mode=REQUIRED -e "SELECT 1"

# From public internet (should fail):
mysql -h db.internal.example.com -u central_app -p
# → Unreachable or connection refused
```

## Production Firewall Rules

| Direction | Source | Protocol | Port | Destination | Action | Reason |
|-----------|--------|----------|------|-------------|--------|--------|
| Ingress | Cloudflare IPs | TCP | 443 | LB/Service | Allow | Tunnel ingress |
| Ingress | Monitoring | TCP | 3001 | Service | Allow | Health checks |
| Ingress | All other | * | * | Service | Deny | Default deny |
| Egress | Service | TCP | 3306 | MariaDB | Allow | Database |
| Egress | Service | TCP | 25/465 | SMTP | Allow | Email |
| Egress | Service | TCP | 443 | Google/Cloudflare | Allow | OAuth/Turnstile |
| Egress | Service | * | * | Other | Deny | Default deny |

## Network Verification

### Pre-Deployment

```bash
# 1. Cloudflare Tunnel
cloudflared tunnel status
dig accounts.example.com  # Should resolve to Cloudflare anycast IPs

# 2. Database Connectivity (private network)
mysql -h db.internal.example.com -u central_app -p --ssl-mode=REQUIRED -e "SELECT 1"

# 3. Firewall Rules
telnet smtp.example.com 465  # Should connect
telnet example.com 22        # Should fail (SSH not allowed)

# 4. Certificate Validity
openssl s_client -connect accounts.example.com:443
```

### Post-Deployment Monitoring

- Monitor failed connection attempts to database
- Alert on connections from non-whitelisted IPs
- Log all proxy IP changes
- Verify TLS certificate expiration (renew 30 days before)

## Compliance

| Standard | Requirement | Status |
|----------|-------------|--------|
| PCI-DSS | Network isolation | ✓ |
| PCI-DSS | Encryption in transit (HTTPS/TLS) | ✓ |
| GDPR | Personal data protection via isolation | ✓ |

## References

- Cloudflare Tunnel: `index.js` (line 29)
- Proxy validation: `cloudflareGate.js`, `proxyGate.js`
- TLS configuration: `CENTRAL_MARIADB_SSL_MODE` in `.env`
