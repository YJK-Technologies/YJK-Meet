// mailer.js
const nodemailer = require('nodemailer');

const smtpConfig = {
  host: process.env.SMTP_HOST || 'smtp.zoho.com',
  port: Number(process.env.SMTP_PORT) || 587,
  secure: false,
  user: process.env.SMTP_USER || 'alert@yjktechnologies.com',
  pass: process.env.SMTP_PASS || 'W3iug&sl',
  from: process.env.SMTP_FROM || '"YJK Meet" <alert@yjktechnologies.com>',
};

const whatsappConfig = {
  apiUrl: process.env.WHATSAPP_API_URL || '',
  apiToken: process.env.WHATSAPP_API_TOKEN || '',
};

const transporter = nodemailer.createTransport({
  host: smtpConfig.host,
  port: smtpConfig.port,
  secure: smtpConfig.secure,
  auth: {
    user: smtpConfig.user,
    pass: smtpConfig.pass,
  },
  tls: {
    rejectUnauthorized: false,
  },
});

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isPlaceholder(value, patterns) {
  if (!value || !String(value).trim()) return true;
  const lower = String(value).toLowerCase();
  return patterns.some((pattern) => lower.includes(pattern));
}

function getEmailPrefix(email) {
  const trimmed = String(email || '').trim();
  const atIndex = trimmed.indexOf('@');
  return atIndex > 0 ? trimmed.slice(0, atIndex).trim() : trimmed;
}

async function sendEmailNotification(appointment, meetingLink) {
  const smtpUser = smtpConfig.user.trim();
  const smtpPass = smtpConfig.pass.trim();

  const recipients =
    Array.isArray(appointment.emails) && appointment.emails.length > 0
      ? appointment.emails
      : String(appointment.email || '')
          .split(',')
          .map((e) => e.trim())
          .filter(Boolean);

  if (recipients.length === 0) {
    return {
      channel: 'email',
      status: 'skipped',
      detail: 'No valid recipient email addresses found.',
    };
  }

  if (
    !smtpUser ||
    isPlaceholder(smtpPass, [
      'your-app-password',
      'your_16_char_gmail_app_password',
      'your_app_password',
    ])
  ) {
    return {
      channel: 'email',
      status: 'skipped',
      detail: 'Set SMTP_PASS to enable email delivery.',
    };
  }

  const fromAddress = smtpConfig.from.trim() || `"YJK Meet" <${smtpUser}>`;
  const safeDate = escapeHtml(appointment.date);
  const safeTime = escapeHtml(appointment.time);
  const safeDescription = escapeHtml(
    appointment.description || 'Consultation Session'
  );
  const safeRoom = escapeHtml(appointment.roomId || '');
  const subject = `Your YJK Meet Appointment is Confirmed - ${appointment.date} at ${appointment.time}`;

  const sentTo = [];
  const failedTo = [];

  for (const recipientEmail of recipients) {
    try {
      const inviteePrefix = getEmailPrefix(recipientEmail);
      const separator = meetingLink.includes('?') ? '&' : '?';
      const personalizedLink = `${meetingLink}${separator}invitee=${encodeURIComponent(
        inviteePrefix
      )}`;

      const safeGreetingName = escapeHtml(
        inviteePrefix || appointment.fullName
      );
      const safeLink = escapeHtml(personalizedLink);

      const html = `
        <div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
          <div style="max-width: 580px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #0f172a; padding: 20px 28px;">
              <p style="margin: 0; font-size: 18px; font-weight: 700; color: #ffffff; letter-spacing: -0.01em;">
                YJK Meet
              </p>
            </div>
            <div style="padding: 28px;">
              <h1 style="margin: 0 0 12px 0; font-size: 22px; font-weight: 700; color: #0f172a;">
                Your Appointment Is Confirmed
              </h1>
              <p style="margin: 0 0 20px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                Hello ${safeGreetingName},<br />
                Your YJK Meet video appointment has been accepted. Use the button below to join your private meeting room at the scheduled time.
              </p>
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 18px; margin-bottom: 24px;">
                <p style="margin: 0 0 8px 0; font-size: 14px; color: #334155;">
                  <strong style="color: #0f172a;">Date:</strong> ${safeDate}
                </p>
                <p style="margin: 0 0 8px 0; font-size: 14px; color: #334155;">
                  <strong style="color: #0f172a;">Time:</strong> ${safeTime}
                </p>
                ${
                  safeRoom
                    ? `<p style="margin: 0 0 8px 0; font-size: 14px; color: #334155;"><strong style="color: #0f172a;">Room ID:</strong> ${safeRoom}</p>`
                    : ''
                }
                <p style="margin: 0; font-size: 14px; color: #334155;">
                  <strong style="color: #0f172a;">Description:</strong> ${safeDescription}
                </p>
              </div>
              <div style="margin-bottom: 24px;">
                <a
                  href="${safeLink}"
                  target="_blank"
                  rel="noopener noreferrer"
                  style="display: inline-block; background-color: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 15px; padding: 13px 26px; border-radius: 8px;"
                >
                  Join YJK Meet
                </a>
              </div>
              <div style="border-top: 1px solid #e2e8f0; padding-top: 16px;">
                <p style="margin: 0 0 6px 0; font-size: 12px; color: #64748b;">
                  Direct meeting link:
                </p>
                <p style="margin: 0; font-size: 12px; word-break: break-all;">
                  <a href="${safeLink}" style="color: #2563eb; text-decoration: underline;">${safeLink}</a>
                </p>
              </div>
            </div>
          </div>
        </div>
      `;

      const text = [
        `Hello ${inviteePrefix || appointment.fullName},`,
        '',
        'Your YJK Meet appointment is confirmed.',
        `Date: ${appointment.date}`,
        `Time: ${appointment.time}`,
        appointment.roomId ? `Room ID: ${appointment.roomId}` : '',
        `Description: ${appointment.description || 'Consultation Session'}`,
        '',
        `Join YJK Meet: ${personalizedLink}`,
      ]
        .filter(Boolean)
        .join('\n');

      await transporter.sendMail({
        from: fromAddress,
        to: recipientEmail,
        subject,
        text,
        html,
      });

      sentTo.push(recipientEmail);
    } catch (error) {
      console.error(
        `[YJK Meet] Failed to send email to ${recipientEmail}:`,
        error
      );
      failedTo.push(recipientEmail);
    }
  }

  if (sentTo.length > 0 && failedTo.length === 0) {
    return {
      channel: 'email',
      status: 'sent',
      detail: `Email sent to ${sentTo.join(', ')}`,
    };
  }
  if (sentTo.length > 0) {
    return {
      channel: 'email',
      status: 'sent',
      detail: `Sent to ${sentTo.join(', ')}; failed for ${failedTo.join(', ')}`,
    };
  }
  return {
    channel: 'email',
    status: 'failed',
    detail: `Email dispatch failed for ${failedTo.join(', ')}`,
  };
}

