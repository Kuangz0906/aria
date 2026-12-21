export interface CoverColor {
  r: number;
  g: number;
  b: number;
}

interface Bucket {
  weight: number;
  r: number;
  g: number;
  b: number;
  count: number;
}

const BUCKET_COUNT = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === rn) hue = ((gn - bn) / delta) % 6;
  else if (max === gn) hue = (bn - rn) / delta + 2;
  else hue = (rn - gn) / delta + 4;
  hue /= 6;
  if (hue < 0) hue += 1;
  return [hue, saturation, lightness];
}

function hslToRgb(h: number, s: number, l: number): CoverColor {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h * 6;
  const x = chroma * (1 - Math.abs((hp % 2) - 1));
  const m = l - chroma / 2;
  let rp: number;
  let gp: number;
  let bp: number;
  if (hp < 1) [rp, gp, bp] = [chroma, x, 0];
  else if (hp < 2) [rp, gp, bp] = [x, chroma, 0];
  else if (hp < 3) [rp, gp, bp] = [0, chroma, x];
  else if (hp < 4) [rp, gp, bp] = [0, x, chroma];
  else if (hp < 5) [rp, gp, bp] = [x, 0, chroma];
  else [rp, gp, bp] = [chroma, 0, x];
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function extractCoverColor(data: Uint8ClampedArray, step = 4): CoverColor | null {
  const buckets: Bucket[] = Array.from({ length: BUCKET_COUNT }, () => ({
    weight: 0,
    r: 0,
    g: 0,
    b: 0,
    count: 0,
  }));

  for (let i = 0; i + 3 < data.length; i += 4 * step) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [hue, saturation, lightness] = rgbToHsl(r, g, b);
    if (lightness < 0.08 || lightness > 0.92 || saturation < 0.12) continue;
    const index = clamp(Math.floor(hue * BUCKET_COUNT), 0, BUCKET_COUNT - 1);
    const weight = saturation * (1 - Math.abs(lightness - 0.5) * 2 + 0.3);
    const bucket = buckets[index];
    bucket.weight += weight;
    bucket.r += r * weight;
    bucket.g += g * weight;
    bucket.b += b * weight;
    bucket.count += 1;
  }

  let best: Bucket | null = null;
  for (const bucket of buckets) {
    if (bucket.count === 0) continue;
    if (best === null || bucket.weight > best.weight) best = bucket;
  }
  if (best === null) return null;

  const r = best.r / best.weight;
  const g = best.g / best.weight;
  const b = best.b / best.weight;
  const [hue, saturation, lightness] = rgbToHsl(r, g, b);
  return hslToRgb(hue, clamp(saturation, 0.35, 1), clamp(lightness, 0.42, 0.68));
}

export function coverColorCss(color: CoverColor | null): string {
  if (color === null) return '';
  return `${color.r} ${color.g} ${color.b}`;
}
