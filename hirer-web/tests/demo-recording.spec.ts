/**
 * Demo Recording — Playwright test for video capture
 *
 * This test walks through the entire hirer flow at a pace suitable for
 * overlaying AI-generated audio narration. Each section has explicit pauses
 * to sync with the voiceover.
 *
 * Run with:
 *   npx playwright test tests/demo-recording.spec.ts --headed --project=chromium
 *
 * For video recording:
 *   npx playwright test tests/demo-recording.spec.ts --headed --project=chromium
 *   (use screen recording software alongside)
 *
 * Prerequisites:
 *   - Dev server running (npm run dev)
 *   - Demo data seeded (node supabase/tests/seed-demo.js)
 */
import { test, expect } from '@playwright/test';

// Slow down for demo — override config slowMo
test.use({
  launchOptions: { slowMo: 600 },
  viewport: { width: 1440, height: 900 },
  video: 'on',
});

const HIRER_EMAIL = 'uvhireee@gmail.com';
const HIRER_PASSWORD = 'Agastya@1234';

// Pause durations (ms) — calibrated to audio segments
const PAUSE = {
  intro: 5000,          // "Hey everyone..."
  dashboardOverview: 7000, // "Three panels..."
  rolesDescription: 9000,  // "I've got three roles..."
  selectRole: 4000,     // "Let me select..."
  focusCard: 14000,     // Long narration about focus mode, scores, projects, voice
  viewDetails: 6000,    // "If I want more..."
  shortlist: 6000,      // "I'm going to shortlist..." + celebration
  matchAppears: 4000,   // "Zara now appears..."
  passAction: 5000,     // "Next candidate... I'll pass"
  skipAction: 4000,     // "This next one... I'll skip"
  scanMode: 6000,       // "Scan mode shows..."
  reachOut: 7000,       // "When I'm ready to reach out..."
  repliedState: 4000,   // "Priya already replied..."
  notInterested: 5000,  // "If a match isn't working out..."
  requestReview: 9000,  // "Before reaching out... Request review"
  verdictSlideOver: 6000, // "I see their verdicts..."
  addRole: 9000,        // "Let me post a new role..."
  formScroll: 9000,     // "Matching formula, MCQ, voice question..."
  repost: 5000,         // "Ghost job prevention..."
  closing: 5000,        // "That's CutTheCrapp..."
};

