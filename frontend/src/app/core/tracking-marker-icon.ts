import { Icon } from 'ol/style';

export type TrackingVehicleKind = 'ship' | 'truck' | 'default';
export type ProductPinKind = 'ship' | 'truck' | 'venue' | 'equipment' | 'default';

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

export interface ProductPinIconOptions {
  kind: ProductPinKind;
  fill: string;
  stroke: string;
  iconColor: string;
  size?: number;
  ratio?: number;
}

const SHIP_PATTERN =
  /\b(kapal|ship|vessel|boat|barge|tongkang|tugboat|lct|ferry|perahu|maritim|charter\s+kapal|crew\s+boat)\b/i;

const TRUCK_PATTERN =
  /\b(truk|truck|trailer|wingbox|flatbed|fuso|engkel|cdd|cde|dump|pickup|pick-up|armada|cargo|kargo|gargo|logistik|tronton|kontainer|van|kurir)\b/i;

const VENUE_PATTERN =
  /\b(venue|ruang|room|hall|ballroom|auditorium|studio|gedung|gudang|warehouse|konferensi|rapat|meeting|booth|lahan|yard)\b/i;

const EQUIPMENT_PATTERN =
  /\b(equipment|alat|peralatan|excavator|bulldozer|forklift|crane|genset|kamera|audio|sound|proyektor|projector|lighting|panggung|hybrid|mesin)\b/i;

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

/**
 * Resolves a visual map pin glyph for static product listings; presentation only.
 */
export function resolveProductPinKind(hints: TrackingVehicleHints): ProductPinKind {
  const text = normalizedText(hints);
  if (!text) return 'default';
  if (SHIP_PATTERN.test(text)) return 'ship';
  if (TRUCK_PATTERN.test(text)) return 'truck';
  if (VENUE_PATTERN.test(text)) return 'venue';
  if (EQUIPMENT_PATTERN.test(text)) return 'equipment';
  return 'default';
}

function drawVenueGlyph(context: CanvasRenderingContext2D, center: number, scale: number): void {
  const s = scale;
  context.save();
  context.translate(center, center);
  context.beginPath();
  context.moveTo(0, -6.5 * s);
  context.lineTo(6.8 * s, -1.6 * s);
  context.lineTo(4.8 * s, -1.6 * s);
  context.lineTo(4.8 * s, 5.8 * s);
  context.lineTo(-4.8 * s, 5.8 * s);
  context.lineTo(-4.8 * s, -1.6 * s);
  context.lineTo(-6.8 * s, -1.6 * s);
  context.closePath();
  context.fill();
  context.restore();
}

function drawEquipmentGlyph(
  context: CanvasRenderingContext2D,
  center: number,
  scale: number,
): void {
  const s = scale;
  context.save();
  context.translate(center, center);
  context.beginPath();
  context.roundRect(-6.2 * s, -4.4 * s, 12.4 * s, 9.6 * s, 1.4 * s);
  context.fill();
  context.lineWidth = Math.max(1.4, 1.5 * s);
  context.beginPath();
  context.moveTo(-3.0 * s, -4.4 * s);
  context.lineTo(-3.0 * s, -6.6 * s);
  context.lineTo(3.0 * s, -6.6 * s);
  context.lineTo(3.0 * s, -4.4 * s);
  context.stroke();
  context.restore();
}

export function drawProductPinIcon(options: ProductPinIconOptions): Icon {
  const size = options.size ?? 28;
  const ratio = options.ratio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const padding = 4;
  const canvasSize = size + padding * 2;
  const center = canvasSize / 2;
  const radius = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasSize * ratio);
  canvas.height = Math.round(canvasSize * ratio);
  const context = canvas.getContext('2d');

  if (context) {
    context.scale(ratio, ratio);
    context.shadowColor = 'rgb(0 0 0 / 24%)';
    context.shadowBlur = 4;
    context.shadowOffsetY = 1.5;

    context.beginPath();
    context.roundRect(center - radius, center - radius, size, size, 7);
    context.fillStyle = options.fill;
    context.fill();

    context.shadowColor = 'transparent';
    context.lineWidth = 2.4;
    context.strokeStyle = options.stroke;
    context.stroke();

    context.fillStyle = options.iconColor;
    context.strokeStyle = options.iconColor;
    const scale = radius / 14;

    if (options.kind === 'ship') {
      drawShipGlyph(context, center, scale);
    } else if (options.kind === 'truck') {
      drawTruckGlyph(context, center, scale);
    } else if (options.kind === 'venue') {
      drawVenueGlyph(context, center, scale);
    } else if (options.kind === 'equipment') {
      drawEquipmentGlyph(context, center, scale);
    } else {
      context.beginPath();
      context.arc(center, center, radius * 0.34, 0, Math.PI * 2);
      context.fill();
    }
  }

  return new Icon({ img: canvas, width: canvasSize, height: canvasSize });
}
