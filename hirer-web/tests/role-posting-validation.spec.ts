/**
 * Role posting validation E2E tests.
 *
 * Verifies that the role posting form enforces its business rules:
 *   1. Cannot post a role without at least 3 MCQ questions
 *   2. Cannot post a role without confirming the matching formula checkbox
 *   3. Cannot post a role when matching weights don't sum to 100
 *      (the UI uses a rank-based preset system so weights always sum to 100,
 *       but we verify the formula confirmation gate blocks submission)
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
// Helper: authenticate and navigate to the new role page
// ---------------------------------------------------------------------------
async function loginAndGoToNewRole(page: import('@playwright/test').Page) {
  await page.goto('/auth');

  const loginTab = page.getByRole('tab', { name: 'Log In' });
  await loginTab.click();

  const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
  const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';

  await page.getByLabel('Email address').fill(testEmail);
  await page.getByLabel('Password').fill(testPassword);
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await page.waitForURL('**/dashboard', { timeout: 15000 });

  await page.click('a[href="/roles/new"]');
  await page.waitForURL('**/roles/new');
}

/**
 * Fill the minimum required structured fields (everything except MCQs,
 * voice question, and formula confirmation) so we can isolate validation.
 */
async function fillBaseRoleFields(page: import('@playwright/test').Page) {
  // Title
  await page.locator('input').first().fill('Validation Test Role');

  // Category
  await page.locator('select').first().selectOption('Engineering');

  // Week one
  const weekOneTextarea = page.locator('textarea').first();
  await weekOneTextarea.fill('Ship a production endpoint on day one.');

  // Experience
  await page.locator('select').nth(1).selectOption('3-5');

  // Work preference
  await page.locator('select').nth(2).selectOption('Remote');

  // City
  await page.locator('input[type="text"]').last().fill('London');

  // Salary
  const numberInputs = page.locator('input[type="number"]');
  await numberInputs.first().fill('60000');
  await numberInputs.last().fill('90000');

  // Team size
  await page.locator('select').last().selectOption('6-15');
}

// ---------------------------------------------------------------------------
// 1. Cannot post role without 3 MCQ questions
// ---------------------------------------------------------------------------
test.describe('MCQ question minimum', () => {
  test('should show error when submitting with fewer than 3 MCQ questions', async ({ page }) => {
    await loginAndGoToNewRole(page);
    await fillBaseRoleFields(page);

    // Set matching weights via preset and confirm formula
    await page.getByRole('button', { name: 'Experienced specialist' }).click();
    const formulaCheckbox = page.locator('input[type="checkbox"]').first();
    await formulaCheckbox.check();

    // Fill voice question so that's not the blocker
    const voiceSection = page.locator('section').filter({ has: page.locator('h2:has-text("Voice question")') });
    const voiceInputs = voiceSection.locator('input');
    await voiceInputs.first().fill('Describe a challenge you solved.');
    await voiceInputs.last().fill('Problem Solving');

    // Do NOT add any MCQ questions — submit directly
    await page.getByRole('button', { name: 'Post role' }).click();

    // Should show validation error about MCQ questions
    const errorAlert = page.getByRole('alert');
    await expect(errorAlert).toBeVisible({ timeout: 5000 });
    await expect(errorAlert).toContainText(/3 MCQ/i);
  });

  test('should show error when submitting with only 2 MCQ questions', async ({ page }) => {
    await loginAndGoToNewRole(page);
    await fillBaseRoleFields(page);

    // Set matching weights and confirm formula
    await page.getByRole('button', { name: 'Experienced specialist' }).click();
    const formulaCheckbox = page.locator('input[type="checkbox"]').first();
    await formulaCheckbox.check();

    // Fill voice question
    const voiceSection = page.locator('section').filter({ has: page.locator('h2:has-text("Voice question")') });
    const voiceInputs = voiceSection.locator('input');
    await voiceInputs.first().fill('Describe a challenge you solved.');
    await voiceInputs.last().fill('Problem Solving');

    // Add only 2 MCQ questions
    for (let i = 1; i <= 2; i++) {
      const questionForm = page.locator('div').filter({ has: page.locator('h3:has-text("Add a question")') }).last();
      const formInputs = questionForm.locator('input[type="text"], input:not([type])');
      const inputCount = await formInputs.count();

      if (inputCount >= 6) {
        await formInputs.nth(0).fill(`Validation Q${i}: What is correct?`);
        await formInputs.nth(1).fill(`A${i}`);
        await formInputs.nth(2).fill(`B${i}`);
        await formInputs.nth(3).fill(`C${i}`);
        await formInputs.nth(4).fill(`D${i}`);
        await formInputs.nth(5).fill('JavaScript');
      }

      await page.getByRole('button', { name: '+ Add question' }).click();
    }

    // Submit with only 2 questions
    await page.getByRole('button', { name: 'Post role' }).click();

    // Should show validation error
    const errorAlert = page.getByRole('alert');
    await expect(errorAlert).toBeVisible({ timeout: 5000 });
    await expect(errorAlert).toContainText(/3 MCQ/i);
  });
});

