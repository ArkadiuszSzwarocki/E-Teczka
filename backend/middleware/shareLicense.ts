import { Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';

export interface AuthenticatedRequest extends Request {
  ownerKey?: string;
  license?: {
    plan: string;
    status: string;
    expiresAt?: Date;
    maxShares: number;
    maxFileSizeMb: number;
    maxStorageGb: number;
    currentStorageGb: number;
    availableStorageGb: number;
    shareCount: number;
  };
}

/**
 * Middleware to verify that an owner has a valid license for share operations.
 * Expects ownerKey from Authorization header or query parameter.
 */
export function createShareLicenseMiddleware(prisma: PrismaClient) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const ownerKey = extractOwnerKey(req);

    if (!ownerKey) {
      return res.status(401).json({
        error: 'Nieautoryzowany. Wymagany klucz właściciela.',
      });
    }

    try {
      const license = await prisma.shareLicense.findUnique({
        where: { ownerKey },
        include: {
          shares: {
            where: { revokedAt: null },
          },
        },
      });

      if (!license) {
        return res.status(403).json({
          error: 'Licencja nie znaleziona dla tego konta.',
        });
      }

      // Check status
      if (license.status !== 'active') {
        return res.status(403).json({
          error:
            license.status === 'suspended'
              ? 'Licencja jest wstrzymana.'
              : 'Licencja jest nieaktywna.',
        });
      }

      // Check expiration
      if (license.expiresAt && new Date() > license.expiresAt) {
        return res.status(403).json({
          error: 'Licencja wygasła.',
        });
      }

      const availableStorageGb = license.maxStorageGb - license.currentStorageGb;

      req.ownerKey = ownerKey;
      req.license = {
        plan: license.plan,
        status: license.status,
        expiresAt: license.expiresAt || undefined,
        maxShares: license.maxShares,
        maxFileSizeMb: license.maxFileSizeMb,
        maxStorageGb: license.maxStorageGb,
        currentStorageGb: license.currentStorageGb,
        availableStorageGb,
        shareCount: license.shares.length,
      };

      next();
    } catch (error) {
      console.error('License verification error:', error);
      res.status(500).json({
        error: 'Błąd podczas weryfikacji licencji.',
      });
    }
  };
}

/**
 * Extract ownerKey from multiple sources with priority order:
 * 1. Authorization header (Bearer <ownerKey>)
 * 2. x-owner-key header
 * 3. ownerKey query parameter
 */
function extractOwnerKey(req: Request): string | null {
  // Authorization header
  const auth = req.get('authorization') || '';
  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch && bearerMatch[1]) {
    return bearerMatch[1];
  }

  // Custom header
  const headerKey = req.get('x-owner-key');
  if (headerKey) {
    return headerKey;
  }

  // Query parameter (for GET requests)
  const queryKey = req.query.ownerKey;
  if (typeof queryKey === 'string') {
    return queryKey;
  }

  return null;
}

/**
 * Middleware to check share count quota
 */
export function createShareCountLimitMiddleware(prisma: PrismaClient) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.ownerKey || !req.license) {
      return res.status(401).json({
        error: 'Nieautoryzowany.',
      });
    }

    if (req.license.shareCount >= req.license.maxShares) {
      return res.status(429).json({
        error: `Osiągnięto limit liczby udostępnień (${req.license.maxShares}).`,
        currentCount: req.license.shareCount,
        limit: req.license.maxShares,
      });
    }

    next();
  };
}

/**
 * Middleware to check file size limits
 */
export function createFileSizeLimitMiddleware() {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.license) {
      return res.status(401).json({
        error: 'Nieautoryzowany.',
      });
    }

    // Extract content length from request
    const contentLength = parseInt(req.get('content-length') || '0', 10);

    if (contentLength <= 0) {
      return res.status(400).json({
        error: 'Rozmiar pliku jest wymagany.',
      });
    }

    const fileSizeMb = contentLength / (1024 * 1024);

    if (fileSizeMb > req.license.maxFileSizeMb) {
      return res.status(400).json({
        error: `Plik przekracza limit rozmiaru (${req.license.maxFileSizeMb} MB).`,
        maxSizeMb: req.license.maxFileSizeMb,
        fileSizeMb: parseFloat(fileSizeMb.toFixed(2)),
      });
    }

    const availableStorageGb = req.license.availableStorageGb;
    const fileSizeGb = contentLength / (1024 * 1024 * 1024);

    if (fileSizeGb > availableStorageGb) {
      return res.status(400).json({
        error: `Niewystarczająca ilość dostępnego miejsca. Dostępne: ${availableStorageGb.toFixed(2)} GB.`,
        availableGb: parseFloat(availableStorageGb.toFixed(2)),
        requiredGb: parseFloat(fileSizeGb.toFixed(4)),
      });
    }

    next();
  };
}

/**
 * Middleware to check storage quota before creation
 */
export function createStorageQuotaMiddleware() {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.license) {
      return res.status(401).json({
        error: 'Nieautoryzowany.',
      });
    }

    const availableStorageGb = req.license.availableStorageGb;

    if (availableStorageGb <= 0) {
      return res.status(429).json({
        error: `Osiągnięto limit przestrzeni dyskowej (${req.license.maxStorageGb} GB).`,
        maxStorageGb: req.license.maxStorageGb,
        currentStorageGb: parseFloat(req.license.currentStorageGb.toFixed(2)),
      });
    }

    next();
  };
}
