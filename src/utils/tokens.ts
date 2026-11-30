import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export interface AccessTokenPayload {
  userId: string;
  email: string;
}

function getAccessSecret(): string {
  const secret = process.env.ACCESS_TOKEN_SECRET;
  if (!secret) {
    throw new Error('ACCESS_TOKEN_SECRET is not defined in environment variables');
  }
  return secret;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('hex');
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, getAccessSecret(), { expiresIn: '15m' });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, getAccessSecret());
  if (typeof decoded === 'string' || !decoded.userId || !decoded.email) {
    throw new Error('Invalid access token payload');
  }
  return { userId: decoded.userId as string, email: decoded.email as string };
}
