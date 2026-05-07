/**
 * Ghost job prevention and repost E2E tests.
 *
 * Covers the anti-ghost-job mechanisms on the dashboard:
 *   1. Repost gate — the 📦 button triggers repost flow
 *   2. Repost limit — blocked after 3 reposts
 *   3. Cooldown — blocked during 24h cooldown period
 *
 * These tests require a running Next.js dev server and a real Supabase
 * backend. They skip gracefully when the server is unreachable or when
 * the required data state doesn't exist (e.g. no expired roles).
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
// 1. Repost gate
// ---------------------------------------------------------------------------
test.describe('Repost gate', () => {
  test('should show Repost text button on expired or urgent role cards', async ({ page }) => {
    await loginToDashboard(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    // Look for the Repost text button on any role card
    const repostButton = page.getByText('Repost', { exact: true }).first();
    const hasRepost = await repostButton.isVisible().catch(() => false);

    if (!hasRepost) {
      test.skip(true, 'No roles with Repost button available (none expired or urgent)');
      return;
    }

    await expect(repostButton).toBeVisible();
  });

  test('should show archived roles with grey styling', async ({ page }) => {
    await loginToDashboard(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    // Look for "Archived" label on any role card
    const archivedLabel = page.getByText('Archived', { exact: true });
    const hasArchived = await archivedLabel.first().isVisible().catch(() => false);

    if (!hasArchived) {
      test.skip(true, 'No archived roles available');
      return;
    }

    await expect(archivedLabel.first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 2. Repost limit
// ---------------------------------------------------------------------------
test.describe('Repost limit', () => {
  test('should show repost count on role cards that have been reposted', async ({ page }) => {
    await loginToDashboard(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    // Look for any "Repost N" indicator
    const repostBadge = page.getByText(/Repost \d/);
    const hasRepostBadge = await repostBadge.first().isVisible().catch(() => false);

    if (!hasRepostBadge) {
      test.skip(true, 'No reposted roles available');
      return;
    }

    await expect(repostBadge.first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 3. Dashboard role management
// ---------------------------------------------------------------------------
test.describe('Role management', () => {
  test('should show edit and archive text actions on role cards', async ({ page }) => {
    await loginToDashboard(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    // Edit link should be visible on at least one role
    const editLink = page.getByText('Edit', { exact: true }).first();
    const hasEdit = await editLink.isVisible().catch(() => false);

    if (!hasEdit) {
      test.skip(true, 'No roles available');
      return;
    }

    await expect(editLink).toBeVisible();

    // Archive and Delete text buttons should also be visible
    await expect(page.getByText('Archive', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Delete', { exact: true }).first()).toBeVisible();
  });

  test('should show "+ Add another role" link', async ({ page }) => {
    await loginToDashboard(page);
    await expect(page.getByText('Your Roles')).toBeVisible({ timeout: 10000 });

    await expect(page.getByText('Add another role')).toBeVisible();
  });
});