test('Full demo recording — hirer flow', async ({ page }) => {
  test.setTimeout(300000); // 5 min timeout for the full demo

  // =========================================================================
  // 1. LOGIN
  // =========================================================================
  await page.goto('/auth');
  await page.waitForTimeout(1000);

  // Click Log In tab
  const loginTab = page.getByRole('tab', { name: 'Log In' });
  await loginTab.click();
  await page.waitForTimeout(500);

  // Fill credentials
  await page.getByLabel('Email address').fill(HIRER_EMAIL);
  await page.waitForTimeout(300);
  await page.getByLabel('Password').fill(HIRER_PASSWORD);
  await page.waitForTimeout(500);

  // Click login
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await page.waitForURL('**/dashboard', { timeout: 15000 });

  // =========================================================================
  // 2. DASHBOARD OVERVIEW — "Three panels..."
  // =========================================================================
  await page.waitForTimeout(PAUSE.intro);

  // Verify dashboard loaded
  await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(PAUSE.dashboardOverview);

  // =========================================================================
  // 3. ROLES PANEL — "I've got three roles..."
  // =========================================================================
  // The roles should be visible in the left panel
  await expect(page.getByText('Senior Backend Engineer')).toBeVisible();
  await expect(page.getByText('Product Designer')).toBeVisible();
  await expect(page.getByText('Frontend Engineer')).toBeVisible();
  await page.waitForTimeout(PAUSE.rolesDescription);

  // =========================================================================
  // 4. SELECT BACKEND ROLE — "Let me select the backend role"
  // =========================================================================
  await page.getByText('Senior Backend Engineer').click();
  await page.waitForTimeout(PAUSE.selectRole);

  // =========================================================================
  // 5. FOCUS CARD — Long narration about the candidate
  // =========================================================================
  // Wait for the focus card to load with candidate data
  await page.waitForTimeout(2000); // Let data load
  
  // Verify focus card elements are visible
  await expect(page.getByText('Projects')).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(PAUSE.focusCard);

  // =========================================================================
  // 6. VIEW FULL DETAILS
  // =========================================================================
  const viewDetailsBtn = page.getByText('View full details →');
  if (await viewDetailsBtn.isVisible()) {
    await viewDetailsBtn.click();
    await page.waitForTimeout(PAUSE.viewDetails);

    // Close the detail view (click back or press Escape)
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
  }

  // =========================================================================
  // 7. SHORTLIST — triggers match celebration
  // =========================================================================
  const shortlistBtn = page.getByRole('button', { name: /Shortlist/ });
  await shortlistBtn.click();
  await page.waitForTimeout(PAUSE.shortlist);

  // =========================================================================
  // 8. MATCH APPEARS IN PANEL
  // =========================================================================
  // The celebration should have shown and Zara should appear in matches
  await page.waitForTimeout(PAUSE.matchAppears);

  // =========================================================================
  // 9. PASS — next candidate
  // =========================================================================
  // Wait for next candidate to load
  await page.waitForTimeout(2000);
  const passBtn = page.getByRole('button', { name: /← Pass/ });
  if (await passBtn.isVisible()) {
    await passBtn.click();
  }
  await page.waitForTimeout(PAUSE.passAction);

  // =========================================================================
  // 10. SKIP — next candidate
  // =========================================================================
  await page.waitForTimeout(1500);
  const skipBtn = page.getByRole('button', { name: /Skip/ });
  if (await skipBtn.isVisible()) {
    await skipBtn.click();
  }
  await page.waitForTimeout(PAUSE.skipAction);

  // =========================================================================
  // 11. SCAN MODE
  // =========================================================================
  const scanBtn = page.getByRole('button', { name: 'Scan' });
  await scanBtn.click();
  await page.waitForTimeout(PAUSE.scanMode);

  // Back to Focus
  const focusBtn = page.getByRole('button', { name: 'Focus' });
  await focusBtn.click();
  await page.waitForTimeout(2000);

  // =========================================================================
  // 12. REACH OUT — compose modal
  // =========================================================================
  // Find a "Reach out" button in the matches panel
  const reachOutBtns = page.getByRole('button', { name: 'Reach out' });
  const reachOutCount = await reachOutBtns.count();
  if (reachOutCount > 0) {
    await reachOutBtns.first().click();
    await page.waitForTimeout(PAUSE.reachOut);

    // Close the compose modal
    const closeModalBtn = page.getByRole('button', { name: 'Cancel' });
    if (await closeModalBtn.isVisible()) {
      await closeModalBtn.click();
    } else {
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(1000);
  }

  // =========================================================================
  // 13. REPLIED STATE — show Priya's nudge
  // =========================================================================
  // Priya should show the "You're connected" nudge
  await page.waitForTimeout(PAUSE.repliedState);

  // =========================================================================
  // 14. NOT INTERESTED — dismiss a match
  // =========================================================================
  const notInterestedBtns = page.getByRole('button', { name: 'Not interested' });
  const notIntCount = await notInterestedBtns.count();
  if (notIntCount > 0) {
    await notInterestedBtns.first().click();
    await page.waitForTimeout(1500);

    // Handle the confirmation dialog
    page.on('dialog', async dialog => {
      await dialog.accept();
    });
    // If it's a confirm() dialog, it should auto-accept
    // If it's a custom dialog, look for confirm button
    const confirmBtn = page.getByRole('button', { name: /confirm|yes|ok/i });
    if (await confirmBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await confirmBtn.click();
    }
    await page.waitForTimeout(PAUSE.notInterested);
  }

  // =========================================================================
  // 15. REQUEST REVIEW — share slide-over
  // =========================================================================
  const requestReviewBtn = page.getByText('Request review');
  if (await requestReviewBtn.isVisible()) {
    await requestReviewBtn.click();
    await page.waitForTimeout(2000);

    // Fill in the share form
    const emailInput = page.getByPlaceholder('Email address...');
    if (await emailInput.isVisible()) {
      await emailInput.fill('techlead@company.com');
      await page.waitForTimeout(500);
      await page.getByRole('button', { name: 'Add' }).click();
      await page.waitForTimeout(500);
    }

    // Add a note
    const noteInput = page.getByPlaceholder(/Please review/);
    if (await noteInput.isVisible()) {
      await noteInput.fill('Please review these candidates before our sync on Friday');
      await page.waitForTimeout(1000);
    }

    await page.waitForTimeout(PAUSE.requestReview);

    // Close without sending (for demo purposes — don't actually send)
    const closeBtn = page.getByRole('button', { name: '×' });
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }
    await page.waitForTimeout(1000);
  }

  // =========================================================================
  // 16. VERDICT SLIDE-OVER — show reviewer feedback
  // =========================================================================
  // Look for verdict summary text (seeded data should have verdicts)
  const verdictBtn = page.getByText(/recommend/).first();
  if (await verdictBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await verdictBtn.click();
    await page.waitForTimeout(PAUSE.verdictSlideOver);

    // Close the slide-over
    const closeSlideOver = page.getByRole('button', { name: 'Close' });
    if (await closeSlideOver.isVisible()) {
      await closeSlideOver.click();
    }
    await page.waitForTimeout(1000);
  }

  // =========================================================================
  // 17. ADD ANOTHER ROLE — form overlay
  // =========================================================================
  const addRoleLink = page.getByText('Add another role');
  if (await addRoleLink.isVisible()) {
    await addRoleLink.click();
    await page.waitForTimeout(PAUSE.addRole);

    // Scroll through the form to show sections
    const formContainer = page.locator('form').first();
    if (await formContainer.isVisible()) {
      // Scroll down slowly to show matching formula, MCQ, voice sections
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(3000);
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(3000);
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(PAUSE.formScroll);
    }

    // Close the overlay (navigate back or press Escape)
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    // If still on form, go back
    if (page.url().includes('/roles/new')) {
      await page.goBack();
      await page.waitForTimeout(1000);
    }
  }

  // =========================================================================
  // 18. REPOST — ghost job prevention
  // =========================================================================
  // Click on the urgent role (Product Designer) to show the Repost button
  const urgentRole = page.getByText('Product Designer');
  if (await urgentRole.isVisible()) {
    await urgentRole.click();
    await page.waitForTimeout(2000);

    // Look for Repost button
    const repostBtn = page.getByRole('button', { name: /Repost/ });
    if (await repostBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      // Just hover — don't actually repost
      await repostBtn.hover();
    }
    await page.waitForTimeout(PAUSE.repost);
  }

  // =========================================================================
  // 19. CLOSING — sit on dashboard
  // =========================================================================
  // Go back to backend role for a clean ending shot
  const backendRole = page.getByText('Senior Backend Engineer');
  if (await backendRole.isVisible()) {
    await backendRole.click();
  }
  await page.waitForTimeout(PAUSE.closing);
});

