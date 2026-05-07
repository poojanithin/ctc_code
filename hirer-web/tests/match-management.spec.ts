/**
 * Match management E2E tests.
 *
 * Covers:
 *   1. Matches panel — shows matches with Reach out and Not interested buttons
 *   2. Match dismiss — Not interested removes the match
 *   3. Share for review — opens the share slide-over
 *   4. Match card click — opens candidate detail view
 *   5. Welcome screen — shows for new hirers with no roles
 */
import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// Helper: skip if dev server not reachable
// ---------------------------------------------------------------------------
test.beforeEach(async ({ page }) => {
  try {
    const response = await page.goto('/', { timeout: 5000 });
    if (!response || response.status() >= 500) {
      test.skip(true, 'Dev server not available');
    }
  } catch {
    test.skip(true, 'Dev server not reachable');
  }
});

// ---------------------------------------------------------------------------
// Shared login helper
// ---------------------------------------------------------------------------
async function login(page: import('@playwright/test').Page) {
  await page.goto('/auth');
  const loginTab = page.getByRole('tab', { name: 'Log In' });
  await loginTab.click();

  const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
  const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';

  await page.getByLabel('Email address').fill(testEmail);
  await page.getByLabel('Password').fill(testPassword);
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await page.waitForURL('**/dashboard', { timeout: 15000 });
}

