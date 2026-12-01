import { test, expect } from '@playwright/test';

const BASE_URL = 'https://secure-note.tempy113.workers.dev';

test.describe('E2E Authentication Flow', () => {
  test('signup, login, notes CRUD, logout', async ({ page }) => {
    const testEmail = `test_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
    const testPassword = 'Testpassword123!';
    
    // Capture console logs
    page.on('console', msg => console.log('PAGE LOG:', msg.type(), msg.text()));
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
    page.on('requestfinished', request => {
      if (request.url().includes('/api/auth/signup') || request.url().includes('/api/auth/callback/credentials')) {
        console.log('REQUEST FINISHED:', request.url(), request.method());
      }
    });
    page.on('response', async response => {
      if (response.url().includes('/api/auth/signup')) {
        const body = await response.json().catch(() => ({}));
        console.log('SIGNUP RESPONSE BODY:', body);
      }
      if (response.url().includes('/api/auth/callback/credentials')) {
        const body = await response.json().catch(() => ({}));
        console.log('LOGIN RESPONSE BODY:', body);
      }
    });
    
    // 1. Signup
    await page.goto(`${BASE_URL}/auth/signup`);
    await page.fill('input[name="name"], input[id="name"]', 'Test User');
    await page.fill('input[type="email"], input[id="email"]', testEmail);
    await page.fill('input[type="password"], input[id="password"]', testPassword);
    await page.fill('input[name="confirmPassword"], input[id="confirmPassword"]', testPassword);
    await page.click('button[type="submit"]');
    
    // Wait for either redirect
    await page.waitForURL(`${BASE_URL}/auth/login*`);
    const url = page.url();
    console.log('After signup, URL:', url);
    expect(url).toContain('/auth/login');
    
    // 2. Login
    await page.goto(`${BASE_URL}/auth/login`);
    await page.fill('input[type="email"], input[id="email"]', testEmail);
    await page.fill('input[type="password"], input[id="password"]', testPassword);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE_URL}/dashboard`);
    
    // 3. Create note
    await page.goto(`${BASE_URL}/notes/new`);
    await page.fill('input[name="title"], input[id="title"]', 'E2E Test Note');
    // Fill rich text editor (Tiptap) - click and type
    await page.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Created during E2E testing');
    await page.fill('input[name="category"], input[id="category"]', 'test');
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE_URL}/notes/*`);

    // 4. Read notes - verify note appears
    await page.goto(`${BASE_URL}/notes`);
    await expect(page.locator('text=E2E Test Note')).toBeVisible();

    // 5. Update note - click View then Edit
    await page.click('text=View'); // Click View button on the note card
    await page.waitForURL(`${BASE_URL}/notes/*`);
    await page.click('text=Edit'); // Click Edit button on the view page
    await page.waitForURL(`${BASE_URL}/notes/*/edit`);
    await page.fill('input[name="title"], input[id="title"]', 'Updated E2E Test Note');

    // Add response listener for the update action
    page.on('response', async response => {
      if (response.url().includes('/notes/') && response.request().method() === 'POST') {
        const text = await response.text().catch(() => '');
        console.log('UPDATE RESPONSE:', response.status(), response.url(), text.substring(0, 500));
      }
    });

    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE_URL}/notes/*`, { timeout: 15000 });
    await expect(page.locator('text=Updated E2E Test Note')).toBeVisible();

    // 6. Delete note - click Delete on the view page (we're already on the view page after edit redirect)
    page.on('dialog', dialog => dialog.accept());
    await page.click('text=Delete'); // Click Delete button on the view page
    await page.waitForURL(`${BASE_URL}/notes`);
    await expect(page.locator('text=Updated E2E Test Note')).not.toBeVisible();
    
    // 7. Logout
    await page.click('button:has-text("Logout"), a:has-text("Logout")');
    await page.waitForURL(`${BASE_URL}/login`);
    
    // 8. Verify session is gone
    await page.goto(`${BASE_URL}/dashboard`);
    await page.waitForURL(`${BASE_URL}/login*`);
  });
});
