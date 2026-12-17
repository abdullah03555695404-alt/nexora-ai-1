import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const response = await page.goto('http://127.0.0.1:4173/', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  if (!response || !response.ok()) {
    throw new Error(`Homepage HTTP failure: ${response?.status() ?? 'no response'}`);
  }

  const root = page.locator('#root');
  await root.waitFor({ state: 'attached', timeout: 10000 });
  await page.waitForFunction(() => {
    const element = document.querySelector('#root');
    return Boolean(element && element.textContent && element.textContent.trim().length > 20);
  }, { timeout: 15000 });

  const visibleText = await root.innerText();
  if (!/NEXORA|Chat|Gemini/i.test(visibleText)) {
    throw new Error('The React application mounted but expected workspace text was not found.');
  }

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  if (dimensions.document > dimensions.viewport + 1) {
    throw new Error(`Mobile horizontal overflow: ${JSON.stringify(dimensions)}`);
  }
  if (pageErrors.length) {
    throw new Error(`Browser runtime errors: ${pageErrors.join(' | ')}`);
  }

  const api = await page.evaluate(async () => {
    const response = await fetch('/api/platform/status');
    const body = await response.json();
    return { status: response.status, providers: Array.isArray(body.providers) ? body.providers.length : 0 };
  });
  if (api.status !== 200 || api.providers < 1) {
    throw new Error(`Browser API smoke test failed: ${JSON.stringify(api)}`);
  }

  console.log('PASS: mobile React UI mounted.');
  console.log('PASS: no uncaught browser runtime errors.');
  console.log(`PASS: no horizontal overflow at 390px (${JSON.stringify(dimensions)}).`);
  console.log(`PASS: same-origin provider API returned HTTP ${api.status} with ${api.providers} providers.`);
} finally {
  await browser.close();
}
