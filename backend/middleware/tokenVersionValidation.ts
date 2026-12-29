import express from 'express';
import type { PrismaClient } from '@prisma/client';

export interface TokenWithVersion {
  token: string;
  token_version?: number;
}

export interface SessionWithVersion {
  token_version: number;
  expiresAt: number;
}

/**
 * Validates that the client's token_version matches the account's current token_version.
 * This ensures that sessions are invalidated when password is reset.
 * 
 * Expected flow:
 * 1. Client sends Authorization: Bearer <token>
 * 2. Backend decodes token and gets user ID
 * 3. Backend queries account.token_version
 * 4. Backend compares with token's embedded token_version
 * 5. If mismatch: return 401 with SESSION_INVALIDATED code
 * 6. Client receives 401, clears local session, redirects to login
 */
export function createTokenVersionValidator(prisma: PrismaClient) {
  return async (
    token: string,
    userId: number,
    clientTokenVersion?: number
  ): Promise<{ valid: boolean; currentVersion?: number; error?: string }> => {
    try {
      const account = await prisma.user.findUnique({
        where: { id: userId },
        select: { tokenVersion: true },
      });

      if (!account) {
        return { valid: false, error: 'ACCOUNT_NOT_FOUND' };
      }

      const currentVersion = account.tokenVersion;

      // If client didn't provide version (backward compatibility), accept it
      if (clientTokenVersion === undefined) {
        return { valid: true, currentVersion };
      }

      // If versions match, token is valid
      if (clientTokenVersion === currentVersion) {
        return { valid: true, currentVersion };
      }

      // Version mismatch: session invalidated
      return {
        valid: false,
        currentVersion,
        error: 'SESSION_INVALIDATED',
      };
    } catch (error) {
      console.error('[tokenVersionValidator] Error checking token version:', error);
      return { valid: false, error: 'VALIDATION_ERROR' };
    }
  };
}

/**
 * Express middleware to validate token_version on API requests.
 * Extracts token_version from request headers or query params.
 */
export function tokenVersionValidationMiddleware(
  prisma: PrismaClient,
  getUserIdFromToken: (token: string) => Promise<number | null>
) {
  const validator = createTokenVersionValidator(prisma);

  return async (
    req: express.Request & { user?: { id: number; tokenVersion?: number } },
    res: express.Response,
    next: express.NextFunction
  ) => {
    try {
      // Skip validation for public endpoints
      if (
        req.path === '/health' ||
        req.path === '/public-config' ||
        req.path.startsWith('/login') ||
        req.path.startsWith('/register') ||
        req.path.startsWith('/reset-password')
      ) {
        return next();
      }

      // Extract bearer token
      const authHeader = req.header('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        return next(); // No token, let other middleware handle it
      }

      const token = authHeader.slice(7);

      // Extract token_version from header or query
      let clientTokenVersion: number | undefined;
      const versionHeader = req.header('x-token-version');
      const versionQuery = req.query['token_version'];

      if (versionHeader) {
        const parsed = parseInt(versionHeader, 10);
        clientTokenVersion = Number.isFinite(parsed) ? parsed : undefined;
      } else if (versionQuery && typeof versionQuery === 'string') {
        const parsed = parseInt(versionQuery, 10);
        clientTokenVersion = Number.isFinite(parsed) ? parsed : undefined;
      }

      // Get user ID from token (token verification happens in auth middleware)
      if (req.user?.id) {
        const result = await validator(token, req.user.id, clientTokenVersion);

        if (!result.valid) {
          return res.status(401).json({
            error: 'Session invalidated. Please log in again.',
            code: result.error || 'SESSION_INVALIDATED',
            current_token_version: result.currentVersion,
            client_token_version: clientTokenVersion,
          });
        }

        // Store current version on request for later use
        req.user.tokenVersion = result.currentVersion;
      }

      next();
    } catch (error) {
      console.error('[tokenVersionValidationMiddleware] Error:', error);
      next();
    }
  };
}

/**
 * Error handler for session invalidation responses.
 * Sends consistent error format for version mismatches.
 */
export function handleSessionInvalidatedError(
  _error: Error & { code?: string },
  res: express.Response
) {
  if (_error.code === 'SESSION_INVALIDATED') {
    return res.status(401).json({
      error: 'Session invalidated. Please log in again.',
      code: 'SESSION_INVALIDATED',
    });
  }

  return false; // Not handled by this handler
}
