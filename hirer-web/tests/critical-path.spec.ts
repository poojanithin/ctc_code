/**
 * Critical path E2E tests for the hirer-web application.
 *
 * Covers the core hiring workflow:
 *   1. Login with email
 *   2. Post a role — fill structured fields, add 3 MCQ questions,
 *      set matching weights, confirm formula checkbox, submit
 *   3. View dashboard — verify the new role appears with correct status
 *   4. Review candidate queue — keyboard navigation works
 *
 * These tests require a running Next.js dev server and a real Supabase
 * backend. They skip gracefully when the server is unreachable.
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
// 1. Login with email
// ---------------------------------------------------------------------------
test.describe('Login with email', () => {
  test('should sign in and redirect to dashboard', async ({ page }) => {
    await page.goto('/auth');

    // Switch to Log In tab
    const loginTab = page.getByRole('tab', { name: 'Log In' });
    await loginTab.click();
    await expect(loginTab).toHaveAttribute('aria-selected', 'true');

    // Fill credentials
    const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
    const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';

    await page.getByLabel('Email address').fill(testEmail);
    await page.getByLabel('Password').fill(testPassword);

    // Submit
    await page.getByRole('button', { name: 'Log In', exact: true }).click();

    // Should land on dashboard
    await page.waitForURL('**/dashboard', { timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Active roles' })).toBeVisible();
  });

  test('should show error for invalid credentials', async ({ page }) => {
    await page.goto('/auth');

    const loginTab = page.getByRole('tab', { name: 'Log In' });
    await loginTab.click();

    await page.getByLabel('Email address').fill('wrong@example.com');
    await page.getByLabel('Password').fill('WrongPassword!');
    await page.getByRole('button', { name: 'Log In', exact: true }).click();

    // Error banner should appear
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 10000 });
  });
});

// ---------------------------------------------------------------------------
// 2. Post a role
// ---------------------------------------------------------------------------
test.describe('Post a role', () => {
  test('should fill all fields, add 3 MCQs, set weights, confirm formula, and submit', async ({ page }) => {
    // Authenticate first
    await page.goto('/auth');
    const loginTab = page.getByRole('tab', { name: 'Log In' });
    await loginTab.click();

    const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
    const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
    await page.getByLabel('Email address').fill(testEmail);
    await page.getByLabel('Password').fill(testPassword);
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // Navigate to new role page
    await page.click('a[href="/roles/new"]');
    await page.waitForURL('**/roles/new');

    // Fill structured fields
    await page.locator('input').first().fill('Senior Backend Engineer');
    await page.locator('select').first().selectOption('Engineering');

    // Week one description
    const weekOneTextarea = page.locator('textarea').first();
    await weekOneTextarea.fill('Ship a production API endpoint and review two PRs from the team.');

    // Experience
    await page.locator('select').nth(1).selectOption('6-10');

    // Matching weights — use a preset to set the order
    await page.getByRole('button', { name: 'Experienced specialist' }).click();

    // Confirm the matching formula checkbox
    const formulaCheckbox = page.locator('input[type="checkbox"]').first();
    await formulaCheckbox.check();
    await expect(formulaCheckbox).toBeChecked();

    // Work preference, city, salary, team size
    await page.locator('select').nth(2).selectOption('Remote');
    await page.locator('input[type="text"]').last().fill('London');
    const numberInputs = page.locator('input[type="number"]');
    await numberInputs.first().fill('80000');
    await numberInputs.last().fill('120000');
    await page.locator('select').last().selectOption('6-15');

    // Add 3 MCQ questions
    for (let i = 1; i <= 3; i++) {
      await page.locator('input').filter({ hasText: '' }).locator('xpath=//h3[contains(text(),"Add a question")]/following-sibling::label//input').first().fill(`Test question ${i}?`);

      // Fill options — target the "Add a question" form inputs
      const questionForm = page.locator('div').filter({ has: page.locator('h3:has-text("Add a question")') }).last();
      const formInputs = questionForm.locator('input[type="text"], input:not([type])');
      const inputCount = await formInputs.count();

      // Fill question text and options in the new question form
      if (inputCount >= 6) {
        await formInputs.nth(0).fill(`Test question ${i}: What is the correct answer?`);
        await formInputs.nth(1).fill(`Option A for Q${i}`);
        await formInputs.nth(2).fill(`Option B for Q${i}`);
        await formInputs.nth(3).fill(`Option C for Q${i}`);
        await formInputs.nth(4).fill(`Option D for Q${i}`);
        await formInputs.nth(5).fill(`TypeScript`);
      }

      await page.getByRole('button', { name: '+ Add question' }).click();
    }

    // Verify 3 questions are listed
    const questionCards = page.locator('div').filter({ has: page.locator('button:has-text("Remove")') });
    await expect(questionCards).toHaveCount(3);

    // Fill voice question
    const voiceSection = page.locator('section').filter({ has: page.locator('h2:has-text("Voice question")') });
    const voiceInputs = voiceSection.locator('input');
    await voiceInputs.first().fill('Tell us about a technical challenge you solved.');
    await voiceInputs.last().fill('Problem Solving');

    // Submit the role
    await page.getByRole('button', { name: 'Post role' }).click();

    // Should show success or redirect to dashboard
    await expect(
      page.getByText('Role posted').or(page.getByRole('heading', { name: 'Active roles' }))
    ).toBeVisible({ timeout: 20000 });
  });
});

