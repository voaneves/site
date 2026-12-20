import { test, expect, type Page } from '@playwright/test';

// Layer B (dot + pill + media). The fluid trail has its own spec (cursor-trail.spec.ts).
const CHUNK = /\/_astro\/cursor(-trail)?\./;
const CURSOR = /\/_astro\/cursor\./;

// N animation frames: a frame-based wait for "nothing happens" checks, no wall-clock sleep.
const frames = (page: Page, n = 20) =>
  page.evaluate((k) => new Promise<void>((res) => { const f = (i: number) => (i ? requestAnimationFrame(() => f(i - 1)) : res()); f(k); }), n);

/** Resolves once `prop` of the element has not changed for 12 consecutive frames (the spring is at rest). */
const stable = (page: Page, sel: string, prop: 'translate' | 'rotate' = 'translate') =>
  page.waitForFunction(
    ([s, p]) => {
      const w = window as unknown as { __st?: { v: string; n: number } };
      const v = (document.querySelector(s as string) as HTMLElement).style[p as 'translate' | 'rotate'];
      if (!w.__st || w.__st.v !== v) w.__st = { v, n: 0 };
      else w.__st.n++;
      return w.__st.n >= 12;
    },
    [sel, prop] as const,
    { polling: 'raf', timeout: 10_000 },
  );

const cursor = (page: Page) => page.locator('.vn-cursor');

/** The first pointermove only triggers the lazy import; wait for it, then keep moving. */
async function wake(page: Page, x = 400, y = 300) {
  await page.mouse.move(x, y);
  await page.locator('.vn-cursor').waitFor({ state: 'attached' });
  await page.mouse.move(x + 20, y + 20);
}

/** An element carrying `attr`, found on the page or injected so the test never depends on other sections. */
async function ensureTarget(page: Page, attr: string, value: string, extra = '') {
  await page.evaluate(
    ({ attr, value, extra }) => {
      if (document.querySelector(`[${attr}]`)) return;
      const a = document.createElement('a');
      a.href = '#x';
      a.id = 'vn-test-target';
      a.setAttribute(attr, value);
      if (extra) a.setAttribute(extra, '');
      a.textContent = 'Test target';
      a.style.cssText = 'position:fixed;left:200px;top:400px;width:200px;height:60px;z-index:9000;background:#ccc';
      document.body.append(a);
    },
    { attr, value, extra },
  );
  return page.locator(`[${attr}]`).first();
}

async function hoverCentre(page: Page, el: ReturnType<Page['locator']>) {
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2 - 30, b.y + b.height / 2 - 20);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
}

test.describe('cursor: gating', () => {
  test('no cursor chunk is requested before the pointer moves', async ({ page }) => {
    const hits: string[] = [];
    page.on('request', (r) => CHUNK.test(r.url()) && hits.push(r.url()));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(hits).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
  });

  test('the first pointer movement loads the chunk and shows the dot', async ({ page }) => {
    const hits: string[] = [];
    page.on('request', (r) => CURSOR.test(r.url()) && hits.push(r.url()));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await wake(page);
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
    expect(hits.length).toBeGreaterThan(0);
    await expect(cursor(page)).toHaveAttribute('aria-hidden', 'true');
    // the dot follows the pointer and settles on it
    await expect
      .poll(() => page.locator('.vn-cursor i').evaluate((e) => (e as HTMLElement).style.translate))
      .toBe('420px 320px');
  });

  test('reduced motion: no chunk and no cursor DOM', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const hits: string[] = [];
    page.on('request', (r) => CHUNK.test(r.url()) && hits.push(r.url()));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.mouse.move(400, 300);
    await page.mouse.move(420, 320);
    await frames(page);
    expect(hits).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
    await ctx.close();
  });

  test('touch device: no chunk and no cursor DOM', async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const hits: string[] = [];
    page.on('request', (r) => CHUNK.test(r.url()) && hits.push(r.url()));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.mouse.move(100, 100);
    await page.mouse.move(120, 120);
    await frames(page);
    expect(hits).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
    await ctx.close();
  });

  test('switching to reduced motion at runtime removes the cursor', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(cursor(page)).toHaveCount(0);
    // The late sheet (hover colours, nav hover; its motion sits behind its own media queries) legitimately stays;
    // every motion sheet must go.
    const motionSheets = await page.evaluate(() =>
      document.adoptedStyleSheets.filter((s) => {
        const css = [...s.cssRules].map((r) => r.cssText).join('');
        return !css.includes('--vn-late') && /vn-cursor|animation-timeline|data-fx/.test(css);
      }).length,
    );
    expect(motionSheets).toBe(0);
  });
});