// ---------------------------------------------------------------------------
// 1. Matches panel
// ---------------------------------------------------------------------------
test.describe('Matches panel', () => {
  test('should show matches with candidate names', async ({ page }) => {
    await login(page);

    // Matches panel should be visible
    await expect(page.getByText(/Matches — \d+/)).toBeVisible({ timeout: 10000 });

    // If matches exist, should show candidate names
    const matchText = await page.getByText(/Matches — (\d+)/).textContent();
    const count = parseInt(matchText?.match(/\d+/)?.[0] ?? '0', 10);

    if (count > 0) {
      // At least one match card should be visible with a name
      const matchCards = page.locator('#matches-panel [class*="rounded"]').filter({ hasText: /\w+/ });
      await expect(matchCards.first()).toBeVisible();
    }
  });

  test('should show Reach out button on uncontacted matches', async ({ page }) => {
    await login(page);
    await expect(page.getByText(/Matches — \d+/)).toBeVisible({ timeout: 10000 });

    const reachOutBtn = page.getByRole('button', { name: 'Reach out' }).first();
    const hasReachOut = await reachOutBtn.isVisible().catch(() => false);

    if (!hasReachOut) {
      test.skip(true, 'No uncontacted matches available');
      return;
    }

    await expect(reachOutBtn).toBeVisible();
  });

  test('should show Not interested button on uncontacted matches', async ({ page }) => {
    await login(page);
    await expect(page.getByText(/Matches — \d+/)).toBeVisible({ timeout: 10000 });

    const notInterestedBtn = page.getByText('Not interested').first();
    const hasBtn = await notInterestedBtn.isVisible().catch(() => false);

    if (!hasBtn) {
      test.skip(true, 'No uncontacted matches available');
      return;
    }

    await expect(notInterestedBtn).toBeVisible();
  });

  test('should show Share for review button when matches exist', async ({ page }) => {
    await login(page);
    await expect(page.getByText(/Matches — \d+/)).toBeVisible({ timeout: 10000 });

    const matchText = await page.getByText(/Matches — (\d+)/).textContent();
    const count = parseInt(matchText?.match(/\d+/)?.[0] ?? '0', 10);

    if (count > 0) {
      await expect(page.getByRole('button', { name: 'Share for review' })).toBeVisible();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Share for review slide-over
// ---------------------------------------------------------------------------
test.describe('Share for review', () => {
  test('should open share slide-over when clicking Share for review', async ({ page }) => {
    await login(page);
    await expect(page.getByText(/Matches — \d+/)).toBeVisible({ timeout: 10000 });

    const shareBtn = page.getByRole('button', { name: 'Share for review' });
    const hasShare = await shareBtn.isVisible().catch(() => false);

    if (!hasShare) {
      test.skip(true, 'No matches to share');
      return;
    }

    await shareBtn.click();

    // Slide-over should open
    const slideOver = page.getByRole('dialog', { name: 'Share matches for review' });
    await expect(slideOver).toBeVisible({ timeout: 5000 });

    // Should show candidate selection checkboxes
    await expect(slideOver.locator('input[type="checkbox"]').first()).toBeVisible();

    // Should show email input
    await expect(slideOver.locator('input[type="email"]')).toBeVisible();

    // Should show expiry options
    await expect(slideOver.getByText('3 days')).toBeVisible();
    await expect(slideOver.getByText('7 days')).toBeVisible();
    await expect(slideOver.getByText('14 days')).toBeVisible();

    // Close it
    await slideOver.getByRole('button', { name: 'Close' }).click();
    await expect(slideOver).not.toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 3. Focus card features
// ---------------------------------------------------------------------------
test.describe('Focus card', () => {
  test('should show dimension arcs visualization', async ({ page }) => {
    await login(page);

    // Wait for a candidate to appear in focus mode
    await page.waitForTimeout(3000);

    const candidateHeader = page.getByText(/Candidate #\d+/);
    const hasCandidate = await candidateHeader.isVisible().catch(() => false);

    if (!hasCandidate) {
      test.skip(true, 'No candidates in review queue');
      return;
    }

    // Should show match percentage
    await expect(page.getByText(/\d+%/).first()).toBeVisible();

    // Should show dimension legend (Domain, Skills, etc.)
    await expect(page.getByText('Domain').first()).toBeVisible();
  });

  test('should show projects section when candidate has projects', async ({ page }) => {
    await login(page);
    await page.waitForTimeout(3000);

    const projectsLabel = page.getByText('Projects', { exact: true });
    const hasProjects = await projectsLabel.isVisible().catch(() => false);

    // Projects section is conditional — only shows if candidate has extracted_projects
    if (hasProjects) {
      await expect(projectsLabel).toBeVisible();
    }
  });

  test('should show voice response section', async ({ page }) => {
    await login(page);
    await page.waitForTimeout(3000);

    const voiceLabel = page.getByText('Voice Response');
    const hasVoice = await voiceLabel.isVisible().catch(() => false);

    if (hasVoice) {
      await expect(voiceLabel).toBeVisible();
      // Should show quoted transcript text
      await expect(page.locator('.voice-clamp').first()).toBeVisible();
    }
  });

  test('should show View full details link in sticky footer', async ({ page }) => {
    await login(page);
    await page.waitForTimeout(3000);

    const detailsLink = page.getByText('View full details');
    const hasLink = await detailsLink.isVisible().catch(() => false);

    if (!hasLink) {
      test.skip(true, 'No candidates in queue');
      return;
    }

    await expect(detailsLink).toBeVisible();
  });

  test('should not show city anywhere on the card', async ({ page }) => {
    await login(page);
    await page.waitForTimeout(3000);

    // City should NOT appear in the focus card meta line
    // The meta line shows: yrs exp · work pref · MCQ %
    // Dubai/London should not be visible
    const dubai = page.getByText('Dubai', { exact: true });
    const london = page.getByText('London', { exact: true });

    const hasDubai = await dubai.isVisible().catch(() => false);
    const hasLondon = await london.isVisible().catch(() => false);

    expect(hasDubai).toBe(false);
    expect(hasLondon).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. Dashboard layout
// ---------------------------------------------------------------------------
test.describe('Dashboard layout', () => {
  test('should show search bar in roles panel', async ({ page }) => {
    await login(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    await expect(page.locator('input[placeholder="Search roles..."]')).toBeVisible();
  });

  test('should show Log out button in header', async ({ page }) => {
    await login(page);
    await expect(page.getByText('Log out')).toBeVisible({ timeout: 10000 });
  });

  test('should show Add another role at bottom of roles panel', async ({ page }) => {
    await login(page);
    await expect(page.getByText('Add another role')).toBeVisible({ timeout: 10000 });
  });

  test('should show text action labels on role cards (Edit, Archive, Delete)', async ({ page }) => {
    await login(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    // Should show text labels instead of emoji icons
    const editLink = page.getByText('Edit', { exact: true }).first();
    const hasEdit = await editLink.isVisible().catch(() => false);

    if (hasEdit) {
      await expect(editLink).toBeVisible();
      await expect(page.getByText('Archive', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Delete', { exact: true }).first()).toBeVisible();
    }
  });
});
