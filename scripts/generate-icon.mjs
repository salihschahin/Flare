import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'build');

// Standard IEEE 802.3 CRC32 table for PNG chunk checksums
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;

  for (const { size, data } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.data)]);
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function blendPixel(buf, idx, r, g, b, a) {
  const srcA = clamp(a);
  if (srcA <= 0) return;
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

/**
 * Signed distance for a chamfered tactical octagon/rounded badge.
 */
function sdfRoundedRect(px, py, halfW, halfH, radius) {
  const qx = Math.abs(px) - halfW + radius;
  const qy = Math.abs(py) - halfH + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function sdfChamferedBox(px, py, half, chamfer) {
  const ax = Math.abs(px);
  const ay = Math.abs(py);
  const dBox = Math.max(ax - half, ay - half);
  const dDiag = (ax + ay - (half * 2 - chamfer)) * Math.SQRT1_2;
  return Math.max(dBox, dDiag);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const half = s / 2;
  // Use 2x2 supersampling for crisp anti-aliasing at every size
  const samples = size <= 32 ? 3 : 2;
  const invSamples = 1 / (samples * samples);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          // Normalized coords in [-1, 1]
          const u = ((x + (sx + 0.5) / samples) / s) * 2 - 1;
          const v = ((y + (sy + 0.5) / samples) / s) * 2 - 1;
          const r = Math.hypot(u, v);

          const pr = [0, 0, 0, 0];

          // 1. Outer tactical rounded badge body (#0d1015 -> #181e27 gradient)
          const dOuter = sdfRoundedRect(u, v, 0.9, 0.9, 0.24);
          if (dOuter <= 0.015) {
            const alpha = smoothstep(0.015, -0.01, dOuter);
            const grad = clamp((1 - v) * 0.5);
            const vignette = clamp(1 - r * 0.42, 0.45, 1);
            const baseR = (11 + grad * 13) * vignette;
            const baseG = (14 + grad * 16) * vignette;
            const baseB = (20 + grad * 22) * vignette;
            // Subtle warm brass sheen at top
            const sheen = Math.max(0, 1 - Math.abs(v + 0.72) * 2.2) * 0.12;
            const cR = baseR + 210 * sheen;
            const cG = baseG + 175 * sheen;
            const cB = baseB + 120 * sheen;
            const dAlpha = alpha;
            pr[0] = cR;
            pr[1] = cG;
            pr[2] = cB;
            pr[3] = dAlpha;

            // Inner chamfered gold accent frame
            const dChamfer = sdfChamferedBox(u, v, 0.77, 0.28);
            const borderThickness = size <= 24 ? 0.045 : 0.028;
            if (Math.abs(dChamfer) <= borderThickness) {
              const ba = smoothstep(borderThickness, borderThickness * 0.35, Math.abs(dChamfer));
              // Brushed brass-gold gradient (#b89358 -> #ead0a0)
              const gMix = clamp((0.5 - v * 0.45) + u * 0.12);
              const gR = 175 + gMix * 60;
              const gG = 138 + gMix * 66;
              const gB = 82 + gMix * 70;
              pr[0] = pr[0] * (1 - ba) + gR * ba;
              pr[1] = pr[1] * (1 - ba) + gG * ba;
              pr[2] = pr[2] * (1 - ba) + gB * ba;
            }

            // Soft subtle inner ring glow behind reticle
            const ringDist = Math.abs(r - 0.44);
            const ringW = size <= 24 ? 0.048 : 0.026;
            if (ringDist < ringW + 0.04) {
              const glow = smoothstep(ringW + 0.04, 0, ringDist) * 0.18;
              pr[0] = pr[0] * (1 - glow) + 210 * glow;
              pr[1] = pr[1] * (1 - glow) + 175 * glow;
              pr[2] = pr[2] * (1 - glow) + 120 * glow;
            }

            // Precision crosshair outer ring
            if (ringDist <= ringW) {
              const ra = smoothstep(ringW, ringW * 0.3, ringDist);
              const gMix = clamp(0.6 - v * 0.35);
              const gR = 195 + gMix * 42;
              const gG = 158 + gMix * 48;
              const gB = 98 + gMix * 52;
              pr[0] = pr[0] * (1 - ra) + gR * ra;
              pr[1] = pr[1] * (1 - ra) + gG * ra;
              pr[2] = pr[2] * (1 - ra) + gB * ra;
            }

            // Secondary subtle hairline compass ring
            const innerRingDist = Math.abs(r - 0.24);
            const innerRingW = 0.011;
            if (innerRingDist <= innerRingW && size >= 32) {
              const irA = smoothstep(innerRingW, 0.002, innerRingDist) * 0.45;
              pr[0] = pr[0] * (1 - irA) + 210 * irA;
              pr[1] = pr[1] * (1 - irA) + 175 * irA;
              pr[2] = pr[2] * (1 - irA) + 120 * irA;
            }

            // 4 precision crosshair ticks (N, E, S, W)
            const tickHalfW = size <= 24 ? 0.045 : 0.026;
            const inVertTick = Math.abs(u) <= tickHalfW && Math.abs(v) >= 0.18 && Math.abs(v) <= 0.61;
            const inHorizTick = Math.abs(v) <= tickHalfW && Math.abs(u) >= 0.18 && Math.abs(u) <= 0.61;
            if (inVertTick || inHorizTick) {
              const dEdge = inVertTick
                ? Math.min(tickHalfW - Math.abs(u), Math.abs(v) - 0.18, 0.61 - Math.abs(v))
                : Math.min(tickHalfW - Math.abs(v), Math.abs(u) - 0.18, 0.61 - Math.abs(u));
              const ta = smoothstep(0, 0.012, dEdge);
              pr[0] = pr[0] * (1 - ta) + 232 * ta;
              pr[1] = pr[1] * (1 - ta) + 202 * ta;
              pr[2] = pr[2] * (1 - ta) + 146 * ta;
            }

            // Diagonal compass minor ticks (NE, NW, SE, SW)
            if (size >= 48) {
              const diag1 = Math.abs(u - v) * Math.SQRT1_2;
              const diag2 = Math.abs(u + v) * Math.SQRT1_2;
              const onDiag = (diag1 <= 0.014 || diag2 <= 0.014) && r >= 0.44 && r <= 0.55;
              if (onDiag) {
                const da = 0.65;
                pr[0] = pr[0] * (1 - da) + 210 * da;
                pr[1] = pr[1] * (1 - da) + 175 * da;
                pr[2] = pr[2] * (1 - da) + 120 * da;
              }
            }

            // Emerald tactical center dot with soft halo (#22c55e)
            const dotR = size <= 24 ? 0.11 : 0.08;
            if (r < dotR + 0.09) {
              const halo = smoothstep(dotR + 0.09, dotR * 0.5, r) * 0.42;
              pr[0] = pr[0] * (1 - halo) + 34 * halo;
              pr[1] = pr[1] * (1 - halo) + 197 * halo;
              pr[2] = pr[2] * (1 - halo) + 94 * halo;
            }
            if (r <= dotR) {
              const dotA = smoothstep(dotR, dotR * 0.55, r);
              pr[0] = pr[0] * (1 - dotA) + 52 * dotA;
              pr[1] = pr[1] * (1 - dotA) + 225 * dotA;
              pr[2] = pr[2] * (1 - dotA) + 122 * dotA;
            }
          }

          accR += pr[0] * pr[3];
          accG += pr[1] * pr[3];
          accB += pr[2] * pr[3];
          accA += pr[3];
        }
      }

      const outA = accA * invSamples;
      const idx = (y * s + x) * 4;
      if (outA > 0) {
        buf[idx] = Math.min(255, Math.round((accR * invSamples) / outA));
        buf[idx + 1] = Math.min(255, Math.round((accG * invSamples) / outA));
        buf[idx + 2] = Math.min(255, Math.round((accB * invSamples) / outA));
        buf[idx + 3] = Math.min(255, Math.round(outA * 255));
      }
    }
  }

  return encodePng(size, size, buf);
}

async function main() {
  await fs.mkdir(BUILD_DIR, { recursive: true });
  const sizes = [256, 64, 48, 32, 16];
  const entries = sizes.map((size) => ({ size, data: renderIcon(size) }));

  const pngPath = path.join(BUILD_DIR, 'icon.png');
  const icoPath = path.join(BUILD_DIR, 'icon.ico');

  await fs.writeFile(pngPath, entries[0].data);
  await fs.writeFile(icoPath, encodeIco(entries));

  const pngStat = await fs.stat(pngPath);
  const icoStat = await fs.stat(icoPath);
  console.log(`Generated ${pngPath} (${pngStat.size} bytes)`);
  console.log(`Generated ${icoPath} (${icoStat.size} bytes) with sizes: ${sizes.join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
