import { test, expect, type Page } from '@playwright/test';
import { engage, lateDone } from './lib/site';

const late = async (page: Page) => { await engage(page); await lateDone(page); };
// --vn-y = section index x 100 + percent of that section scrolled past the scroll-padding line ("Y 0412"); the view
// timelines keep the default inset (auto = the scroller's scroll-padding), so a section reads "Y n00" where its anchor lands
const y = (page: Page) => page.evaluate(() => Number(getComputedStyle(document.querySelector('.vn-rail__n')!, '::after').getPropertyValue('--vn-y')));
// the same figure measured from layout: the section under the scroll-padding line and how far through it that line is
const expectedY = (page: Page) =>
  page.evaluate(() => {
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const ids = ['inicio', 'quem-sou', 'numeros', 'expertise', 'jornada', 'projetos', 'servicos', 'perguntas', 'contato'];
    for (let i = ids.length - 1; i >= 0; i--) {
      const r = document.getElementById(ids[i])!.getBoundingClientRect();
      if (r.top <= pad) return i * 100 + Math.min(100, ((pad - r.top) / r.height) * 100);
    }
    return 0;
  });
const to = (page: Page, f: number) =>
  page.evaluate(async (q) => {
    scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * q, behavior: 'instant' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, f);

test.describe('scroll rail', () => {
  for (const route of ['/', '/en/']) {
    test(`wide screen ${route}: rail replaces the top bar and counts with scroll`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(route);
      await late(page);
      // the fx sheet adds the pinned Jornada runway (C3): measure the page height only once it is in
      await page.waitForFunction(() => document.documentElement.dataset.scrollFx !== undefined);
      const rail = page.locator('.vn-rail');
      await expect(rail).toBeVisible();
      await expect(rail).toHaveAttribute('aria-hidden', 'true');
      await expect(page.locator('#vn-scroll-progress')).toBeHidden();
      // the hero starts above the scroll-padding line, so the top already reads a few percent into section 0
      expect(Math.abs((await y(page)) - (await expectedY(page)))).toBeLessThanOrEqual(2);
      expect(await y(page)).toBeLessThan(10);
      await to(page, 0.5);
      const want = await expectedY(page);
      expect(want).toBeGreaterThanOrEqual(100);
      expect(Math.abs((await y(page)) - want)).toBeLessThanOrEqual(2);
      const line = await page.locator('.vn-rail__line i').evaluate((e) => parseFloat(getComputedStyle(e).scale.split(' ')[1] ?? '1'));
      expect(line).toBeGreaterThan(0.45);
      expect(line).toBeLessThan(0.55);
      // gone before the red band reaches the rail
      await page.evaluate(async () => {
        // content-visibility sections settle to their real height after a jump: re-aim until #contato sits mid-screen
        for (let i = 0; i < 20; i++) {
          const r = document.querySelector('#contato')!.getBoundingClientRect();
          if (i && Math.abs(r.top - innerHeight / 2) < 1) break;
          scrollTo({ top: scrollY + r.top - innerHeight / 2, behavior: 'instant' });
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        }
      });
      expect(Number(await rail.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThanOrEqual(0.05);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }

  test('narrow screen: no rail, the top bar works', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await late(page);
    await expect(page.locator('.vn-rail')).toBeHidden();
    await expect(page.locator('#vn-scroll-progress')).not.toHaveCSS('display', 'none');
    await to(page, 0.5);
    const sx = await page.locator('#vn-scroll-progress').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
    expect(sx).toBeGreaterThan(0.4);
  });

  test('reduced motion: no rail', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await late(page);
    await expect(page.locator('.vn-rail')).toBeHidden();
    await expect(page.locator('#vn-scroll-progress')).not.toHaveCSS('display', 'none');
  });

  test('other pages have no rail element', async ({ page }) => {
    await page.goto('/projetos/caato/');
    await expect(page.locator('.vn-rail')).toHaveCount(0);
    await page.goto('/privacidade/');
    await expect(page.locator('.vn-rail')).toHaveCount(0);
  });

  test('no JS: the rail stays hidden', async ({ browser }) => {
    const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 }, baseURL: test.info().project.use.baseURL });
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.locator('.vn-rail')).toBeHidden();
    await ctx.close();
  });
});
