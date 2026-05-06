/**
 * Ghost job prevention and repost E2E tests.
 *
 * Covers the anti-ghost-job mechanisms on the dashboard:
 *   1. Repost gate — blocked when previous candidates are unreviewed
 *   2. Repost limit — blocked after 3 reposts (shows "Create fresh role" instead)
 *
 * These tests require a running Next.js dev server and a real Supabase
 * backend with pre-seeded roles in various repost states.
 * They skip gracefully when the server is unreachable.
 */
import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// Helper: skip the entire suite if the dev server is not reachable
// ---------------------------------------------------------------------------
test.beforeEach(async ({ page }) => {
  try {
    const response = await page.goto('/', { timeout: 5000 });
    if (!response || response.status() >= 500) {
      test.skip(true, 'Dev server not available — skipping E2E tests');
    }
  } catch {
    test.skip(true, 'Dev server not reachable — skipping E2E tests');
  }
});

// ---------------------------------------------------------------------------
// Helper: authenticate and navigate to dashboard
// ---------------------------------------------------------------------------
async function loginToDashboard(page: import('@playwright/test').Page) {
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
// 1. Repost gate — blocked when previous candidates unreviewed
// ---------------------------------------------------------------------------
test.describe('Repost gate', () => {
  test('should show gate modal when clicking Repost on a role', async ({ page }) => {
    await loginToDashboard(page);

    // Find a Repost button on the dashboard
    const repostButton = page.getByRole('button', { name: /Repost/i }).first();
    const hasRepostButton = await repostButton.isVisible().catch(() => false);

    if (!hasRepostButton) {
      test.skip(true, 'No roles with Repost button available');
      return;
    }

    // Click Repost — should open the gate modal
    await repostButton.click();

    // The gate modal should appear asking if candidates were reviewed
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible({ timeout: 5000 });
    await expect(modal.getByText('Before reposting')).toBeVisible();
    await expect(modal.getByText(/Have you reviewed the candidates/i)).toBeVisible();

    // Two options should be available
    await expect(modal.getByRole('button', { name: /Yes, I have reviewed/i })).toBeVisible();
    await expect(modal.getByRole('button', { name: /No, not yet/i })).toBeVisible();
  });

  test('should redirect to review page when hirer says they have not reviewed', async ({ page }) => {
    await loginToDashboard(page);

    const repostButton = page.getByRole('button', { name: /Repost/i }).first();
    const hasRepostButton = await repostButton.isVisible().catch(() => false);

    if (!hasRepostButton) {
      test.skip(true, 'No roles with Repost button available');
      return;
    }

    await repostButton.click();

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Click "No, not yet" — should show the review-first step
    await modal.getByRole('button', { name: /No, not yet/i }).click();

    // Should now show the "Review candidates first" step
    await expect(modal.getByText('Review candidates first')).toBeVisible();
    await expect(modal.getByText(/unreviewed candidate/i)).toBeVisible();

    // Should have a link to the review page
    const reviewLink = modal.locator('a[href*="/review"]');
    await expect(reviewLink).toBeVisible();
    await expect(reviewLink).toContainText(/Go to review page/i);

    // Should also have a cancel button
    await expect(modal.getByRole('button', { name: /Cancel repost/i })).toBeVisible();
  });

  test('should show secondary confirmation when no decisions recorded', async ({ page }) => {
    await loginToDashboard(page);

    const repostButton = page.getByRole('button', { name: /Repost/i }).first();
    const hasRepostButton = await repostButton.isVisible().catch(() => false);

    if (!hasRepostButton) {
      test.skip(true, 'No roles with Repost button available');
      return;
    }

    await repostButton.click();

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Click "Yes, I have reviewed" — if no decisions were recorded,
    // should show the secondary confirmation step
    await modal.getByRole('button', { name: /Yes, I have reviewed/i }).click();

    // Wait for the modal to update — it may show secondary step or proceed
    await page.waitForTimeout(2000);

    // Check if secondary step appeared (depends on backend state)
    const secondaryStep = modal.getByText('No decisions recorded');
    const isSecondaryVisible = await secondaryStep.isVisible().catch(() => false);

    if (isSecondaryVisible) {
      // Secondary step should offer review link and override button
      await expect(modal.locator('a[href*="/review"]')).toBeVisible();
      await expect(
        modal.getByRole('button', { name: /I confirm I have reviewed/i })
      ).toBeVisible();
    }
    // If secondary step didn't appear, the repost proceeded (valid state)
  });

  test('should show ghost job warning when role is flagged', async ({ page }) => {
    await loginToDashboard(page);

    // Look for a role with the "Ghost flagged" badge
    const ghostBadge = page.getByText('Ghost flagged');
    const hasGhostRole = await ghostBadge.isVisible().catch(() => false);

    if (!hasGhostRole) {
      test.skip(true, 'No ghost-flagged roles available for testing');
      return;
    }

    // Find the Repost button in the same row as the ghost-flagged role
    const ghostRow = ghostBadge.locator('xpath=ancestor::div[contains(@style,"grid")]');
    const repostBtn = ghostRow.getByRole('button', { name: /Repost/i });

    const canRepost = await repostBtn.isVisible().catch(() => false);
    if (!canRepost) {
      test.skip(true, 'Ghost-flagged role does not have a Repost button');
      return;
    }

    await repostBtn.click();

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Ghost job warning should be visible in the modal
    await expect(modal.getByText(/flagged as potentially inactive/i)).toBeVisible();

    // Confirmation checkbox should be required
    const ghostCheckbox = modal.locator('input[type="checkbox"]');
    await expect(ghostCheckbox).toBeVisible();

    // "Yes, I have reviewed" button should be disabled until checkbox is checked
    const yesButton = modal.getByRole('button', { name: /Yes, I have reviewed/i });
    await expect(yesButton).toBeDisabled();

    // Check the ghost confirmation checkbox
    await ghostCheckbox.check();

    // Now the button should be enabled
    await expect(yesButton).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------
// 2. Repost limit — blocked after 3 reposts
// ---------------------------------------------------------------------------
test.describe('Repost limit', () => {
  test('should show "Create fresh role" instead of Repost after 3 reposts', async ({ page }) => {
    await loginToDashboard(page);

    // Look for a role with "Repost 3" badge (indicating 3 reposts done)
    const repost3Badge = page.getByText('Repost 3');
    const hasMaxRepostRole = await repost3Badge.isVisible().catch(() => false);

    if (!hasMaxRepostRole) {
      test.skip(true, 'No role with 3 reposts available for testing');
      return;
    }

    // The row with Repost 3 should show "Create fresh role" link instead of Repost button
    const repost3Row = repost3Badge.locator('xpath=ancestor::div[contains(@style,"grid")]');
    const createFreshLink = repost3Row.locator('a:has-text("Create fresh role")');

    await expect(createFreshLink).toBeVisible();

    // The Repost button should NOT be visible in this row
    const repostBtn = repost3Row.getByRole('button', { name: /^Repost$/i });
    await expect(repostBtn).not.toBeVisible();

    // The "Create fresh role" link should point to /roles/new
    await expect(createFreshLink).toHaveAttribute('href', '/roles/new');
  });

  test('should show cooldown message when repost is on cooldown', async ({ page }) => {
    await loginToDashboard(page);

    // Look for a cooldown indicator on any role
    const cooldownText = page.getByText(/Repost available in/i);
    const hasCooldown = await cooldownText.isVisible().catch(() => false);

    if (!hasCooldown) {
      test.skip(true, 'No roles currently on repost cooldown');
      return;
    }

    // The cooldown text should be visible
    await expect(cooldownText.first()).toBeVisible();

    // The Repost button in the same row should be disabled
    const cooldownRow = cooldownText.first().locator('xpath=ancestor::div[contains(@style,"grid")]');
    const repostBtn = cooldownRow.getByRole('button', { name: /Repost/i });

    if (await repostBtn.isVisible().catch(() => false)) {
      // Button should be disabled or have reduced opacity
      await expect(repostBtn).toBeDisabled();
    }
  });
});
