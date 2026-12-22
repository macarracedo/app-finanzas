const HEX_RE = /^#([0-9a-fA-F]{6})$/;

export function isValidHexColor(raw: string): boolean {
  return HEX_RE.test(raw.trim());
}

function parseRgb(hex: string): [number, number, number] | null {
  const m = hex.trim().match(HEX_RE);
  if (!m) return null;
  return [
    parseInt(m[1].slice(0, 2), 16),
    parseInt(m[1].slice(2, 4), 16),
    parseInt(m[1].slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function relativeLuminance(hex: string): number | null {
  const rgb = parseRgb(hex);
  if (!rgb) return null;
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function mixHex(hex: string, target: [number, number, number], ratio: number): string {
  const rgb = parseRgb(hex);
  if (!rgb) return hex;
  return toHex(
    rgb[0] * ratio + target[0] * (1 - ratio),
    rgb[1] * ratio + target[1] * (1 - ratio),
    rgb[2] * ratio + target[2] * (1 - ratio),
  );
}

/** Derives a readable dark-mode accent hex from a light-mode accent hex. */
export function deriveDarkAccent(lightHex: string): string {
  const clean = lightHex.trim().toUpperCase();
  const lum = relativeLuminance(clean);
  if (lum === null) return '';
  if (lum < 0.25) return mixHex(clean, [255, 255, 255], 0.42);
  return clean;
}

/** Derives a readable light-mode accent hex from a dark-mode accent hex. */
export function deriveLightAccent(darkHex: string): string {
  const clean = darkHex.trim().toUpperCase();
  const lum = relativeLuminance(clean);
  if (lum === null) return '';
  if (lum > 0.55) return mixHex(clean, [0, 0, 0], 0.58);
  return clean;
}
