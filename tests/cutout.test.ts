import { describe, expect, it } from 'vitest';
import { cutOut } from '../src/cutout';

/** A brown block letter (an L) on white, with a pale grey shadow ring around it. */
function picture() {
  const w = 120, h = 120, data = new Uint8ClampedArray(w * h * 4);
  const inL = (x: number, y: number) => (x >= 40 && x < 56 && y >= 25 && y < 95) || (x >= 40 && x < 85 && y >= 79 && y < 95);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c = [250, 250, 250];
      if (inL(x, y)) c = [110, 60, 30];
      else if (inL(x - 1, y) || inL(x + 1, y) || inL(x, y - 1) || inL(x, y + 1)) c = [222, 220, 216];
      data.set([...c, 255], i);
    }
  }
  return { width: w, height: h, data };
}

describe('cutOut', () => {
  it('cuts the letter out without a pale rim', () => {
    const cut = cutOut(picture());
    expect(cut).not.toBeNull();
    const { image } = cut!;
    let pale = 0, solid = 0;
    for (let i = 0; i < image.width * image.height; i++) {
      const [r, g, b, a] = image.data.subarray(i * 4, i * 4 + 4);
      if (a > 128 && r > 200 && g > 200 && b > 200) pale++;
      if (a === 255 && Math.abs(r - 110) < 12 && Math.abs(g - 60) < 12) solid++;
    }
    expect(pale).toBe(0);
    expect(solid).toBeGreaterThan(1200);
    // The letter is about 45 x 70; its box hugs it.
    expect(image.width).toBeLessThan(65);
    expect(image.height).toBeLessThan(90);
  });

  it('finds nothing on a blank picture', () => {
    const w = 60, data = new Uint8ClampedArray(w * w * 4).fill(250);
    expect(cutOut({ width: w, height: w, data })).toBeNull();
  });
});
