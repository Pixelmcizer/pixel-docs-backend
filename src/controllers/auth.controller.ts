import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.middleware';
import {
  getCurrentUser,
  loginUser,
  logoutUser,
  refreshUserSession,
  registerUser,
  requestPasswordReset,
  resendVerificationOtp,
  resetUserPassword,
  verifyUserEmail,
} from '../services/auth.service';
import {
  clearRefreshCookie,
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
} from '../utils/auth-cookies';
import { HttpError } from '../utils/http-error';
import { logger } from '../utils/logger';

function handleControllerError(
  res: Response,
  context: string,
  fallbackMessage: string,
  error: unknown,
): void {
  if (error instanceof HttpError) {
    if (error.statusCode >= 500) {
      res.locals.errorLogged = true;
      logger.error(context, error);
    }
    if (
      error.statusCode === 429 &&
      typeof error.extras?.retryAfter === 'number'
    ) {
      res.setHeader('Retry-After', String(error.extras.retryAfter));
    }
    res.status(error.statusCode).json({
      message: error.message,
      ...error.extras,
    });
    return;
  }

  res.locals.errorLogged = true;
  logger.error(context, error);
  res.status(500).json({ message: fallbackMessage });
}

export async function register(req: Request, res: Response): Promise<void> {
  try {
    const result = await registerUser({
      email: req.body?.email,
      password: req.body?.password,
      name: req.body?.name,
    });

    res.status(201).json({
      message: 'Account created. Verification OTP sent to your email.',
      email: result.email,
    });
  } catch (error) {
    handleControllerError(res, 'Register error', 'Failed to register user', error);
  }
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  try {
    const session = await verifyUserEmail({
      email: req.body?.email,
      otp: req.body?.otp,
    });

    setRefreshCookie(res, session.refreshToken);
    res.json({
      message: 'Email verified successfully',
      accessToken: session.accessToken,
      user: session.user,
    });
  } catch (error) {
    handleControllerError(res, 'Verify email error', 'Failed to verify email', error);
  }
}

export async function resendOtp(req: Request, res: Response): Promise<void> {
  try {
    await resendVerificationOtp({
      email: req.body?.email,
      type: req.body?.type,
    });

    res.json({ message: 'A new OTP code has been sent to your email' });
  } catch (error) {
    handleControllerError(res, 'Resend OTP error', 'Failed to resend OTP', error);
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const session = await loginUser({
      email: req.body?.email,
      password: req.body?.password,
    });

    setRefreshCookie(res, session.refreshToken);
    res.json({
      accessToken: session.accessToken,
      user: session.user,
    });
  } catch (error) {
    handleControllerError(res, 'Login error', 'Failed to log in', error);
  }
}

export async function refresh(req: Request, res: Response): Promise<void> {
  try {
    const session = await refreshUserSession(req.cookies?.[REFRESH_COOKIE_NAME]);

    setRefreshCookie(res, session.refreshToken);
    res.json({
      accessToken: session.accessToken,
      user: session.user,
    });
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 401) {
      clearRefreshCookie(res);
    }
    handleControllerError(res, 'Refresh error', 'Failed to refresh session', error);
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  try {
    await logoutUser(req.cookies?.[REFRESH_COOKIE_NAME]);
    clearRefreshCookie(res);
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    handleControllerError(res, 'Logout error', 'Failed to log out', error);
  }
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  try {
    await requestPasswordReset(req.body?.email);
    res.json({
      message: 'If an account exists for that email, a password reset OTP was sent.',
    });
  } catch (error) {
    handleControllerError(
      res,
      'Forgot password error',
      'Failed to process password reset request',
      error,
    );
  }
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  try {
    await resetUserPassword({
      email: req.body?.email,
      otp: req.body?.otp,
      newPassword: req.body?.newPassword,
    });

    res.json({ message: 'Password reset successfully. Please sign in.' });
  } catch (error) {
    handleControllerError(
      res,
      'Reset password error',
      'Failed to reset password',
      error,
    );
  }
}

export async function getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const user = await getCurrentUser(req.user.id);
    res.json({ user });
  } catch (error) {
    handleControllerError(res, 'Get me error', 'Failed to fetch current user', error);
  }
}
