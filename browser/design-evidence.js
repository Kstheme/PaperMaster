import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// Opt-in evidence from the same fixtures that exercise the production UI.
export async function captureSurface(page, name, locator) {
  const dir = process.env.PAPERMASTER_DESIGN_EVIDENCE;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  const previous = page.viewportSize();
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(() => document.fonts.ready);
    if (locator) await locator.first().scrollIntoViewIfNeeded();
    else await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(dir, name + '-' + width + '.png'), animations: 'disabled' });
    if (process.env.PAPERMASTER_CHECK_LAYOUT) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 1) console.error(await page.evaluate(() => Array.from(document.querySelectorAll('body *'))
        .filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 18)
        .map(el => [el.tagName, el.className?.baseVal ?? el.className, Math.round(el.getBoundingClientRect().right)])));
      assert.ok(overflow <= 1, name + ' overflows viewport by ' + overflow + 'px at ' + width);
    }
  }
  await page.setViewportSize(previous);
}