// ---------------------------------------------------------------------------
// 2. Cannot post role without confirming formula checkbox
// ---------------------------------------------------------------------------
test.describe('Formula confirmation required', () => {
  test('should show error when formula checkbox is not checked', async ({ page }) => {
    await loginAndGoToNewRole(page);
    await fillBaseRoleFields(page);

    // Set matching weights via preset but do NOT check the formula checkbox
    await page.getByRole('button', { name: 'Experienced specialist' }).click();

    // Fill voice question
    const voiceSection = page.locator('section').filter({ has: page.locator('h2:has-text("Voice question")') });
    const voiceInputs = voiceSection.locator('input');
    await voiceInputs.first().fill('Describe a challenge you solved.');
    await voiceInputs.last().fill('Problem Solving');

    // Add 3 MCQ questions
    for (let i = 1; i <= 3; i++) {
      const questionForm = page.locator('div').filter({ has: page.locator('h3:has-text("Add a question")') }).last();
      const formInputs = questionForm.locator('input[type="text"], input:not([type])');
      const inputCount = await formInputs.count();

      if (inputCount >= 6) {
        await formInputs.nth(0).fill(`Formula Q${i}: What is correct?`);
        await formInputs.nth(1).fill(`A${i}`);
        await formInputs.nth(2).fill(`B${i}`);
        await formInputs.nth(3).fill(`C${i}`);
        await formInputs.nth(4).fill(`D${i}`);
        await formInputs.nth(5).fill('React');
      }

      await page.getByRole('button', { name: '+ Add question' }).click();
    }

    // Submit WITHOUT checking the formula confirmation
    await page.getByRole('button', { name: 'Post role' }).click();

    // Should show validation error about formula confirmation
    const errorAlert = page.getByRole('alert');
    await expect(errorAlert).toBeVisible({ timeout: 5000 });
    await expect(errorAlert).toContainText(/formula/i);
  });
});

// ---------------------------------------------------------------------------
// 3. Weights always sum to 100 (rank-based system)
// ---------------------------------------------------------------------------
test.describe('Matching weights integrity', () => {
  test('should display weights that sum to 100 regardless of ranking order', async ({ page }) => {
    await loginAndGoToNewRole(page);

    // The weight configuration section should be visible
    await expect(page.getByText('What matters most for this role?')).toBeVisible();

    // Verify the default weights are displayed (35 + 25 + 20 + 12 + 8 = 100)
    const weightTexts = await page.locator('text=/\\d+pts/').allTextContents();
    const weights = weightTexts.map((t) => parseInt(t.replace('pts', ''), 10));

    // All 5 weights should be present
    expect(weights).toHaveLength(5);

    // They should sum to 100
    const sum = weights.reduce((a, b) => a + b, 0);
    expect(sum).toBe(100);

    // Reorder by clicking a different preset
    await page.getByRole('button', { name: 'High potential fast learner' }).click();

    // Weights should still sum to 100 after reordering
    const reorderedTexts = await page.locator('text=/\\d+pts/').allTextContents();
    const reorderedWeights = reorderedTexts.map((t) => parseInt(t.replace('pts', ''), 10));
    const reorderedSum = reorderedWeights.reduce((a, b) => a + b, 0);
    expect(reorderedSum).toBe(100);

    // Move an item up and verify weights still sum to 100
    const moveUpButtons = page.getByRole('button', { name: /Move .* up/i });
    const moveUpCount = await moveUpButtons.count();
    if (moveUpCount > 1) {
      await moveUpButtons.nth(1).click();
    }

    const movedTexts = await page.locator('text=/\\d+pts/').allTextContents();
    const movedWeights = movedTexts.map((t) => parseInt(t.replace('pts', ''), 10));
    const movedSum = movedWeights.reduce((a, b) => a + b, 0);
    expect(movedSum).toBe(100);
  });
});
