/**
 * Generate assets/icon.png — a minimal 256x256 app/tray icon (dark rounded
 * square with a terminal prompt glyph), written with a tiny dependency-free
 * PNG encoder. Replace with a real brand icon before shipping.
 * @module dsh-desktop/scripts/gen-icon
 */
import zlib from 'node:zlib'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 256
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ── tiny PNG encoder ────────────────────────────────────────────────────────

const CRC_TABLE = new Int32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c
}

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encodePng(rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(SIZE, 0)
  ihdr.writeUInt32BE(SIZE, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  // scanlines with filter byte 0
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1))
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 4 + 1)] = 0
    rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
  }
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

// ── drawing ─────────────────────────────────────────────────────────────────

const rgba = Buffer.alloc(SIZE * SIZE * 4)
const at = (x, y) => (y * SIZE + x) * 4

function fillRect(x0, y0, x1, y1, [r, g, b, a]) {
  for (let y = Math.max(0, y0); y <= Math.min(SIZE - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(SIZE - 1, x1); x++) {
      const i = at(x, y)
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = a
    }
  }
}

function inRoundedRect(x, y, x0, y0, x1, y1, radius) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.max(x0 + radius, Math.min(x1 - radius, x))
  const cy = Math.max(y0 + radius, Math.min(y1 - radius, y))
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
}

function fillRoundedRect(x0, y0, x1, y1, radius, color) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (inRoundedRect(x, y, x0, y0, x1, y1, radius)) {
        const i = at(x, y)
        rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = color[3]
      }
    }
  }
}

// Thick line between two points (axis-aligned only; used for the prompt glyph).
function fillThickLine(x0, y0, x1, y1, thickness, color) {
  const minX = Math.min(x0, x1); const maxX = Math.max(x0, x1)
  const minY = Math.min(y0, y1); const maxY = Math.max(y0, y1)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      for (let dx = -thickness; dx <= thickness; dx++) {
        for (let dy = -thickness; dy <= thickness; dy++) {
          if (dx * dx + dy * dy <= thickness * thickness) {
            const i = at(x + dx, y + dy)
            rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = color[3]
          }
        }
      }
    }
  }
}

const DARK = [16, 24, 48, 255]      // deep blue-black tile
const LIGHT = [214, 225, 245, 255]  // pale terminal glyph
const ACCENT = [77, 130, 255, 255]  // blue accent bar

// Tile: 32..224 (192px), radius 40.
fillRoundedRect(32, 32, 223, 223, 40, DARK)
// Accent bar at the top of the tile.
fillRoundedRect(32, 32, 223, 52, 10, ACCENT)
// Prompt glyph: ">_" with a chevron and an underscore.
fillThickLine(88, 104, 128, 128, 7, LIGHT)  // chevron top stroke
fillThickLine(88, 152, 128, 128, 7, LIGHT)  // chevron bottom stroke
fillThickLine(96, 168, 176, 168, 7, LIGHT)  // underscore

const out = path.join(root, 'assets', 'icon.png')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, encodePng(rgba))
console.log(`wrote ${out} (${fs.statSync(out).size} bytes)`)
