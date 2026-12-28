import type { ParsedScreenshotPin } from '../types/tarkov';

const EFT_SCREENSHOT_REGEX =
  /^(?:(?<timestamp>\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}(?:-\d{2})?\])_?)?(?<x>-?\d+(?:\.\d+)?),\s*(?<y>-?\d+(?:\.\d+)?),\s*(?<z>-?\d+(?:\.\d+)?)(?:_?(?<rx>-?\d+(?:\.\d+)?),\s*(?<ry>-?\d+(?:\.\d+)?),\s*(?<rz>-?\d+(?:\.\d+)?),\s*(?<rw>-?\d+(?:\.\d+)?))?(?:\s*\(\d+\))?(?:\.(?:png|jpg|jpeg))?$/i;

/**
 * Converts EFT screenshot Unity quaternion (rx, ry, rz, rw) to yaw angle in degrees.
 * Exact axis mapping matching the-hideout/TarkovMonitor GameWatcher.cs:
 *   QuarternionsToYaw(float x, float z, float y, float w)
 */
export function quaternionToYawDegrees(rx: number, ry: number, rz: number, rw: number): number {
  const x = rx;
  const z = ry;
  const y = rz;
  const w = rw;

  const sinyCosp = 2.0 * (w * z + x * y);
  const cosyCosp = 1.0 - 2.0 * (y * y + z * z);
  const yawRad = Math.atan2(sinyCosp, cosyCosp);
  return yawRad * (180.0 / Math.PI);
}

/**
 * Parses an Escape from Tarkov PrintScreen filename or raw coordinate string.
 * Examples:
 *  - "2026-12-28[19-05]_156.20, 25.52, -83.59_0.01234, -0.70711, 0.01234, 0.70711 (0).png"
 *  - "2026-12-28[19-05-12]_156.20, 25.52, -83.59_-0.01, 0.85, 0.01, 0.52 (1).png"
 *  - "156.20, 25.52, -83.59"
 */
export function parseTarkovScreenshotFilename(
  filenameOrCoords: string,
  options?: {
    filePath?: string;
    mtimeMs?: number;
    source?: ParsedScreenshotPin['source'];
  }
): ParsedScreenshotPin | null {
  const trimmed = filenameOrCoords.trim();
  if (!trimmed) return null;

  // Strip directory path if a full path was pasted
  const baseName = trimmed.split(/[\\/]/).pop() ?? trimmed;
  const match = baseName.match(EFT_SCREENSHOT_REGEX);
  if (!match || !match.groups) return null;

  const x = Number.parseFloat(match.groups.x);
  const y = Number.parseFloat(match.groups.y);
  const z = Number.parseFloat(match.groups.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null;
  }

  let quaternion: ParsedScreenshotPin['quaternion'] | undefined;
  let yawDegrees: number | undefined;

  if (
    match.groups.rx !== undefined &&
    match.groups.ry !== undefined &&
    match.groups.rz !== undefined &&
    match.groups.rw !== undefined
  ) {
    const qx = Number.parseFloat(match.groups.rx);
    const qy = Number.parseFloat(match.groups.ry);
    const qz = Number.parseFloat(match.groups.rz);
    const qw = Number.parseFloat(match.groups.rw);
    if ([qx, qy, qz, qw].every(Number.isFinite)) {
      quaternion = { x: qx, y: qy, z: qz, w: qw };
      yawDegrees = quaternionToYawDegrees(qx, qy, qz, qw);
    }
  }

  const timestamp = match.groups.timestamp ?? new Date(options?.mtimeMs ?? Date.now()).toISOString().slice(0, 19);
  const detectedAt = options?.mtimeMs ?? Date.now();

  return {
    id: `${baseName}-${detectedAt}`,
    filename: baseName,
    filePath: options?.filePath,
    timestamp,
    detectedAt,
    position: { x, y, z },
    quaternion,
    yawDegrees,
    source: options?.source ?? 'manual',
  };
}
