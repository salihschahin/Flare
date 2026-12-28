import L from 'leaflet';
import rawMapsConfig from '../data/mapsConfig.json';
import type { TarkovMap, Vec3 } from '../types/tarkov';

export interface MapLayerExtent {
  height?: [number, number];
  bounds?: Array<[[number, number], [number, number], string?]>;
}

export interface InteractiveMapLayer {
  name: string;
  svgLayer?: string;
  tilePath?: string;
  show?: boolean;
  extents?: MapLayerExtent[];
}

export interface InteractiveMapLabel {
  position: [number, number];
  text: string;
  rotation?: string | number;
  size?: number;
  top?: number;
  bottom?: number;
}

export interface InteractiveMapConfig {
  key: string;
  projection: string;
  tileSize?: number;
  minZoom?: number;
  maxZoom?: number;
  transform?: [number, number, number, number];
  coordinateRotation?: number;
  bounds: [[number, number], [number, number]];
  svgBounds?: [[number, number], [number, number]];
  author?: string;
  authorLink?: string;
  svgPath?: string;
  svgLayer?: string;
  tilePath?: string;
  heightRange?: [number, number];
  layers?: InteractiveMapLayer[];
  labels?: InteractiveMapLabel[];
}

interface RawMapGroup {
  normalizedName: string;
  primaryPath: string;
  maps: InteractiveMapConfig[];
}

const mapGroups = rawMapsConfig as unknown as RawMapGroup[];

export const MAP_VARIANT_TO_CANONICAL_KEY: Record<string, string> = {
  'night-factory': 'factory',
  'ground-zero-21': 'ground-zero',
  'ground-zero-tutorial': 'ground-zero',
  'the-lab-dark': 'the-lab',
};

export function getCanonicalMapKey(normalizedName: string): string {
  return MAP_VARIANT_TO_CANONICAL_KEY[normalizedName] ?? normalizedName;
}

export function getInteractiveMapConfigs(): InteractiveMapConfig[] {
  const result: InteractiveMapConfig[] = [];
  for (const group of mapGroups) {
    const interactive = group.maps.find((m) => m.projection === 'interactive');
    if (interactive) {
      result.push(interactive);
    }
  }
  return result;
}

const interactiveConfigByKey = new Map<string, InteractiveMapConfig>();
for (const cfg of getInteractiveMapConfigs()) {
  interactiveConfigByKey.set(cfg.key, cfg);
}

export function getInteractiveMapConfig(keyOrNormalizedName: string): InteractiveMapConfig | undefined {
  const canonical = getCanonicalMapKey(keyOrNormalizedName);
  return interactiveConfigByKey.get(canonical) ?? interactiveConfigByKey.get(keyOrNormalizedName);
}

export function getCanonicalMapEntity(
  keyOrNormalizedName: string,
  maps: TarkovMap[]
): TarkovMap | undefined {
  const canonical = getCanonicalMapKey(keyOrNormalizedName);
  return (
    maps.find((m) => m.normalizedName === canonical) ??
    maps.find((m) => getCanonicalMapKey(m.normalizedName) === canonical)
  );
}

export function getVariantMapIds(canonicalKey: string, maps: TarkovMap[]): Set<string> {
  const ids = new Set<string>();
  for (const m of maps) {
    if (getCanonicalMapKey(m.normalizedName) === canonicalKey) {
      ids.add(m.id);
    }
  }
  return ids;
}

export function applyRotation(latLng: L.LatLng, rotation: number | undefined): L.LatLng {
  if (!latLng.lng && !latLng.lat) {
    return L.latLng(0, 0);
  }
  if (!rotation) {
    return latLng;
  }
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x = latLng.lng;
  const y = latLng.lat;
  return L.latLng(x * sin + y * cos, x * cos - y * sin);
}

/**
 * Exact tarkov-dev Leaflet CRS transformation and rotation projection.
 */
export function createTarkovCRS(mapConfig: InteractiveMapConfig): L.CRS {
  let scaleX = 1;
  let scaleY = 1;
  let marginX = 0;
  let marginY = 0;
  if (mapConfig.transform) {
    scaleX = mapConfig.transform[0];
    scaleY = mapConfig.transform[2] * -1;
    marginX = mapConfig.transform[1];
    marginY = mapConfig.transform[3];
  }
  const rot = mapConfig.coordinateRotation ?? 0;

  return L.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(scaleX, marginX, scaleY, marginY),
    projection: L.extend({}, L.Projection.LonLat, {
      project: (latLng: L.LatLngExpression) => {
        const ll = L.latLng(latLng);
        return L.Projection.LonLat.project(applyRotation(ll, rot));
      },
      unproject: (point: L.PointExpression) => {
        return applyRotation(L.Projection.LonLat.unproject(L.point(point)), rot * -1);
      },
    }),
  });
}

export function worldToLatLng(pos: Pick<Vec3, 'x' | 'z'>): [number, number] {
  return [pos.z, pos.x];
}

export function boundsToLatLngBounds(bounds: [[number, number], [number, number]]): L.LatLngBounds {
  return L.latLngBounds([bounds[0][1], bounds[0][0]], [bounds[1][1], bounds[1][0]]);
}

export function computePlayerMarkerRotation(
  yawDegrees: number | undefined,
  coordinateRotation: number | undefined
): number {
  let addRotation = coordinateRotation ?? 0;
  if (addRotation === 90 || addRotation === 270) {
    addRotation += 180;
  }
  return (yawDegrees ?? 0) + addRotation;
}

/**
 * Finds all interactive maps whose world-coordinate bounding box contains (x, z),
 * sorted by smallest bounding box area first (most specific match).
 */
export function guessMapsContainingPoint(x: number, z: number): string[] {
  const matches: Array<{ key: string; area: number }> = [];
  for (const cfg of getInteractiveMapConfigs()) {
    const minX = Math.min(cfg.bounds[0][0], cfg.bounds[1][0]);
    const maxX = Math.max(cfg.bounds[0][0], cfg.bounds[1][0]);
    const minZ = Math.min(cfg.bounds[0][1], cfg.bounds[1][1]);
    const maxZ = Math.max(cfg.bounds[0][1], cfg.bounds[1][1]);
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      matches.push({ key: cfg.key, area: (maxX - minX) * (maxZ - minZ) });
    }
  }
  matches.sort((a, b) => a.area - b.area);
  return matches.map((m) => m.key);
}

/**
 * Returns a reasonable sample coordinate near the center of a map for the "Test Pin" button.
 */
export function getMapCenterWorldCoords(mapConfig: InteractiveMapConfig): Vec3 {
  return {
    x: Number(((mapConfig.bounds[0][0] + mapConfig.bounds[1][0]) / 2).toFixed(2)),
    y: 1.5,
    z: Number(((mapConfig.bounds[0][1] + mapConfig.bounds[1][1]) / 2).toFixed(2)),
  };
}
