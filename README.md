# E-Teczka

A comprehensive, multi-platform document management system designed for secure document storage, organization, and sharing. E-Teczka provides consistent access to your documents across desktop, web, and mobile platforms.

## 📋 Table of Contents

- [About E-Teczka](#about-e-teczka)
- [Architecture](#architecture)
- [Quick Start](#quick-start)
  - [Backend Setup](#backend-setup)
  - [Frontend Setup](#frontend-setup)
  - [Desktop Setup](#desktop-setup)
  - [Mobile Setup](#mobile-setup)
- [System Requirements](#system-requirements)
- [Installation & Configuration](#installation--configuration)
- [Project Structure](#project-structure)
- [Documentation](#documentation)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## About E-Teczka

E-Teczka is a document management platform that combines:

- **Document Storage & Organization**: Secure cloud-based storage for documents with folder organization
- **Multi-Platform Access**: Consistent experience across desktop (Windows/Mac), web, and mobile (iOS/Android)
- **User Accounts**: Centralized account management with authentication
- **Document Sharing**: Secure sharing service with encrypted links and optional PIN protection
- **Offline Support**: Desktop and mobile apps support offline access to documents
- **Subscription Management**: Flexible subscription plans with device limits

## Architecture

### System Components

```
┌─────────────────────────────────────────────────────────┐
│                    E-Teczka Platform                     │
├─────────────────────────────────────────────────────────┤
│                                                           │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │   Frontend   │  │   Desktop    │  │    Mobile    │  │
│  │ (React Vite) │  │  (Electron)  │  │(React Native)│  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  │
│         │                 │                 │           │
│         └─────────────────┼─────────────────┘           │
│                           │                             │
│         ┌─────────────────┴─────────────────┐           │
│         │                                   │           │
│    ┌────▼─────────┐          ┌─────────────▼──────┐   │
│    │   Backend    │          │ Central Accounts   │   │
│    │ (Node.js/    │          │   (User Auth)      │   │
│    │  Express)    │          │   (MariaDB)        │   │
│    └────┬─────────┘          └─────────────────────┘   │
│         │                                               │
│    ┌────▼──────────────┐                               │
│    │  Share Service    │                               │
│    │ (Document Sharing)│                               │
│    └───────────────────┘                               │
│                                                           │
└─────────────────────────────────────────────────────────┘
```

### Architecture Layers

1. **Presentation Layer**
   - Frontend (React/TypeScript/Vite): Web application
   - Desktop (Electron): Cross-platform desktop application
   - Mobile (React Native): iOS and Android applications

2. **API Layer**
   - Backend REST API (Node.js/Express/TypeScript)
   - Central Accounts API (User authentication and account management)
   - Share Service API (Document sharing and link management)

3. **Service Layer**
   - Document management service
   - User authentication and account service
   - Document sharing and encryption service
   - Subscription and payment management

4. **Data Layer**
   - Backend Database (Prisma ORM with SQLite/PostgreSQL)
   - Central Accounts Database (MariaDB)
   - Share Service Storage (File-based with encryption)

### Key Features

- **Document Upload & Organization**: Upload and organize documents in folder structure
- **Offline Access**: Desktop and mobile apps cache documents for offline viewing
- **Document Sharing**: Create secure, encrypted share links with optional PIN
- **Multi-Platform Sync**: Automatic synchronization across devices
- **User Authentication**: OAuth-based authentication with central account management
- **Subscription Plans**: Multiple subscription tiers with device and storage limits
- **Developer Tools**: Built-in developer panel for subscription testing (dev mode only)

## Quick Start

### Backend Setup

```bash
# Install dependencies
cd backend
npm install

# Configure environment
cp .env.example .env
# Edit .env with your configuration

# Start development server
npm run dev

# Backend runs on http://localhost:3000
```

### Frontend Setup

```bash
# Install dependencies
cd frontend
npm install

# Configure environment
cp .env.example .env

# Start development server
npm run dev

# Frontend runs on http://localhost:5173
# Developer panel available at http://localhost:5173/developer (dev mode only)
```

### Desktop Setup

```bash
# Install all dependencies (from root directory)
npm install

# Start development with backend, accounts, frontend, and Electron
npm run dev:desktop

# Or start with existing backend/accounts:
npm run dev:desktop:existing-backend
npm run dev:desktop:existing-backend-accounts
```

### Mobile Setup

```bash
# Navigate to mobile directory
cd MojaTeczka\ Mobile

# Install dependencies
npm install
# or
yarn install

# Start Expo development server
npm start
# or
yarn start

# Scan QR code with Expo app on your mobile device
```

### Central Accounts Setup

```bash
# Navigate to central accounts directory
cd central-accounts
npm install

# Configure environment
cp .env.example .env
# Set required environment variables:
# - CENTRAL_MARIADB_HOST
# - CENTRAL_MARIADB_USER
# - CENTRAL_MARIADB_PASSWORD
# - CENTRAL_VERIFY_URL (for email verification)
# - CENTRAL_SMTP_* (for email sending)

# Start development server
npm start

# Service runs on http://localhost:3001 (dev mode only on 127.0.0.1)
```

### Share Service Setup

```bash
# Navigate to share service directory
cd share-service
npm install

# Configure environment using compose.example.yml
# Required environment variables:
# - SHARE_PUBLIC_BASE (public HTTPS URL without path)
# - SHARE_MASTER_KEY (32 random bytes as 64 hex characters)
# - SHARE_PUBLISH_SECRET (32 random bytes as base64url, 43 characters)

# Create data directory (must be writable by UID 1000)
mkdir -p ./data

# Start with Docker Compose
docker-compose -f compose.example.yml up
```

## System Requirements

### Common Requirements

- Node.js >= 18.0.0
- npm >= 9.0.0 or yarn >= 3.0.0
- Git

### Backend Requirements

- Node.js >= 18.0.0
- Database (SQLite for dev, PostgreSQL for production)
- Or use Prisma with your preferred supported database

### Frontend Requirements

- Node.js >= 18.0.0
- Modern web browser (Chrome, Firefox, Safari, Edge)

### Desktop Requirements

- Windows 10+ or macOS 10.13+
- 300MB disk space
- Same Node.js requirements as backend/frontend

### Mobile Requirements

- iOS 13+ or Android 8+
- 500MB disk space
- Expo CLI installed (for development)

### Central Accounts Requirements

- Node.js >= 18.0.0
- MariaDB 10.5+ or MySQL 8.0+
- SMTP server for email verification (optional for local dev)
- Google OAuth credentials (optional for OAuth integration)

### Share Service Requirements

- Node.js >= 18.0.0
- Docker & Docker Compose (for containerized deployment)
- HTTPS enabled (required for production)
- Reverse proxy for HTTPS termination

## Installation & Configuration

### Environment Configuration

Each service uses environment variables for configuration. Copy the `.env.example` file and configure:

**Backend (backend/.env)**
```
DATABASE_URL=
PORT=3000
MOJATECZKA_CENTRAL_ACCOUNT_URL=http://127.0.0.1:3001
MOJATECZKA_SHARE_SERVICE_URL=
MOJATECZKA_SHARE_SERVICE_SECRET=
MOJATECZKA_DEV_PLANS=0
NODE_ENV=development
```

**Frontend (frontend/.env.example)**
```
VITE_API_URL=http://localhost:3000
```

**Central Accounts (central-accounts/.env.example)**
```
CENTRAL_MARIADB_HOST=localhost
CENTRAL_MARIADB_USER=
CENTRAL_MARIADB_PASSWORD=
CENTRAL_MARIADB_DATABASE=central_accounts
CENTRAL_VERIFY_URL=http://127.0.0.1:3001/verify
CENTRAL_SMTP_HOST=
CENTRAL_SMTP_PORT=587
CENTRAL_SMTP_USER=
CENTRAL_SMTP_PASSWORD=
```

**Share Service**

Use `compose.example.yml` for Docker configuration:
- `SHARE_PUBLIC_BASE`: Public HTTPS URL of the service
- `SHARE_MASTER_KEY`: Master encryption key (64 hex characters)
- `SHARE_PUBLISH_SECRET`: Link publishing secret (43 base64url characters)

### Database Setup

**Backend Database**

The backend uses Prisma ORM. Create database:

```bash
cd backend
npx prisma migrate dev --name init
npx prisma generate
```

**Central Accounts Database**

MariaDB schema is created automatically on startup. Ensure database credentials are correct.

## Project Structure

```
E-Teczka/
├── backend/                      # Node.js/Express API server
│   ├── routes/                  # API endpoints
│   ├── services/                # Business logic
│   ├── middleware/              # Express middleware
│   ├── prisma/                  # Database schema and migrations
│   ├── security/                # Security and configuration
│   ├── config/                  # Configuration files
│   ├── utils/                   # Utility functions
│   ├── test/                    # Backend tests
│   └── package.json
│
├── frontend/                     # React/TypeScript/Vite web app
│   ├── src/
│   │   ├── components/          # React components
│   │   ├── pages/               # Page components
│   │   ├── services/            # API services
│   │   ├── stores/              # State management
│   │   ├── utils/               # Utility functions
│   │   └── App.tsx
│   ├── public/                  # Static assets
│   ├── test/                    # Frontend tests
│   └── package.json
│
├── desktop/                      # Electron desktop application
│   ├── test/                    # Desktop app tests
│   └── [Electron entry points]
│
├── MojaTeczka Mobile/            # React Native mobile app
│   ├── src/
│   ├── app.json                 # Expo configuration
│   └── package.json
│
├── central-accounts/            # User authentication service
│   ├── mariadb/                 # Database configuration
│   ├── [Service files]
│   └── package.json
│
├── share-service/               # Document sharing service
│   ├── [Service files]
│   └── package.json
│
├── packages/                    # Monorepo packages
├── scripts/                     # Build and utility scripts
├── docs/                        # Additional documentation
├── assets/                      # Icons and assets
│
├── package.json                 # Root workspace configuration
├── docker-compose.yml          # Docker Compose for local dev
├── README.md                   # This file
├── ARCHITECTURE.md             # Detailed architecture
├── CONTRIBUTING.md             # Contribution guidelines
└── DEPLOYMENT.md               # Deployment guide
```

## Documentation

For more detailed information, see:

- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Technical architecture, component design, data flow, database schema, security mechanisms
- **[CONTRIBUTING.md](./CONTRIBUTING.md)** — Developer setup, coding standards, testing procedures, pull request process
- **[DEPLOYMENT.md](./DEPLOYMENT.md)** — Deployment procedures, production configuration, backup and recovery

### Module-Specific Documentation

- **[Backend README](./backend/README.md)** — Backend API documentation (if available)
- **[Frontend README](./frontend/README.md)** — Frontend documentation and development guide
- **[Central Accounts README](./central-accounts/README.md)** — Account service documentation and status
- **[Share Service README](./share-service/README.md)** — Document sharing service documentation

## Development

### Running Tests

**Backend Tests**
```bash
cd backend
npm test
```

**Frontend Tests**
```bash
cd frontend
npm test
```

**Desktop Tests**
```bash
npm run test:desktop
```

**Central Accounts Tests**
```bash
cd central-accounts
npm test
```

### Type Checking

**Backend**
```bash
cd backend
npm run typecheck
```

**Frontend**
```bash
cd frontend
npm run typecheck
```

**All Services**
```bash
npm run check:all
```

### Building

**Backend**
```bash
cd backend
npm run build
npm run build:dist
```

**Frontend**
```bash
cd frontend
npm run build
```

**Desktop (Windows)**
```bash
npm run build:win
```

**Desktop (macOS)**
```bash
npm run build:mac
```

### Available Scripts

**Root Directory**
```bash
npm start                              # Start all services (backend, accounts, frontend)
npm run dev:desktop                    # Start for desktop development
npm run dev:desktop:existing-backend   # Start desktop with existing backend
npm run check:all                      # Run all type checks and builds
```

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](./CONTRIBUTING.md) for detailed guidelines on:

- Setting up your development environment
- Code style and conventions
- Testing requirements
- Submitting pull requests
- Commit message standards

## Important Notes

### Development Mode

- Central Accounts runs only on 127.0.0.1 in development mode
- Frontend developer panel is accessible at http://localhost:5173/developer
- Developer tools require `MOJATECZKA_DEV_PLANS=1` backend environment variable

### Production Considerations

- **Central Accounts**: Currently under development. Network isolation, Cloudflare configuration, bot protection, and secret management must be verified before production use.
- **Share Service**: Test implementation. Requires subscription verification, abuse and capacity limits, failure recovery testing, and security review.
- HTTPS is required for production deployments
- HTTP is only allowed on localhost (127.0.0.1) for development

### Session Management

- Central account password reset invalidates central sessions
- Local session invalidation across devices requires design and testing (offline support affected)
- Mobile integration with central accounts is incomplete

## Support & Issues

For bugs, feature requests, or questions:

1. Check existing [Issues](https://github.com/ArkadiuszSzwarocki/E-Teczka/issues)
2. Review [ARCHITECTURE.md](./ARCHITECTURE.md) and [CONTRIBUTING.md](./CONTRIBUTING.md)
3. Create a new issue with detailed information

## License

[Include your license information here]

---

**Last Updated**: 2026-12-29

For questions about this documentation, please refer to the specific module README files or the architecture documentation.
