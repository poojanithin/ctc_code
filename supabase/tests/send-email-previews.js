/**
 * Send Email Previews Script
 * Sends 5 different email templates via SendGrid for design preview.
 * Run from hirer-web directory: node ../supabase/tests/send-email-previews.js
 */

const SENDGRID_API_KEY = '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';
const FROM_EMAIL = 'noreply@cutthecrapp.me';
const FROM_NAME = 'CutTheCrapp';
const TO_EMAIL = 'uvhireee@gmail.com';

const BRAND_COLOR = '#0F9B8E';
const GREEN_BG = '#f0fdf4';
const GREEN_BORDER = '#bbf7d0';

function baseLayout(content) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:40px 20px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
          <tr>
            <td style="padding:40px 40px 32px;">
              ${content}
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 40px;">
              <p style="margin:0;font-size:14px;color:#9ca3af;text-align:center;">— The CutTheCrapp Team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function ctaButton(text, url = '#') {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0;">
    <tr>
      <td style="background:${BRAND_COLOR};border-radius:8px;padding:14px 28px;">
        <a href="${url}" style="color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;display:inline-block;">${text}</a>
      </td>
    </tr>
  </table>`;
}

function greenBox(content) {
  return `<div style="background:${GREEN_BG};border:1px solid ${GREEN_BORDER};border-radius:8px;padding:20px;margin:20px 0;">
    ${content}
  </div>`;
}

// Email 1: Match Created
const matchCreatedHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">🎉 New Match!</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">You matched with a candidate for <strong>Senior Backend Engineer</strong></p>

  ${greenBox(`
    <p style="margin:0 0 8px;font-size:18px;font-weight:600;color:#111827;">Zara</p>
    <p style="margin:0 0 16px;font-size:14px;color:#4b5563;">Relay email: <a href="mailto:zara.relay.4f8a@cutthecrapp.me" style="color:${BRAND_COLOR};">zara.relay.4f8a@cutthecrapp.me</a></p>
    <p style="margin:0 0 6px;font-size:14px;color:#374151;"><strong>Skills:</strong> Node.js, PostgreSQL, AWS, TypeScript, System Design</p>
    <p style="margin:0 0 6px;font-size:14px;color:#374151;"><strong>MCQ Score:</strong> 9/10</p>
    <p style="margin:0;font-size:14px;color:#374151;"><strong>Voice Summary:</strong> Articulate communicator with strong problem-solving approach. Demonstrated deep understanding of distributed systems and event-driven architecture.</p>
  `)}

  ${ctaButton('Reach out to the candidate directly')}

  <p style="margin:0;font-size:13px;color:#9ca3af;">Reply via the relay email above to keep your contact details private until you're ready to share.</p>
`);

// Email 2: Review Invite
const reviewInviteHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">📋 Candidates shared for review</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Someone shared <strong>3 candidates</strong> for <strong>Senior Backend Engineer</strong> with you.</p>

  ${greenBox(`
    <p style="margin:0 0 4px;font-size:13px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;">Note from hirer</p>
    <p style="margin:0;font-size:15px;color:#111827;font-style:italic;">"Please review before Friday"</p>
  `)}

  ${ctaButton('Review candidates →')}

  <p style="margin:0;font-size:13px;color:#9ca3af;">⏳ This review link expires in 7 days. You'll need a one-time verification code to access the candidates.</p>
`);

// Email 3: OTP Verification
const otpVerificationHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">🔐 Verification Code</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Use this code for reviewing candidates for <strong>Senior Backend Engineer</strong> at <strong>TestCo</strong>.</p>

  <div style="background:${GREEN_BG};border:1px solid ${GREEN_BORDER};border-radius:8px;padding:32px;margin:24px 0;text-align:center;">
    <p style="margin:0;font-size:40px;font-weight:700;color:#111827;letter-spacing:8px;font-family:'Courier New',monospace;">847291</p>
  </div>

  <p style="margin:0 0 8px;font-size:14px;color:#4b5563;text-align:center;">This code expires in <strong>10 minutes</strong>.</p>
  <p style="margin:0;font-size:13px;color:#9ca3af;text-align:center;">If you didn't request this code, you can safely ignore this email.</p>
`);

// Email 4: Role Expired
const roleExpiredHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">⏰ Your role has expired</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Your posting for <strong>Senior Backend Engineer</strong> has reached its expiry date.</p>

  ${greenBox(`
    <p style="margin:0 0 8px;font-size:16px;color:#111827;"><strong>Senior Backend Engineer</strong></p>
    <p style="margin:0;font-size:24px;font-weight:700;color:${BRAND_COLOR};">3 matches</p>
    <p style="margin:4px 0 0;font-size:13px;color:#6b7280;">were made during this posting</p>
  `)}

  <p style="margin:0 0 24px;font-size:15px;color:#4b5563;">Want to keep receiving candidates? Repost your role to stay active in the matching pool.</p>

  ${ctaButton('Repost role →')}
`);

// Email 5: All Caught Up
const allCaughtUpHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">✅ You're all caught up!</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">You've reviewed all candidates for <strong>Senior Backend Engineer</strong>.</p>

  <div style="background:${GREEN_BG};border:1px solid ${GREEN_BORDER};border-radius:8px;padding:24px;margin:24px 0;text-align:center;">
    <p style="margin:0;font-size:32px;">🎉</p>
    <p style="margin:8px 0 0;font-size:15px;color:#374151;">Great work! You've gone through everyone in the queue.</p>
  </div>

  <p style="margin:0 0 24px;font-size:15px;color:#4b5563;">New candidates may still be matching with your role. We'll notify you when there are new profiles to review.</p>

  ${ctaButton('Go to dashboard →')}
`);

// All emails to send
const emails = [
  {
    name: 'Match Created',
    subject: 'You matched with a candidate for Senior Backend Engineer',
    html: matchCreatedHtml,
  },
  {
    name: 'Review Invite',
    subject: 'Review candidates for Senior Backend Engineer',
    html: reviewInviteHtml,
  },
  {
    name: 'OTP Verification',
    subject: 'Your verification code: 847291',
    html: otpVerificationHtml,
  },
  {
    name: 'Role Expired',
    subject: 'Your role has expired — 3 matches',
    html: roleExpiredHtml,
  },
  {
    name: 'All Caught Up',
    subject: "You've reviewed all candidates for Senior Backend Engineer",
    html: allCaughtUpHtml,
  },
];

async function sendEmail(email) {
  const body = {
    personalizations: [{ to: [{ email: TO_EMAIL }] }],
    from: { email: FROM_EMAIL, name: FROM_NAME },
    subject: email.subject,
    content: [{ type: 'text/html', value: email.html }],
  };

  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SENDGRID_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (response.status === 202 || response.status === 200) {
    console.log(`✅ [${email.name}] Sent successfully (${response.status})`);
  } else {
    const errorText = await response.text();
    console.error(`❌ [${email.name}] Failed (${response.status}): ${errorText}`);
  }
}

async function main() {
  console.log(`\n📧 Sending ${emails.length} email previews to ${TO_EMAIL}...\n`);

  for (const email of emails) {
    await sendEmail(email);
  }

  console.log('\n✨ Done!\n');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
