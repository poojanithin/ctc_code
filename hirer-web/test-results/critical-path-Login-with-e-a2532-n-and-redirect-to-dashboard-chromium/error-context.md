# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: critical-path.spec.ts >> Login with email >> should sign in and redirect to dashboard
- Location: tests/critical-path.spec.ts:34:7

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
  2   |  * Critical path E2E tests for the hirer-web application.
  3   |  *
  4   |  * Covers the core hiring workflow:
  5   |  *   1. Login with email
  6   |  *   2. Post a role — fill structured fields, add 3 MCQ questions,
  7   |  *      set matching weights, confirm formula checkbox, submit
  8   |  *   3. View dashboard — verify the new role appears with correct status
  9   |  *   4. Review candidate queue — keyboard navigation works
  10  |  *
  11  |  * These tests require a running Next.js dev server and a real Supabase
  12  |  * backend. They skip gracefully when the server is unreachable.
  13  |  */
  14  | import { test, expect } from '@playwright/test';
  15  | 
  16  | // ---------------------------------------------------------------------------
  17  | // Helper: skip the entire suite if the dev server is not reachable
  18  | // ---------------------------------------------------------------------------
  19  | test.beforeEach(async ({ page }) => {
  20  |   try {
  21  |     const response = await page.goto('/', { timeout: 5000 });
  22  |     if (!response || response.status() >= 500) {
  23  |       test.skip(true, 'Dev server not available — skipping E2E tests');
  24  |     }
  25  |   } catch {
  26  |     test.skip(true, 'Dev server not reachable — skipping E2E tests');
  27  |   }
  28  | });
  29  | 
  30  | // ---------------------------------------------------------------------------
  31  | // 1. Login with email
  32  | // ---------------------------------------------------------------------------
  33  | test.describe('Login with email', () => {
  34  |   test('should sign in and redirect to dashboard', async ({ page }) => {
  35  |     await page.goto('/auth');
  36  | 
  37  |     // Switch to Log In tab
  38  |     const loginTab = page.getByRole('tab', { name: 'Log In' });
  39  |     await loginTab.click();
  40  |     await expect(loginTab).toHaveAttribute('aria-selected', 'true');
  41  | 
  42  |     // Fill credentials
  43  |     const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
  44  |     const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
  45  | 
  46  |     await page.getByLabel('Email address').fill(testEmail);
  47  |     await page.getByLabel('Password').fill(testPassword);
  48  | 
  49  |     // Submit
> 50  |     await page.getByRole('button', { name: 'Log In' }).click();
      |                                                        ^ Error: locator.click: Error: strict mode violation: getByRole('button', { name: 'Log In' }) resolved to 2 elements:
  51  | 
  52  |     // Should land on dashboard
  53  |     await page.waitForURL('**/dashboard', { timeout: 15000 });
  54  |     await expect(page.getByRole('heading', { name: 'Active roles' })).toBeVisible();
  55  |   });
  56  | 
  57  |   test('should show error for invalid credentials', async ({ page }) => {
  58  |     await page.goto('/auth');
  59  | 
  60  |     const loginTab = page.getByRole('tab', { name: 'Log In' });
  61  |     await loginTab.click();
  62  | 
  63  |     await page.getByLabel('Email address').fill('wrong@example.com');
  64  |     await page.getByLabel('Password').fill('WrongPassword!');
  65  |     await page.getByRole('button', { name: 'Log In' }).click();
  66  | 
  67  |     // Error banner should appear
  68  |     await expect(page.getByRole('alert')).toBeVisible({ timeout: 10000 });
  69  |   });
  70  | });
  71  | 
  72  | // ---------------------------------------------------------------------------
  73  | // 2. Post a role
  74  | // ---------------------------------------------------------------------------
  75  | test.describe('Post a role', () => {
  76  |   test('should fill all fields, add 3 MCQs, set weights, confirm formula, and submit', async ({ page }) => {
  77  |     // Authenticate first
  78  |     await page.goto('/auth');
  79  |     const loginTab = page.getByRole('tab', { name: 'Log In' });
  80  |     await loginTab.click();
  81  | 
  82  |     const testEmail = process.env.TEST_HIRER_EMAIL ?? 'test-hirer@cuthecrap.local';
  83  |     const testPassword = process.env.TEST_HIRER_PASSWORD ?? 'TestPassword123!';
  84  |     await page.getByLabel('Email address').fill(testEmail);
  85  |     await page.getByLabel('Password').fill(testPassword);
  86  |     await page.getByRole('button', { name: 'Log In' }).click();
  87  |     await page.waitForURL('**/dashboard', { timeout: 15000 });
  88  | 
  89  |     // Navigate to new role page
  90  |     await page.click('a[href="/roles/new"]');
  91  |     await page.waitForURL('**/roles/new');
  92  | 
  93  |     // Fill structured fields
  94  |     await page.locator('input').first().fill('Senior Backend Engineer');
  95  |     await page.locator('select').first().selectOption('Engineering');
  96  | 
  97  |     // Week one description
  98  |     const weekOneTextarea = page.locator('textarea').first();
  99  |     await weekOneTextarea.fill('Ship a production API endpoint and review two PRs from the team.');
  100 | 
  101 |     // Experience
  102 |     await page.locator('select').nth(1).selectOption('6-10');
  103 | 
  104 |     // Matching weights — use a preset to set the order
  105 |     await page.getByRole('button', { name: 'Experienced specialist' }).click();
  106 | 
  107 |     // Confirm the matching formula checkbox
  108 |     const formulaCheckbox = page.locator('input[type="checkbox"]').first();
  109 |     await formulaCheckbox.check();
  110 |     await expect(formulaCheckbox).toBeChecked();
  111 | 
  112 |     // Work preference, city, salary, team size
  113 |     await page.locator('select').nth(2).selectOption('Remote');
  114 |     await page.locator('input[type="text"]').last().fill('London');
  115 |     const numberInputs = page.locator('input[type="number"]');
  116 |     await numberInputs.first().fill('80000');
  117 |     await numberInputs.last().fill('120000');
  118 |     await page.locator('select').last().selectOption('6-15');
  119 | 
  120 |     // Add 3 MCQ questions
  121 |     for (let i = 1; i <= 3; i++) {
  122 |       await page.locator('input').filter({ hasText: '' }).locator('xpath=//h3[contains(text(),"Add a question")]/following-sibling::label//input').first().fill(`Test question ${i}?`);
  123 | 
  124 |       // Fill options — target the "Add a question" form inputs
  125 |       const questionForm = page.locator('div').filter({ has: page.locator('h3:has-text("Add a question")') }).last();
  126 |       const formInputs = questionForm.locator('input[type="text"], input:not([type])');
  127 |       const inputCount = await formInputs.count();
  128 | 
  129 |       // Fill question text and options in the new question form
  130 |       if (inputCount >= 6) {
  131 |         await formInputs.nth(0).fill(`Test question ${i}: What is the correct answer?`);
  132 |         await formInputs.nth(1).fill(`Option A for Q${i}`);
  133 |         await formInputs.nth(2).fill(`Option B for Q${i}`);
  134 |         await formInputs.nth(3).fill(`Option C for Q${i}`);
  135 |         await formInputs.nth(4).fill(`Option D for Q${i}`);
  136 |         await formInputs.nth(5).fill(`TypeScript`);
  137 |       }
  138 | 
  139 |       await page.getByRole('button', { name: '+ Add question' }).click();
  140 |     }
  141 | 
  142 |     // Verify 3 questions are listed
  143 |     const questionCards = page.locator('div').filter({ has: page.locator('button:has-text("Remove")') });
  144 |     await expect(questionCards).toHaveCount(3);
  145 | 
  146 |     // Fill voice question
  147 |     const voiceSection = page.locator('section').filter({ has: page.locator('h2:has-text("Voice question")') });
  148 |     const voiceInputs = voiceSection.locator('input');
  149 |     await voiceInputs.first().fill('Tell us about a technical challenge you solved.');
  150 |     await voiceInputs.last().fill('Problem Solving');
```