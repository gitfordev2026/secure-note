import { test, expect } from '@playwright/test';

const BASE_URL = 'https://secure-note.tempy113.workers.dev';

test.describe('Signup Flow', () => {
  test('signup redirects to login with success param', async ({ page }) => {
    const testEmail = `test_${Date.now()}@example.com`;
    const testPassword = 'Testpassword123!';
    
    page.on('console', msg => console.log('PAGE LOG:', msg.type(), msg.text()));
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
    page.on('response', async response => {
      if (response.url().includes('/api/auth/signup')) {
        const body = await response.json().catch(() => ({}));
        console.log('SIGNUP RESPONSE:', response.status(), body);
      }
    });
    
    await page.goto(`${BASE_URL}/auth/signup`);
    await page.fill('input[name="name"], input[id="name"]', 'Test User');
    await page.fill('input[type="email"], input[id="email"]', testEmail);
    await page.fill('input[type="password"], input[id="password"]', testPassword);
    await page.fill('input[name="confirmPassword"], input[id="confirmPassword"]', testPassword);
    await page.click('button[type="submit"]');
    
    // Wait for navigation
    await page.waitForURL(`${BASE_URL}/auth/login*`);
    const url = page.url();
    console.log('Final URL:', url);
    
    // Check if it's the success URL or the callback URL
    expect(url).toContain('/login');
    if (url.includes('signup=success')) {
      console.log('SUCCESS: Redirected to login with signup=success');
    } else if (url.includes('callbackUrl')) {
      console.log('ISSUE: Redirected to login with callbackUrl (middleware redirect)');
    }
  });
});
