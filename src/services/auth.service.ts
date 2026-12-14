import bcrypt from 'bcryptjs';
import { TokenType } from '../entities/token-type.enum';
import type { User } from '../entities/User';
import {
  completeEmailVerification,
  completePasswordReset,
  createSession,
  findSessionWithUserByTokenHash,
  findValidVerificationToken,
  revokeSessionByTokenHash,
  rotateSession,
  upsertVerificationToken,
} from '../repositories/auth.repository';
import {
  createOrRestoreUser,
  findActiveUserById,
  findUserByEmail,
} from '../repositories/user.repository';
import { REFRESH_TTL_MS } from '../utils/auth-cookies';
import { HttpError } from '../utils/http-error';
import { sendOtpEmail } from '../utils/mailer';
import { enforceUserOtpRateLimit } from '../utils/rate-limiter';
import {
  generateOtp,
  generateRefreshToken,
  hashToken,
  signAccessToken,
} from '../utils/tokens';

const OTP_TTL_MS = 15 * 60 * 1000;

export interface SanitizedUser {
  id: string;
  email: string;
  name: string | null;
  isVerified: boolean;
  createdAt: Date;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  user: SanitizedUser;
}

function sanitizeUser(user: User): SanitizedUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

function normalizeEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

async function createSessionTokens(user: User): Promise<AuthSessionResult> {
  const rawRefreshToken = generateRefreshToken();
  const refreshTokenHash = hashToken(rawRefreshToken);

  await createSession({
    userId: user.id,
    tokenHash: refreshTokenHash,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });

  return {
    accessToken: signAccessToken({ userId: user.id, email: user.email }),
    refreshToken: rawRefreshToken,
    user: sanitizeUser(user),
  };
}

async function issueOtp(
  userId: string,
  email: string,
  type: TokenType,
): Promise<void> {
  const otp = generateOtp();
  const tokenHash = hashToken(otp);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  await upsertVerificationToken({
    userId,
    tokenHash,
    type,
    expiresAt,
    createdAt: now,
  });

  await sendOtpEmail(email, otp, type);
}

export async function registerUser(input: {
  email: unknown;
  password: unknown;
  name: unknown;
}): Promise<{ email: string }> {
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';
  const name = typeof input.name === 'string' ? input.name.trim() : null;

  if (!email || !password || password.length < 6) {
    throw new HttpError(
      400,
      'Valid email and password (minimum 6 characters) are required',
    );
  }

  const existing = await findUserByEmail(email);
  if (existing && !existing.deletedAt) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await createOrRestoreUser({
    existing,
    email,
    passwordHash,
    name,
  });

  await issueOtp(user.id, user.email, TokenType.EMAIL_VERIFY);
  return { email: user.email };
}

export async function verifyUserEmail(input: {
  email: unknown;
  otp: unknown;
}): Promise<AuthSessionResult> {
  const email = normalizeEmail(input.email);
  const otp = typeof input.otp === 'string' ? input.otp.trim() : '';

  if (!email || !otp) {
    throw new HttpError(400, 'Email and OTP code are required');
  }

  const user = await findUserByEmail(email);
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'Account not found');
  }

  const tokenRecord = await findValidVerificationToken({
    userId: user.id,
    type: TokenType.EMAIL_VERIFY,
    tokenHash: hashToken(otp),
  });

  if (!tokenRecord) {
    throw new HttpError(400, 'Invalid or expired OTP code');
  }

  const updatedUser = await completeEmailVerification(user);
  return createSessionTokens(updatedUser);
}

export async function resendVerificationOtp(input: {
  email: unknown;
  type: unknown;
}): Promise<void> {
  const email = normalizeEmail(input.email);
  const type: TokenType =
    input.type === TokenType.PASSWORD_RESET
      ? TokenType.PASSWORD_RESET
      : TokenType.EMAIL_VERIFY;

  if (!email) {
    throw new HttpError(400, 'Email is required');
  }

  const user = await findUserByEmail(email);
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'Account not found');
  }

  if (type === TokenType.EMAIL_VERIFY && user.isVerified) {
    throw new HttpError(400, 'Email is already verified');
  }

  await enforceUserOtpRateLimit(user.id);
  await issueOtp(user.id, user.email, type);
}

export async function loginUser(input: {
  email: unknown;
  password: unknown;
}): Promise<AuthSessionResult> {
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';

  if (!email || !password) {
    throw new HttpError(400, 'Email and password are required');
  }

  const user = await findUserByEmail(email);
  if (!user || user.deletedAt || !user.password) {
    throw new HttpError(401, 'Invalid email or password');
  }

  const passwordMatches = await bcrypt.compare(password, user.password);
  if (!passwordMatches) {
    throw new HttpError(401, 'Invalid email or password');
  }

  if (!user.isVerified) {
    throw new HttpError(403, 'Please verify your email before signing in', {
      code: 'EMAIL_NOT_VERIFIED',
      email: user.email,
    });
  }

  return createSessionTokens(user);
}

export async function refreshUserSession(
  rawRefreshToken: unknown,
): Promise<AuthSessionResult> {
  if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
    throw new HttpError(401, 'Refresh token missing');
  }

  const currentHash = hashToken(rawRefreshToken);
  const session = await findSessionWithUserByTokenHash(currentHash);

  if (
    !session ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    !session.user ||
    session.user.deletedAt ||
    !session.user.isVerified
  ) {
    throw new HttpError(401, 'Invalid or expired refresh token');
  }

  // Rotate the refresh token so each refresh issues a fresh token hash.
  const nextRawRefreshToken = generateRefreshToken();
  const nextHash = hashToken(nextRawRefreshToken);

  await rotateSession({
    currentSessionId: session.id,
    userId: session.userId,
    nextTokenHash: nextHash,
    nextExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });

  return {
    accessToken: signAccessToken({
      userId: session.user.id,
      email: session.user.email,
    }),
    refreshToken: nextRawRefreshToken,
    user: sanitizeUser(session.user),
  };
}

export async function logoutUser(rawRefreshToken: unknown): Promise<void> {
  if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
    return;
  }

  await revokeSessionByTokenHash(hashToken(rawRefreshToken));
}

export async function requestPasswordReset(rawEmail: unknown): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (!email) {
    throw new HttpError(400, 'Email is required');
  }

  const user = await findUserByEmail(email);
  if (user && !user.deletedAt) {
    await enforceUserOtpRateLimit(user.id);
    await issueOtp(user.id, user.email, TokenType.PASSWORD_RESET);
  }
}

export async function resetUserPassword(input: {
  email: unknown;
  otp: unknown;
  newPassword: unknown;
}): Promise<void> {
  const email = normalizeEmail(input.email);
  const otp = typeof input.otp === 'string' ? input.otp.trim() : '';
  const newPassword =
    typeof input.newPassword === 'string' ? input.newPassword : '';

  if (!email || !otp || newPassword.length < 6) {
    throw new HttpError(
      400,
      'Email, OTP, and new password (minimum 6 characters) are required',
    );
  }

  const user = await findUserByEmail(email);
  if (!user || user.deletedAt) {
    throw new HttpError(400, 'Invalid or expired reset code');
  }

  const tokenRecord = await findValidVerificationToken({
    userId: user.id,
    type: TokenType.PASSWORD_RESET,
    tokenHash: hashToken(otp),
  });

  if (!tokenRecord) {
    throw new HttpError(400, 'Invalid or expired reset code');
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await completePasswordReset(user.id, passwordHash);
}

export async function getCurrentUser(userId: string): Promise<SanitizedUser> {
  const user = await findActiveUserById(userId);
  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  return sanitizeUser(user);
}
