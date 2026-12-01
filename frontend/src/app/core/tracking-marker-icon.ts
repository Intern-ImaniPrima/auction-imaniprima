import { Icon } from 'ol/style';

export type TrackingVehicleKind = 'ship' | 'truck' | 'default';

export interface TrackingVehicleHints {
  categorySlug?: string | null;
  categoryName?: string | null;
  assetName?: string | null;
  label?: string | null;
}

export interface TrackingVehicleIconOptions {
  kind: TrackingVehicleKind;
  fill: string;
  stroke: string;
  iconColor: string;
  size?: number;
  selected?: boolean;
  paused?: boolean;
  ratio?: number;
}

const SHIP_PATTERN =
  /\b(kapal|ship|vessel|boat|barge|tongkang|tugboat|lct|ferry|perahu|maritim|charter\s+kapal|crew\s+boat)\b/i;

const TRUCK_PATTERN =
  /\b(truk|truck|trailer|wingbox|flatbed|fuso|engkel|cdd|cde|dump|pickup|pick-up|armada|cargo|kargo|gargo|logistik|tronton|kontainer)\b/i;

function normalizedText(hints: TrackingVehicleHints): string {
  return [hints.categorySlug, hints.categoryName, hints.assetName, hints.label]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .replace(/[-_]+/g, ' ');
}

/**
 * Resolves a visual map glyph for simulated moving units.
 * Pure presentation helper with generic fallback; never drives business rules.
 */
export function resolveTrackingVehicleKind(hints: TrackingVehicleHints): TrackingVehicleKind {
  const text = normalizedText(hints);
  if (!text) return 'default';
  if (SHIP_PATTERN.test(text)) return 'ship';
  if (TRUCK_PATTERN.test(text)) return 'truck';
  return 'default';
}

function drawShipGlyph(context: CanvasRenderingContext2D, center: number, scale: number): void {
  const s = scale;
  context.save();
  context.translate(center, center);

  // Funnel / smokestack behind the cabin
  context.fillRect(-3.6 * s, -6.4 * s, 2.4 * s, 3.0 * s);

  // Wheelhouse / bridge cabin
  context.beginPath();
  context.roundRect(-4.6 * s, -3.8 * s, 8.2 * s, 4.1 * s, 0.9 * s);
  context.fill();

  // Hull with angled bow pointing right
  context.beginPath();
  context.moveTo(-7.8 * s, 0.4 * s);
  context.lineTo(8.4 * s, 0.4 * s);
  context.lineTo(5.8 * s, 5.1 * s);
  context.lineTo(-5.8 * s, 5.1 * s);
  context.closePath();
  context.fill();

  // Subtle waterline ripple below hull
  context.lineWidth = Math.max(1.2, 1.3 * s);
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(-6.2 * s, 6.8 * s);
  context.quadraticCurveTo(-3.1 * s, 5.8 * s, 0, 6.8 * s);
  context.quadraticCurveTo(3.1 * s, 7.8 * s, 6.2 * s, 6.8 * s);
  context.stroke();

  context.restore();
}

function drawTruckGlyph(context: CanvasRenderingContext2D, center: number, scale: number): void {
  const s = scale;
  context.save();
  context.translate(center, center);

  // Cargo box (left)
  context.beginPath();
  context.roundRect(-7.8 * s, -4.8 * s, 9.8 * s, 7.6 * s, 1.0 * s);
  context.fill();

  // Truck cab (right)
  context.beginPath();
  context.moveTo(2.6 * s, -2.8 * s);
  context.lineTo(5.8 * s, -2.8 * s);
  context.lineTo(7.8 * s, -0.2 * s);
  context.lineTo(7.8 * s, 2.8 * s);
  context.lineTo(2.6 * s, 2.8 * s);
  context.closePath();
  context.fill();

  // Rear & front wheels
  for (const wheelX of [-4.4 * s, 5.0 * s]) {
    context.beginPath();
    context.arc(wheelX, 4.6 * s, 2.1 * s, 0, Math.PI * 2);
    context.fill();
  }

  context.restore();
}

export function drawTrackingVehicleIcon(options: TrackingVehicleIconOptions): Icon {
  const size = options.size ?? 32;
  const ratio = options.ratio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const padding = options.selected ? 5 : 4;
  const canvasSize = size + padding * 2;
  const center = canvasSize / 2;
  const radius = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasSize * ratio);
  canvas.height = Math.round(canvasSize * ratio);
  const context = canvas.getContext('2d');

  if (context) {
    context.scale(ratio, ratio);
    context.shadowColor = 'rgb(0 0 0 / 28%)';
    context.shadowBlur = 4;
    context.shadowOffsetY = 1.5;

    // Outer circular badge
    context.beginPath();
    context.arc(center, center, radius, 0, Math.PI * 2);
    context.fillStyle = options.paused ? options.stroke : options.fill;
    context.fill();

    context.shadowColor = 'transparent';
    context.lineWidth = options.selected ? 3.2 : 2.4;
    context.strokeStyle = options.paused ? options.fill : options.stroke;
    context.stroke();

    if (options.selected) {
      context.beginPath();
      context.arc(center, center, radius + 2.6, 0, Math.PI * 2);
      context.lineWidth = 2;
      context.strokeStyle = options.fill;
      context.stroke();
    }

    const glyphColor = options.paused ? options.fill : options.iconColor;
    context.fillStyle = glyphColor;
    context.strokeStyle = glyphColor;
    const scale = radius / 14;

    if (options.kind === 'ship') {
      drawShipGlyph(context, center, scale);
    } else if (options.kind === 'truck') {
      drawTruckGlyph(context, center, scale);
    } else {
      context.beginPath();
      context.arc(center, center, radius * 0.38, 0, Math.PI * 2);
      context.fill();
    }
  }

  return new Icon({ img: canvas, width: canvasSize, height: canvasSize });
}