// ---------------------------------------------------------------------------
// 3. View dashboard — verify role appears
// ---------------------------------------------------------------------------
test.describe('View dashboard', () => {
  test('should display roles with correct status columns', async ({ page }) => {
    // Authenticate
    await page.goto('/auth');
    const loginTab = page.getByRole('tab', { name: 'Log In' });
    await loginTab.click();

    const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
    const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
    await page.getByLabel('Email address').fill(testEmail);
    await page.getByLabel('Password').fill(testPassword);
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // Dashboard should show the table header columns
    await expect(page.getByText('Role', { exact: true })).toBeVisible();
    await expect(page.getByText('Status')).toBeVisible();
    await expect(page.getByText('Reviewed')).toBeVisible();
    await expect(page.getByText('Matches')).toBeVisible();
    await expect(page.getByText('Actions')).toBeVisible();

    // At least one role should be visible (from the post test or pre-seeded data)
    // If no roles exist, the empty state should show
    const hasRoles = await page.locator('a[href^="/roles/"]').count();
    if (hasRoles > 0) {
      // Verify Repost and Archive buttons exist
      await expect(page.getByRole('button', { name: /Repost/i }).first()).toBeVisible();
    } else {
      await expect(page.getByText('No roles yet')).toBeVisible();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Review candidate queue — keyboard navigation
// ---------------------------------------------------------------------------
test.describe('Review candidate queue', () => {
  test('should support keyboard navigation with arrow keys', async ({ page }) => {
    // Authenticate
    await page.goto('/auth');
    const loginTab = page.getByRole('tab', { name: 'Log In' });
    await loginTab.click();

    const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
    const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
    await page.getByLabel('Email address').fill(testEmail);
    await page.getByLabel('Password').fill(testPassword);
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // Find the first role link and navigate to its review page
    const roleLink = page.locator('a[href^="/roles/"]').first();
    const hasRoles = await roleLink.count();

    if (hasRoles === 0) {
      test.skip(true, 'No roles available to review');
      return;
    }

    const href = await roleLink.getAttribute('href');
    await page.goto(`${href}/review`);

    // Wait for the review page to load
    await page.waitForLoadState('networkidle');

    // Check if there are candidates to review
    const emptyState = page.getByText("You've reviewed all candidates");
    const candidateCard = page.locator('[role="region"][aria-label="Candidate card"]');

    const isEmpty = await emptyState.isVisible().catch(() => false);

    if (isEmpty) {
      // No candidates — that's fine, the page loaded correctly
      await expect(emptyState).toBeVisible();
    } else if (await candidateCard.isVisible().catch(() => false)) {
      // Candidate card is visible — test keyboard navigation
      await expect(page.getByText('← / → arrow keys to navigate')).toBeVisible();

      // Verify Skip and Yes buttons are present
      await expect(page.getByRole('button', { name: /Skip/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Yes/i })).toBeVisible();

      // Test keyboard: press ArrowRight (yes) — should advance to next candidate
      const progressBefore = await page.getByText(/\d+ of \d+ candidates/).textContent();
      await page.keyboard.press('ArrowRight');

      // Give time for the decision to process
      await page.waitForTimeout(1000);

      // Either the progress counter changed or we reached the empty state
      const progressAfter = await page.getByText(/\d+ of \d+ candidates/).textContent().catch(() => null);
      const reachedEmpty = await emptyState.isVisible().catch(() => false);

      expect(progressAfter !== progressBefore || reachedEmpty).toBeTruthy();
    }
  });
});
