import nodemailer, { type Transporter } from 'nodemailer';
import { Resend } from 'resend';
import { logger } from './logger';

type OtpPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET';

let smtpTransporter: Transporter | null = null;
let resendClient: Resend | null = null;

function getSmtpConfig() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const host = process.env.SMTP_HOST?.trim() || 'smtp.zoho.in';
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE.trim().toLowerCase() === 'true'
    : port === 465;
  const from =
    process.env.SMTP_FROM?.trim() || (user ? `Pixel Docs <${user}>` : '');

  return { host, port, secure, user, pass, from };
}

function getSmtpTransporter(): Transporter | null {
  const { host, port, secure, user, pass } = getSmtpConfig();
  if (!user) return null;

  if (!pass) {
    throw new Error(
      `SMTP_PASS is not configured for SMTP_USER (${user}). Generate an app-specific password and set SMTP_PASS in backend/.env.`,
    );
  }

  if (!smtpTransporter) {
    smtpTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
  }

  return smtpTransporter;
}

function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;
  if (!resendClient) {
    resendClient = new Resend(apiKey);
  }
  return resendClient;
}

export async function sendOtpEmail(
  to: string,
  otp: string,
  purpose: OtpPurpose,
): Promise<void> {
  const isReset = purpose === 'PASSWORD_RESET';
  const subject = isReset
    ? 'Reset your Pixel Docs password'
    : 'Verify your Pixel Docs email';
  const heading = isReset ? 'Password Reset Code' : 'Verify Your Email';
  const copy = isReset
    ? 'Use this 6-digit code to reset your Pixel Docs password. It expires in 15 minutes.'
    : 'Use this 6-digit code to verify your Pixel Docs account. It expires in 15 minutes.';

  const text = `${heading}\n\n${copy}\n\nCode: ${otp}\n\nIf you didn't request this, you can safely ignore this email.`;
  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="margin: 0 0 12px; color: #111827;">${heading}</h2>
      <p style="margin: 0 0 20px; color: #4b5563; line-height: 1.5;">${copy}</p>
      <div style="font-size: 32px; font-weight: 700; letter-spacing: 6px; padding: 16px; text-align: center; background: #f3f4f6; border-radius: 8px; color: #111827;">
        ${otp}
      </div>
      <p style="margin: 20px 0 0; font-size: 13px; color: #6b7280;">
        If you didn't request this, you can safely ignore this email.
      </p>
    </div>
  `;

  const transporter = getSmtpTransporter();
  if (transporter) {
    const { from } = getSmtpConfig();
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html,
    });
    logger.info('OTP email sent via SMTP', {
      to,
      purpose,
      messageId: info.messageId,
    });
    return;
  }

  const client = getResendClient();
  if (!client) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('No email provider configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY)');
    }
    logger.info(`[MAILER DEV FALLBACK] (${purpose}) OTP for ${to}: ${otp}`);
    return;
  }

  const from =
    process.env.RESEND_FROM_EMAIL || 'Pixel Docs <onboarding@resend.dev>';
  const { error } = await client.emails.send({
    from,
    to,
    subject,
    html,
  });

  if (error) {
    const isResendTestingRestriction = error.message
      .toLowerCase()
      .includes('you can only send testing emails to your own email address');
    if (isResendTestingRestriction && process.env.NODE_ENV !== 'production') {
      logger.warn(
        `[MAILER DEV FALLBACK] Resend testing mode blocked sending to ${to}: ${error.message}`,
      );
      logger.info(`[MAILER DEV FALLBACK] (${purpose}) OTP for ${to}: ${otp}`);
      return;
    }
    throw new Error(`Failed to send email via Resend: ${error.message}`);
  }
}
