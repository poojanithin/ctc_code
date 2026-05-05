# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: ghost-job-repost.spec.ts >> Repost gate >> should show secondary confirmation when no decisions recorded
- Location: tests/ghost-job-repost.spec.ts:108:7

# Error details

```
Error: locator.click: Error: strict mode violation: getByRole('button', { name: 'Log In' }) resolved to 2 elements:
    1) <button type="submit" aria-busy="false">Log In</button> aka getByRole('button', { name: 'Log In', exact: true })
    2) <button type="button" aria-label="Log in with Google">…</button> aka getByRole('button', { name: 'Log in with Google' })

Call log:
  - waiting for getByRole('button', { name: 'Log In' })

```

# Page snapshot

```yaml
- generic [ref=e1]:
  - main [ref=e2]:
    - generic [ref=e3]:
      - heading "CutTheCrap" [level=1] [ref=e4]
      - paragraph [ref=e5]: Hire without the noise.
      - tablist [ref=e6]:
        - tab "Sign Up" [ref=e7] [cursor=pointer]
        - tab "Log In" [selected] [ref=e8] [cursor=pointer]
      - generic [ref=e9]:
        - generic [ref=e10]:
          - text: Email *
          - textbox "Email address" [ref=e11]: test-hirer@cuthecrap.local
        - generic [ref=e12]:
          - text: Password *
          - textbox "Password" [active] [ref=e13]: TestPassword123!
        - button "Log In" [ref=e14] [cursor=pointer]
      - generic [ref=e16]: or
      - button "Log in with Google" [ref=e17] [cursor=pointer]:
        - generic [ref=e18]: G
        - text: Log in with Google
      - paragraph [ref=e19]:
        - text: Don't have an account?
        - button "Sign Up" [ref=e20] [cursor=pointer]
  - alert [ref=e21]
```

# Test source

