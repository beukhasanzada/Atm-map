// Zero-dependency RGBA PNG icon generator for PWA manifest icons.
// Produces 192x192 and 512x512 "any" and "maskable" icons under public/icons/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT_DIR = resolve('public/icons');
mkdirSync(OUT_DIR, { recursive: true });

// Precompute CRC32 lookup table for PNG chunks.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const alpha = Math.min(1, Math.max(0, a));
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = 255;
}

function inRoundedRect(nx, ny, halfW, halfH, radius) {
  const dx = Math.max(Math.abs(nx) - (halfW - radius), 0);
  const dy = Math.max(Math.abs(ny) - (halfH - radius), 0);
  return Math.hypot(dx, dy) <= radius;
}

function drawIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  // Safe zone scale: maskable keeps emblem inside inner ~70% so outer 20% mask never clips.
  const emblemScale = maskable ? 0.68 : 0.84;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coords in [-1, 1]
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;

      const idx = (y * size + x) * 4;
      // Swiss Utility Deep Navy background (#0F1E36)
      const t = (y + 0.5) / size;
      const bgR = Math.round(15 + 5 * (1 - t));
      const bgG = Math.round(30 + 8 * (1 - t));
      const bgB = Math.round(54 + 10 * (1 - t));

      if (!maskable && !inRoundedRect(nx, ny, 0.96, 0.96, 0.24)) {
        // Transparent outer corners for "any" icon
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
        continue;
      }

      buf[idx] = bgR;
      buf[idx + 1] = bgG;
      buf[idx + 2] = bgB;
      buf[idx + 3] = 255;

      // Coordinates in emblem space
      const ex = nx / emblemScale;
      const ey = ny / emblemScale;

      const pinTopY = -0.14;
      const pinR = 0.52;
      const distHead = Math.hypot(ex, ey - pinTopY);
      const inHead = distHead <= pinR;

      // Tapered pin tail from head down to tip at (0, 0.78)
      const tipY = 0.78;
      let inTail = false;
      if (ey >= pinTopY && ey <= tipY) {
        const progress = (ey - pinTopY) / (tipY - pinTopY);
        const halfWidth = pinR * (1 - progress * 0.98) * 0.88;
        inTail = Math.abs(ex) <= halfWidth;
      }

      if (inHead || inTail) {
        // Warm Cream (#F7F4EC) pin body
        blendPixel(buf, size, x, y, 247, 244, 236, 1);

        // Inner Deep Navy cutout inside pin head
        const cardDist = Math.hypot(ex, ey - pinTopY);
        if (cardDist <= 0.28) {
          blendPixel(buf, size, x, y, 15, 30, 54, 1);

          // Crisp horizontal ATM card slot + Forest Green status dot (#1E6B52)
          if (ey >= pinTopY - 0.09 && ey <= pinTopY - 0.02 && Math.abs(ex) <= 0.16) {
            blendPixel(buf, size, x, y, 247, 244, 236, 1);
          } else if (ey >= pinTopY + 0.04 && ey <= pinTopY + 0.11 && ex >= -0.16 && ex <= 0.02) {
            blendPixel(buf, size, x, y, 247, 244, 236, 1);
          } else if (Math.hypot(ex - 0.11, ey - (pinTopY + 0.075)) <= 0.05) {
            blendPixel(buf, size, x, y, 30, 107, 82, 1);
          }
        }
      }
    }
  }

  return encodePng(size, size, buf);
}

const specs = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-192-maskable.png', size: 192, maskable: true },
  { file: 'icon-512-maskable.png', size: 512, maskable: true },
];

for (const spec of specs) {
  const png = drawIcon(spec.size, { maskable: spec.maskable });
  const outPath = resolve(OUT_DIR, spec.file);
  writeFileSync(outPath, png);
  console.log(`Generated ${spec.file} (${png.length} bytes)`);
}
