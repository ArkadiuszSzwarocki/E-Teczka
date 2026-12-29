# E-Teczka Architecture

This document describes the technical architecture, system design, data flow, and security mechanisms of the E-Teczka platform.

## Table of Contents

- [System Overview](#system-overview)
- [Architecture Diagram](#architecture-diagram)
- [Component Architecture](#component-architecture)
- [Data Flow](#data-flow)
- [Database Design](#database-design)
- [Security & Authentication](#security--authentication)
- [Module Integration](#module-integration)
- [Scalability Considerations](#scalability-considerations)
- [Technology Stack](#technology-stack)

## System Overview

E-Teczka is a multi-platform document management system built on a microservices architecture. The system consists of several independent services that communicate through REST APIs and work together to provide a seamless document management experience.

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Client Applications                      │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────────────────┐  │
│  │ Web UI   │  │ Desktop  │  │      Mobile App             │  │
│  │(React)   │  │(Electron)│  │  (React Native / Expo)      │  │
│  └──────┬───┘  └────┬─────┘  └──────────┬───────────────────┘  │
│         │           │                   │                       │
└─────────┼───────────┼───────────────────┼───────────────────────┘
          │           │                   │
          └─────────┬─┴───────────────────┘
                    │
         ┌──────────▼──────────┐
         │   API Gateway       │
         │ (HTTP REST Routing) │
         └──────┬──────────────┘
                │
      ┌─────────┼──────────────────┐
      │         │                  │
      ▼         ▼                  ▼
  ┌────────┐ ┌──────────────┐ ┌──────────────┐
  │Backend │ │   Central    │ │    Share     │
  │Service │ │   Accounts   │ │   Service    │
  │        │ │   (Auth)     │ │  (Sharing)   │
  └────┬───┘ └──────┬───────┘ └──────┬───────┘
       │            │               │
       ▼            ▼               ▼
  ┌─────────┐  ┌──────────┐  ┌────────────┐
  │Backend  │  │ MariaDB  │  │   File     │
  │Database │  │(Accounts)│  │  Storage   │
  └─────────┘  └──────────┘  └────────────┘
```

## Component Architecture

### 1. Frontend (Web Application)

**Technology Stack**: React 18, TypeScript, Vite, Tailwind CSS

**Responsibilities**:
- User interface for document management
- Document upload and organization
- User profile and subscription management
- Share link generation and management
- Real-time synchronization with backend
- Responsive design for desktop/tablet/mobile browsers

**Key Files**:
- `src/components/` - Reusable React components
- `src/pages/` - Page-level components
- `src/services/` - API communication layer
- `src/stores/` - State management (Pinia/Zustand)
- `vite.config.ts` - Build configuration

**Developer Panel**:
- Accessible at `http://localhost:5173/developer` in development mode
- Requires `MOJATECZKA_DEV_PLANS=1` backend environment variable
- Used for subscription and pricing testing
- Configuration stored in `backend/security/developer-plan-catalog.json`

### 2. Desktop Application

**Technology Stack**: Electron, React, TypeScript, Node.js

**Responsibilities**:
- Cross-platform desktop app (Windows, macOS)
- Offline document access and caching
- Native OS integration (file associations, notifications)
- Local data storage
- Automatic sync when connection restored

**Key Files**:
- `main.js` - Electron main process
- `preload.js` - IPC preload script
- `desktop/` - Desktop-specific code and tests

**Features**:
- Document caching for offline access
- System tray integration
- File drag-and-drop support
- Native file browser integration

### 3. Mobile Application

**Technology Stack**: React Native, TypeScript, Expo

**Responsibilities**:
- iOS and Android native applications
- Mobile-optimized document viewing
- Offline document caching
- Push notifications
- Camera and document scanning (mobile specific)

**Key Files**:
- `MojaTezzka Mobile/src/` - Mobile app source code
- `MojaTeczka Mobile/app.json` - Expo configuration

**Current Status**:
- Central account integration incomplete
- Account screen hidden until `EXPO_PUBLIC_CENTRAL_ACCOUNT_URL` is configured
- Mobile session not yet linked to local file repositories and device pairing
- Subscription integration pending

### 4. Backend Service

**Technology Stack**: Node.js, Express, TypeScript, Prisma ORM

**Responsibilities**:
- Document management API (CRUD operations)
- File storage and retrieval
- Subscription and device limit management
- API authentication and authorization
- Document metadata and organization

**Architecture**:
```
Backend/
├── routes/
│   ├── documents.ts     # Document endpoints
│   ├── auth.ts          # Authentication endpoints
│   ├── subscriptions.ts # Subscription endpoints
│   └── ...
├── services/
│   ├── DocumentService      # Business logic
│   ├── SubscriptionService
│   ├── AuthService
│   └── ...
├── middleware/
│   ├── auth.ts              # JWT verification
│   ├── errorHandler.ts      # Error handling
│   └── ...
├── prisma/
│   └── schema.prisma        # Database schema
└── utils/
    └── ...
```

**Database Schema** (via Prisma):
- Users (linked to central accounts)
- Documents (file metadata, timestamps, ownership)
- Folders (organization, hierarchy)
- Shares (share links, recipients)
- Subscriptions (plan, devices, storage)
- Activity logs

**Port**: 3000 (default)

### 5. Central Accounts Service

**Technology Stack**: Node.js, Express, MariaDB, TypeScript

**Responsibilities**:
- User account management and authentication
- Password hashing and reset functionality
- Email verification for account creation
- OAuth integration (Google)
- Session management and tokens
- Account linking and merging

**Features**:
- Scrypt password hashing
- Email verification with configurable URLs
- Password reset with session invalidation
- Google OAuth authentication
- Account linking/merging after login
- Random session tokens (hash-based)
- One-time Google verification challenges

**Database Schema** (MariaDB):
- accounts - User accounts
- sessions - Active sessions
- email_verification - Email verification tokens
- password_resets - Password reset tokens
- oauth_tokens - OAuth integration tokens
- audit_logs - Activity logging

**Port**: 3001 (dev mode, localhost only)

**Current Status**:
- **In Development**: Not production-ready
- **Missing Before Production**:
  - Network isolation verification
  - Cloudflare connector configuration (static IP, client header)
  - Bot protection implementation
  - Secure secret management
  - Database backup and recovery procedures
  - Local account migration testing
  - Google Play Store integration
  - Security audit

**Session Management**:
- Password reset invalidates central sessions
- Local session invalidation across devices: **Not yet implemented**
- Offline support: **Needs design and testing**

### 6. Share Service

**Technology Stack**: Node.js, Express, AES-256-GCM encryption

**Responsibilities**:
- Create secure share links for documents
- Encrypt documents with AES-256-GCM
- Generate and validate share tokens
- PIN-based access control (optional)
- Link expiration and single-access limits
- Link revocation management

**Features**:
- AES-256-GCM encryption
- Token in URL fragment (not transmitted to server)
- Optional 6-digit PIN protection
- Single-access limit option
- Automatic expiration after configured period
- Revocation list (local, not synced between instances)

**Configuration** (via Docker Compose):
- `SHARE_PUBLIC_BASE` - Public HTTPS URL
- `SHARE_MASTER_KEY` - Master encryption key (64 hex chars)
- `SHARE_PUBLISH_SECRET` - Link publishing secret (43 base64url chars)

**Data Storage**:
- File-based with local revocation list
- Not synchronized between multiple instances
- Must be a single-instance deployment

**Port**: Configured via Docker Compose

**Current Status**:
- **Test Implementation**: Not for production use
- **Missing Before Production**:
  - Independent, centralized subscription verification
  - Abuse and capacity limits
  - Failure recovery procedures
  - Deployment testing
  - Security review and audit

**Limitations**:
- Master key loss prevents decryption of stored copies
- Revocation list not synchronized across instances
- Requires reverse proxy for HTTPS termination
- Admin endpoint (`/admin/`) should be protected at reverse proxy level

## Data Flow

### Document Upload Flow

```
1. User selects file in Frontend
   │
2. Frontend sends encrypted file to Backend
   │
3. Backend validates user subscription (device limit, storage quota)
   │
4. Backend stores file in storage
   │
5. Backend creates document metadata in database
   │
6. Backend returns document info to Frontend
   │
7. Frontend updates local cache (desktop/mobile)
```

### Document Sharing Flow

```
1. User requests share link in Frontend
   │
2. Frontend sends document ID to Backend
   │
3. Backend verifies document ownership
   │
4. Backend requests share link creation from Share Service
   │
5. Share Service encrypts document copy, generates token
   │
6. Share Service returns public URL with token in fragment
   │
7. Backend creates share metadata entry
   │
8. Backend returns shareable URL to Frontend
   │
9. User shares URL (token never sent to server)
```

### Authentication Flow

```
1. User enters credentials in Frontend/Mobile
   │
2. Frontend sends credentials to Central Accounts Service
   │
3. Central Accounts validates credentials, creates session
   │
4. Central Accounts returns JWT token
   │
5. Frontend sends token to Backend for authorization
   │
6. Backend verifies token with Central Accounts
   │
7. Backend returns user documents and subscription info
   │
8. Frontend caches data, displays documents
```

### Offline Sync Flow (Desktop/Mobile)

```
1. App downloads document and caches locally
   │
2. App goes offline (network unavailable)
   │
3. User views cached document locally
   │
4. When connection restored, app detects network
   │
5. App syncs local changes with Backend
   │
6. Backend applies changes, updates database
   │
7. App downloads latest documents from server
```

## Database Design

### Backend Database Schema (Simplified)

```sql
-- Users (linked to Central Accounts)
CREATE TABLE users (
  id UUID PRIMARY KEY,
  central_account_id UUID UNIQUE,
  subscription_plan VARCHAR(50),
  device_count INT,
  storage_quota_bytes BIGINT,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);

-- Documents
CREATE TABLE documents (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id),
  folder_id UUID REFERENCES folders(id),
  filename VARCHAR(255),
  file_path VARCHAR(1000),
  mime_type VARCHAR(100),
  file_size_bytes BIGINT,
  created_at TIMESTAMP,
  updated_at TIMESTAMP,
  deleted_at TIMESTAMP
);

-- Folders
CREATE TABLE folders (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id),
  parent_folder_id UUID REFERENCES folders(id),
  folder_name VARCHAR(255),
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);

-- Shares
CREATE TABLE shares (
  id UUID PRIMARY KEY,
  document_id UUID REFERENCES documents(id),
  share_service_link_id VARCHAR(255),
  created_at TIMESTAMP,
  expires_at TIMESTAMP,
  single_access BOOLEAN,
  revoked BOOLEAN
);

-- Subscriptions
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id),
  plan_id VARCHAR(50),
  status VARCHAR(50),
  current_period_start TIMESTAMP,
  current_period_end TIMESTAMP,
  cancel_at TIMESTAMP,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);
```

### Central Accounts Database Schema (MariaDB)

```sql
CREATE TABLE accounts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  email_verified BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  id VARCHAR(255) PRIMARY KEY,
  account_id BIGINT REFERENCES accounts(id),
  device_code VARCHAR(50),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP
);

CREATE TABLE email_verification (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT REFERENCES accounts(id),
  token VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP
);

CREATE TABLE password_resets (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT REFERENCES accounts(id),
  token VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP
);

CREATE TABLE oauth_tokens (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT REFERENCES accounts(id),
  provider VARCHAR(50),
  provider_account_id VARCHAR(255),
  access_token TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

## Security & Authentication

### Authentication Mechanism

1. **Account Creation**
   - User registers via Frontend or Mobile
   - Central Accounts Service receives credentials
   - Password hashed with Scrypt
   - Verification email sent to user
   - User confirms email via verification link

2. **Login**
   - User submits credentials to Central Accounts Service
   - Service validates password hash
   - Random session token generated (hash-based)
   - JWT token created for API authentication
   - Token returned to client

3. **API Authorization**
   - Frontend/Mobile includes JWT in Authorization header
   - Backend validates token with Central Accounts Service
   - User identity and permissions verified
   - Request processed or rejected

### OAuth Integration

**Google OAuth Flow**:
1. User selects "Login with Google" in Frontend
2. Frontend redirects to Google OAuth authorization
3. User authenticates with Google
4. Google returns authorization code to Frontend
5. Frontend exchanges code with Central Accounts Service
6. Central Accounts verifies with Google
7. Central Accounts creates or links account
8. Session token returned to Frontend

**Current Status**:
- Backend connection to central account prepared and locally tested
- Not tested with actual Google OAuth credentials
- Mobile OAuth requires `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and native Android module

### Password Reset

- Password reset link sent to email
- Link contains time-limited token
- Reset invalidates all central account sessions
- Local sessions on devices not yet invalidated (design pending)
- Requires offline behavior design

### Session Management

**Central Sessions**:
- JWT tokens issued by Central Accounts Service
- Tokens include expiration time
- Multiple sessions per account supported
- Password reset invalidates all sessions

**Local Sessions** (Desktop/Mobile):
- Local cache with offline support
- Session invalidation across devices: **Not yet implemented**
- Offline behavior: **Needs design**

### Encryption

**Data in Transit**:
- HTTPS required for production
- HTTP only allowed on localhost (127.0.0.1) for development
- TLS 1.2+ minimum recommended

**Share Links**:
- Documents encrypted with AES-256-GCM before sharing
- Share token in URL fragment (not sent to server)
- Optional 6-digit PIN for additional protection
- PIN not stored; only verified during access

**At Rest**:
- Backend database encryption: **To be implemented**
- File storage encryption: **To be implemented**
- Backup encryption: **To be implemented**

### Security Considerations

**Before Production Deployment**:

1. **Central Accounts Service**:
   - Verify network isolation (port 3001 not exposed)
   - Configure Cloudflare connector (static IP, client header validation)
   - Implement bot protection (rate limiting, CAPTCHA)
   - Secure secret management (env vars, secrets manager)
   - Database backup and recovery procedures
   - Security audit and penetration testing

2. **Share Service**:
   - Implement centralized subscription verification
   - Add abuse and capacity limits
   - Design failure recovery procedures
   - Test multi-instance deployment
   - Security audit and encryption key management

3. **Backend**:
   - Implement database encryption at rest
   - Add file storage encryption
   - Secure backup and recovery procedures
   - Rate limiting on API endpoints
   - Request validation and sanitization
   - Security headers configuration

4. **General**:
   - Certificate management and rotation
   - Monitoring and alerting for security events
   - Regular dependency updates
   - Security audit log retention
   - Incident response procedures

## Module Integration

### Backend & Central Accounts Integration

```
Frontend/Mobile
     │
     ├─→ Authentication Request → Central Accounts
     │   ↓
     │   Central Accounts validates → Issues JWT
     │
     └─→ API Request + JWT → Backend
         ↓
         Backend verifies JWT with Central Accounts
         ↓
         Backend returns user data
```

### Backend & Share Service Integration

```
Backend
  │
  ├─→ Document Share Request → Share Service
  │   ↓
  │   Share Service encrypts document
  │   ↓
  │   Share Service generates token + URL
  │   ↓
  │   Share Service returns public link
  │
  └─→ Store share metadata in database
```

### Desktop/Mobile & Backend Synchronization

```
Local Application (Offline)
  │
  └─→ [User Makes Changes]
      └─→ Cache locally
          │
      [Network Connected]
          │
          └─→ Sync changes → Backend
              ↓
              Backend validates and applies
              ↓
              Backend returns updated data
              ↓
              App updates local cache
```

## Scalability Considerations

### Horizontal Scalability

**Stateless Services** (Can be scaled horizontally):
- Backend API (multiple instances behind load balancer)
- Central Accounts API (multiple instances, shared MariaDB)
- Share Service (single instance only - file-based revocation list)

**Stateful Components** (Require special consideration):
- Share Service revocation list (not synchronized)
- Local app caches (synced via API)
- WebSocket connections (would require session affinity)

### Vertical Scalability

- Database optimization (indexing, query optimization)
- File storage optimization (compression, deduplication)
- Memory and CPU optimization (caching, pooling)

### Database Scalability

**Backend Database**:
- Prisma ORM supports multiple database systems
- PostgreSQL or MySQL for production (not SQLite)
- Read replicas for scaling read operations
- Connection pooling (PgBouncer, ProxySQL)
- Database sharding for very large datasets

**Central Accounts Database**:
- MariaDB master-slave replication
- Read replicas for scaling reads
- Connection pooling
- Table partitioning by account ID

### Storage Scalability

- Object storage (S3-compatible) for files
- CDN for static assets and document preview
- Compression for archival
- Tiered storage (hot/cold)

### Caching Strategy

- Redis for session caching
- Application-level caching (users, documents)
- Browser caching for static assets
- Share link caching with TTL

## Technology Stack

### Frontend

| Component | Technology |
|-----------|-----------|
| Framework | React 18 |
| Language | TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS |
| State Management | Pinia/Zustand (TBD) |
| Testing | Vitest / Jest |

### Desktop

| Component | Technology |
|-----------|-----------|
| Framework | Electron 44.4.3 |
| UI | React 18 + TypeScript |
| Packaging | Electron Builder |
| OS Support | Windows 10+, macOS 10.13+ |

### Mobile

| Component | Technology |
|-----------|-----------|
| Framework | React Native |
| Platform | Expo |
| Language | TypeScript |
| OS Support | iOS 13+, Android 8+ |

### Backend

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 18+ |
| Framework | Express 4.x |
| Language | TypeScript |
| ORM | Prisma |
| Database | PostgreSQL / MySQL (dev: SQLite) |
| Testing | Jest / Node Test Runner |

### Central Accounts

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 18+ |
| Framework | Express 4.x |
| Language | TypeScript |
| Database | MariaDB 10.5+ |
| Password Hashing | Scrypt |
| Auth | JWT + OAuth 2.0 |

### Share Service

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 18+ |
| Framework | Express 4.x |
| Encryption | AES-256-GCM (Node.js crypto) |
| Storage | File-based |
| Deployment | Docker + Docker Compose |

### DevOps

| Component | Technology |
|-----------|-----------|
| Containerization | Docker |
| Orchestration | Docker Compose (dev), K8s (future) |
| Environment | Node.js, npm, Git |

---

**Last Updated**: 2026-12-29

For questions about architecture, see the [README.md](./README.md) for quick start or [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup.
