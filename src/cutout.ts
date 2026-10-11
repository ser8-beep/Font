// Cutting one letter out of a picture of it on a plain background: an AI-made letter in the app,
// or a generated letter added to the repository (scripts/add-generated.ts). The letter is found
// with the same segmentation the app uses for kids' photos; near the edge, pale pixels (shadow or
// background showing through) fade out and the background colour is taken back out of what stays,
// so there is no light rim.
import type { Mask, RGBAImage } from './core/image';
import { analyse, cleanLetter } from './core/segment';

export interface Cutout {
  /** The letter's box, straight alpha. */
  image: RGBAImage;
  /** The letter's shape in the same box (0/1). */
  mask: Mask;
}

/** The one letter in `img`, or null when none is found. */
export function cutOut(img: RGBAImage): Cutout | null {
  const an = analyse(img, { expected: 1 });
  const blob = an.blobs[0];
  if (!blob) return null;
  const c = cleanLetter(img, an, blob, { bolder: 0, fillHoles: false });
  // The plain background colour, from the picture's top and bottom rows.
  let br = 0, bg = 0, bb = 0, bn = 0;
  for (let x = 0; x < img.width; x += 4) {
    for (const y of [0, img.height - 1]) {
      const i = (y * img.width + x) * 4;
      br += img.data[i]; bg += img.data[i + 1]; bb += img.data[i + 2]; bn++;
    }
  }
  br /= bn; bg /= bn; bb /= bn;
  const { x: bx, y: by, w, h } = c.box;
  const data = new Uint8ClampedArray(w * h * 4);
  // The picture keeps only what really differs from the background (the raw mask, inside the letter):
  // white gaps between pieces become see-through, while the outline stays the whole, gap-filled letter.
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = c.mask.data[i] & c.raw.data[i];
  // How far each pixel is inside (1 = on the edge), up to RIM + 1.
  const RIM = 2;
  const depth = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) depth[i] = on[i] ? RIM + 1 : 0;
  for (let d = 1; d <= RIM; d++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (depth[y * w + x] !== RIM + 1) continue;
        let edge = false;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h || depth[yy * w + xx] < d) edge = true;
          }
        }
        if (edge) depth[y * w + x] = d;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = ((y + by) * img.width + x + bx) * 4, o = i * 4;
      if (!depth[i]) continue;
      const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
      // Near the edge, how unlike the background a pixel is decides how much of it stays: a pale
      // shadow rim fades out, a piece's own colour stays.
      let a = 1;
      if (depth[i] <= RIM) {
        const d = Math.hypot(r - br, g - bg, b - bb);
        const lo = depth[i] === 1 ? 30 : 15, hi = depth[i] === 1 ? 110 : 70;
        a = Math.max(0, Math.min(1, (d - lo) / (hi - lo)));
      }
      // Take the background back out of partly covered pixels.
      const un = (v: number, k: number) => Math.max(0, Math.min(255, a > 0 ? (v - (1 - a) * k) / a : v));
      data[o] = un(r, br);
      data[o + 1] = un(g, bg);
      data[o + 2] = un(b, bb);
      data[o + 3] = Math.round(a * 255);
    }
  }
  return { image: { width: w, height: h, data }, mask: c.mask };
}
