import { NextFunction, Response } from 'express';
import { logger } from '../utils/logger';
import {
  consumeUserTokenBucket,
  USER_RATE_LIMIT_POLICIES,
} from '../utils/rate-limiter';
import { AuthenticatedRequest } from './auth.middleware';

/**
 * Enforces the user-level API token bucket rate limit on authenticated routes.
 */
export async function rateLimitUserApi(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  try {
    const result = await consumeUserTokenBucket(req.user.id, 'api');

    if (result.userNotFound) {
      next();
      return;
    }

    res.setHeader('X-RateLimit-Limit', String(USER_RATE_LIMIT_POLICIES.api.capacity));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        message: 'Too many requests. Please try again later.',
        retryAfter: result.retryAfterSeconds,
      });
      return;
    }

    next();
  } catch (error) {
    res.locals.errorLogged = true;
    logger.error('Rate limit middleware error', error, {
      method: req.method,
      path: req.originalUrl,
    });
    res.status(500).json({ message: 'Failed to evaluate rate limit' });
  }
}
