import { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/http-error';
import { logger } from '../utils/logger';

/**
 * Logs every completed HTTP request with status code and duration to server.log.
 */
export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const startNs = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(
      (Number(process.hrtime.bigint() - startNs) / 1_000_000).toFixed(2),
    );
    const meta = {
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      ip: req.ip,
    };

    const message = `${req.method} ${req.originalUrl} ${res.statusCode} (${durationMs}ms)`;

    if (res.statusCode >= 500) {
      if (!res.locals.errorLogged) {
        logger.error(`HTTP ${message}`, undefined, meta);
      } else {
        logger.warn(`HTTP ${message}`, meta);
      }
      return;
    }

    if (res.statusCode >= 400) {
      logger.warn(`HTTP ${message}`, meta);
      return;
    }

    logger.info(`HTTP ${message}`, meta);
  });

  next();
}

/**
 * Express error-handling middleware that logs errors to error.log and sends JSON responses.
 */
export function errorLogger(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const meta = {
    method: req.method,
    path: req.originalUrl,
    ip: req.ip,
  };

  if (err instanceof HttpError) {
    if (err.statusCode >= 500) {
      res.locals.errorLogged = true;
      logger.error(`HTTP ${err.statusCode} ${req.method} ${req.originalUrl}`, err, meta);
    } else {
      logger.warn(`HTTP ${err.statusCode} ${req.method} ${req.originalUrl}: ${err.message}`, meta);
    }

    if (res.headersSent) {
      next(err);
      return;
    }

    if (
      err.statusCode === 429 &&
      typeof err.extras?.retryAfter === 'number'
    ) {
      res.setHeader('Retry-After', String(err.extras.retryAfter));
    }

    res.status(err.statusCode).json({
      message: err.message,
      ...err.extras,
    });
    return;
  }

  res.locals.errorLogged = true;
  logger.error(`Unhandled error on ${req.method} ${req.originalUrl}`, err, meta);

  if (res.headersSent) {
    next(err);
    return;
  }

  res.status(500).json({ message: 'Internal server error' });
}