```ts
  1   | /**
  2   |  * Ghost job prevention and repost E2E tests.
  3   |  *
  4   |  * Covers the anti-ghost-job mechanisms on the dashboard:
  5   |  *   1. Repost gate — blocked when previous candidates are unreviewed
  6   |  *   2. Repost limit — blocked after 3 reposts (shows "Create fresh role" instead)
  7   |  *
  8   |  * These tests require a running Next.js dev server and a real Supabase
  9   |  * backend with pre-seeded roles in various repost states.
  10  |  * They skip gracefully when the server is unreachable.
  11  |  */
  12  | import { test, expect } from '@playwright/test';
  13  | 
  14  | // ---------------------------------------------------------------------------
  15  | // Helper: skip the entire suite if the dev server is not reachable
  16  | // ---------------------------------------------------------------------------
  17  | test.beforeEach(async ({ page }) => {
  18  |   try {
  19  |     const response = await page.goto('/', { timeout: 5000 });
  20  |     if (!response || response.status() >= 500) {
  21  |       test.skip(true, 'Dev server not available — skipping E2E tests');
  22  |     }
  23  |   } catch {
  24  |     test.skip(true, 'Dev server not reachable — skipping E2E tests');
  25  |   }
  26  | });
  27  | 
  28  | // ---------------------------------------------------------------------------
  29  | // Helper: authenticate and navigate to dashboard
  30  | // ---------------------------------------------------------------------------
  31  | async function loginToDashboard(page: import('@playwright/test').Page) {
  32  |   await page.goto('/auth');
  33  | 
  34  |   const loginTab = page.getByRole('tab', { name: 'Log In' });
  35  |   await loginTab.click();
  36  | 
  37  |   const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
  38  |   const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
  39  | 
  40  |   await page.getByLabel('Email address').fill(testEmail);
  41  |   await page.getByLabel('Password').fill(testPassword);
> 42  |   await page.getByRole('button', { name: 'Log In' }).click();
      |                                                      ^ Error: locator.click: Error: strict mode violation: getByRole('button', { name: 'Log In' }) resolved to 2 elements:
  43  |   await page.waitForURL('**/dashboard', { timeout: 15000 });
  44  | }
  45  | 
  46  | // ---------------------------------------------------------------------------
  47  | // 1. Repost gate — blocked when previous candidates unreviewed
  48  | // ---------------------------------------------------------------------------
  49  | test.describe('Repost gate', () => {
  50  |   test('should show gate modal when clicking Repost on a role', async ({ page }) => {
  51  |     await loginToDashboard(page);
  52  | 
  53  |     // Find a Repost button on the dashboard
  54  |     const repostButton = page.getByRole('button', { name: /Repost/i }).first();
  55  |     const hasRepostButton = await repostButton.isVisible().catch(() => false);
  56  | 
  57  |     if (!hasRepostButton) {
  58  |       test.skip(true, 'No roles with Repost button available');
  59  |       return;
  60  |     }
  61  | 
  62  |     // Click Repost — should open the gate modal
  63  |     await repostButton.click();
  64  | 
  65  |     // The gate modal should appear asking if candidates were reviewed
  66  |     const modal = page.getByRole('dialog');
  67  |     await expect(modal).toBeVisible({ timeout: 5000 });
  68  |     await expect(modal.getByText('Before reposting')).toBeVisible();
  69  |     await expect(modal.getByText(/Have you reviewed the candidates/i)).toBeVisible();
  70  | 
  71  |     // Two options should be available
  72  |     await expect(modal.getByRole('button', { name: /Yes, I have reviewed/i })).toBeVisible();
  73  |     await expect(modal.getByRole('button', { name: /No, not yet/i })).toBeVisible();
  74  |   });
  75  | 
  76  |   test('should redirect to review page when hirer says they have not reviewed', async ({ page }) => {
  77  |     await loginToDashboard(page);
  78  | 
  79  |     const repostButton = page.getByRole('button', { name: /Repost/i }).first();
  80  |     const hasRepostButton = await repostButton.isVisible().catch(() => false);
  81  | 
  82  |     if (!hasRepostButton) {
  83  |       test.skip(true, 'No roles with Repost button available');
  84  |       return;
  85  |     }
  86  | 
  87  |     await repostButton.click();
  88  | 
  89  |     const modal = page.getByRole('dialog');
  90  |     await expect(modal).toBeVisible({ timeout: 5000 });
  91  | 
  92  |     // Click "No, not yet" — should show the review-first step
  93  |     await modal.getByRole('button', { name: /No, not yet/i }).click();
  94  | 
  95  |     // Should now show the "Review candidates first" step
  96  |     await expect(modal.getByText('Review candidates first')).toBeVisible();
  97  |     await expect(modal.getByText(/unreviewed candidate/i)).toBeVisible();
  98  | 
  99  |     // Should have a link to the review page
  100 |     const reviewLink = modal.locator('a[href*="/review"]');
  101 |     await expect(reviewLink).toBeVisible();
  102 |     await expect(reviewLink).toContainText(/Go to review page/i);
  103 | 
  104 |     // Should also have a cancel button
  105 |     await expect(modal.getByRole('button', { name: /Cancel repost/i })).toBeVisible();
  106 |   });
  107 | 
  108 |   test('should show secondary confirmation when no decisions recorded', async ({ page }) => {
  109 |     await loginToDashboard(page);
  110 | 
  111 |     const repostButton = page.getByRole('button', { name: /Repost/i }).first();
  112 |     const hasRepostButton = await repostButton.isVisible().catch(() => false);
  113 | 
  114 |     if (!hasRepostButton) {
  115 |       test.skip(true, 'No roles with Repost button available');
  116 |       return;
  117 |     }
  118 | 
  119 |     await repostButton.click();
  120 | 
  121 |     const modal = page.getByRole('dialog');
  122 |     await expect(modal).toBeVisible({ timeout: 5000 });
  123 | 
  124 |     // Click "Yes, I have reviewed" — if no decisions were recorded,
  125 |     // should show the secondary confirmation step
  126 |     await modal.getByRole('button', { name: /Yes, I have reviewed/i }).click();
  127 | 
  128 |     // Wait for the modal to update — it may show secondary step or proceed
  129 |     await page.waitForTimeout(2000);
  130 | 
  131 |     // Check if secondary step appeared (depends on backend state)
  132 |     const secondaryStep = modal.getByText('No decisions recorded');
  133 |     const isSecondaryVisible = await secondaryStep.isVisible().catch(() => false);
  134 | 
  135 |     if (isSecondaryVisible) {
  136 |       // Secondary step should offer review link and override button
  137 |       await expect(modal.locator('a[href*="/review"]')).toBeVisible();
  138 |       await expect(
  139 |         modal.getByRole('button', { name: /I confirm I have reviewed/i })
  140 |       ).toBeVisible();
  141 |     }
  142 |     // If secondary step didn't appear, the repost proceeded (valid state)
```