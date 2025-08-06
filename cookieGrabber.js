import puppeteer from 'puppeteer';
import fs from 'fs/promises';
import path from 'path';
import { updateKakaoMap } from './updateKM.js';

/**
 * Logs into Kakao with the given credentials, and saves filtered cookies + credentials
 * only if the cookies pass a validation test.
 * 
 * @param {string} username
 * @param {string} password
 * @param {string} cookiePath - Full path for cookies (e.g., /storage/강릉/Elder 1/cookies.json)
 * @returns {Promise<{ success: boolean, path?: string, error?: string }>}
 */
export async function loginKakao(username, password, cookiePath) {
  console.log(`🔑 Starting login for user: ${username}`);

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const page = await browser.newPage();

  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36'
  );

  try {
    const loginUrl = 'https://accounts.kakao.com/login/?continue=https%3A%2F%2Fmap.kakao.com#login';
    console.log('🌐 Navigating to login page...');
    await page.goto(loginUrl, { waitUntil: 'networkidle2' });

    console.log('⏳ Waiting for login input fields...');
    await page.waitForSelector('input[name="loginId"]', { timeout: 10000 });

    console.log('✍️ Typing username and password...');
    await page.type('input[name="loginId"]', username, { delay: 50 });
    await page.type('input[name="password"]', password, { delay: 50 });

    console.log('🚀 Submitting login form...');
    await Promise.all([
      page.click('button.btn_g.highlight.submit'),
      page.waitForNavigation({ waitUntil: 'networkidle2' }),
    ]);

    console.log('🔔 Login submitted. Waiting 20 seconds for approval if needed...');
    await new Promise(resolve => setTimeout(resolve, 20000));

    console.log('🍪 Getting cookies...');
    const allCookies = await page.cookies();

    const NEEDED_COOKIES = [
      '_T_ANO', '_kau', '_kahai', '_karmtea', '_karmt',
      '_kawltea', '_kawlt', '__T_', '__T_SECURE',
    ];

    const filteredCookies = allCookies.filter(c => NEEDED_COOKIES.includes(c.name));

    if (filteredCookies.length === 0) {
      throw new Error('No useful cookies found. Login likely failed.');
    }

    // Save to a temp file first (don't commit until validated)
    const tempCookiePath = cookiePath + '.temp';
    await fs.writeFile(tempCookiePath, JSON.stringify(filteredCookies, null, 2));
    console.log(`🧪 Saved temporary cookies to ${tempCookiePath}... Validating`);

    // Try validating cookies
    try {
      await updateKakaoMap(tempCookiePath, [], true); // Dry run
    } catch (err) {
      console.error('❌ Cookie validation failed:', err.message);
      await fs.unlink(tempCookiePath).catch(() => {});
      return { success: false, error: 'Cookie validation failed: ' + err.message };
    }

    // If validation passed, save cookies and credentials
    await fs.rename(tempCookiePath, cookiePath);
    const credPath = path.join(path.dirname(cookiePath), 'credentials.json');
    await fs.writeFile(credPath, JSON.stringify({ username, password }, null, 2));

    console.log(`✅ Cookies and credentials saved:`);
    console.log(`   - Cookies: ${cookiePath}`);
    console.log(`   - Credentials: ${credPath}`);

    return { success: true, path: cookiePath };
  } catch (err) {
    console.error('❌ Login failed:', err.message);
    return { success: false, error: err.message };
  } finally {
    await browser.close();
    console.log('🧹 Browser closed');
  }
}
