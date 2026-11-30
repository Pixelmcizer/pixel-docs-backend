import { Resend } from 'resend';

type OtpPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET';

let resendClient: Resend | null = null;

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

  const client = getResendClient();
  if (!client) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('RESEND_API_KEY is not configured');
    }
    console.log(`[MAILER DEV FALLBACK] (${purpose}) OTP for ${to}: ${otp}`);
    return;
  }

  const from = process.env.RESEND_FROM_EMAIL || 'Pixel Docs <onboarding@resend.dev>';
  const { error } = await client.emails.send({
    from,
    to,
    subject,
    html,
  });

  if (error) {
    throw new Error(`Failed to send email via Resend: ${error.message}`);
  }
}
