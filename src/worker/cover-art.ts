export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 630;
export const MAX_SHAPES = 32;

export const MOTIFS = [
  "library",
  "city",
  "orbit",
  "landscape",
  "arcade",
  "studio",
  "custom",
] as const;

export const LAYOUTS = ["left", "center", "right"] as const;
export const SHAPE_KINDS = ["ellipse", "rect", "triangle", "line"] as const;

export type DirectionMotif = (typeof MOTIFS)[number];
export type DirectionLayout = (typeof LAYOUTS)[number];
export type DirectionShapeKind = (typeof SHAPE_KINDS)[number];
export type DirectionPalette = [string, string, string, string, string];

export interface DirectionShape {
  kind: DirectionShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  color: 0 | 1 | 2 | 3 | 4;
}

export interface Direction {
  motif: DirectionMotif;
  layout: DirectionLayout;
  palette: DirectionPalette;
  seed: number;
  shapes?: DirectionShape[];
}

export const directionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["motif", "layout", "palette", "seed"],
  properties: {
    motif: {
      type: "string",
      enum: [...MOTIFS],
      description:
        "Illustration scene motif. Use 'custom' to compose freely using the shapes array.",
    },
    layout: {
      type: "string",
      enum: [...LAYOUTS],
      description: "Primary visual focal placement across the 1200x630 canvas.",
    },
    palette: {
      type: "array",
      minItems: 5,
      maxItems: 5,
      items: {
        type: "string",
        pattern: "^#[0-9A-Fa-f]{6}$",
      },
      description:
        "Five #RRGGBB hex colors in order: [background, ink, primary, secondary, highlight].",
    },
    seed: {
      type: "integer",
      minimum: 0,
      maximum: 65535,
      description: "Deterministic variation seed (0..65535).",
    },
    shapes: {
      type: "array",
      maxItems: MAX_SHAPES,
      description:
        "Optional geometric shapes (required with at least 1 shape when motif is 'custom'). Coordinates are top-left (x, y) with size (w, h).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "x", "y", "w", "h", "color"],
        properties: {
          kind: { type: "string", enum: [...SHAPE_KINDS] },
          x: { type: "integer", minimum: 0, maximum: COVER_WIDTH },
          y: { type: "integer", minimum: 0, maximum: COVER_HEIGHT },
          w: { type: "integer", minimum: 1, maximum: COVER_WIDTH },
          h: { type: "integer", minimum: 1, maximum: COVER_HEIGHT },
          color: { type: "integer", minimum: 0, maximum: 4 },
        },
      },
    },
  },
} as const;

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const MOTIF_SET = new Set<string>(MOTIFS);
const LAYOUT_SET = new Set<string>(LAYOUTS);
const SHAPE_KIND_SET = new Set<string>(SHAPE_KINDS);
const DIRECTION_KEYS = new Set(["motif", "layout", "palette", "seed", "shapes"]);
const SHAPE_KEYS = new Set(["kind", "x", "y", "w", "h", "color"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

export function parseDirection(input: unknown): Direction | null {
  if (!isPlainObject(input)) return null;

  for (const key of Object.keys(input)) {
    if (!DIRECTION_KEYS.has(key)) return null;
  }

  const rawMotif = input.motif;
  if (typeof rawMotif !== "string" || !MOTIF_SET.has(rawMotif)) return null;
  const motif = rawMotif as DirectionMotif;

  const rawLayout = input.layout;
  if (typeof rawLayout !== "string" || !LAYOUT_SET.has(rawLayout)) return null;
  const layout = rawLayout as DirectionLayout;

  const rawPalette = input.palette;
  if (!Array.isArray(rawPalette) || rawPalette.length !== 5) return null;
  const paletteColors: string[] = [];
  for (let i = 0; i < 5; i++) {
    const c = rawPalette[i];
    if (typeof c !== "string" || !HEX_COLOR_RE.test(c)) return null;
    paletteColors.push(c.toUpperCase());
  }
  const palette = paletteColors as DirectionPalette;

  if (!isIntInRange(input.seed, 0, 65535)) return null;
  const seed = normZero(input.seed);

  let shapes: DirectionShape[] | undefined;
  if (input.shapes !== undefined) {
    if (!Array.isArray(input.shapes) || input.shapes.length > MAX_SHAPES) {
      return null;
    }
    const parsedShapes: DirectionShape[] = [];
    for (let i = 0; i < input.shapes.length; i++) {
      const item = input.shapes[i];
      if (!isPlainObject(item)) return null;
      const keys = Object.keys(item);
      if (keys.length !== 6) return null;
      for (const k of keys) {
        if (!SHAPE_KEYS.has(k)) return null;
      }
      if (typeof item.kind !== "string" || !SHAPE_KIND_SET.has(item.kind)) {
        return null;
      }
      if (
        !isIntInRange(item.x, 0, COVER_WIDTH) ||
        !isIntInRange(item.y, 0, COVER_HEIGHT) ||
        !isIntInRange(item.w, 1, COVER_WIDTH) ||
        !isIntInRange(item.h, 1, COVER_HEIGHT) ||
        !isIntInRange(item.color, 0, 4)
      ) {
        return null;
      }
      parsedShapes.push({
        kind: item.kind as DirectionShapeKind,
        x: normZero(item.x),
        y: normZero(item.y),
        w: item.w,
        h: item.h,
        color: normZero(item.color) as 0 | 1 | 2 | 3 | 4,
      });
    }
    shapes = parsedShapes;
  }

  if (motif === "custom" && (!shapes || shapes.length < 1)) {
    return null;
  }

  const result: Direction = { motif, layout, palette, seed };
  if (shapes && shapes.length > 0) {
    result.shapes = shapes;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Color & PRNG helpers
// ---------------------------------------------------------------------------

type RGB = readonly [number, number, number];

function parseHex(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const inv = 1 - k;
  return [
    Math.round(a[0] * inv + b[0] * k),
    Math.round(a[1] * inv + b[1] * k),
    Math.round(a[2] * inv + b[2] * k),
  ];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = (seed >>> 0) || 0x9e3779b9;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }
}

function hashSeed(direction: Direction): number {
  let h = (direction.seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < direction.motif.length; i++) {
    h = Math.imul(h ^ direction.motif.charCodeAt(i), 0x01000193) >>> 0;
  }
  for (let i = 0; i < direction.layout.length; i++) {
    h = Math.imul(h ^ direction.layout.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Anti-aliased RGB Canvas
// ---------------------------------------------------------------------------

class Canvas {
  readonly width = COVER_WIDTH;
  readonly height = COVER_HEIGHT;
  readonly data = new Uint8Array(COVER_WIDTH * COVER_HEIGHT * 3);

  private blendAt(idx: number, c: RGB, a: number): void {
    if (a <= 0) return;
    if (a >= 0.999) {
      this.data[idx] = c[0];
      this.data[idx + 1] = c[1];
      this.data[idx + 2] = c[2];
      return;
    }
    const inv = 1 - a;
    this.data[idx] = Math.round(this.data[idx]! * inv + c[0] * a);
    this.data[idx + 1] = Math.round(this.data[idx + 1]! * inv + c[1] * a);
    this.data[idx + 2] = Math.round(this.data[idx + 2]! * inv + c[2] * a);
  }

  fillGradientV(y0: number, y1: number, top: RGB, bot: RGB): void {
    const startY = clamp(Math.floor(y0), 0, this.height);
    const endY = clamp(Math.ceil(y1), 0, this.height);
    const span = Math.max(1, y1 - y0);
    for (let y = startY; y < endY; y++) {
      const t = clamp((y - y0) / span, 0, 1);
      const r = Math.round(top[0] + (bot[0] - top[0]) * t);
      const g = Math.round(top[1] + (bot[1] - top[1]) * t);
      const b = Math.round(top[2] + (bot[2] - top[2]) * t);
      let idx = y * this.width * 3;
      const rowEnd = idx + this.width * 3;
      while (idx < rowEnd) {
        this.data[idx++] = r;
        this.data[idx++] = g;
        this.data[idx++] = b;
      }
    }
  }

  fillRadialGlow(cx: number, cy: number, radius: number, c: RGB, maxAlpha: number): void {
    if (radius <= 0 || maxAlpha <= 0) return;
    const x0 = clamp(Math.floor(cx - radius), 0, this.width);
    const x1 = clamp(Math.ceil(cx + radius), 0, this.width);
    const y0 = clamp(Math.floor(cy - radius), 0, this.height);
    const y1 = clamp(Math.ceil(cy + radius), 0, this.height);
    const invR = 1 / radius;
    for (let y = y0; y < y1; y++) {
      const dy = (y + 0.5 - cy) * invR;
      const dy2 = dy * dy;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < x1; x++) {
        const dx = (x + 0.5 - cx) * invR;
        const d2 = dx * dx + dy2;
        if (d2 < 1) {
          const falloff = 1 - Math.sqrt(d2);
          this.blendAt(idx, c, falloff * falloff * maxAlpha);
        }
        idx += 3;
      }
    }
  }

  fillRect(x: number, y: number, w: number, h: number, c: RGB, alpha = 1): void {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const x0 = clamp(Math.floor(x), 0, this.width);
    const x1 = clamp(Math.ceil(x + w), 0, this.width);
    const y0 = clamp(Math.floor(y), 0, this.height);
    const y1 = clamp(Math.ceil(y + h), 0, this.height);
    for (let py = y0; py < y1; py++) {
      let idx = (py * this.width + x0) * 3;
      for (let px = x0; px < x1; px++) {
        this.blendAt(idx, c, alpha);
        idx += 3;
      }
    }
  }

  fillRoundRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    c: RGB,
    alpha = 1,
  ): void {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    const r = clamp(radius, 0, Math.min(w, h) * 0.5);
    const x0 = clamp(Math.floor(x - 1), 0, this.width);
    const x1 = clamp(Math.ceil(x + w + 1), 0, this.width);
    const y0 = clamp(Math.floor(y - 1), 0, this.height);
    const y1 = clamp(Math.ceil(y + h + 1), 0, this.height);
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const bx = w * 0.5 - r;
    const by = h * 0.5 - r;
    for (let py = y0; py < y1; py++) {
      const qy = Math.abs(py + 0.5 - cy) - by;
      let idx = (py * this.width + x0) * 3;
      for (let px = x0; px < x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - bx;
        const outX = qx > 0 ? qx : 0;
        const outY = qy > 0 ? qy : 0;
        const dist = Math.hypot(outX, outY) + Math.min(Math.max(qx, qy), 0) - r;
        if (dist < 0.75) {
          const cov = clamp(0.5 - dist, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  fillCircle(cx: number, cy: number, r: number, c: RGB, alpha = 1): void {
    if (r <= 0 || alpha <= 0) return;
    const x0 = clamp(Math.floor(cx - r - 1), 0, this.width);
    const x1 = clamp(Math.ceil(cx + r + 1), 0, this.width);
    const y0 = clamp(Math.floor(cy - r - 1), 0, this.height);
    const y1 = clamp(Math.ceil(cy + r + 1), 0, this.height);
    for (let y = y0; y < y1; y++) {
      const dy = y + 0.5 - cy;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - cx;
        const dist = Math.hypot(dx, dy) - r;
        if (dist < 0.75) {
          const cov = clamp(0.5 - dist, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, alpha = 1): void {
    if (rx <= 0 || ry <= 0 || alpha <= 0) return;
    const x0 = clamp(Math.floor(cx - rx - 1), 0, this.width);
    const x1 = clamp(Math.ceil(cx + rx + 1), 0, this.width);
    const y0 = clamp(Math.floor(cy - ry - 1), 0, this.height);
    const y1 = clamp(Math.ceil(cy + ry + 1), 0, this.height);
    const invRx = 1 / rx;
    const invRy = 1 / ry;
    const scale = Math.min(rx, ry);
    for (let y = y0; y < y1; y++) {
      const ny = (y + 0.5 - cy) * invRy;
      const ny2 = ny * ny;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < x1; x++) {
        const nx = (x + 0.5 - cx) * invRx;
        const d = (Math.sqrt(nx * nx + ny2) - 1) * scale;
        if (d < 0.75) {
          const cov = clamp(0.5 - d, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  strokeTiltedRing(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    thickness: number,
    tiltRad: number,
    c: RGB,
    alpha = 1,
    half: "all" | "front" | "back" = "all",
  ): void {
    const pad = Math.max(rx, ry) + thickness + 2;
    const x0 = clamp(Math.floor(cx - pad), 0, this.width);
    const x1 = clamp(Math.ceil(cx + pad), 0, this.width);
    const y0 = clamp(Math.floor(cy - pad), 0, this.height);
    const y1 = clamp(Math.ceil(cy + pad), 0, this.height);
    const cos = Math.cos(-tiltRad);
    const sin = Math.sin(-tiltRad);
    const halfT = thickness * 0.5;
    const invRx = 1 / rx;
    const invRy = 1 / ry;
    const scale = Math.min(rx, ry);
    for (let y = y0; y < y1; y++) {
      const dy = y + 0.5 - cy;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - cx;
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        if (half === "front" && ly < 0) {
          idx += 3;
          continue;
        }
        if (half === "back" && ly >= 0) {
          idx += 3;
          continue;
        }
        const nx = lx * invRx;
        const ny = ly * invRy;
        const k = Math.sqrt(nx * nx + ny * ny);
        const dist = Math.abs(k - 1) * scale - halfT;
        if (dist < 0.75) {
          const cov = clamp(0.5 - dist, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    thickness: number,
    c: RGB,
    alpha = 1,
  ): void {
    if (thickness <= 0 || alpha <= 0) return;
    const r = thickness * 0.5;
    const x0 = clamp(Math.floor(Math.min(x1, x2) - r - 1), 0, this.width);
    const xMax = clamp(Math.ceil(Math.max(x1, x2) + r + 1), 0, this.width);
    const y0 = clamp(Math.floor(Math.min(y1, y2) - r - 1), 0, this.height);
    const yMax = clamp(Math.ceil(Math.max(y1, y2) + r + 1), 0, this.height);
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    for (let y = y0; y < yMax; y++) {
      const py = y + 0.5 - y1;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < xMax; x++) {
        const px = x + 0.5 - x1;
        const t = len2 > 0 ? clamp((px * vx + py * vy) / len2, 0, 1) : 0;
        const dist = Math.hypot(px - vx * t, py - vy * t) - r;
        if (dist < 0.75) {
          const cov = clamp(0.5 - dist, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  fillTriangle(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    c: RGB,
    alpha = 1,
  ): void {
    if (alpha <= 0) return;
    const area = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
    if (Math.abs(area) < 0.01) return;
    const sign = area > 0 ? 1 : -1;
    const x0 = clamp(Math.floor(Math.min(x1, x2, x3)), 0, this.width);
    const xMax = clamp(Math.ceil(Math.max(x1, x2, x3)), 0, this.width);
    const y0 = clamp(Math.floor(Math.min(y1, y2, y3)), 0, this.height);
    const yMax = clamp(Math.ceil(Math.max(y1, y2, y3)), 0, this.height);

    const e12 = Math.hypot(x2 - x1, y2 - y1) || 1;
    const e23 = Math.hypot(x3 - x2, y3 - y2) || 1;
    const e31 = Math.hypot(x1 - x3, y1 - y3) || 1;

    for (let y = y0; y < yMax; y++) {
      const py = y + 0.5;
      let idx = (y * this.width + x0) * 3;
      for (let x = x0; x < xMax; x++) {
        const px = x + 0.5;
        const d1 = (((px - x1) * (y2 - y1) - (py - y1) * (x2 - x1)) * -sign) / e12;
        const d2 = (((px - x2) * (y3 - y2) - (py - y2) * (x3 - x2)) * -sign) / e23;
        const d3 = (((px - x3) * (y1 - y3) - (py - y3) * (x1 - x3)) * -sign) / e31;
        const minD = Math.min(d1, d2, d3);
        if (minD > -0.75) {
          const cov = clamp(minD + 0.5, 0, 1);
          this.blendAt(idx, c, cov * alpha);
        }
        idx += 3;
      }
    }
  }

  fillQuad(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    x4: number,
    y4: number,
    c: RGB,
    alpha = 1,
  ): void {
    this.fillTriangle(x1, y1, x2, y2, x3, y3, c, alpha);
    this.fillTriangle(x1, y1, x3, y3, x4, y4, c, alpha);
  }

  fillWaveBelow(
    yBase: number,
    amp1: number,
    freq1: number,
    phase1: number,
    amp2: number,
    freq2: number,
    phase2: number,
    c: RGB,
    alpha = 1,
    yBottom = COVER_HEIGHT,
  ): void {
    const endY = clamp(Math.ceil(yBottom), 0, this.height);
    for (let x = 0; x < this.width; x++) {
      const ridge =
        yBase +
        Math.sin(x * freq1 + phase1) * amp1 +
        Math.cos(x * freq2 + phase2) * amp2;
      const topY = clamp(Math.floor(ridge), 0, endY);
      const frac = clamp(1 - (ridge - topY), 0, 1);
      if (topY < endY && frac > 0) {
        this.blendAt((topY * this.width + x) * 3, c, frac * alpha);
      }
      for (let y = topY + 1; y < endY; y++) {
        this.blendAt((y * this.width + x) * 3, c, alpha);
      }
    }
  }

  fillSparkle(cx: number, cy: number, r: number, c: RGB, alpha = 1): void {
    this.fillTriangle(cx, cy - r, cx + r * 0.24, cy, cx - r * 0.24, cy, c, alpha);
    this.fillTriangle(cx, cy + r, cx - r * 0.24, cy, cx + r * 0.24, cy, c, alpha);
    this.fillTriangle(cx - r, cy, cx, cy - r * 0.24, cx, cy + r * 0.24, c, alpha);
    this.fillTriangle(cx + r, cy, cx, cy + r * 0.24, cx, cy - r * 0.24, c, alpha);
  }
}

// ---------------------------------------------------------------------------
// Palette theme helper & layout anchors
// ---------------------------------------------------------------------------

interface Theme {
  bg: RGB;
  ink: RGB;
  primary: RGB;
  secondary: RGB;
  highlight: RGB;
  raw: readonly [RGB, RGB, RGB, RGB, RGB];
}

function makeTheme(palette: DirectionPalette): Theme {
  const raw: [RGB, RGB, RGB, RGB, RGB] = [
    parseHex(palette[0]),
    parseHex(palette[1]),
    parseHex(palette[2]),
    parseHex(palette[3]),
    parseHex(palette[4]),
  ];
  return {
    bg: raw[0],
    ink: raw[1],
    primary: raw[2],
    secondary: raw[3],
    highlight: raw[4],
    raw,
  };
}

function focalAnchor(layout: DirectionLayout): { heroX: number; altX: number } {
  if (layout === "left") return { heroX: 390, altX: 890 };
  if (layout === "right") return { heroX: 810, altX: 310 };
  return { heroX: 600, altX: 600 };
}

// ---------------------------------------------------------------------------
// Motif renderers
// ---------------------------------------------------------------------------

function drawBackdropAtmosphere(
  cv: Canvas,
  t: Theme,
  heroX: number,
  heroY: number,
  rng: Rng,
  topMix: RGB,
  botMix: RGB,
): void {
  cv.fillGradientV(0, COVER_HEIGHT, topMix, botMix);
  cv.fillRadialGlow(heroX, heroY, 390, t.highlight, 0.16);
  cv.fillRadialGlow(heroX, heroY, 220, t.primary, 0.1);
  // Subtle geometric editorial grid dots in negative space
  const dotColor = mix(t.bg, t.ink, 0.22);
  const step = 42;
  const offsetX = rng.int(12, 32);
  for (let y = 36; y < COVER_HEIGHT - 36; y += step) {
    for (let x = offsetX; x < COVER_WIDTH - 24; x += step) {
      const dist = Math.hypot(x - heroX, y - heroY);
      if (dist > 280 && dist < 580) {
        cv.fillCircle(x, y, 1.4, dotColor, 0.28);
      }
    }
  }
}

function renderLibrary(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);
  const wallTop = mix(t.bg, t.secondary, 0.14);
  const wallBot = mix(t.bg, t.ink, 0.18);
  drawBackdropAtmosphere(cv, t, heroX, 290, rng, wallTop, wallBot);

  // Subtle architectural arched reading-room window behind hero
  const archW = 360;
  const archX = heroX - archW * 0.5;
  const archColor = mix(t.bg, t.highlight, 0.14);
  cv.fillCircle(heroX, 240, archW * 0.5, archColor, 0.55);
  cv.fillRect(archX, 240, archW, 250, archColor, 0.55);
  // Window mullions
  const mullion = mix(t.bg, t.ink, 0.2);
  cv.fillRect(heroX - 3, 62, 6, 420, mullion, 0.35);
  cv.fillRect(archX + 12, 240, archW - 24, 5, mullion, 0.35);
  cv.fillRect(archX + 12, 345, archW - 24, 5, mullion, 0.35);

  // Secondary subtle bookshelf silhouette on alternate side for left/right layouts
  if (layout !== "center") {
    const sx = altX - 125;
    const shelfTint = mix(t.bg, t.ink, 0.16);
    cv.fillRoundRect(sx, 155, 250, 320, 14, shelfTint, 0.6);
    for (let row = 0; row < 3; row++) {
      const ry = 235 + row * 82;
      cv.fillRect(sx + 16, ry, 218, 8, mix(t.bg, t.ink, 0.28), 0.7);
      let bx = sx + 22;
      while (bx < sx + 215) {
        const bw = rng.int(16, 28);
        const bh = rng.int(44, 64);
        if (bx + bw > sx + 230) break;
        const bc = rng.pick([
          mix(t.bg, t.primary, 0.25),
          mix(t.bg, t.secondary, 0.28),
          mix(t.bg, t.ink, 0.26),
        ]);
        cv.fillRoundRect(bx, ry - bh, bw, bh, 3, bc, 0.65);
        bx += bw + 4;
      }
    }
  }

  // Desk surface
  const deskY = 472;
  cv.fillRect(0, deskY, COVER_WIDTH, COVER_HEIGHT - deskY, mix(t.ink, t.bg, 0.28), 1);
  cv.fillRect(0, deskY, COVER_WIDTH, 6, mix(t.secondary, t.highlight, 0.35), 0.7);
  // Grounded drop shadow under hero objects
  cv.fillEllipse(heroX + 8, deskY + 24, 245, 22, t.ink, 0.38);

  // Hero stack & standing hardcover volumes
  const shelfBaseY = deskY;
  const bookSpecs = [
    { w: 54, h: 210, c: t.primary, stripe: t.highlight },
    { w: 46, h: 184, c: t.secondary, stripe: t.bg },
    { w: 62, h: 232, c: mix(t.primary, t.ink, 0.22), stripe: t.highlight },
    { w: 42, h: 168, c: t.highlight, stripe: t.ink },
    { w: 52, h: 198, c: t.secondary, stripe: t.primary },
  ];
  let curX = heroX - 185;
  for (let i = 0; i < bookSpecs.length; i++) {
    const b = bookSpecs[i]!;
    const bh = b.h + rng.int(-14, 14);
    const by = shelfBaseY - bh;
    // Book body + right-edge shadow
    cv.fillRoundRect(curX, by, b.w, bh, 6, b.c, 1);
    cv.fillRect(curX + b.w - 10, by + 4, 10, bh - 8, t.ink, 0.22);
    // Left highlight sheen
    cv.fillRect(curX + 5, by + 6, 4, bh - 12, t.highlight, 0.28);
    // Decorative spine bands
    cv.fillRect(curX + 6, by + 26, b.w - 14, 9, b.stripe, 0.88);
    cv.fillRect(curX + 6, by + bh - 34, b.w - 14, 7, b.stripe, 0.85);
    cv.fillCircle(curX + b.w * 0.5 - 2, by + bh * 0.5, 6, b.stripe, 0.7);
    curX += b.w + 4;
  }

  // Leaning book on the right of the upright row
  const leanX = curX + 4;
  cv.fillQuad(
    leanX,
    shelfBaseY - 172,
    leanX + 40,
    shelfBaseY - 182,
    leanX + 78,
    shelfBaseY,
    leanX + 38,
    shelfBaseY,
    t.primary,
    1,
  );
  cv.fillQuad(
    leanX + 30,
    shelfBaseY - 179,
    leanX + 40,
    shelfBaseY - 182,
    leanX + 78,
    shelfBaseY,
    leanX + 68,
    shelfBaseY,
    t.ink,
    0.25,
  );

  // Horizontal stacked books + bookmark ribbon cleanly to the right
  const stackX = leanX + 86;
  cv.fillRoundRect(stackX, shelfBaseY - 34, 146, 34, 6, mix(t.secondary, t.ink, 0.15), 1);
  cv.fillRect(stackX + 10, shelfBaseY - 26, 126, 18, t.bg, 0.85);
  cv.fillRoundRect(stackX + 12, shelfBaseY - 64, 124, 30, 6, t.primary, 1);
  cv.fillRect(stackX + 22, shelfBaseY - 56, 104, 14, t.highlight, 0.8);
  // Bookmark ribbon
  cv.fillTriangle(
    stackX + 98,
    shelfBaseY - 34,
    stackX + 114,
    shelfBaseY - 34,
    stackX + 106,
    shelfBaseY + 14,
    t.highlight,
    1,
  );

  // Iconic mid-century reading lamp arching over the books
  const lampBaseX = stackX + 74;
  const lampHeadX = heroX + 88;
  const lampHeadY = 166;
  // Warm conical light beam
  cv.fillQuad(
    lampHeadX - 24,
    lampHeadY + 26,
    lampHeadX + 36,
    lampHeadY + 10,
    heroX + 185,
    shelfBaseY,
    heroX - 130,
    shelfBaseY,
    t.highlight,
    0.16,
  );
  // Lamp stem & base
  cv.drawLine(lampBaseX, shelfBaseY - 68, lampBaseX + 18, 212, 9, t.ink, 1);
  cv.drawLine(lampBaseX + 18, 212, lampHeadX + 20, lampHeadY - 4, 9, t.ink, 1);
  cv.fillCircle(lampBaseX + 18, 212, 8, t.highlight, 1);
  cv.fillRoundRect(lampBaseX - 26, shelfBaseY - 76, 54, 12, 6, t.ink, 1);
  // Lamp shade dome
  cv.fillCircle(lampHeadX + 8, lampHeadY + 4, 38, t.primary, 1);
  cv.fillEllipse(lampHeadX + 6, lampHeadY + 24, 42, 13, t.highlight, 0.95);
  cv.fillCircle(lampHeadX + 6, lampHeadY + 20, 12, mix(t.highlight, [255, 255, 255], 0.45), 1);
}

function renderCity(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);
  const skyTop = mix(t.bg, t.ink, 0.2);
  const skyBot = mix(t.bg, t.secondary, 0.35);
  cv.fillGradientV(0, 475, skyTop, skyBot);

  // Celestial moon / sun disc in open sky
  const moonX = layout === "center" ? 210 + rng.int(0, 120) : altX;
  const moonY = 148 + rng.int(-24, 24);
  cv.fillRadialGlow(moonX, moonY, 175, t.highlight, 0.2);
  cv.fillCircle(moonX, moonY, 54, t.highlight, 0.96);
  if (rng.next() > 0.45) {
    const skyAtMoon = mix(skyTop, skyBot, clamp(moonY / 475, 0, 1));
    cv.fillCircle(moonX + 20, moonY - 8, 45, skyAtMoon, 1);
  }

  // Subtle stars in upper sky
  for (let i = 0; i < 24; i++) {
    const sx = rng.range(30, COVER_WIDTH - 30);
    const sy = rng.range(24, 210);
    cv.fillCircle(sx, sy, rng.range(1.1, 2.2), t.highlight, rng.range(0.3, 0.8));
  }

  const horizonY = 468;

  // Far atmospheric skyline
  const farColor = mix(t.bg, t.ink, 0.34);
  for (let x = -10; x < COVER_WIDTH + 20; ) {
    const bw = rng.int(44, 96);
    const bh = rng.int(95, 220);
    cv.fillRect(x, horizonY - bh, bw, bh, farColor, 0.85);
    if (rng.next() > 0.6) {
      cv.fillRect(x + bw * 0.2, horizonY - bh - 20, bw * 0.6, 20, farColor, 0.85);
    }
    x += bw + rng.int(4, 18);
  }

  // Mid skyline
  const midColor = mix(t.secondary, t.ink, 0.35);
  for (let x = 20; x < COVER_WIDTH - 20; ) {
    const bw = rng.int(54, 108);
    const bh = rng.int(120, 265);
    const distHero = Math.abs(x + bw * 0.5 - heroX);
    const boost = distHero < 260 ? 55 : 0;
    const h = bh + boost;
    cv.fillRoundRect(x, horizonY - h, bw, h + 10, 4, midColor, 0.92);
    // Lit windows on mid buildings
    const cols = Math.max(2, Math.floor((bw - 18) / 16));
    const rows = Math.max(3, Math.floor((h - 32) / 22));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rng.next() > 0.58) {
          cv.fillRect(
            x + 10 + c * 16,
            horizonY - h + 16 + r * 22,
            7,
            10,
            t.highlight,
            0.45,
          );
        }
      }
    }
    x += bw + rng.int(14, 38);
  }

  // Hero modernist tower cluster anchored to layout
  const towers = [
    { dx: -175, w: 94, h: 275, c: t.secondary, spire: false },
    { dx: -72, w: 128, h: 358, c: t.primary, spire: true },
    { dx: 66, w: 102, h: 298, c: mix(t.primary, t.ink, 0.2), spire: false },
    { dx: 176, w: 74, h: 214, c: t.secondary, spire: false },
  ];
  for (const tw of towers) {
    const tx = heroX + tw.dx;
    const ty = horizonY - tw.h;
    // Main facade
    cv.fillRoundRect(tx, ty, tw.w, tw.h + 8, 5, tw.c, 1);
    // Crisp shaded side facet
    const sideW = Math.round(tw.w * 0.3);
    cv.fillRect(tx + tw.w - sideW, ty + 2, sideW, tw.h, t.ink, 0.32);
    // Top crown & spire
    if (tw.spire) {
      cv.fillRect(tx + 18, ty - 22, tw.w - 36, 24, mix(tw.c, t.highlight, 0.25), 1);
      cv.drawLine(tx + tw.w * 0.5, ty - 22, tx + tw.w * 0.5, ty - 78, 4, t.highlight, 0.9);
      cv.fillCircle(tx + tw.w * 0.5, ty - 80, 5, t.highlight, 1);
    } else {
      cv.fillRect(tx + 8, ty - 8, tw.w - 16, 10, mix(tw.c, t.ink, 0.25), 1);
    }
    // Crisp lit architectural window grid
    const wCols = Math.max(2, Math.floor((tw.w - sideW - 18) / 16));
    const wRows = Math.floor((tw.h - 36) / 22);
    for (let r = 0; r < wRows; r++) {
      for (let c = 0; c < wCols; c++) {
        const lit = rng.next() > 0.36;
        cv.fillRect(
          tx + 12 + c * 16,
          ty + 20 + r * 22,
          9,
          12,
          lit ? t.highlight : t.ink,
          lit ? 0.92 : 0.25,
        );
      }
    }
  }

  // Waterfront promenade & reflective bay
  cv.fillGradientV(horizonY, COVER_HEIGHT, mix(t.ink, t.bg, 0.3), t.ink);
  cv.fillRect(0, horizonY - 4, COVER_WIDTH, 7, t.highlight, 0.55);
  // Horizontal water reflections under hero towers and moon
  for (let i = 0; i < 28; i++) {
    const ry = horizonY + 12 + i * 5.2;
    const rw = clamp(240 - i * 6 + rng.range(-30, 30), 24, 280);
    const rx = heroX - rw * 0.5 + rng.range(-45, 45);
    cv.fillRoundRect(rx, ry, rw, 3, 1.5, t.highlight, clamp(0.55 - i * 0.017, 0.08, 0.55));
  }
  for (let i = 0; i < 12; i++) {
    const ry = horizonY + 10 + i * 8;
    const rw = clamp(76 - i * 4, 14, 80);
    cv.fillRoundRect(moonX - rw * 0.5, ry, rw, 3, 1.5, t.highlight, 0.48 - i * 0.03);
  }
}

function renderOrbit(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);
  const heroY = 318;
  const spaceTop = mix(t.bg, t.ink, 0.35);
  const spaceBot = mix(t.bg, t.secondary, 0.22);
  cv.fillGradientV(0, COVER_HEIGHT, spaceTop, spaceBot);

  // Soft nebula clouds
  cv.fillRadialGlow(heroX - 90, heroY - 40, 340, t.secondary, 0.2);
  cv.fillRadialGlow(heroX + 130, heroY + 60, 290, t.primary, 0.18);
  if (layout !== "center") {
    cv.fillRadialGlow(altX, 240, 240, t.highlight, 0.1);
  }

  // Starfield + 4-point sparkles
  for (let i = 0; i < 65; i++) {
    const sx = rng.range(18, COVER_WIDTH - 18);
    const sy = rng.range(18, COVER_HEIGHT - 18);
    const sr = rng.range(0.9, 2.3);
    cv.fillCircle(sx, sy, sr, i % 3 === 0 ? t.highlight : mix(t.highlight, t.bg, 0.35), rng.range(0.35, 0.95));
  }
  for (let i = 0; i < 8; i++) {
    const sx = rng.range(60, COVER_WIDTH - 60);
    const sy = rng.range(50, COVER_HEIGHT - 50);
    if (Math.hypot(sx - heroX, sy - heroY) > 175) {
      cv.fillSparkle(sx, sy, rng.range(7, 15), t.highlight, rng.range(0.6, 0.95));
    }
  }

  // Wide delicate orbital trajectory rings
  const tilt = rng.range(-0.34, -0.18);
  cv.strokeTiltedRing(heroX, heroY, 390, 145, 2, tilt * 0.7, t.highlight, 0.24, "all");
  cv.strokeTiltedRing(heroX, heroY, 510, 195, 1.5, tilt * 0.5, t.secondary, 0.22, "all");

  // Back half of primary planetary rings
  const planetR = 128;
  cv.strokeTiltedRing(heroX, heroY, 246, 74, 24, tilt, t.secondary, 0.85, "back");
  cv.strokeTiltedRing(heroX, heroY, 212, 62, 8, tilt, t.highlight, 0.9, "back");
  cv.strokeTiltedRing(heroX, heroY, 278, 84, 5, tilt, t.primary, 0.65, "back");

  // Main planet sphere with atmospheric rim & terminator shading
  cv.fillRadialGlow(heroX, heroY, planetR * 1.48, t.highlight, 0.2);
  cv.fillCircle(heroX, heroY, planetR, t.primary, 1);

  // Shaded crescent + surface cloud bands clipped cleanly inside sphere
  const x0 = Math.max(0, Math.floor(heroX - planetR - 1));
  const x1 = Math.min(COVER_WIDTH, Math.ceil(heroX + planetR + 1));
  const y0 = Math.max(0, Math.floor(heroY - planetR - 1));
  const y1 = Math.min(COVER_HEIGHT, Math.ceil(heroY + planetR + 1));
  const litColor = mix(t.primary, t.highlight, 0.52);
  const darkColor = mix(t.primary, t.ink, 0.68);
  const bandColor = mix(t.primary, t.secondary, 0.45);
  const bandPhase = rng.range(0, 6.28);
  for (let y = y0; y < y1; y++) {
    const dy = y + 0.5 - heroY;
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - heroX;
      const d = Math.hypot(dx, dy);
      if (d > planetR) continue;
      const nx = dx / planetR;
      const ny = dy / planetR;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      // Key light from top-left
      const ndl = clamp(nx * -0.58 + ny * -0.46 + nz * 0.67, 0, 1);
      // Stylized planetary cloud bands
      const band = Math.sin(ny * 10 + Math.sin(nx * 2.5 + bandPhase) * 0.6) > 0.42 ? 0.35 : 0;
      let col = band > 0 ? mix(t.primary, bandColor, band) : t.primary;
      if (ndl > 0.52) {
        col = mix(col, litColor, (ndl - 0.52) * 1.35);
      } else {
        col = mix(col, darkColor, (0.52 - ndl) * 1.55);
      }
      // Subtle rim highlight on lit edge
      if (d > planetR - 5 && nx < 0.2) {
        col = mix(col, t.highlight, 0.45);
      }
      const idx = (y * COVER_WIDTH + x) * 3;
      const edgeCov = clamp(planetR - d, 0, 1);
      if (edgeCov >= 0.999) {
        cv.data[idx] = col[0];
        cv.data[idx + 1] = col[1];
        cv.data[idx + 2] = col[2];
      } else {
        const inv = 1 - edgeCov;
        cv.data[idx] = Math.round(cv.data[idx]! * inv + col[0] * edgeCov);
        cv.data[idx + 1] = Math.round(cv.data[idx + 1]! * inv + col[1] * edgeCov);
        cv.data[idx + 2] = Math.round(cv.data[idx + 2]! * inv + col[2] * edgeCov);
      }
    }
  }

  // Front half of rings passing over the planet
  cv.strokeTiltedRing(heroX, heroY, 246, 74, 24, tilt, t.secondary, 0.94, "front");
  cv.strokeTiltedRing(heroX, heroY, 212, 62, 8, tilt, t.highlight, 0.96, "front");
  cv.strokeTiltedRing(heroX, heroY, 278, 84, 5, tilt, t.primary, 0.78, "front");

  // Orbiting companion moon
  const moonAngle = rng.range(0.3, 1.1) + (layout === "left" ? 0 : Math.PI);
  const mx = heroX + Math.cos(moonAngle) * 320;
  const my = heroY + Math.sin(moonAngle) * 125 - 40;
  cv.fillRadialGlow(mx, my, 52, t.highlight, 0.25);
  cv.fillCircle(mx, my, 24, t.highlight, 1);
  cv.fillCircle(mx + 6, my + 5, 22, mix(t.secondary, t.ink, 0.4), 0.72);

  // Shooting comet / satellite accent
  const cx = layout === "center" ? 960 : altX;
  const cy = 148 + rng.int(-20, 35);
  cv.drawLine(cx - 110, cy - 36, cx, cy, 4, t.highlight, 0.55);
  cv.fillCircle(cx, cy, 7, t.highlight, 1);
}

function renderLandscape(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);

  // Expansive sunlit sky gradient
  const skyTop = mix(t.bg, t.secondary, 0.28);
  const skyMid = mix(t.bg, t.highlight, 0.3);
  cv.fillGradientV(0, 410, skyTop, skyMid);

  // Bold sun disc anchored opposite or above the hero peak
  const sunX = layout === "center" ? 600 : altX;
  const sunY = 195 + rng.int(-22, 22);
  cv.fillRadialGlow(sunX, sunY, 260, t.highlight, 0.34);
  cv.fillCircle(sunX, sunY, 72, t.highlight, 0.96);

  // Stylized flat-bottom clouds (opaque blended fill so overlapping puffs stay seamless)
  const cloudColor = mix(skyMid, t.highlight, 0.38);
  for (let i = 0; i < 4; i++) {
    const cx = 140 + i * 290 + rng.range(-45, 45);
    const cy = 104 + (i % 2) * 52 + rng.range(-10, 10);
    const cw = rng.range(115, 170);
    cv.fillRoundRect(cx - cw * 0.5, cy, cw, 22, 11, cloudColor, 1);
    cv.fillCircle(cx - cw * 0.16, cy, 24, cloudColor, 1);
    cv.fillCircle(cx + cw * 0.14, cy + 2, 19, cloudColor, 1);
  }

  // Far misty mountain ridge
  cv.fillWaveBelow(
    330,
    38,
    0.0052,
    rng.range(0, 6.28),
    18,
    0.013,
    rng.range(0, 6.28),
    mix(t.secondary, t.bg, 0.35),
    0.9,
    460,
  );

  // Hero faceted volcanic peak anchored to layout
  const peakBaseY = 445;
  const peakTopY = 142 + rng.int(-14, 18);
  const peakHalfW = 285;
  // Lit slope facing the sun
  const sunOnLeft = sunX <= heroX;
  const litSlope = mix(t.primary, t.highlight, 0.22);
  const shadeSlope = mix(t.primary, t.ink, 0.42);
  // Left face
  cv.fillTriangle(
    heroX,
    peakTopY,
    heroX - peakHalfW,
    peakBaseY,
    heroX + 24,
    peakBaseY,
    sunOnLeft ? litSlope : shadeSlope,
    1,
  );
  // Right face
  cv.fillTriangle(
    heroX,
    peakTopY,
    heroX + 24,
    peakBaseY,
    heroX + peakHalfW,
    peakBaseY,
    sunOnLeft ? shadeSlope : litSlope,
    1,
  );
  // Secondary companion ridge peak
  const subX = heroX + (layout === "right" ? -230 : 230);
  const subY = 235 + rng.int(-15, 18);
  cv.fillTriangle(subX, subY, subX - 190, peakBaseY, subX + 12, peakBaseY, mix(t.secondary, t.highlight, 0.15), 1);
  cv.fillTriangle(subX, subY, subX + 12, peakBaseY, subX + 190, peakBaseY, mix(t.secondary, t.ink, 0.35), 1);

  // Rolling mid-ground foothills
  cv.fillWaveBelow(
    404,
    24,
    0.0075,
    rng.range(0, 6.28),
    11,
    0.019,
    rng.range(0, 6.28),
    mix(t.secondary, t.ink, 0.25),
    1,
    468,
  );

  // Calm archipelago water plane
  const waterY = 456;
  cv.fillGradientV(waterY, COVER_HEIGHT, mix(t.secondary, t.bg, 0.25), mix(t.ink, t.secondary, 0.35));
  // Sun shimmer reflection in the water
  for (let i = 0; i < 16; i++) {
    const ry = waterY + 10 + i * 9.5;
    const rw = clamp(128 - i * 5.5 + rng.range(-12, 12), 18, 136);
    cv.fillRoundRect(sunX - rw * 0.5, ry, rw, 4, 2, t.highlight, clamp(0.75 - i * 0.035, 0.15, 0.75));
  }

  // Foreground headland silhouette with stylized pine / cypress silhouettes
  const foreY = 548;
  cv.fillWaveBelow(
    foreY,
    22,
    0.0055,
    layout === "left" ? 0.6 : layout === "right" ? 3.5 : 1.9,
    9,
    0.014,
    0.5,
    t.ink,
    0.96,
    COVER_HEIGHT,
  );
  const treeBaseX = layout === "right" ? 960 : layout === "left" ? 240 : 185;
  for (let i = 0; i < 4; i++) {
    const tx = treeBaseX + (i - 1.5) * 38 + rng.range(-6, 6);
    const th = 58 + (i % 2) * 24 + rng.int(-6, 8);
    const ty = foreY + 14;
    cv.fillTriangle(tx, ty - th, tx - 18, ty, tx + 18, ty, t.ink, 1);
    cv.fillTriangle(tx, ty - th, tx, ty, tx + 18, ty, mix(t.ink, t.primary, 0.22), 0.7);
  }
}

function renderArcade(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);
  const bgTop = mix(t.bg, t.ink, 0.38);
  const bgBot = mix(t.bg, t.secondary, 0.22);
  cv.fillGradientV(0, 440, bgTop, bgBot);
  cv.fillGradientV(440, COVER_HEIGHT, mix(t.ink, t.primary, 0.24), t.ink);

  // Retro synth perspective floor grid
  const horizonY = 442;
  cv.fillRect(0, horizonY - 2, COVER_WIDTH, 4, t.highlight, 0.65);
  for (let i = 1; i <= 7; i++) {
    const gy = horizonY + Math.pow(i / 7, 1.85) * (COVER_HEIGHT - horizonY);
    cv.fillRect(0, gy, COVER_WIDTH, 2, t.secondary, 0.34);
  }
  for (let i = -8; i <= 8; i++) {
    cv.drawLine(heroX + i * 52, horizonY, heroX + i * 195, COVER_HEIGHT, 1.8, t.secondary, 0.28);
  }

  // Radiant neon halo behind cabinet
  cv.fillRadialGlow(heroX, 300, 310, t.primary, 0.26);
  cv.fillRadialGlow(heroX, 240, 210, t.highlight, 0.16);

  // Floating geometric pixel-tokens in secondary space
  const tokenAnchor = layout === "center" ? 210 : altX;
  const tokenPositions =
    layout === "center"
      ? [
          [190, 170],
          [240, 315],
          [1010, 180],
          [965, 325],
        ]
      : [
          [tokenAnchor - 70, 175],
          [tokenAnchor + 75, 225],
          [tokenAnchor - 20, 330],
          [tokenAnchor + 115, 355],
        ];
  for (let i = 0; i < tokenPositions.length; i++) {
    const [tx, ty] = tokenPositions[i]!;
    const tc = i % 2 === 0 ? t.highlight : t.secondary;
    if (i % 3 === 0) {
      // Tetromino-inspired L block
      cv.fillRoundRect(tx - 18, ty - 18, 16, 16, 3, tc, 0.85);
      cv.fillRoundRect(tx, ty - 18, 16, 16, 3, tc, 0.85);
      cv.fillRoundRect(tx - 18, ty, 16, 16, 3, tc, 0.85);
    } else if (i % 3 === 1) {
      cv.fillSparkle(tx, ty, 20, tc, 0.88);
    } else {
      // Diamond token
      cv.fillTriangle(tx, ty - 22, tx + 20, ty, tx - 20, ty, tc, 0.85);
      cv.fillTriangle(tx, ty + 22, tx - 20, ty, tx + 20, ty, mix(tc, t.ink, 0.25), 0.85);
    }
  }

  // Ground shadow under arcade cabinet
  cv.fillEllipse(heroX, 556, 175, 24, t.ink, 0.65);

  // Hero retro-modern arcade cabinet
  const cabW = 280;
  const cabX = heroX - cabW * 0.5;
  const cabTop = 84;
  const cabH = 468;
  // Cabinet side depth bevel
  cv.fillRoundRect(cabX + 18, cabTop + 8, cabW, cabH, 24, mix(t.primary, t.ink, 0.45), 1);
  // Main cabinet body
  cv.fillRoundRect(cabX, cabTop, cabW, cabH, 24, t.primary, 1);
  // Subtle highlight trim along left edge
  cv.fillRoundRect(cabX + 8, cabTop + 14, 8, cabH - 28, 4, t.highlight, 0.35);

  // Top marquee panel
  cv.fillRoundRect(cabX + 22, cabTop + 20, cabW - 44, 52, 10, t.ink, 1);
  cv.fillRoundRect(cabX + 28, cabTop + 26, cabW - 56, 40, 7, t.highlight, 0.95);
  // Geometric marquee chevron bars (no text)
  for (let i = 0; i < 5; i++) {
    cv.fillRoundRect(cabX + 44 + i * 40, cabTop + 36, 26, 20, 4, i % 2 === 0 ? t.primary : t.secondary, 1);
  }

  // Recessed CRT screen bezel + screen
  const scrX = cabX + 26;
  const scrY = cabTop + 90;
  const scrW = cabW - 52;
  const scrH = 188;
  cv.fillRoundRect(scrX - 6, scrY - 6, scrW + 12, scrH + 12, 16, t.ink, 1);
  cv.fillRoundRect(scrX, scrY, scrW, scrH, 12, mix(t.ink, t.bg, 0.22), 1);

  // Abstract geometric arcade mini-scene inside CRT (pure shapes, no text)
  const blockCols = 6;
  const blockW = 28;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < blockCols; c++) {
      if ((r + c + (rng.int(0, 1))) % 5 !== 0) {
        cv.fillRoundRect(
          scrX + 18 + c * (blockW + 4),
          scrY + 20 + r * 20,
          blockW,
          13,
          3,
          r === 0 ? t.highlight : r === 1 ? t.secondary : t.primary,
          0.95,
        );
      }
    }
  }
  // Bouncing ball + paddle
  const ballX = scrX + 74 + rng.int(0, 80);
  const ballY = scrY + 114 + rng.int(-12, 14);
  cv.fillRadialGlow(ballX, ballY, 22, t.highlight, 0.45);
  cv.fillCircle(ballX, ballY, 8, t.highlight, 1);
  cv.fillRoundRect(scrX + scrW * 0.5 - 38, scrY + scrH - 28, 76, 12, 6, t.highlight, 1);
  // Subtle diagonal glass glare
  cv.fillQuad(
    scrX + 16,
    scrY + 6,
    scrX + 58,
    scrY + 6,
    scrX + 22,
    scrY + 72,
    scrX + 6,
    scrY + 52,
    t.highlight,
    0.16,
  );

  // Angled control deck
  const deckY = scrY + scrH + 20;
  cv.fillRoundRect(cabX - 14, deckY, cabW + 28, 66, 14, mix(t.secondary, t.ink, 0.2), 1);
  cv.fillRoundRect(cabX - 8, deckY + 6, cabW + 16, 18, 8, t.secondary, 0.85);
  // Joystick
  const joyX = cabX + 58;
  const joyY = deckY + 22;
  cv.fillEllipse(joyX, joyY + 14, 22, 9, t.ink, 0.85);
  cv.drawLine(joyX, joyY + 12, joyX - 4, joyY - 18, 7, t.ink, 1);
  cv.fillCircle(joyX - 4, joyY - 22, 17, t.highlight, 1);
  cv.fillCircle(joyX - 9, joyY - 27, 5, [255, 255, 255], 0.7);
  // Tactile arcade buttons
  const btns: Array<[number, number, RGB]> = [
    [cabX + 148, deckY + 28, t.highlight],
    [cabX + 186, deckY + 18, t.primary],
    [cabX + 224, deckY + 28, t.highlight],
  ];
  for (const [bx, by, bc] of btns) {
    cv.fillEllipse(bx, by + 5, 16, 10, t.ink, 0.8);
    cv.fillEllipse(bx, by, 14, 9, bc, 1);
  }

  // Lower coin-door panel (centered cleanly)
  const doorY = deckY + 84;
  cv.fillRoundRect(cabX + 56, doorY, cabW - 112, 82, 10, t.ink, 0.85);
  cv.fillRoundRect(cabX + 86, doorY + 18, 42, 46, 5, t.primary, 0.9);
  cv.fillRoundRect(cabX + 152, doorY + 18, 42, 46, 5, t.secondary, 0.9);
  cv.fillRect(cabX + 103, doorY + 30, 8, 22, t.highlight, 0.95);
  cv.fillRect(cabX + 169, doorY + 30, 8, 22, t.highlight, 0.95);
}

function renderStudio(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX, altX } = focalAnchor(layout);
  const wallTop = mix(t.bg, t.highlight, 0.1);
  const wallBot = mix(t.bg, t.ink, 0.14);
  drawBackdropAtmosphere(cv, t, heroX, 270, rng, wallTop, wallBot);

  // Subtle architectural framed poster on alternate side
  if (layout !== "center") {
    const fx = altX - 92;
    const fy = 128;
    cv.fillRoundRect(fx + 8, fy + 10, 184, 224, 10, t.ink, 0.16);
    cv.fillRoundRect(fx, fy, 184, 224, 10, mix(t.bg, t.ink, 0.25), 0.9);
    cv.fillRoundRect(fx + 14, fy + 14, 156, 196, 6, t.bg, 1);
    // Abstract Bauhaus poster art inside frame
    cv.fillCircle(fx + 92, fy + 94, 44, t.primary, 0.85);
    cv.fillTriangle(fx + 42, fy + 182, fx + 96, fy + 112, fx + 148, fy + 182, t.secondary, 0.85);
    cv.fillCircle(fx + 124, fy + 64, 16, t.highlight, 0.9);
  }

  // Studio desk plane
  const deskY = 468;
  cv.fillRect(0, deskY, COVER_WIDTH, COVER_HEIGHT - deskY, mix(t.ink, t.bg, 0.24), 1);
  cv.fillRect(0, deskY, COVER_WIDTH, 7, mix(t.secondary, t.highlight, 0.28), 0.75);
  cv.fillEllipse(heroX, deskY + 22, 275, 22, t.ink, 0.36);

  // Articulated architect lamp arching cleanly above left of workstation
  const lampBaseX = heroX - 224;
  const lampJointX = heroX - 260;
  const lampJointY = 232;
  const lampHeadX = heroX - 178;
  const lampHeadY = 122;
  // Soft light cone onto monitor & desk
  cv.fillQuad(
    lampHeadX - 10,
    lampHeadY + 24,
    lampHeadX + 34,
    lampHeadY - 4,
    heroX + 115,
    deskY,
    heroX - 205,
    deskY,
    t.highlight,
    0.13,
  );
  cv.drawLine(lampBaseX, deskY - 8, lampJointX, lampJointY, 9, t.ink, 1);
  cv.drawLine(lampJointX, lampJointY, lampHeadX, lampHeadY, 8, t.ink, 1);
  cv.fillCircle(lampJointX, lampJointY, 10, t.primary, 1);
  cv.fillRoundRect(lampBaseX - 30, deskY - 14, 60, 14, 7, t.ink, 1);
  cv.fillCircle(lampHeadX + 8, lampHeadY + 6, 30, t.secondary, 1);
  cv.fillCircle(lampHeadX + 18, lampHeadY + 14, 13, t.highlight, 1);

  // Hero sleek wide studio display
  const monW = 326;
  const monH = 210;
  const monX = heroX - monW * 0.5 + 10;
  const monY = 186;
  // Monitor stand
  cv.fillQuad(
    heroX - 14,
    monY + monH,
    heroX + 34,
    monY + monH,
    heroX + 46,
    deskY - 10,
    heroX - 26,
    deskY - 10,
    mix(t.ink, t.bg, 0.32),
    1,
  );
  cv.fillRoundRect(heroX - 66, deskY - 14, 152, 14, 7, t.ink, 1);
  // Display outer chassis
  cv.fillRoundRect(monX - 10, monY - 10, monW + 20, monH + 20, 18, t.ink, 1);
  cv.fillRoundRect(monX, monY, monW, monH, 10, mix(t.bg, t.ink, 0.12), 1);

  // Abstract geometric creative canvas UI inside monitor (no text)
  // Left sidebar swatches
  cv.fillRect(monX, monY, 56, monH, mix(t.ink, t.bg, 0.25), 0.88);
  const swatches: RGB[] = [t.primary, t.secondary, t.highlight, mix(t.primary, t.highlight, 0.5)];
  for (let i = 0; i < 4; i++) {
    cv.fillRoundRect(monX + 14, monY + 20 + i * 38, 28, 24, 6, swatches[i]!, 0.95);
  }
  // Main artboard geometric composition
  const ax = monX + 74;
  const ay = monY + 18;
  const aw = monW - 92;
  const ah = monH - 36;
  cv.fillRoundRect(ax, ay, aw, ah, 8, t.bg, 0.95);
  cv.fillCircle(ax + aw * 0.36, ay + ah * 0.5, 42, t.primary, 0.92);
  cv.fillTriangle(
    ax + aw * 0.68,
    ay + 26,
    ax + aw * 0.44,
    ay + ah - 22,
    ax + aw * 0.9,
    ay + ah - 22,
    t.secondary,
    0.88,
  );
  cv.fillRoundRect(ax + 18, ay + ah - 38, 74, 18, 9, t.highlight, 0.95);
  // Node-graph connector line
  cv.drawLine(ax + aw * 0.36, ay + ah * 0.5, ax + aw * 0.68, ay + 64, 3, t.ink, 0.65);
  cv.fillCircle(ax + aw * 0.36, ay + ah * 0.5, 6, t.highlight, 1);
  cv.fillCircle(ax + aw * 0.68, ay + 64, 6, t.highlight, 1);

  // Potted geometric studio plant on the right
  const plantX = heroX + 216;
  cv.fillQuad(
    plantX - 28,
    deskY - 56,
    plantX + 28,
    deskY - 56,
    plantX + 20,
    deskY,
    plantX - 20,
    deskY,
    t.primary,
    1,
  );
  cv.fillRoundRect(plantX - 32, deskY - 64, 64, 12, 5, mix(t.primary, t.highlight, 0.28), 1);
  cv.fillEllipse(plantX - 18, deskY - 94, 15, 34, t.secondary, 1);
  cv.fillEllipse(plantX + 18, deskY - 92, 14, 32, mix(t.secondary, t.ink, 0.18), 1);
  cv.fillEllipse(plantX, deskY - 110, 16, 44, mix(t.secondary, t.highlight, 0.2), 1);

  // Ceramic studio mug + gentle steam
  const mugX = heroX - 134;
  cv.fillRoundRect(mugX - 22, deskY - 46, 44, 46, 8, t.highlight, 1);
  cv.fillCircle(mugX + 24, deskY - 24, 12, t.highlight, 1);
  cv.fillCircle(mugX + 24, deskY - 24, 6, mix(t.bg, t.ink, 0.14), 1);
  cv.drawLine(mugX - 6, deskY - 56, mugX - 10, deskY - 78, 3, t.highlight, 0.45);
  cv.drawLine(mugX + 6, deskY - 58, mugX + 10, deskY - 82, 3, t.highlight, 0.45);
}

function renderCustomBackdrop(cv: Canvas, t: Theme, layout: DirectionLayout, rng: Rng): void {
  const { heroX } = focalAnchor(layout);
  const top = mix(t.bg, t.highlight, 0.06);
  const bot = mix(t.bg, t.ink, 0.08);
  cv.fillGradientV(0, COVER_HEIGHT, top, bot);
  cv.fillRadialGlow(heroX, 315, 420, t.highlight, 0.08);
  // Very subtle seed-based corner cadence so custom artwork owns the stage
  const accent = mix(t.bg, t.ink, 0.14);
  const step = 60;
  const shift = rng.int(16, 44);
  for (let y = 40; y < COVER_HEIGHT - 40; y += step) {
    for (let x = shift; x < COVER_WIDTH - 40; x += step) {
      cv.fillCircle(x, y, 1.1, accent, 0.18);
    }
  }
}

function renderShapes(cv: Canvas, t: Theme, shapes: readonly DirectionShape[]): void {
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i]!;
    const color = t.raw[s.color]!;
    if (s.kind === "rect") {
      cv.fillRect(s.x, s.y, s.w, s.h, color, 1);
    } else if (s.kind === "ellipse") {
      cv.fillEllipse(s.x + s.w * 0.5, s.y + s.h * 0.5, s.w * 0.5, s.h * 0.5, color, 1);
    } else if (s.kind === "triangle") {
      cv.fillTriangle(
        s.x + s.w * 0.5,
        s.y,
        s.x,
        s.y + s.h,
        s.x + s.w,
        s.y + s.h,
        color,
        1,
      );
    } else if (s.kind === "line") {
      const minDim = Math.min(s.w, s.h);
      const thickness =
        minDim <= 16 ? Math.max(2, minDim) : clamp(Math.round(minDim * 0.06), 4, 16);
      cv.drawLine(s.x, s.y, s.x + s.w, s.y + s.h, thickness, color, 1);
    }
  }
}

// ---------------------------------------------------------------------------
// PNG Encoder (RGB Truecolor, Sub filter, native CompressionStream('deflate'))
// ---------------------------------------------------------------------------

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(type: Uint8Array, data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < 4; i++) {
    c = CRC_TABLE[(c ^ type[i]!) & 0xff]! ^ (c >>> 8);
  }
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(typeStr: string, data: Uint8Array): Uint8Array {
  const type = new Uint8Array([
    typeStr.charCodeAt(0),
    typeStr.charCodeAt(1),
    typeStr.charCodeAt(2),
    typeStr.charCodeAt(3),
  ]);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(type, 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(type, data), false);
  return out;
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writePromise = (async () => {
    await writer.write(raw);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function encodePngRgb(rgb: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const rowBytes = width * 3;
  const filtered = new Uint8Array(height * (1 + rowBytes));
  // PNG Filter type 1 (Sub): encodes horizontal deltas for compact deflate output
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * (1 + rowBytes);
    filtered[dstOff] = 1;
    filtered[dstOff + 1] = rgb[srcOff]!;
    filtered[dstOff + 2] = rgb[srcOff + 1]!;
    filtered[dstOff + 3] = rgb[srcOff + 2]!;
    for (let i = 3; i < rowBytes; i++) {
      filtered[dstOff + 1 + i] = (rgb[srcOff + i]! - rgb[srcOff + i - 3]!) & 0xff;
    }
  }

  const compressed = await deflateZlib(filtered);

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type: Truecolor RGB
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const ihdr = makeChunk("IHDR", ihdrData);
  const idat = makeChunk("IDAT", compressed);
  const iend = makeChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(PNG_SIG.length + ihdr.length + idat.length + iend.length);
  let offset = 0;
  png.set(PNG_SIG, offset);
  offset += PNG_SIG.length;
  png.set(ihdr, offset);
  offset += ihdr.length;
  png.set(idat, offset);
  offset += idat.length;
  png.set(iend, offset);
  return png;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function renderCover(value: Direction): Promise<Uint8Array> {
  const direction = parseDirection(value);
  if (!direction) {
    throw new Error("Invalid cover art direction");
  }

  const cv = new Canvas();
  const theme = makeTheme(direction.palette);
  const rng = new Rng(hashSeed(direction));

  switch (direction.motif) {
    case "library":
      renderLibrary(cv, theme, direction.layout, rng);
      break;
    case "city":
      renderCity(cv, theme, direction.layout, rng);
      break;
    case "orbit":
      renderOrbit(cv, theme, direction.layout, rng);
      break;
    case "landscape":
      renderLandscape(cv, theme, direction.layout, rng);
      break;
    case "arcade":
      renderArcade(cv, theme, direction.layout, rng);
      break;
    case "studio":
      renderStudio(cv, theme, direction.layout, rng);
      break;
    case "custom":
      renderCustomBackdrop(cv, theme, direction.layout, rng);
      break;
  }

  if (direction.shapes && direction.shapes.length > 0) {
    renderShapes(cv, theme, direction.shapes);
  }

  return encodePngRgb(cv.data, cv.width, cv.height);
}
