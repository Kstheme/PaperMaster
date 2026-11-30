import assert from 'node:assert/strict';

// Measure the text against the nearest opaque reading surface in the rendered page.
export async function assertReadable(locator) {
  const ratio = await locator.evaluate(element => {
    const luminance = rgb => {
      const [r, g, b] = rgb.match(/\d+/g).map(Number).map(channel => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    let surface = element;
    while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
    const ink = luminance(getComputedStyle(element).color);
    const paper = luminance(getComputedStyle(surface).backgroundColor);
    return (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
  });
  assert.ok(ratio >= 4.5, 'Reading contrast was ' + ratio.toFixed(2));
}
