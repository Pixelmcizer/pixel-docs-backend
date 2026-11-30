import { TokenType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { CookieOptions, Request, Response } from 'express';
import prisma from '../prisma';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import { sendOtpEmail } from '../utils/mailer';
import {
  generateOtp,
  generateRefreshToken,
  hashToken,
  signAccessToken,
} from '../utils/tokens';

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 15 * 60 * 1000;
const REFRESH_COOKIE_NAME = 'refreshToken';

function getRefreshCookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: REFRESH_TTL_MS,
  };
}

function sanitizeUser(user: {
  id: string;
  email: string;
  name: string | null;
  isVerified: boolean;
  createdAt: Date;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

async function createSessionAndSetCookie(
  res: Response,
  user: { id: string; email: string },
): Promise<string> {
  const rawRefreshToken = generateRefreshToken();
  const refreshTokenHash = hashToken(rawRefreshToken);

  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: refreshTokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    },
  });

  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions());
  return signAccessToken({ userId: user.id, email: user.email });
}

async function issueOtp(userId: string, email: string, type: TokenType): Promise<void> {
  const otp = generateOtp();
  const tokenHash = hashToken(otp);

  await prisma.$transaction([
    prisma.verificationToken.deleteMany({
      where: { userId, type },
    }),
    prisma.verificationToken.create({
      data: {
        userId,
        tokenHash,
        type,
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    }),
  ]);

  await sendOtpEmail(email, otp, type);
}

function normalizeEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export async function register(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : null;

    if (!email || !password || password.length < 6) {
      res.status(400).json({
        message: 'Valid email and password (minimum 6 characters) are required',
      });
      return;
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && !existing.deletedAt) {
      res.status(409).json({ message: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            password: passwordHash,
            name: name || existing.name,
            isVerified: false,
            deletedAt: null,
          },
        })
      : await prisma.user.create({
          data: {
            email,
            password: passwordHash,
            name: name || null,
            isVerified: false,
          },
        });

    await issueOtp(user.id, user.email, TokenType.EMAIL_VERIFY);

    res.status(201).json({
      message: 'Account created. Verification OTP sent to your email.',
      email: user.email,
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ message: 'Failed to register user' });
  }
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

    if (!email || !otp) {
      res.status(400).json({ message: 'Email and OTP code are required' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.deletedAt) {
      res.status(404).json({ message: 'Account not found' });
      return;
    }

    const tokenRecord = await prisma.verificationToken.findFirst({
      where: {
        userId: user.id,
        type: TokenType.EMAIL_VERIFY,
        tokenHash: hashToken(otp),
        expiresAt: { gt: new Date() },
      },
    });

    if (!tokenRecord) {
      res.status(400).json({ message: 'Invalid or expired OTP code' });
      return;
    }

    const [updatedUser] = await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { isVerified: true },
      }),
      prisma.verificationToken.deleteMany({
        where: { userId: user.id, type: TokenType.EMAIL_VERIFY },
      }),
    ]);

    const accessToken = await createSessionAndSetCookie(res, updatedUser);

    res.json({
      message: 'Email verified successfully',
      accessToken,
      user: sanitizeUser(updatedUser),
    });
  } catch (error) {
    console.error('Verify email error:', error);
    res.status(500).json({ message: 'Failed to verify email' });
  }
}

export async function resendOtp(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    const rawType = req.body?.type;
    const type: TokenType =
      rawType === TokenType.PASSWORD_RESET
        ? TokenType.PASSWORD_RESET
        : TokenType.EMAIL_VERIFY;

    if (!email) {
      res.status(400).json({ message: 'Email is required' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.deletedAt) {
      res.status(404).json({ message: 'Account not found' });
      return;
    }

    if (type === TokenType.EMAIL_VERIFY && user.isVerified) {
      res.status(400).json({ message: 'Email is already verified' });
      return;
    }

    await issueOtp(user.id, user.email, type);

    res.json({ message: 'A new OTP code has been sent to your email' });
  } catch (error) {
    console.error('Resend OTP error:', error);
    res.status(500).json({ message: 'Failed to resend OTP' });
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ message: 'Email and password are required' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.deletedAt || !user.password) {
      res.status(401).json({ message: 'Invalid email or password' });
      return;
    }

    const passwordMatches = await bcrypt.compare(password, user.password);
    if (!passwordMatches) {
      res.status(401).json({ message: 'Invalid email or password' });
      return;
    }

    if (!user.isVerified) {
      res.status(403).json({
        message: 'Please verify your email before signing in',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
      return;
    }

    const accessToken = await createSessionAndSetCookie(res, user);

    res.json({
      accessToken,
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Failed to log in' });
  }
}

export async function refresh(req: Request, res: Response): Promise<void> {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
      res.status(401).json({ message: 'Refresh token missing' });
      return;
    }

    const currentHash = hashToken(rawRefreshToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash: currentHash },
      include: { user: true },
    });

    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      !session.user ||
      session.user.deletedAt ||
      !session.user.isVerified
    ) {
      res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' });
      res.status(401).json({ message: 'Invalid or expired refresh token' });
      return;
    }

    // Rotate the refresh token so each refresh issues a fresh token hash.
    const nextRawRefreshToken = generateRefreshToken();
    const nextHash = hashToken(nextRawRefreshToken);

    await prisma.$transaction([
      prisma.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      }),
      prisma.session.create({
        data: {
          userId: session.userId,
          tokenHash: nextHash,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
      }),
    ]);

    res.cookie(REFRESH_COOKIE_NAME, nextRawRefreshToken, getRefreshCookieOptions());

    const accessToken = signAccessToken({
      userId: session.user.id,
      email: session.user.email,
    });

    res.json({
      accessToken,
      user: sanitizeUser(session.user),
    });
  } catch (error) {
    console.error('Refresh error:', error);
    res.status(500).json({ message: 'Failed to refresh session' });
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (rawRefreshToken && typeof rawRefreshToken === 'string') {
      await prisma.session.updateMany({
        where: {
          tokenHash: hashToken(rawRefreshToken),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    }

    res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' });
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ message: 'Failed to log out' });
  }
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      res.status(400).json({ message: 'Email is required' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.deletedAt) {
      await issueOtp(user.id, user.email, TokenType.PASSWORD_RESET);
    }

    res.json({
      message: 'If an account exists for that email, a password reset OTP was sent.',
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ message: 'Failed to process password reset request' });
  }
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  try {
    const email = normalizeEmail(req.body?.email);
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!email || !otp || newPassword.length < 6) {
      res.status(400).json({
        message: 'Email, OTP, and new password (minimum 6 characters) are required',
      });
      return;
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.deletedAt) {
      res.status(400).json({ message: 'Invalid or expired reset code' });
      return;
    }

    const tokenRecord = await prisma.verificationToken.findFirst({
      where: {
        userId: user.id,
        type: TokenType.PASSWORD_RESET,
        tokenHash: hashToken(otp),
        expiresAt: { gt: new Date() },
      },
    });

    if (!tokenRecord) {
      res.status(400).json({ message: 'Invalid or expired reset code' });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { password: passwordHash, isVerified: true },
      }),
      prisma.verificationToken.deleteMany({
        where: { userId: user.id, type: TokenType.PASSWORD_RESET },
      }),
      prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    res.json({ message: 'Password reset successfully. Please sign in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ message: 'Failed to reset password' });
  }
}

export async function getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
    });

    if (!user || user.deletedAt) {
      res.status(404).json({ message: 'User not found' });
      return;
    }

    res.json({ user: sanitizeUser(user) });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ message: 'Failed to fetch current user' });
  }
}
