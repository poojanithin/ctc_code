/**
 * Reusable auth setup — signs in as a test hirer and saves session state.
 *
 * Usage: import { STORAGE_STATE } from './auth.setup' in test files,
 * then use `test.use({ storageState: STORAGE_STATE })` to reuse the
 * authenticated session across tests.
 *
 * Requires a running Next.js dev server and a real Supabase backend
 * with a pre-seeded test hirer account.
 */
import { test as setup, expect } from '@playwright/test';
import path from 'path';

/** Path where the authenticated browser state is persisted between runs. */
export const STORAGE_STATE = path.join(__dirname, '../.auth/hirer.json');

/**
 * Test hirer credentials — override via environment variables:
 *   TEST_HIRER_EMAIL / TEST_HIRER_PASSWORD
 */
const TEST_EMAIL = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
const TEST_PASSWORD = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';

setup('authenticate as test hirer', async ({ page }) => {
  // Navigate to the auth page
  await page.goto('/auth');

  // Switch to the Log In tab
  const loginTab = page.getByRole('tab', { name: 'Log In' });
  await loginTab.click();
  await expect(loginTab).toHaveAttribute('aria-selected', 'true');

  // Fill in credentials
  await page.getByLabel('Email address').fill(TEST_EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);

  // Submit the login form
  await page.getByRole('button', { name: 'Log In', exact: true }).click();

  // Wait for redirect to dashboard
  await page.waitForURL('**/dashboard', { timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Active roles' })).toBeVisible();

  // Persist the authenticated state so other tests can reuse it
  await page.context().storageState({ path: STORAGE_STATE });
});
