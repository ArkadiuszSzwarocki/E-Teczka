# Contributing to E-Teczka

Thank you for your interest in contributing to E-Teczka! This guide will help you get started with development, understand our coding standards, and submit your contributions.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Development Environment Setup](#development-environment-setup)
  - [Running the Application](#running-the-application)
  - [Troubleshooting Setup](#troubleshooting-setup)
- [Development Workflow](#development-workflow)
- [Code Standards](#code-standards)
  - [Naming Conventions](#naming-conventions)
  - [TypeScript Guidelines](#typescript-guidelines)
  - [Code Style](#code-style)
  - [Comments and Documentation](#comments-and-documentation)
- [Testing](#testing)
  - [Running Tests](#running-tests)
  - [Writing Tests](#writing-tests)
  - [Test Coverage](#test-coverage)
- [Git Workflow](#git-workflow)
  - [Branch Naming](#branch-naming)
  - [Commit Messages](#commit-messages)
  - [Pull Requests](#pull-requests)
- [Debugging](#debugging)
  - [Backend Debugging](#backend-debugging)
  - [Frontend Debugging](#frontend-debugging)
  - [Mobile App Debugging](#mobile-app-debugging)
  - [Desktop App Debugging](#desktop-app-debugging)
- [Common Development Tasks](#common-development-tasks)
- [Troubleshooting](#troubleshooting)
- [Resources](#resources)

## Code of Conduct

Please note that this project is released with a Contributor Code of Conduct. By participating in this project you agree to abide by its terms.

## Getting Started

### Prerequisites

- **Node.js** >= 18.0.0
- **npm** >= 9.0.0 or **yarn** >= 3.0.0
- **Git**
- **Docker & Docker Compose** (for some services)
- Code editor (VS Code recommended)

**For specific services**:
- **Backend**: TypeScript knowledge, database familiarity
- **Frontend**: React knowledge, modern JavaScript/TypeScript
- **Desktop**: Electron knowledge, desktop app development
- **Mobile**: React Native knowledge, mobile development
- **Central Accounts**: MariaDB, authentication systems
- **Share Service**: Encryption, secure coding practices

### Development Environment Setup

#### 1. Clone the Repository

```bash
git clone https://github.com/ArkadiuszSzwarocki/E-Teczka.git
cd E-Teczka
```

#### 2. Install Root Dependencies

```bash
npm install
```

#### 3. Configure Environment Variables

Each service needs environment configuration. Create `.env` files for each service:

**Backend** (`backend/.env`):
```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env`:
```
DATABASE_URL=file:./dev.db
PORT=3000
NODE_ENV=development
MOJATECZKA_CENTRAL_ACCOUNT_URL=http://127.0.0.1:3001
MOJATECZKA_DEV_PLANS=1
```

**Frontend** (`frontend/.env`):
```bash
# Optional - set if backend not on default localhost
VITE_API_URL=http://localhost:3000
```

**Central Accounts** (`central-accounts/.env`):
```bash
cp central-accounts/.env.example central-accounts/.env
```

Edit `central-accounts/.env`:
```
CENTRAL_MARIADB_HOST=localhost
CENTRAL_MARIADB_USER=root
CENTRAL_MARIADB_PASSWORD=password
CENTRAL_MARIADB_DATABASE=central_accounts
CENTRAL_VERIFY_URL=http://127.0.0.1:3001/verify
NODE_ENV=development
```

For other services, refer to their respective README files.

#### 4. Set Up Databases

**Backend Database** (Prisma):
```bash
cd backend
npx prisma migrate dev
npx prisma generate
cd ..
```

**Central Accounts** (MariaDB):
```bash
# Install MariaDB locally or use Docker
# Schema is created automatically on service startup
```

#### 5. Install Service-Specific Dependencies

Each service manages its own dependencies:

```bash
# Backend
cd backend && npm install && cd ..

# Frontend
cd frontend && npm install && cd ..

# Central Accounts
cd central-accounts && npm install && cd ..

# Mobile (optional)
cd MojaTezzka\ Mobile && npm install && cd ..
```

### Running the Application

#### Option 1: Run All Services Together

```bash
# From root directory
npm start
```

This starts:
- Backend (port 3000)
- Central Accounts (port 3001)
- Frontend (port 5173)

#### Option 2: Development with Desktop

```bash
npm run dev:desktop
```

This starts all services plus Electron for desktop development.

#### Option 3: Run Individual Services

**Backend**:
```bash
cd backend
npm run dev
```

**Frontend**:
```bash
cd frontend
npm run dev
```

**Central Accounts**:
```bash
cd central-accounts
npm start
```

**Mobile**:
```bash
cd MojaTeczka\ Mobile
npm start
```

#### Option 4: Use Existing Backend

If backend is already running:
```bash
npm run dev:desktop:existing-backend
npm run dev:desktop:existing-backend-accounts
```

### Troubleshooting Setup

**Port Already in Use**:
```bash
# Find process using port 3000
lsof -i :3000
# Kill process
kill -9 <PID>
```

**Database Connection Issues**:
```bash
# Backend - check DATABASE_URL in .env
# Central Accounts - verify MariaDB is running and credentials are correct

cd central-accounts
npm test  # This checks database connectivity without connecting
```

**Node Modules Issues**:
```bash
# Clean install
rm -rf node_modules package-lock.json
npm install

# For specific service
cd backend && rm -rf node_modules package-lock.json && npm install
```

**Port Conflicts with Expo**:
```bash
# Start Expo on different port
npx expo start --port 8081
```

## Development Workflow

### 1. Create Feature Branch

```bash
git checkout -b feature/your-feature-name
```

### 2. Make Changes

- Write code following [Code Standards](#code-standards)
- Add or update tests as needed
- Update documentation if behavior changes

### 3. Test Your Changes

```bash
# Run specific service tests
cd backend && npm test

# Check types
npm run typecheck

# Format code
npm run format  # if available
```

### 4. Commit Your Changes

```bash
git add .
git commit -m "feat: description of changes"
```

See [Commit Messages](#commit-messages) for format details.

### 5. Push and Create Pull Request

```bash
git push origin feature/your-feature-name
```

Then create PR on GitHub.

## Code Standards

### Naming Conventions

**Files and Directories**:
- Use `kebab-case` for files: `user-service.ts`, `api-routes.ts`
- Use `PascalCase` for components: `UserProfile.tsx`, `DocumentList.tsx`
- Use `camelCase` for utility files: `formatDate.ts`, `validateEmail.ts`
- Use lowercase for directories: `services/`, `components/`, `utils/`

**Variables and Functions**:
- Use `camelCase`: `getUserName`, `isValidEmail`, `documentCount`
- Use `UPPER_SNAKE_CASE` for constants: `MAX_FILE_SIZE`, `DEFAULT_TIMEOUT`
- Use `PascalCase` for classes and interfaces: `UserService`, `IDocument`
- Use `camelCase` for enum values: `export enum Status { active, inactive }`

**React Components**:
- Use `PascalCase`: `UserProfile.tsx`, `DocumentList.tsx`
- Use `camelCase` for hooks: `useDocuments()`, `useFetchUser()`
- Prefix custom hooks with `use`: `useAuth`, `useLocalStorage`

**Database Identifiers**:
- Use `snake_case` for database columns: `user_id`, `created_at`
- Use `snake_case` for table names: `users`, `documents`, `user_documents`

### TypeScript Guidelines

**Type Safety**:
```typescript
// ✓ Good: Explicit types
function processDocument(doc: Document, userId: string): Promise<Result> {
  // ...
}

// ✗ Bad: Use of 'any'
function processDocument(doc: any, userId: any): any {
  // ...
}
```

**Interfaces vs Types**:
```typescript
// ✓ Use interface for objects
interface User {
  id: string;
  name: string;
  email: string;
}

// ✓ Use type for unions, tuples, primitives
type Status = 'active' | 'inactive' | 'pending';
type Coordinates = [number, number];
```

**Null/Undefined Handling**:
```typescript
// ✓ Use optional chaining
const name = user?.profile?.name;

// ✓ Use nullish coalescing
const displayName = user?.name ?? 'Anonymous';

// ✗ Avoid non-null assertion unless necessary
const name = user!.profile!.name;
```

**Async/Await**:
```typescript
// ✓ Prefer async/await
async function fetchUser(id: string): Promise<User> {
  try {
    const response = await api.get(`/users/${id}`);
    return response.data;
  } catch (error) {
    throw new Error(`Failed to fetch user: ${error}`);
  }
}

// ✗ Avoid mixing promises and callbacks
function fetchUser(id: string) {
  return api.get(`/users/${id}`).then(res => res.data);
}
```

### Code Style

**Formatting**:
- Use 2-space indentation
- Max line length: 100 characters (soft limit)
- Use semicolons
- Use single quotes for strings (unless template literals needed)
- Use trailing commas in multi-line objects/arrays

**Example**:
```typescript
interface Config {
  apiUrl: string;
  timeout: number;
  retryAttempts: number,
}

const config: Config = {
  apiUrl: 'http://localhost:3000',
  timeout: 5000,
  retryAttempts: 3,
};
```

**Linting**:
```bash
# Frontend (uses Oxlint via Vite)
cd frontend
npm run lint

# Backend type check
cd backend
npm run typecheck
```

### Comments and Documentation

**When to Comment**:
- Explain WHY, not WHAT
- Document complex algorithms
- Note important gotchas or considerations
- Document non-obvious workarounds

```typescript
// ✓ Good: Explains reasoning
// Cache user for 5 minutes to reduce database load
// since most users query their profile multiple times in quick succession
const CACHE_TTL = 5 * 60 * 1000;

// ✗ Bad: Obvious from code
// Set cache TTL to 5 minutes
const CACHE_TTL = 5 * 60 * 1000;
```

**JSDoc for Functions**:
```typescript
/**
 * Encrypts a document using AES-256-GCM
 * @param content - The document content to encrypt
 * @param key - The 32-byte encryption key
 * @returns The encrypted content and IV
 * @throws Error if encryption fails
 */
function encryptDocument(
  content: Buffer,
  key: Buffer,
): EncryptionResult {
  // ...
}
```

**README Files**:
- Each service should have a README explaining its purpose
- Document configuration requirements
- Note any caveats or limitations

## Testing

### Running Tests

**All Services**:
```bash
# Backend tests
cd backend && npm test

# Frontend tests
cd frontend && npm test

# Desktop app tests
npm run test:desktop

# Central Accounts tests
cd central-accounts && npm test
```

**Specific Test Files**:
```bash
cd backend
npm test -- --testNamePattern="user service"
npm test -- src/services/user.test.ts
```

**Watch Mode**:
```bash
cd backend
npm test -- --watch
```

### Writing Tests

**Test Structure**:
```typescript
// user.service.test.ts
import { UserService } from './user.service';
import { mockUser } from '../mocks/user.mock';

describe('UserService', () => {
  let service: UserService;

  beforeEach(() => {
    service = new UserService();
  });

  describe('getUser', () => {
    it('should return user by id', async () => {
      const user = await service.getUser('123');
      expect(user).toEqual(mockUser);
    });

    it('should throw error if user not found', async () => {
      await expect(service.getUser('invalid'))
        .rejects
        .toThrow('User not found');
    });
  });
});
```

**Testing Best Practices**:
- Use descriptive test names
- Test one thing per test
- Use mocks for external dependencies
- Test both happy path and error cases
- Avoid hardcoding IDs; use constants

### Test Coverage

Aim for >80% coverage on critical paths:
- Authentication services: 90%+
- Document services: 85%+
- Utility functions: 70%+
- UI components: 60%+ (integration tests preferred)

```bash
# Generate coverage report
cd backend
npm test -- --coverage
```

## Git Workflow

### Branch Naming

Use descriptive branch names with prefixes:

```
feature/add-document-sharing
fix/user-login-timeout
docs/update-architecture
refactor/simplify-auth-service
test/add-upload-tests
chore/update-dependencies
```

**Prefixes**:
- `feature/` - New features
- `fix/` - Bug fixes
- `docs/` - Documentation changes
- `refactor/` - Code refactoring (no behavior change)
- `test/` - Test additions/improvements
- `chore/` - Dependency updates, build changes

### Commit Messages

Follow conventional commits format:

```
type(scope): subject

body (optional)

footer (optional)
```

**Types**:
- `feat` - New feature
- `fix` - Bug fix
- `docs` - Documentation changes
- `style` - Code formatting (not functionality)
- `refactor` - Code refactoring
- `perf` - Performance improvement
- `test` - Test changes
- `chore` - Build, dependencies, tooling

**Examples**:
```
feat(auth): add google oauth integration

Implement OAuth 2.0 flow with Google identity provider.
Automatically link existing local accounts if email matches.

Fixes #123
```

```
fix(frontend): prevent multiple upload submissions

Add loading state to upload button to prevent race conditions
when user clicks upload multiple times.
```

```
docs(readme): update installation instructions

Add step for creating .env file from example template.
```

### Pull Requests

**Before Creating a PR**:
1. Ensure all tests pass: `npm run check:all`
2. Update documentation if needed
3. Create a feature branch from `master`
4. Commit with meaningful messages

**PR Title Format**:
Follow the same format as commit messages:
```
feat(documents): add folder organization features
fix(auth): resolve token refresh timing issue
docs(deployment): add postgres setup guide
```

**PR Description Template**:
```markdown
## Description
Brief explanation of the changes.

## Type of Change
- [ ] New feature
- [ ] Bug fix
- [ ] Documentation update
- [ ] Performance improvement
- [ ] Other

## Related Issue
Closes #123

## Changes Made
- Specific change 1
- Specific change 2

## Testing
How was this tested?

## Screenshots (if applicable)
Add screenshots for UI changes.

## Checklist
- [ ] Code follows style guidelines
- [ ] Self-review completed
- [ ] Comments added for complex logic
- [ ] Documentation updated
- [ ] Tests added/updated
- [ ] All tests pass
- [ ] No new warnings generated
```

**Review Process**:
- Expect feedback and be open to suggestions
- Push additional commits for requested changes
- Don't force-push unless absolutely necessary
- Wait for approval before merging

## Debugging

### Backend Debugging

**Using VS Code**:
1. Install Debugger for Chrome/Node.js
2. Create `.vscode/launch.json`:
```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "node",
      "request": "launch",
      "name": "Backend Debug",
      "program": "${workspaceFolder}/backend/node_modules/.bin/ts-node",
      "args": ["--preferTsExts", "${workspaceFolder}/backend/index.ts"],
      "cwd": "${workspaceFolder}/backend",
      "protocol": "inspector"
    }
  ]
}
```
3. Set breakpoints and press F5

**Console Logging**:
```typescript
console.log('User:', user);
console.error('Error:', error);
```

**Network Debugging**:
```bash
# Log all HTTP requests
NODE_DEBUG=http npm run dev:backend

# Use curl to test endpoints
curl http://localhost:3000/api/documents
```

### Frontend Debugging

**Browser DevTools**:
1. Open Developer Tools (F12)
2. Use Console, Network, Elements tabs
3. Inspect React component tree with React DevTools extension

**VS Code Debugger**:
1. Install Debugger for Chrome
2. Add to `.vscode/launch.json`:
```json
{
  "type": "chrome",
  "request": "attach",
  "name": "Frontend Debug",
  "url": "http://localhost:5173",
  "webRoot": "${workspaceFolder}/frontend/src"
}
```
3. Start frontend with `npm run dev`
4. Launch debugger (F5) and attach to Chrome

### Mobile App Debugging

**Expo DevTools**:
```bash
cd MojaTeczka\ Mobile
npm start

# In Expo UI:
# - Press 'i' for iOS simulator
# - Press 'a' for Android emulator
# - Scan QR for physical device
```

**Console Logs**:
```typescript
import { LogBox } from 'react-native';
console.log('Debug message');
LogBox.ignoreLogs(['Warning: unrecognized props']);
```

### Desktop App Debugging

**DevTools in Electron**:
```typescript
// In main.js
mainWindow.webContents.openDevTools();
```

**Console Output**:
```bash
# See console output in terminal when running
npm run dev:desktop
```

## Common Development Tasks

### Add a New API Endpoint

1. Create route file or add to existing: `backend/routes/documents.ts`
2. Implement handler function
3. Add TypeScript types
4. Add authentication middleware if needed
5. Write tests
6. Update API documentation

### Add a New React Component

1. Create component file: `frontend/src/components/MyComponent.tsx`
2. Write component with TypeScript types
3. Add storybook story if applicable
4. Write unit tests
5. Update component exports in `index.ts`

### Add Database Migration

```bash
cd backend

# Create migration
npx prisma migrate dev --name add_new_field

# This generates migration files and applies changes
```

### Update Dependencies

```bash
# Check for updates
npm outdated

# Update specific package
npm update package-name

# Update all
npm update

# Check for security vulnerabilities
npm audit
npm audit fix
```

## Troubleshooting

**Q: Tests are failing**
A: Ensure database is set up (`npx prisma migrate dev`) and all dependencies are installed.

**Q: Port 3000/5173 already in use**
A: Kill the process or change port in `.env`.

**Q: Changes not reflecting in browser**
A: Clear cache (Ctrl+Shift+Delete), restart dev server, check for TypeScript errors.

**Q: Database connection errors**
A: Verify `.env` configuration, check database is running, verify credentials.

**Q: Mobile app won't connect to backend**
A: Ensure backend is running, check `EXPO_PUBLIC_API_URL` environment variable, verify network connectivity.

## Resources

- [E-Teczka README](./README.md) - Project overview
- [E-Teczka Architecture](./ARCHITECTURE.md) - Technical architecture
- [E-Teczka Deployment](./DEPLOYMENT.md) - Deployment guide
- [TypeScript Handbook](https://www.typescriptlang.org/docs/)
- [React Documentation](https://react.dev/)
- [Express.js Guide](https://expressjs.com/)
- [Prisma Documentation](https://www.prisma.io/docs/)
- [Conventional Commits](https://www.conventionalcommits.org/)

---

**Last Updated**: 2026-12-29

For questions, feel free to open an issue or start a discussion on GitHub.