// ===========================================================================
// PART 2: Reviewer flow — how the tech lead reviews and sends back feedback
// ===========================================================================
test('Reviewer flow — OTP verification and verdict submission', async ({ page }) => {
  test.setTimeout(120000);

  // This uses a pre-verified token seeded in the demo data
  // The token has verified_at set so we skip OTP and go straight to data
  const REVIEW_TOKEN = 'demo-review-token-verified-abc';

  await page.goto(`/review/${REVIEW_TOKEN}`);
  await page.waitForTimeout(3000);

  // =========================================================================
  // REVIEWER SEES THE COMPARISON TABLE
  // =========================================================================
  // Should show "Candidate review — Senior Backend Engineer"
  await expect(page.getByText('Candidate review')).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(4000);

  // Show the comparison table with candidates
  await expect(page.getByText('Candidate #1')).toBeVisible();
  await page.waitForTimeout(3000);

  // =========================================================================
  // REVIEWER SUBMITS VERDICTS
  // =========================================================================
  // Click Recommend (✓) on first candidate
  const recommendBtns = page.getByRole('button', { name: 'Recommend' });
  if (await recommendBtns.first().isVisible()) {
    await recommendBtns.first().click();
    await page.waitForTimeout(2000);
  }

  // Click Pass (✗) on second candidate
  const passBtns = page.getByRole('button', { name: 'Pass' });
  if (await passBtns.nth(1).isVisible({ timeout: 2000 }).catch(() => false)) {
    await passBtns.nth(1).click();
    await page.waitForTimeout(2000);
  }

  // Add a note on first candidate
  const noteBtns = page.getByRole('button', { name: 'Add note' });
  if (await noteBtns.first().isVisible()) {
    await noteBtns.first().click();
    await page.waitForTimeout(1000);

    const noteTextarea = page.locator('textarea[placeholder="Short comment…"]').first();
    if (await noteTextarea.isVisible()) {
      await noteTextarea.fill('Strong systems thinker. The payment system project shows exactly the kind of distributed systems experience we need.');
      await page.waitForTimeout(2000);
      // Blur to save
      await noteTextarea.blur();
    }
  }

  await page.waitForTimeout(5000);

  // =========================================================================
  // SHOW THE UNVERIFIED FLOW (OTP screen)
  // =========================================================================
  // Navigate to a different token that is NOT pre-verified to show OTP screen
  const UNVERIFIED_TOKEN = 'demo-review-token-unverified-xyz';
  await page.goto(`/review/${UNVERIFIED_TOKEN}`);
  await page.waitForTimeout(3000);

  // Should show the verification screen
  await expect(page.getByText('Verify your identity')).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(4000);

  // Type email
  const emailInput = page.getByPlaceholder('you@company.com');
  if (await emailInput.isVisible()) {
    await emailInput.fill('techlead@company.com');
    await page.waitForTimeout(2000);
  }

  // Click "Send verification code" (won't actually send in demo — just shows the UI)
  const sendCodeBtn = page.getByRole('button', { name: 'Send verification code' });
  if (await sendCodeBtn.isVisible()) {
    await sendCodeBtn.click();
    await page.waitForTimeout(4000);
  }

  // Final pause
  await page.waitForTimeout(3000);
});
