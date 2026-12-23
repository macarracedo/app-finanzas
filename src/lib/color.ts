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

/** Picks the accent hex matching the resolved UI theme (`light` or `dark`). */
export function resolveAccentColor(
  theme: 'light' | 'dark',
  lightColor?: string | null,
  darkColor?: string | null,
): string {
  const light = (lightColor ?? '').trim();
  const dark = (darkColor ?? '').trim();
  if (theme === 'dark') {
    if (dark && isValidHexColor(dark)) return dark;
    if (light && isValidHexColor(light)) return deriveDarkAccent(light);
    return '';
  }
  return light && isValidHexColor(light) ? light : '';
}

/** Applies the theme-appropriate `--primary*` CSS tokens to `<html>`. */
export function applyAccentTheme(rawColor: string, resolvedTheme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const raw = rawColor.trim();
  const lum = relativeLuminance(raw);
  if (!raw || raw.toLowerCase() === '#1a73e8' || lum === null) {
    root.removeProperty('--primary');
    root.removeProperty('--primary-hover');
    root.removeProperty('--primary-container');
    root.removeProperty('--on-primary');
    root.removeProperty('--on-primary-container');
    return;
  }

  if (resolvedTheme === 'dark') {
    if (lum < 0.25) {
      root.setProperty('--primary', `color-mix(in srgb, ${raw} 42%, white)`);
      root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 28%, white)`);
      root.setProperty('--on-primary', '#0b0e14');
      root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 48%, #1b1d22)`);
      root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 20%, white)`);
    } else {
      root.setProperty('--primary', raw);
      root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 82%, white)`);
      root.setProperty('--on-primary', lum > 0.45 ? '#111318' : '#ffffff');
      root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 24%, #1b1d22)`);
      root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 65%, white)`);
    }
  } else {
    root.setProperty('--primary', raw);
    root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 82%, black)`);
    root.setProperty('--on-primary', lum > 0.55 ? '#111318' : '#ffffff');
    root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 12%, white)`);
    root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 82%, black)`);
  }
}
