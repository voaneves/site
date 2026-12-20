import { test, expect } from '@playwright/test';

const dash = (loc: import('@playwright/test').Locator) =>
  loc.evaluate((el) => parseFloat(getComputedStyle(el).strokeDasharray));

test.describe('services arc CTA', () => {
  test('arc grows on hover', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto('/');
    const cta = page.locator('.vn-service-card__cta').first();
    const ring = cta.locator('.vn-arc circle');
    // html has scroll-behavior: smooth; scroll instantly so the CTA is not still moving under the pointer.
    await cta.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // The card slides in on entry (data-enter): hover only once it has stopped, or it carries the CTA off the pointer.
    await expect
      .poll(() =>
        cta.evaluate((el) => {
          const card = el.closest('.vn-service-card')!;
          // Entrance transitions only: the card also has an always-running scroll-driven animation.
          const moving = card.getAnimations({ subtree: true }).filter((x) => x instanceof CSSTransition && x.playState === 'running').length;
          return moving + (card.classList.contains('is-in') ? 0 : 1);
        }),
      )
      .toBe(0);
    const start = await dash(ring);
    expect(start).toBeLessThan(20);
    await cta.hover();
    await expect.poll(() => dash(ring)).toBeGreaterThan(45);
  });

  test('arc grows on keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto('/');
    const cta = page.locator('.vn-service-card__cta').first();
    const ring = cta.locator('.vn-arc circle');
    await cta.scrollIntoViewIfNeeded();
    const start = await dash(ring);
    await page.keyboard.press('Tab');
    await cta.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(cta).toBeFocused();
    await expect.poll(() => dash(ring)).toBeGreaterThan(start + 30);
  });

  test('reduced motion draws the arc on focus without transition', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const cta = page.locator('.vn-service-card__cta').first();
    const ring = cta.locator('.vn-arc circle');
    // not drawn at rest (a resting sliver read as a stray glyph); focus draws half the ring at once
    expect(await dash(ring)).toBe(0);
    await cta.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(cta).toBeFocused();
    expect(await dash(ring)).toBeGreaterThan(45);
    const dur = await ring.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseFloat(dur)).toBe(0);
  });
});
