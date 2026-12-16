// „Uskoro!” (ULAZ-USKORO): svaka adresa vraća istu stranicu sa statusom 200; samo znak i „Uskoro!”, centrirano,
// bez poveznica, gumba i skripti; axe bez nalaza. Stranicu poslužuje `next start` iz zadane izgradnje.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const PATHS = ['/', '/app/web/', '/admin/prijava', '/administracija', '/aplikacija/prijava', '/preuzimanje', '/ulaz', '/greska.html?status=503', '/api/v1/me', '/nema/ovo'];

// Bez JavaScripta: stranica ne smije ovisiti o skripti, a prazan skup skripti je dokaz za „statičan HTML”.
test.describe('bez JavaScripta', () => {
  test.use({ javaScriptEnabled: false });

  for (const path of PATHS) {
    test(`${path}: 200, znak iznad naslova, ništa drugo`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', 'hr');
      await expect(page).toHaveTitle('Ductura');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Uskoro!');
      await expect(page.locator('body svg')).toHaveCount(1);
      await expect(page.locator('a, button, input, form, select, textarea, [role="button"], [role="link"]')).toHaveCount(0);
      await expect(page.locator('script')).toHaveCount(0);
      await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');
      expect((await page.locator('body').innerText()).trim()).toBe('Uskoro!');
    });
  }

  test('znak je iznad naslova i oboje su centrirani vodoravno', async ({ page }) => {
    await page.goto('/');
    const viewport = page.viewportSize();
    const mark = await page.locator('body svg').boundingBox();
    const title = await page.getByRole('heading', { level: 1 }).boundingBox();
    if (!viewport || !mark || !title) throw new Error('nema okvira');
    expect(mark.y + mark.height).toBeLessThanOrEqual(title.y);
    expect(Math.abs(mark.x + mark.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(title.x + title.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test('favicon je znak Ducture', async ({ request }) => {
  const response = await request.get('/favicon.svg');
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('viewBox="0 0 120 120"');
});

test('/api/v1 ne vraća podatke ni za druge metode', async ({ request }) => {
  const response = await request.post('/api/v1/client-context', { data: { a: 1 } });
  expect(response.status()).not.toBe(201);
  expect(await response.text()).not.toMatch(/surface|device|token/);
});

test('axe: nema nalaza (niti jednog)', async ({ page }) => {
  await page.goto('/');
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(violations.map((v) => `${v.id} ${v.impact}`)).toEqual([]);
});

// Negativan slučaj: axe doista nalazi kršenja na ovoj stranici (bez oznake jezika i naslova).
test('axe javlja nalaz kad se ukloni lang', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.documentElement.removeAttribute('lang'));
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(violations.some((v) => v.id === 'html-has-lang')).toBe(true);
});
