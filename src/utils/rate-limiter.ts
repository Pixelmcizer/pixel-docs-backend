import { AppDataSource } from '../data-source';
import { HttpError } from './http-error';

export type UserBucketName = 'api' | 'otp';

export interface TokenBucketPolicy {
  tokensColumn: 'apiRateLimitTokens' | 'otpRateLimitTokens';
  updatedAtColumn: 'apiRateLimitUpdatedAt' | 'otpRateLimitUpdatedAt';
  capacity: number;
  refillPerSecond: number;
}

export const USER_RATE_LIMIT_POLICIES: Record<
  UserBucketName,
  TokenBucketPolicy
> = {
  api: {
    tokensColumn: 'apiRateLimitTokens',
    updatedAtColumn: 'apiRateLimitUpdatedAt',
    capacity: 60,
    refillPerSecond: 1, // 60 requests per minute steady, burst of 60
  },
  otp: {
    tokensColumn: 'otpRateLimitTokens',
    updatedAtColumn: 'otpRateLimitUpdatedAt',
    capacity: 3,
    refillPerSecond: 1 / (5 * 60), // 1 OTP every 5 minutes, burst of 3
  },
};

export interface RateLimitConsumeResult {
  allowed: boolean;
  userNotFound: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

interface UpdateReturningRow {
  remaining: string | number;
}

interface SelectTokensRow {
  current_tokens: string | number | null;
}

/**
 * Atomically refills and consumes tokens from a user's PostgreSQL-backed token bucket.
 */
export async function consumeUserTokenBucket(
  userId: string,
  bucket: UserBucketName,
  cost = 1,
): Promise<RateLimitConsumeResult> {
  const policy = USER_RATE_LIMIT_POLICIES[bucket];
  const { tokensColumn, updatedAtColumn, capacity, refillPerSecond } = policy;

  const refilledExpr = `LEAST(
    $2::double precision,
    COALESCE("${tokensColumn}", $2::double precision)
      + GREATEST(0, EXTRACT(EPOCH FROM (NOW() - COALESCE("${updatedAtColumn}", NOW())))) * $3::double precision
  )`;

  // TypeORM PostgresQueryRunner returns [rows, rowCount] for UPDATE ... RETURNING.
  const updateResult = (await AppDataSource.query(
    `UPDATE "User"
     SET
       "${tokensColumn}" = ${refilledExpr} - $4::double precision,
       "${updatedAtColumn}" = NOW()
     WHERE
       "id" = $1
       AND "deletedAt" IS NULL
       AND ${refilledExpr} >= $4::double precision
     RETURNING "${tokensColumn}" AS remaining`,
    [userId, capacity, refillPerSecond, cost],
  )) as [UpdateReturningRow[], number];

  const updatedRows = Array.isArray(updateResult?.[0])
    ? updateResult[0]
    : (updateResult as unknown as UpdateReturningRow[]);

  if (updatedRows.length > 0) {
    const remaining = Math.max(0, Math.floor(Number(updatedRows[0].remaining)));
    return {
      allowed: true,
      userNotFound: false,
      limit: capacity,
      remaining,
      retryAfterSeconds: 0,
    };
  }

  const existingRows = (await AppDataSource.query(
    `SELECT ${refilledExpr} AS current_tokens
     FROM "User"
     WHERE "id" = $1 AND "deletedAt" IS NULL
     LIMIT 1`,
    [userId, capacity, refillPerSecond],
  )) as SelectTokensRow[];

  if (existingRows.length === 0) {
    return {
      allowed: false,
      userNotFound: true,
      limit: capacity,
      remaining: 0,
      retryAfterSeconds: 0,
    };
  }

  const currentTokens = Math.max(
    0,
    Number(existingRows[0].current_tokens ?? 0),
  );
  const deficit = Math.max(0, cost - currentTokens);
  const retryAfterSeconds =
    refillPerSecond > 0
      ? Math.max(1, Math.ceil(deficit / refillPerSecond))
      : 60;

  return {
    allowed: false,
    userNotFound: false,
    limit: capacity,
    remaining: Math.floor(currentTokens),
    retryAfterSeconds,
  };
}

/**
 * Consumes 1 token from the user's OTP bucket or throws HttpError(429).
 */
export async function enforceUserOtpRateLimit(userId: string): Promise<void> {
  const result = await consumeUserTokenBucket(userId, 'otp');
  if (!result.allowed && !result.userNotFound) {
    throw new HttpError(
      429,
      `Too many OTP requests. Please try again in ${result.retryAfterSeconds} seconds.`,
      { retryAfter: result.retryAfterSeconds },
    );
  }
}
