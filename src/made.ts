// AI-made letters in the kid's own material. When every letter the kid photographed is made of one
// kind of thing (all chocolates, say), the rest of the alphabet can be made of that thing too
// instead of coming from the letter library: Claude names the material from the kid's letters
// (the viewer's `sample` capability), an image model draws each missing letter built from it
// (the Figma connector's generate_image, through the viewer's `mcp` capability), and each picture
// is cut out like a library letter. Only inside the claude.ai viewer, with the Figma connector;
// elsewhere the library fills in as before. A letter that can't be made comes from the library.
import { useEffect, useMemo, useState } from 'react';
import { verticalRange } from './core/alphabet';
import type { RGBAImage } from './core/image';
import { contoursToSvg, maskToGlyph } from './core/trace';
import { cutOut } from './cutout';
import { materialCanvas, type LetterGlyph } from './font';
import { CATEGORY_IDS, CATEGORY_LABELS } from './core/alphabet';
import { useCapability } from './host';

/** What the kid's letters are made of. */
export interface Made {
  /** A short plural name a kid would say: "chocolates". */
  material: string;
  /** Colours and kinds, for the image model: "milk and dark chocolate squares, gold foil truffles". */
  look: string;
  /** The library theme it is closest to (for the playground's pictures and any letter the AI can't make). */
  theme?: string;
}

/** Claude's reading of the kid's letters. */
export interface Reading extends Made {
  /** Every letter is made of the same kind of thing. */
  same: boolean;
}

const SERVER = 'Figma';
const TOOL = 'generate_image';
/** The Figma plan the pictures are made on (its AI credits pay for them). */
const PLAN = 'team::935093273391410319';
const MODEL = 'gemini-3.1-flash-lite-image';
/** Pictures made at once. */
const AT_ONCE = 3;

interface Mcp {
  callTool(server: string, tool: string, input?: unknown): Promise<{ content?: { type: string; data?: string; mimeType?: string }[] }>;
}
interface Sample {
  json<T>(input: string, options?: { images?: Blob[]; modelTier?: string; cache?: boolean | { gcTime: number } }): Promise<T>;
  limits(): Promise<{ images?: { maxCount: number } }>;
}

/** Whether this view can make letters: the viewer serves `mcp` (the connector may still say no). */
export function useCanMake(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let live = true;
    useCapability<Mcp>('mcp').then((m) => live && setCan(!!m));
    return () => {
      live = false;
    };
  }, []);
  return can;
}

function toBlob(c: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

const readings = new Map<string, Promise<Reading | null>>();

/** Asks Claude what the kid's letters are made of (once per set of letters), or null when it can't. */
export function readMaterial(sig: string, letters: LetterGlyph[]): Promise<Reading | null> {
  let p = readings.get(sig);
  if (!p) {
    p = (async () => {
      const sample = await useCapability<Sample>('sample');
      if (!sample) return null;
      const max = (await sample.limits().catch(() => null))?.images?.maxCount ?? 0;
      if (!max) return null;
      const photos = letters.filter((g) => g.picture.kind === 'photo').slice(0, Math.min(max, 6));
      const images = (await Promise.all(photos.map((g) => toBlob(materialCanvas(g))))).filter((b): b is Blob => !!b);
      if (!images.length) return null;
      const r = await sample.json<Partial<Reading>>(
        `These ${images.length} pictures are letters (${photos.map((g) => g.char).join(', ')}) that a child built out of real objects and photographed, each cut out of the photo. ` +
          'Say what they are made of. Reply with only a JSON object {"same": boolean, "material": string, "look": string, "theme": string}. ' +
          '"same": true when every letter is made of the same kind of thing (all chocolates, all pencils, all LEGO bricks), even if the pieces differ in colour or shape; false when the letters use different kinds of things. ' +
          '"material": what the letters are made of, as a short plural phrase a child would say ("chocolates", "LEGO bricks", "pencil shavings"); when they are mixed, the main one. ' +
          '"look": one short phrase for an artist to match them: the kinds of pieces and their colours ("milk and dark chocolate squares, gold foil-wrapped truffles"). ' +
          `"theme": the one of these themes the material belongs to best, by id: ${CATEGORY_IDS.map((id) => `${id} (${CATEGORY_LABELS[id].description})`).join('; ')}.`,
        { images, modelTier: 'quick', cache: { gcTime: 86400000 } },
      ).catch(() => null);
      if (!r || typeof r.material !== 'string' || !r.material.trim()) return null;
      const theme = CATEGORY_IDS.includes(String(r.theme)) ? String(r.theme) : undefined;
      return { same: r.same === true, material: r.material.trim().slice(0, 60), look: String(r.look ?? '').trim().slice(0, 160), theme };
    })();
    readings.set(sig, p);
    p.then((r) => r || readings.delete(sig));
  }
  return p;
}

function prompt(ch: string, made: Made, take: number): string {
  const which = /[A-Z]/.test(ch) ? `capital letter ${ch}` : `lowercase letter ${ch}`;
  const of = made.look ? `${made.material} (${made.look})` : made.material;
  return (
    `Overhead studio photograph of the ${which} built only from real ${of}, laid flat on a seamless pure white background. ` +
    `Every part of the letter is made of ${made.material}; nothing else. ` +
    'Soft diffused daylight from the upper left, faint natural contact shadows, sharp focus, true-to-life colour and texture, the letter centred with generous white margin. ' +
    'A real photograph of real objects — not an illustration, not a 3D render, no text, no other letters.' +
    (take ? ` Arrangement number ${take + 1}: lay the pieces out differently from before.` : '')
  );
}

async function decode(data: string, type: string): Promise<RGBAImage> {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: d.data };
}

