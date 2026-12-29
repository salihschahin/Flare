import type { Vec3 } from '../types/tarkov';

export interface FloorExtent {
  height?: [number, number];
  bounds?: Array<[[number, number], [number, number], string?]>;
}

export interface FloorLayerDef {
  name: string;
  svgLayer?: string;
  tilePath?: string;
  extents?: FloorExtent[];
}

export interface FloorMapConfigLike {
  heightRange?: [number, number];
  layers?: FloorLayerDef[];
}

function pointInBoundsRect(x: number, z: number, rect: [[number, number], [number, number], string?]): boolean {
  const minX = Math.min(rect[0][0], rect[1][0]);
  const maxX = Math.max(rect[0][0], rect[1][0]);
  const minZ = Math.min(rect[0][1], rect[1][1]);
  const maxZ = Math.max(rect[0][1], rect[1][1]);
  return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
}

export function positionMatchesExtent(
  pos: Vec3,
  extent: FloorExtent,
  yRange?: [number, number]
): boolean {
  if (extent.bounds && extent.bounds.length > 0) {
    const insideAny = extent.bounds.some((rect) => pointInBoundsRect(pos.x, pos.z, rect));
    if (!insideAny) return false;
  }

  if (extent.height && extent.height.length === 2) {
    const [hMin, hMax] = extent.height;
    if (yRange) {
      const [yBottom, yTop] = yRange;
      return yTop >= hMin && yBottom <= hMax;
    }
    return pos.y >= hMin && pos.y <= hMax;
  }

  return true;
}

export function positionMatchesLayer(
  pos: Vec3,
  layer: FloorLayerDef,
  yRange?: [number, number]
): boolean {
  if (!layer.extents || layer.extents.length === 0) return false;
  return layer.extents.some((ext) => positionMatchesExtent(pos, ext, yRange));
}

/**
 * Returns the name of the floor layer that contains `pos`, or `'BASE'` if it sits on the main/ground level.
 * Bounded building extents are checked before unbounded global height ranges so upper-floor interiors
 * (e.g. Customs Dorms 3rd floor) match accurately.
 */
export function detectFloorForPosition(
  pos: Vec3,
  mapConfig: FloorMapConfigLike,
  yRange?: [number, number]
): string {
  const layers = mapConfig.layers ?? [];
  if (layers.length === 0) return 'BASE';

  // Pass 1: bounded extents first (highest specificity)
  for (const layer of layers) {
    for (const ext of layer.extents ?? []) {
      if (ext.bounds && ext.bounds.length > 0 && positionMatchesExtent(pos, ext, yRange)) {
        return layer.name;
      }
    }
  }

  // Pass 2: unbounded global height bands
  for (const layer of layers) {
    for (const ext of layer.extents ?? []) {
      if ((!ext.bounds || ext.bounds.length === 0) && positionMatchesExtent(pos, ext, yRange)) {
        return layer.name;
      }
    }
  }

  return 'BASE';
}

/**
 * Determines whether a world position belongs to the currently selected floor (`'BASE'` or layer name).
 */
export function isPositionOnActiveFloor(
  pos: Vec3,
  activeFloor: string,
  mapConfig: FloorMapConfigLike,
  yRange?: [number, number]
): boolean {
  const layers = mapConfig.layers ?? [];
  if (layers.length === 0) return true;

  if (activeFloor === 'BASE') {
    // Classify BASE by point elevation (`pos.y`) so tall ground-floor extract volumes touching an upper band stay active
    const matchedOverlay = layers.some((layer) => positionMatchesLayer(pos, layer, undefined));
    return !matchedOverlay;
  }

  const targetLayer = layers.find((l) => l.name === activeFloor);
  if (!targetLayer || !targetLayer.extents || targetLayer.extents.length === 0) {
    return true;
  }

  return positionMatchesLayer(pos, targetLayer, yRange);
}
