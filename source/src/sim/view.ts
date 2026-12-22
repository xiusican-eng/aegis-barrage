import { CONFIG } from './config';

/**
 * Pure perspective-projection helpers for the fixed battle camera.
 * Mirrors the Three.js camera exactly (Y=0 combat plane, no roll, no camera X follow)
 * so the simulation can derive true on-screen bounds without importing three.
 */

const PITCH = (CONFIG.camera.pitch * Math.PI) / 180;
const TAN = Math.tan((CONFIG.camera.fov * Math.PI) / 360);
const HEIGHT = CONFIG.camera.distance * Math.sin(PITCH);
const BACK = CONFIG.camera.distance * Math.cos(PITCH);
const COS = Math.cos(PITCH);
const SIN = Math.sin(PITCH);

/**
 * Visual height of the protagonist model above the combat plane. Movement limits are
 * solved for this height so the *rendered ship* (not its ground shadow) can actually
 * reach the PRD's Y ∈ [8%, 95%] screen band.
 */
export const PLAYER_VISUAL_Y = 0.9;
/**
 * Vertical safety margin. CONFIG.arena defines the desired centre band; the small inset
 * keeps the lower hull and tail flare clear of the HUD and viewport edge.
 */
export const VISUAL_SAFETY = 0.006;

export interface ScreenPoint {
  /** Normalised screen space: 0 = left / top, 1 = right / bottom. */
  x: number;
  y: number;
  /** Camera-space depth; <= 0 means behind the camera. */
  depth: number;
  visible: boolean;
}

/** Project a point on the Y=0 combat plane (or `height` above it) to screen space. */
export function projectToScreen(x: number, z: number, aspect: number, height = 0): ScreenPoint {
  // Camera sits at (0, D·sin(p), D·cos(p)) looking at the origin. Decompose the
  // camera→point vector onto the camera's up and forward axes.
  const q = BACK - z;
  const forwardComponent = HEIGHT * SIN + q * COS;
  const upComponent = -HEIGHT * COS + q * SIN + height;
  const depth = forwardComponent;
  if (depth <= 0.001) return { x: 0.5, y: 0.5, depth: 0, visible: false };
  const ndcX = x / (TAN * aspect * depth);
  const ndcY = upComponent / (TAN * depth);
  return {
    x: ndcX * 0.5 + 0.5,
    y: 0.5 - ndcY * 0.5,
    depth,
    visible: Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1,
  };
}

/** World half-width of the visible combat plane at a given z. */
export function halfWidthAt(z: number, aspect: number): number {
  return TAN * aspect * (HEIGHT * SIN + (BACK - z) * COS);
}

function zForScreenY(target: number): number {
  let low = -140;
  let high = 60;
  for (let i = 0; i < 90; i += 1) {
    const mid = (low + high) * 0.5;
    // Solve for the rendered ship's height, not the ground point.
    const fraction = projectToScreen(0, mid, 16 / 9, PLAYER_VISUAL_Y).y;
    if (fraction < target) low = mid;
    else high = mid;
  }
  return (low + high) * 0.5;
}

export interface ArenaBounds {
  zMin: number;
  zMax: number;
  xAt: (z: number) => number;
}

let cachedAspect = 0;
let cachedBounds: ArenaBounds | undefined;

/** Player movement bounds inscribed inside the visible trapezoid with HUD safety. */
export function arenaBounds(aspect: number): ArenaBounds {
  if (cachedBounds && cachedAspect === aspect) return cachedBounds;
  const zMin = zForScreenY(CONFIG.arena.topScreen + VISUAL_SAFETY);
  const zMax = zForScreenY(CONFIG.arena.bottomScreen - VISUAL_SAFETY);
  const bounds: ArenaBounds = {
    zMin,
    zMax,
    xAt: (z: number) => halfWidthAt(Math.max(zMin, Math.min(zMax, z)), aspect) * CONFIG.arena.xFraction,
  };
  cachedAspect = aspect;
  cachedBounds = bounds;
  return bounds;
}

export function clampToArena(x: number, z: number, aspect: number): { x: number; z: number } {
  const bounds = arenaBounds(aspect);
  const clampedZ = Math.max(bounds.zMin, Math.min(bounds.zMax, z));
  const limit = bounds.xAt(clampedZ);
  return { x: Math.max(-limit, Math.min(limit, x)), z: clampedZ };
}

export function isOnScreen(x: number, z: number, aspect: number): boolean {
  return projectToScreen(x, z, aspect).visible;
}

/** Normalised screen position of the rendered player sprite. */
export function playerScreenPoint(x: number, z: number, aspect: number): ScreenPoint {
  return projectToScreen(x, z, aspect, PLAYER_VISUAL_Y);
}