test.describe('cursor: state machine', () => {
  test('a project row shows the media preview and the pill text equals data-cursor-label', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await wake(page);
    const row = await ensureTarget(page, 'data-cursor-media', '/favicon.svg');
    await hoverCentre(page, row);
    const label = await row.getAttribute('data-cursor-label');
    await expect(cursor(page)).toHaveAttribute('data-state', /^(media|label)$/);
    if (label) await expect(page.locator('.vn-cursor__pill span')).toHaveText(label);
    const src = await row.getAttribute('data-cursor-media');
    await expect(page.locator('.vn-cursor__media img')).toHaveAttribute('src', src!);
    await expect(cursor(page)).toHaveAttribute('data-state', 'media');
    await expect(page.locator('.vn-cursor__media')).toHaveCSS('opacity', '1');
  });

  test('a data-cursor-label element shows the pill', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    const el = await ensureTarget(page, 'data-cursor-label', 'BORA?');
    // the hero buttons (if present) carry labels, so check against whatever we found
    const expected = (await el.getAttribute('data-cursor-label'))!;
    await hoverCentre(page, el);
    await expect(cursor(page)).toHaveAttribute('data-state', /^(label|media)$/);
    await expect(page.locator('.vn-cursor__pill span')).toHaveText(expected);
    await expect(page.locator('.vn-cursor__pill')).toHaveCSS('opacity', '1');
    // the pill grows out of the dot: its pivot is the pointer and the dot shrinks into it
    await expect(page.locator('.vn-cursor__pill')).toHaveCSS('scale', '1');
    await expect(page.locator('.vn-cursor__pill')).toHaveCSS('transform-origin', '0px 0px');
    await expect(page.locator('.vn-cursor i')).toHaveCSS('scale', '0');
  });

  test('the pill trails the pointer and arrives without overshoot', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/');
    await page.mouse.move(300, 400);
    await page.mouse.move(320, 400);
    await expect(page.locator('.vn-cursor')).toBeAttached();
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '#x';
      a.setAttribute('data-cursor-label', 'BORA?');
      a.style.cssText = 'position:fixed;inset:0;z-index:9000;background:transparent';
      document.body.append(a);
    });
    await page.mouse.move(310, 400);
    await page.mouse.move(320, 400);
    await stable(page, '.vn-cursor__pill'); // settle
    const xs = await page.evaluate(async () => {
      const pill = document.querySelector<HTMLElement>('.vn-cursor__pill')!;
      const out: number[] = [];
      const x0 = parseFloat(pill.style.translate);
      // one jump, dispatched on an element (the handler calls closest() on the event target, so not on document)
      document.body.dispatchEvent(new PointerEvent('pointermove', { clientX: 720, clientY: 400, bubbles: true, pointerType: 'mouse' }));
      const t0 = performance.now();
      while (performance.now() - t0 < 900) {
        await new Promise((r) => requestAnimationFrame(r));
        out.push(parseFloat(pill.style.translate));
      }
      return { x0, out };
    });
    const { x0, out } = xs;
    expect(out.some((x) => x > x0 && x < 700)).toBe(true); // it lags: a frame in the middle of the way exists
    expect(Math.max(...out)).toBeLessThanOrEqual(720.5); // never past the target
    expect(out.at(-1)!).toBeGreaterThan(719); // and it arrives
  });

  test('the label decodes from noise into its text', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    const el = await ensureTarget(page, 'data-cursor-label', 'BORA?');
    const expected = (await el.getAttribute('data-cursor-label'))!;
    const seen: string[] = [];
    await page.exposeFunction('__seen', (t: string) => seen.push(t));
    await page.evaluate(() => {
      const s = document.querySelector('.vn-cursor__pill span')!;
      new MutationObserver(() => (window as unknown as { __seen: (t: string) => void }).__seen(s.textContent ?? '')).observe(s, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    await hoverCentre(page, el);
    await expect(page.locator('.vn-cursor__pill span')).toHaveText(expected);
    // intermediate frames had the label's length but other glyphs
    expect(seen.some((t) => t.length === expected.length && t !== expected)).toBe(true);
  });

  test('a [data-magnetic] target pulls the dot towards its centre', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '#x';
      a.id = 'vn-mag';
      a.dataset.magnetic = '';
      a.textContent = 'magnet';
      a.style.cssText = 'position:fixed;left:200px;top:400px;width:200px;height:60px;z-index:9000;background:#ccc';
      document.body.append(a);
    });
    // pointer 60px right of and 20px below the centre (300, 430)
    await page.mouse.move(340, 440, { steps: 3 });
    await page.mouse.move(360, 450, { steps: 2 });
    await expect(cursor(page)).toHaveAttribute('data-state', 'link');
    await stable(page, '.vn-cursor i');
    const [x, y] = await page.locator('.vn-cursor i').evaluate((e) => (e as HTMLElement).style.translate.split(' ').map(parseFloat));
    // the dot sits much closer to the magnet centre than the pointer does, but still follows the pointer a little
    expect(Math.hypot(x - 300, y - 430)).toBeLessThan(Math.hypot(360 - 300, 450 - 430) * 0.5);
    expect(Math.hypot(x - 360, y - 450)).toBeGreaterThan(20);
  });

  test('a plain link scales the dot (state link), leaving it returns to idle', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '#x';
      a.id = 'vn-plain';
      a.textContent = 'plain';
      a.style.cssText = 'position:fixed;left:200px;top:400px;width:200px;height:60px;z-index:9000;background:#ccc';
      document.body.append(a);
    });
    await hoverCentre(page, page.locator('#vn-plain'));
    await expect(cursor(page)).toHaveAttribute('data-state', 'link');
    await expect(page.locator('.vn-cursor i')).toHaveCSS('scale', '3');
    await page.mouse.move(700, 120, { steps: 3 });
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
  });

  test('pressing the button squashes the dot (data-pressed)', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.mouse.down();
    await expect(cursor(page)).toHaveAttribute('data-pressed', '');
    await page.mouse.up();
    await expect(cursor(page)).not.toHaveAttribute('data-pressed', '');
  });

  test('Tab hides the cursor (never over a focus ring); moving the mouse brings it back', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
    await page.keyboard.press('Tab');
    await expect(cursor(page)).toHaveAttribute('data-state', 'hidden');
    await expect(cursor(page)).toHaveCSS('opacity', '0', { timeout: 2000 });
    await page.mouse.move(500, 400);
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
  });

  test('inputs and textareas hide the cursor', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.evaluate(() => {
      const i = document.createElement('input');
      i.id = 'vn-test-input';
      i.setAttribute('aria-label', 'test');
      i.style.cssText = 'position:fixed;left:200px;top:400px;width:200px;height:40px;z-index:9000';
      document.body.append(i);
    });
    await hoverCentre(page, page.locator('#vn-test-input'));
    await expect(cursor(page)).toHaveAttribute('data-state', 'hidden');
    await page.mouse.move(700, 120, { steps: 3 });
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
  });

  test('on a data-ground="signal" band the cursor switches to the ink variant', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.dataset.ground = 'signal';
      d.style.cssText = 'position:fixed;left:200px;top:400px;width:300px;height:100px;z-index:9000;background:#f50000';
      document.body.append(d);
    });
    await page.mouse.move(300, 450, { steps: 4 });
    await expect(cursor(page)).toHaveAttribute('data-ground', 'signal');
    await expect(page.locator('.vn-cursor i')).toHaveCSS('background-color', 'rgb(10, 10, 10)');
    // the dark theme's cream pill must not win over the signal ground (ink on red in both themes)
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    await expect(page.locator('.vn-cursor__pill b')).toHaveCSS('background-color', 'rgb(10, 10, 10)');
    await page.mouse.move(800, 120, { steps: 4 });
    await expect(cursor(page)).not.toHaveAttribute('data-ground', 'signal');
  });

  test('the home hero is paper on the light theme, so the pill stays dark there; the always-dark case hero inverts it', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await wake(page, 300, 300);
    await page.mouse.move(320, 320, { steps: 3 });
    // the handler has run on this point (state idle) and found no ground: an empty value, not a missing attribute
    await expect(cursor(page)).toHaveAttribute('data-state', 'idle');
    await expect(cursor(page)).toHaveAttribute('data-ground', '');
    await expect(page.locator('.vn-cursor__pill b')).not.toHaveCSS('background-color', 'rgb(244, 234, 212)');
    await page.goto('/projetos/mte/');
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await wake(page, 300, 300);
    await page.mouse.move(320, 320, { steps: 3 });
    await expect(cursor(page)).toHaveAttribute('data-ground', 'ink');
    await expect(page.locator('.vn-cursor__pill b')).toHaveCSS('background-color', 'rgb(244, 234, 212)');
  });

  test('the rAF loop settles: the dot stops moving after the pointer stops', async ({ page }) => {
    await page.goto('/');
    await wake(page);
    await page.mouse.move(800, 500, { steps: 6 });
    await stable(page, '.vn-cursor__pill');
    const read = () => page.evaluate(() => (document.querySelector('.vn-cursor__pill') as HTMLElement).style.translate);
    const a = await read();
    await frames(page, 30);
    expect(await read()).toBe(a);
    expect(a).toBe('800px 500px');
    // the spring tilt and the dot stretch are fully released at rest
    expect(await page.evaluate(() => (document.querySelector('.vn-cursor__pill') as HTMLElement).style.rotate)).toBe('0deg');
    expect(await page.evaluate(() => (document.querySelector('.vn-cursor i') as HTMLElement).style.transform)).toBe('');
  });
});