async function sendWhatsAppNotification(appointment, meetingLink) {
  if (
    isPlaceholder(whatsappConfig.apiUrl, ['your_phone_number_id']) ||
    isPlaceholder(whatsappConfig.apiToken, ['your_whatsapp_bearer_token'])
  ) {
    return {
      channel: 'whatsapp',
      status: 'skipped',
      detail: 'WhatsApp API not configured.',
    };
  }

  try {
    const normalizedPhone = appointment.mobileNumber.replace(/[^\d+]/g, '');
    const messageBody =
      `Hello ${appointment.fullName}, your YJK Meet appointment on ${appointment.date} at ${appointment.time} is confirmed.\n` +
      `Join your video meeting here: ${meetingLink}`;

    const response = await fetch(whatsappConfig.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${whatsappConfig.apiToken}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: normalizedPhone,
        type: 'text',
        text: { preview_url: true, body: messageBody },
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return {
      channel: 'whatsapp',
      status: 'sent',
      detail: `WhatsApp message dispatched to ${appointment.mobileNumber}.`,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown WhatsApp API error';
    return {
      channel: 'whatsapp',
      status: 'failed',
      detail: `WhatsApp dispatch failed: ${message}`,
    };
  }
}

async function sendNotifications(appointment, meetingLink) {
  const [email, whatsapp] = await Promise.all([
    sendEmailNotification(appointment, meetingLink),
    sendWhatsAppNotification(appointment, meetingLink),
  ]);
  return { email, whatsapp };
}

module.exports = {
  transporter,
  sendNotifications,
};