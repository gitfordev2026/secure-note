# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: tests/e2e.spec.ts >> E2E Authentication Flow >> signup, login, notes CRUD, logout
- Location: tests/e2e.spec.ts:6:3

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: page.goto: Test timeout of 30000ms exceeded.
Call log:
  - navigating to "https://secure-note.tempy113.workers.dev/auth/login", waiting until "load"

```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | 
  3  | const BASE_URL = 'https://secure-note.tempy113.workers.dev';
  4  | 
  5  | test.describe('E2E Authentication Flow', () => {
  6  |   test('signup, login, notes CRUD, logout', async ({ page }) => {
  7  |     const testEmail = `test_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  8  |     const testPassword = 'Testpassword123!';
  9  |     
  10 |     // Capture console logs
  11 |     page.on('console', msg => console.log('PAGE LOG:', msg.type(), msg.text()));
  12 |     page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
  13 |     page.on('requestfinished', request => {
  14 |       if (request.url().includes('/api/auth/signup') || request.url().includes('/api/auth/callback/credentials')) {
  15 |         console.log('REQUEST FINISHED:', request.url(), request.method());
  16 |       }
  17 |     });
  18 |     page.on('response', async response => {
  19 |       if (response.url().includes('/api/auth/signup')) {
  20 |         const body = await response.json().catch(() => ({}));
  21 |         console.log('SIGNUP RESPONSE BODY:', body);
  22 |       }
  23 |       if (response.url().includes('/api/auth/callback/credentials')) {
  24 |         const body = await response.json().catch(() => ({}));
  25 |         console.log('LOGIN RESPONSE BODY:', body);
  26 |       }
  27 |     });
  28 |     
  29 |     // 1. Signup
  30 |     await page.goto(`${BASE_URL}/auth/signup`);
  31 |     await page.fill('input[name="name"], input[id="name"]', 'Test User');
  32 |     await page.fill('input[type="email"], input[id="email"]', testEmail);
  33 |     await page.fill('input[type="password"], input[id="password"]', testPassword);
  34 |     await page.fill('input[name="confirmPassword"], input[id="confirmPassword"]', testPassword);
  35 |     await page.click('button[type="submit"]');
  36 |     
  37 |     // Wait for either redirect
  38 |     await page.waitForURL(`${BASE_URL}/auth/login*`);
  39 |     const url = page.url();
  40 |     console.log('After signup, URL:', url);
  41 |     expect(url).toContain('/auth/login');
  42 |     
  43 |     // 2. Login
> 44 |     await page.goto(`${BASE_URL}/auth/login`);
     |                ^ Error: page.goto: Test timeout of 30000ms exceeded.
  45 |     await page.fill('input[type="email"], input[id="email"]', testEmail);
  46 |     await page.fill('input[type="password"], input[id="password"]', testPassword);
  47 |     await page.click('button[type="submit"]');
  48 |     await page.waitForURL(`${BASE_URL}/dashboard`);
  49 |     
  50 |     // 3. Create note
  51 |     await page.goto(`${BASE_URL}/notes/new`);
  52 |     await page.fill('input[name="title"], input[id="title"]', 'E2E Test Note');
  53 |     // Fill rich text editor (Tiptap) - click and type
  54 |     await page.locator('[contenteditable="true"]').first().click();
  55 |     await page.keyboard.type('Created during E2E testing');
  56 |     await page.fill('input[name="category"], input[id="category"]', 'test');
  57 |     await page.click('button[type="submit"]');
  58 |     await page.waitForURL(`${BASE_URL}/notes/*`);
  59 | 
  60 |     // 4. Read notes - verify note appears
  61 |     await page.goto(`${BASE_URL}/notes`);
  62 |     await expect(page.locator('text=E2E Test Note')).toBeVisible();
  63 | 
  64 |     // 5. Update note - click View then Edit
  65 |     await page.click('text=View'); // Click View button on the note card
  66 |     await page.waitForURL(`${BASE_URL}/notes/*`);
  67 |     await page.click('text=Edit'); // Click Edit button on the view page
  68 |     await page.waitForURL(`${BASE_URL}/notes/*/edit`);
  69 |     await page.fill('input[name="title"], input[id="title"]', 'Updated E2E Test Note');
  70 | 
  71 |     // Add response listener for the update action
  72 |     page.on('response', async response => {
  73 |       if (response.url().includes('/notes/') && response.request().method() === 'POST') {
  74 |         const text = await response.text().catch(() => '');
  75 |         console.log('UPDATE RESPONSE:', response.status(), response.url(), text.substring(0, 500));
  76 |       }
  77 |     });
  78 | 
  79 |     await page.click('button[type="submit"]');
  80 |     await page.waitForURL(`${BASE_URL}/notes/*`, { timeout: 15000 });
  81 |     await expect(page.locator('text=Updated E2E Test Note')).toBeVisible();
  82 | 
  83 |     // 6. Delete note - click Delete on the view page (we're already on the view page after edit redirect)
  84 |     page.on('dialog', dialog => dialog.accept());
  85 |     await page.click('text=Delete'); // Click Delete button on the view page
  86 |     await page.waitForURL(`${BASE_URL}/notes`);
  87 |     await expect(page.locator('text=Updated E2E Test Note')).not.toBeVisible();
  88 |     
  89 |     // 7. Logout
  90 |     await page.click('button:has-text("Logout"), a:has-text("Logout")');
  91 |     await page.waitForURL(`${BASE_URL}/login`);
  92 |     
  93 |     // 8. Verify session is gone
  94 |     await page.goto(`${BASE_URL}/dashboard`);
  95 |     await page.waitForURL(`${BASE_URL}/login*`);
  96 |   });
  97 | });
  98 | 
```