test.describe('cursor: never hides the native cursor, no CSP violations', () => {
  test('body and anchors never get cursor:none', async ({ page }) => {
    await page.addInitScript(() => {
      (window as Window & { __csp?: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => (window as Window & { __csp?: string[] }).__csp!.push(e.violatedDirective));
    });
    await page.goto('/');
    await wake(page);
    const res = await page.evaluate(() => ({
      body: getComputedStyle(document.body).cursor,
      anchors: [...document.querySelectorAll('a, button')].map((a) => getComputedStyle(a).cursor),
      csp: (window as Window & { __csp?: string[] }).__csp,
      cssApplied: getComputedStyle(document.querySelector('.vn-cursor')!).position,
    }));
    expect(res.body).not.toBe('none');
    expect(res.anchors.length).toBeGreaterThan(0);
    expect(res.anchors).not.toContain('none');
    expect(res.csp).toEqual([]);
    expect(res.cssApplied).toBe('fixed');
  });
});

test.describe('cursor: label pill stays inside the viewport', () => {
  const inside = (page: Page) =>
    page.evaluate(() => {
      const r = document.querySelector('.vn-cursor__pill')!.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: document.documentElement.clientWidth, h: innerHeight, below: document.querySelector('.vn-cursor__pill')!.hasAttribute('data-b') };
    });

  test('hovering the header "Conversar" at 1440x900 keeps the pill on screen, below the pointer', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await wake(page);
    const cta = page.locator('.vn-navbar__cta');
    await hoverCentre(page, cta);
    await expect(cursor(page)).toHaveAttribute('data-state', 'label');
    await expect(page.locator('.vn-cursor__pill span')).toHaveText(/CONVERSAR|TALK/);
    await expect(page.locator('.vn-cursor__pill span')).toHaveText(/^(CONVERSAR|TALK)$/); // decode done
    await stable(page, '.vn-cursor__pill'); // lag done
    const b = (await cta.boundingBox())!;
    const r = await inside(page);
    expect(r.t).toBeGreaterThanOrEqual(0);
    expect(r.l).toBeGreaterThanOrEqual(0);
    expect(r.r).toBeLessThanOrEqual(r.w);
    expect(r.below).toBe(true);
    expect(r.t).toBeGreaterThan(b.y + b.height / 2); // under the pointer, not above it
  });

  for (const [name, x, y] of [
    ['top', 700, 4],
    ['left', 4, 450],
    ['right', 1436, 450],
    ['bottom', 700, 896],
    ['top-left', 4, 4],
    ['bottom-right', 1436, 896],
  ] as const) {
    test(`near the ${name} edge the pill is fully inside the viewport`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await wake(page, 700, 450);
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '#x';
        a.setAttribute('data-cursor-label', 'ESTE ROTULO E LONGO');
        a.style.cssText = 'position:fixed;inset:0;z-index:9000;background:transparent';
        document.body.append(a);
      });
      await page.mouse.move(x === 4 ? 40 : x - 40, y === 4 ? 40 : y - 40);
      await page.mouse.move(x, y, { steps: 3 });
      await expect(cursor(page)).toHaveAttribute('data-state', 'label');
      await expect(page.locator('.vn-cursor__pill span')).toHaveText('ESTE ROTULO E LONGO'); // decode done
      await stable(page, '.vn-cursor__pill'); // lag done
      const r = await inside(page);
      expect(r.t, 'top').toBeGreaterThanOrEqual(0);
      expect(r.l, 'left').toBeGreaterThanOrEqual(0);
      expect(r.r, 'right').toBeLessThanOrEqual(r.w);
      expect(r.b, 'bottom').toBeLessThanOrEqual(r.h);
    });
  }
});

