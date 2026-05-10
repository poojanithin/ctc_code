/**
 * Send Email Previews — Batch 2
 * Sends 4 new email templates via SendGrid for design preview.
 * Run from hirer-web directory: node ../supabase/tests/send-email-previews-batch2.js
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

// Email 1: Hirer Approved
const hirerApprovedHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">✅ Your account is active</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>Acme Corp</strong>,</p>
  <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">Your CutTheCrapp hirer account has been approved. You can now post roles, review candidates, and start matching with top talent.</p>
  
  ${greenBox(`
    <p style="margin:0;font-size:15px;color:#374151;">Post your first role and our matching engine will start surfacing qualified candidates within hours.</p>
  `)}
  
  ${ctaButton('Go to your dashboard', 'https://app.cutthecrapp.me/dashboard')}
`);

// Email 2: Candidate Welcome
const candidateWelcomeHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">👋 Welcome to CutTheCrapp</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>Alex</strong>,</p>
  <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">We're glad you're here. CutTheCrapp matches you with companies based on your skills — no cover letters, no ghosting.</p>
  
  ${greenBox(`
    <p style="margin:0;font-size:15px;color:#374151;">Complete your profile to start matching with roles that fit your experience. The more detail you add, the better your matches will be.</p>
  `)}
  
  ${ctaButton('Complete your profile', 'https://app.cutthecrapp.me/profile')}
`);

// Email 3: Outreach Sent
const outreachSentHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">🤝 A company wants to connect</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>Alex</strong>,</p>
  <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">A company reached out to you for <strong>Senior Backend Engineer</strong>. They liked your profile and want to take the conversation further.</p>
  
  ${greenBox(`
    <p style="margin:0;font-size:15px;color:#374151;">Check your matches to see the details and respond.</p>
  `)}
  
  ${ctaButton('View your matches', 'https://app.cutthecrapp.me/matches')}
`);

// Email 4: Match Candidate
const matchCandidateHtml = baseLayout(`
  <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">🎉 You have a new match!</h1>
  <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>Alex</strong>,</p>
  <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">You matched with a company for <strong>Senior Backend Engineer</strong>. They'll reach out to you soon to start the conversation.</p>
  
  ${greenBox(`
    <p style="margin:0;font-size:15px;color:#374151;">Keep an eye on your matches — the company will contact you directly.</p>
  `)}
  
  ${ctaButton('View your matches', 'https://app.cutthecrapp.me/matches')}
`);

// All emails to send
const emails = [
  {
    name: 'Hirer Approved',
    subject: 'Your CutTheCrapp account is active',
    html: hirerApprovedHtml,
  },
  {
    name: 'Candidate Welcome',
    subject: 'Welcome to CutTheCrapp',
    html: candidateWelcomeHtml,
  },
  {
    name: 'Outreach Sent',
    subject: 'A company wants to connect with you',
    html: outreachSentHtml,
  },
  {
    name: 'Match Candidate',
    subject: 'You have a new match!',
    html: matchCandidateHtml,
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
  console.log(`\n📧 Sending ${emails.length} email previews (batch 2) to ${TO_EMAIL}...\n`);

  for (const email of emails) {
    await sendEmail(email);
  }

  console.log('\n✨ Done!\n');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
