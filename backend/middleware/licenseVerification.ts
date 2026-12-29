import { Request, Response, NextFunction } from 'express';
import { ShareLicenseService, LicenseCheckResult, RateLimitCheckResult } from '../services/shareLicenseService';

export interface AuthenticatedRequest extends Request {
  ownerKey?: string;
  license?: LicenseCheckResult['license'];
  rateLimitRemaining?: number;
  rateLimitReset?: Date;
}

/**
 * Middleware to verify license from Authorization header or query parameter
 * Expected format: Bearer <ownerKey> or ?license=<ownerKey>
 */
export const licenseMeterMiddleware = (licenseService: ShareLicenseService) => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      // Extract owner key from Authorization header or query
      let ownerKey = req.query.license as string;
      if (!ownerKey) {
        const authHeader = req.get('authorization') || '';
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (match) {
          ownerKey = match[1];
        }
      }

      if (!ownerKey) {
        return res.status(401).json({
          error: 'Brakuje autoryzacji. Podaj ownerKey w nagłówku Authorization lub parametrze ?license=.',
        });
      }

      // Verify license
      const licenseCheck = await licenseService.checkLicense(ownerKey);
      if (!licenseCheck.valid) {
        return res.status(403).json({
          error: licenseCheck.error,
          details: 'Prośba o dostęp do usługi Share Service została odrzucona.',
        });
      }

      // Check rate limit
      const rateLimitCheck = await licenseService.checkRateLimit(ownerKey);
      if (!rateLimitCheck.allowed) {
        return res.status(429).json({
          error: rateLimitCheck.error,
          retryAfter: rateLimitCheck.resetAt?.toISOString(),
        });
      }

      // Attach to request
      req.ownerKey = ownerKey;
      req.license = licenseCheck.license;
      req.rateLimitRemaining = rateLimitCheck.remaining;
      req.rateLimitReset = rateLimitCheck.resetAt;

      // Add rate limit headers
      res.set({
        'X-Rate-Limit-Limit': req.license?.maxShares.toString() || '0',
        'X-Rate-Limit-Remaining': rateLimitCheck.remaining?.toString() || '0',
        'X-Rate-Limit-Reset': rateLimitCheck.resetAt?.toISOString() || '',
      });

      next();
    } catch (error) {
      console.error('License verification error:', error);
      return res.status(500).json({
        error: 'Błąd podczas weryfikacji licencji.',
      });
    }
  };
};

/**
 * Middleware to check file size limit
 */
export const fileSizeLimitMiddleware = (licenseService: ShareLicenseService) => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.ownerKey) {
        return res.status(401).json({ error: 'Brakuje autoryzacji.' });
      }

      const contentLength = parseInt(req.get('content-length') || '0', 10);
      if (!contentLength) {
        return res.status(411).json({
          error: 'Content-Length header jest wymagany.',
        });
      }

      const sizeCheck = await licenseService.checkFileSize(req.ownerKey, contentLength);
      if (!sizeCheck.allowed) {
        return res.status(413).json({
          error: sizeCheck.error,
        });
      }

      next();
    } catch (error) {
      console.error('File size check error:', error);
      return res.status(500).json({
        error: 'Błąd podczas sprawdzenia rozmiaru pliku.',
      });
    }
  };
};

/**
 * Middleware to log audit events
 */
export const auditLoggingMiddleware = (licenseService: ShareLicenseService) => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    // Capture response
    const originalSend = res.send;
    let responseBody: any;

    res.send = function (data: any) {
      responseBody = data;
      return originalSend.call(this, data);
    };

    res.on('finish', () => {
      if (req.ownerKey && req.path.includes('/admin/shares')) {
        try {
          licenseService.logAuditEvent(
            req.ownerKey,
            req.method === 'POST' ? 'SHARE_API_CREATE' : 'SHARE_API_DELETE',
            undefined,
            {
              path: req.path,
              method: req.method,
              statusCode: res.statusCode,
            },
            req.ip,
            req.get('user-agent'),
          );
        } catch (error) {
          console.error('Error logging audit event:', error);
        }
      }
    });

    next();
  };
};