test.describe('cursor: labels never rest on noise', () => {
  test('moving fast between labelled targets resolves every label to its text within 600 ms', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await wake(page);
    await page.evaluate(() => {
      for (const [i, t] of ['SINAL', 'PROJETOS', 'CONVERSAR'].entries()) {
        const a = document.createElement('a');
        a.href = '#x';
        a.className = 'vn-test-label';
        a.setAttribute('data-cursor-label', t);
        a.textContent = t;
        a.style.cssText = `position:fixed;left:${100 + i * 220}px;top:500px;width:200px;height:60px;z-index:9000;background:#ccc`;
        document.body.append(a);
      }
    });
    const boxes = await page.locator('.vn-test-label').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().x + 100));
    const last = (await page.locator('.vn-test-label').last().getAttribute('data-cursor-label'))!;
    // Timing is measured in the page (the runner's wall clock flakes on slow machines): from the last pointer
    // move to the first frame whose label text equals the final label.
    await page.evaluate((want) => {
      const w = window as unknown as { __dec: { move: number; done: number | null } };
      w.__dec = { move: 0, done: null };
      addEventListener('pointermove', () => { w.__dec.move = performance.now(); w.__dec.done = null; }, { capture: true, passive: true });
      const span = document.querySelector('.vn-cursor__pill span')!;
      const f = () => {
        if (w.__dec.move && w.__dec.done === null && span.textContent === want) w.__dec.done = performance.now();
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }, last);
    for (let k = 0; k < 3; k++) for (const x of boxes) await page.mouse.move(x, 530, { steps: 2 });
    await expect(page.locator('.vn-cursor__pill span')).toHaveText(last);
    await page.waitForFunction(() => (window as unknown as { __dec: { done: number | null } }).__dec.done !== null);
    const dec = await page.evaluate(() => { const d = (window as unknown as { __dec: { move: number; done: number } }).__dec; return d.done - d.move; });
    expect(dec).toBeLessThanOrEqual(600);
  });

  test('the eyebrow scramble resolves under 600 ms and restores the exact text', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.mouse.move(500, 300);
    const eyebrow = page.locator('[data-fx=scramble]').first();
    await eyebrow.scrollIntoViewIfNeeded();
    const want = (await eyebrow.textContent())!;
    // Observer and clock live in the page: t0 = the pointer entering the eyebrow, t1 = the mutation that
    // restores the exact text after the noise was seen.
    await eyebrow.evaluate((el, text) => {
      const w = window as unknown as { __scr: { t0: number; t1: number; noisy: boolean } };
      w.__scr = { t0: 0, t1: 0, noisy: false };
      document.addEventListener('pointerover', (e) => { if (!w.__scr.t0 && el.contains(e.target as Node)) w.__scr.t0 = performance.now(); }, true);
      new MutationObserver(() => {
        if (!w.__scr.t0 || w.__scr.t1) return;
        if (el.textContent !== text) w.__scr.noisy = true;
        else if (w.__scr.noisy) w.__scr.t1 = performance.now();
      }).observe(el, { characterData: true, childList: true, subtree: true });
    }, want);
    const b = (await eyebrow.boundingBox())!;
    await page.mouse.move(b.x + 2, b.y + 2);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForFunction(() => (window as unknown as { __scr: { t1: number } }).__scr.t1 > 0);
    const scr = await page.evaluate(() => (window as unknown as { __scr: { t0: number; t1: number } }).__scr);
    expect(scr.t1 - scr.t0).toBeLessThanOrEqual(600);
    expect(await eyebrow.textContent()).toBe(want);
  });
});
