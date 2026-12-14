import nodemailer, { type Transporter } from 'nodemailer';
import { Resend } from 'resend';
import { logger } from './logger';

type OtpPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET';

interface SendEmailParams {
  to: string;
  subject: string;
  text: string;
  html: string;
  logContext: Record<string, unknown>;
  devFallbackMessage: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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

async function sendEmail({
  to,
  subject,
  text,
  html,
  logContext,
  devFallbackMessage,
}: SendEmailParams): Promise<void> {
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
    logger.info('Email sent via SMTP', {
      to,
      ...logContext,
      messageId: info.messageId,
    });
    return;
  }

  const client = getResendClient();
  if (!client) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'No email provider configured (set SMTP_USER/SMTP_PASS or RESEND_API_KEY)',
      );
    }
    logger.info(devFallbackMessage);
    return;
  }

  const from =
    process.env.RESEND_FROM_EMAIL || 'Pixel Docs <onboarding@resend.dev>';
  const { error } = await client.emails.send({
    from,
    to,
    subject,
    text,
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
      logger.info(devFallbackMessage);
      return;
    }
    throw new Error(`Failed to send email via Resend: ${error.message}`);
  }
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

  await sendEmail({
    to,
    subject,
    text,
    html,
    logContext: { type: 'otp', purpose },
    devFallbackMessage: `[MAILER DEV FALLBACK] (${purpose}) OTP for ${to}: ${otp}`,
  });
}

export async function sendDocumentInviteEmail(input: {
  to: string;
  inviterName: string;
  documentName: string;
  role: 'EDITOR' | 'VIEWER';
  documentUrl: string;
}): Promise<void> {
  const action = input.role === 'EDITOR' ? 'edit' : 'view';
  const roleLabel = input.role === 'EDITOR' ? 'Editor' : 'Viewer';
  const subject = `${input.inviterName} invited you to "${input.documentName}"`;
  const text = `${input.inviterName} invited you to ${action} "${input.documentName}" (${roleLabel}) on Pixel Docs.\n\nOpen document: ${input.documentUrl}`;
  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="margin: 0 0 12px; color: #111827;">Document Invitation</h2>
      <p style="margin: 0 0 20px; color: #4b5563; line-height: 1.5;">
        <strong>${escapeHtml(input.inviterName)}</strong> invited you to ${action}
        <strong>${escapeHtml(input.documentName)}</strong> as <strong>${roleLabel}</strong>.
      </p>
      <a href="${escapeHtml(input.documentUrl)}" style="display: inline-block; background: #1c1917; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: 600;">
        Open document
      </a>
      <p style="margin: 20px 0 0; font-size: 13px; color: #6b7280; word-break: break-all;">
        Or copy this link: ${escapeHtml(input.documentUrl)}
      </p>
    </div>
  `;

  await sendEmail({
    to: input.to,
    subject,
    text,
    html,
    logContext: { type: 'document_invite', role: input.role },
    devFallbackMessage: `[MAILER DEV FALLBACK] Document invite (${input.role}) for ${input.to}: ${input.documentUrl}`,
  });
}