/** The picture cut out as a font letter (like a library letter), or null when no letter is found. */
export function madeGlyph(img: RGBAImage, ch: string, made: Made, id: string): LetterGlyph | null {
  const cut = cutOut(img);
  if (!cut) return null;
  const o = maskToGlyph(cut.mask, verticalRange(ch));
  if (!o) return null;
  // Only the traced part goes in (maskToGlyph drops specks), so the picture matches the outline.
  const s = o.source;
  const image: RGBAImage = { width: s.w, height: s.h, data: new Uint8ClampedArray(s.w * s.h * 4) };
  for (let y = 0; y < s.h; y++) {
    const from = ((s.y + y) * cut.image.width + s.x) * 4;
    image.data.set(cut.image.data.subarray(from, from + s.w * 4), y * s.w * 4);
  }
  return {
    id,
    char: ch,
    outline: { ...o, source: { x: 0, y: 0, w: s.w, h: s.h } },
    svg: contoursToSvg(o.contours),
    generated: true,
    picture: { kind: 'art', image, objects: made.material, from: `AI-made ${made.material}` },
  };
}

/** Codes that mean no letter can be made in this view, so there is no point asking for more. */
const BLOCKING = new Set(['unavailable', 'not_granted', 'capability_disabled', 'capability_removed', 'server_not_connected', 'needs_reauth', 'not_in_manifest', 'blocked_by_policy', 'approval_required', 'selection_required', 'consent_required']);

type Result = LetterGlyph | { failed: string };
const made = new Map<string, Promise<Result>>();
const done = new Map<string, Result>();
const queue: (() => void)[] = [];
let running = 0;
/** Why no letter can be made in this view (set by the first call that says so), or null. */
let blockedBy: string | null = null;
let anyMade = false;

function next() {
  while (running < AT_ONCE && queue.length) {
    running++;
    queue.shift()!();
  }
}

/** Makes one letter (once per material, letter and take); pictures are made a few at a time. */
function makeLetter(ch: string, m: Made, take: number): Promise<Result> {
  const key = `${m.material}|${m.look}|${ch}|${take}`;
  let p = made.get(key);
  if (!p) {
    p = new Promise<Result>((res) => {
      queue.push(async () => {
        let out: Result;
        try {
          if (blockedBy) throw { code: blockedBy };
          const mcp = await useCapability<Mcp>('mcp');
          if (!mcp) throw { code: 'unavailable' };
          const r = await mcp.callTool(SERVER, TOOL, { prompt: prompt(ch, m, take), planKey: PLAN, model: MODEL, width: 512, height: 512 });
          const pic = r.content?.find((b) => b.type === 'image' && b.data);
          if (!pic?.data) throw { code: 'no_picture' };
          out = madeGlyph(await decode(pic.data, pic.mimeType || 'image/jpeg'), ch, m, `ai|${key}`) ?? { failed: 'no_letter' };
          if (!('failed' in out)) anyMade = true;
        } catch (e) {
          const code = String((e as { code?: string })?.code ?? 'failed');
          out = { failed: code };
          // A tool error before any letter was made (the plan or the model refused): stop asking.
          if (BLOCKING.has(code) || (code === 'tool_error' && !anyMade)) blockedBy = code;
        }
        done.set(key, out);
        res(out);
        running--;
        next();
      });
      next();
    });
    made.set(key, p);
  }
  return p;
}

export interface MadeLetters {
  /** Letters made so far. */
  letters: Map<string, LetterGlyph>;
  /** Letters that couldn't be made (the library fills them in), with why. */
  failed: Map<string, string>;
  /** Why nothing can be made at all (the connector is missing or refused), or null. */
  blocked: string | null;
}


/** Makes `chars` from `m` while `enabled`; `takes` counts "Try another" presses per letter. */
export function useMadeLetters(m: Made | null, chars: string[], takes: Record<string, number>, enabled: boolean): MadeLetters {
  const [tick, setTick] = useState(0);
  const wanted = useMemo(() => (m ? chars.map((ch) => ({ ch, take: takes[ch] ?? 0 })) : []), [m, chars, takes]);
  const keyOf = (ch: string, take: number) => `${m!.material}|${m!.look}|${ch}|${take}`;
  useEffect(() => {
    if (!enabled || !m) return;
    let live = true;
    for (const { ch, take } of wanted) {
      const k = keyOf(ch, take);
      const had = done.get(k);
      // A letter that failed for a passing reason is tried again on the next pass (not a blocked one).
      if (had && 'failed' in had && !blockedBy) {
        done.delete(k);
        made.delete(k);
      } else if (had) continue;
      makeLetter(ch, m, take).then(() => live && setTick((t) => t + 1));
    }
    return () => {
      live = false;
    };
    // keyOf only reads m.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, m, wanted]);
  return useMemo(() => {
    const letters = new Map<string, LetterGlyph>();
    const failed = new Map<string, string>();
    let blocked: string | null = null;
    if (m) {
      for (const { ch, take } of wanted) {
        const r = done.get(keyOf(ch, take));
        if (!r) continue;
        if ('failed' in r) failed.set(ch, r.failed);
        else letters.set(ch, r);
      }
      blocked = blockedBy;
    }
    return { letters, failed, blocked };
    // tick: a letter arrived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m, wanted, tick]);
}
