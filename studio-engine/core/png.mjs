// Pure-Node PNG decoder, encoder, sprite checks and premultiplied-alpha resampler.
// Zero external dependencies; uses node:zlib only.
import { deflateSync, inflateSync } from 'node:zlib'
import { StudioError } from './util.mjs'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const ALPHA_SOLID = 16
const num = n => Math.round(n * 1000) / 1000

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, crcInput, crcBuf])
}

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

function unfilterScanlines(raw, width, height, bpp, bitDepth, channels) {
  const rowBits = width * channels * bitDepth
  const rowBytes = Math.ceil(rowBits / 8)
  const expected = height * (rowBytes + 1)
  if (raw.length < expected) throw new StudioError('PNG 像素数据不完整。', 'BAD_PNG')
  const out = Buffer.alloc(height * rowBytes)
  for (let y = 0; y < height; y++) {
    const srcOff = y * (rowBytes + 1)
    const filter = raw[srcOff]
    const dstOff = y * rowBytes
    const prevOff = (y - 1) * rowBytes
    for (let i = 0; i < rowBytes; i++) {
      const x = raw[srcOff + 1 + i]
      const a = i >= bpp ? out[dstOff + i - bpp] : 0
      const b = y > 0 ? out[prevOff + i] : 0
      const c = (y > 0 && i >= bpp) ? out[prevOff + i - bpp] : 0
      let v
      if (filter === 0) v = x
      else if (filter === 1) v = (x + a) & 0xff
      else if (filter === 2) v = (x + b) & 0xff
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 0xff
      else if (filter === 4) v = (x + paeth(a, b, c)) & 0xff
      else throw new StudioError(`不支持的 PNG 滤镜类型 ${filter}。`, 'BAD_PNG')
      out[dstOff + i] = v
    }
  }
  return { data: out, rowBytes }
}

function toRgba(scanlines, rowBytes, width, height, colorType, bitDepth, palette, trns) {
  const rgba = new Uint8Array(width * height * 4)
  const sampleAt = (rowOff, idx) => {
    if (bitDepth === 8) return scanlines[rowOff + idx]
    if (bitDepth === 16) return scanlines[rowOff + idx * 2]
    const perByte = 8 / bitDepth
    const byteVal = scanlines[rowOff + Math.floor(idx / perByte)]
    const shift = (perByte - 1 - (idx % perByte)) * bitDepth
    const max = (1 << bitDepth) - 1
    const raw = (byteVal >> shift) & max
    return colorType === 3 ? raw : Math.round((raw * 255) / max)
  }

  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4
      if (colorType === 6) {
        rgba[dst] = sampleAt(rowOff, x * 4)
        rgba[dst + 1] = sampleAt(rowOff, x * 4 + 1)
        rgba[dst + 2] = sampleAt(rowOff, x * 4 + 2)
        rgba[dst + 3] = sampleAt(rowOff, x * 4 + 3)
      } else if (colorType === 2) {
        const r = sampleAt(rowOff, x * 3)
        const g = sampleAt(rowOff, x * 3 + 1)
        const b = sampleAt(rowOff, x * 3 + 2)
        let a = 255
        if (trns && trns.length >= 6) {
          const tr = bitDepth === 16 ? trns[0] : trns[1]
          const tg = bitDepth === 16 ? trns[2] : trns[3]
          const tb = bitDepth === 16 ? trns[4] : trns[5]
          if (r === tr && g === tg && b === tb) a = 0
        }
        rgba[dst] = r; rgba[dst + 1] = g; rgba[dst + 2] = b; rgba[dst + 3] = a
      } else if (colorType === 0) {
        const g = sampleAt(rowOff, x)
        let a = 255
        if (trns && trns.length >= 2) {
          const tg = bitDepth === 16 ? trns[0] : trns[1]
          if (g === tg) a = 0
        }
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = a
      } else if (colorType === 4) {
        const g = sampleAt(rowOff, x * 2)
        const a = sampleAt(rowOff, x * 2 + 1)
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = a
      } else if (colorType === 3) {
        const idx = sampleAt(rowOff, x)
        if (!palette || idx * 3 + 2 >= palette.length) throw new StudioError('PNG 调色板索引无效。', 'BAD_PNG')
        rgba[dst] = palette[idx * 3]
        rgba[dst + 1] = palette[idx * 3 + 1]
        rgba[dst + 2] = palette[idx * 3 + 2]
        rgba[dst + 3] = (trns && idx < trns.length) ? trns[idx] : 255
      } else {
        throw new StudioError(`不支持的 PNG 颜色类型 ${colorType}。`, 'BAD_PNG')
      }
    }
  }
  return rgba
}

export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new StudioError('不是有效的 PNG 文件。', 'BAD_PNG')
  }
  let pos = 8
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0
  let seenIhdr = false
  let palette = null, trns = null
  const idat = []

  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const dataStart = pos + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > buf.length) throw new StudioError('PNG 块长度越界。', 'BAD_PNG')
    const data = buf.subarray(dataStart, dataEnd)
    pos = dataEnd + 4

    if (type === 'IHDR') {
      if (len !== 13) throw new StudioError('PNG IHDR 长度无效。', 'BAD_PNG')
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      const compression = data[10]
      const filterMethod = data[11]
      interlace = data[12]
      if (!width || !height || width > 16384 || height > 16384) throw new StudioError('PNG 尺寸无效。', 'BAD_PNG')
      if (compression !== 0 || filterMethod !== 0) throw new StudioError('不支持的 PNG 压缩或滤镜方式。', 'BAD_PNG')
      seenIhdr = true
    } else if (type === 'PLTE') {
      palette = data
    } else if (type === 'tRNS') {
      trns = data
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
  }
  if (!seenIhdr || idat.length === 0) throw new StudioError('PNG 缺少关键数据块。', 'BAD_PNG')

  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
  const channels = channelsMap[colorType]
  if (!channels) throw new StudioError(`不支持的 PNG 颜色类型 ${colorType}。`, 'BAD_PNG')
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8))
  const raw = inflateSync(Buffer.concat(idat))

  if (interlace === 0) {
    const { data: scanlines, rowBytes } = unfilterScanlines(raw, width, height, bpp, bitDepth, channels)
    return { width, height, data: toRgba(scanlines, rowBytes, width, height, colorType, bitDepth, palette, trns) }
  }
  if (interlace === 1) {
    const adam7 = [
      [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
      [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
    ]
    const full = new Uint8Array(width * height * 4)
    let rawOff = 0
    for (const [x0, y0, dx, dy] of adam7) {
      const pw = Math.ceil(Math.max(0, width - x0) / dx)
      const ph = Math.ceil(Math.max(0, height - y0) / dy)
      if (!pw || !ph) continue
      const rowBytes = Math.ceil((pw * channels * bitDepth) / 8)
      const passLen = ph * (rowBytes + 1)
      const passRaw = raw.subarray(rawOff, rawOff + passLen)
      rawOff += passLen
      const { data: passScan } = unfilterScanlines(passRaw, pw, ph, bpp, bitDepth, channels)
      const passRgba = toRgba(passScan, rowBytes, pw, ph, colorType, bitDepth, palette, trns)
      for (let py = 0; py < ph; py++) {
        const y = y0 + py * dy
        for (let px = 0; px < pw; px++) {
          const x = x0 + px * dx
          const src = (py * pw + px) * 4
          const dst = (y * width + x) * 4
          full[dst] = passRgba[src]; full[dst + 1] = passRgba[src + 1]
          full[dst + 2] = passRgba[src + 2]; full[dst + 3] = passRgba[src + 3]
        }
      }
    }
    return { width, height, data: full }
  }
  throw new StudioError(`不支持的 PNG 交错模式 ${interlace}。`, 'BAD_PNG')
}

export function encodePng(raster) {
  const { width, height, data } = raster
  const rowBytes = width * 4
  const raw = Buffer.alloc(height * (rowBytes + 1))
  for (let y = 0; y < height; y++) {
    const dstOff = y * (rowBytes + 1)
    raw[dstOff] = 1 // Sub filter
    const srcOff = y * rowBytes
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= 4 ? data[srcOff + i - 4] : 0
      raw[dstOff + 1 + i] = (data[srcOff + i] - left) & 0xff
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8  // bit depth
  ihdr[9] = 6  // RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  const compressed = deflateSync(raw, { level: 6 })
  return new Uint8Array(Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]))
}

export function checkSprite(raster) {
  const { width, height, data } = raster
  let transparent = 0
  let minX = width, minY = height, maxX = -1, maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3]
      if (a < ALPHA_SOLID) { transparent++; continue }
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  const ring = Math.max(1, Math.round(Math.min(width, height) * 0.01))
  let edge = 0, edgeOpaque = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= ring && y >= ring && x < width - ring && y < height - ring) continue
      edge++
      if (data[(y * width + x) * 4 + 3] >= ALPHA_SOLID) edgeOpaque++
    }
  }
  const total = width * height
  const empty = maxX < 0
  const bbox = empty ? { x: 0, y: 0, w: 0, h: 0 } : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
  const transparentRatio = transparent / total
  const edgeOpaqueRatio = edge === 0 ? 0 : edgeOpaque / edge
  const subjectCoverage = (bbox.w * bbox.h) / total
  const problems = []
  if (transparentRatio < 0.05) problems.push('背景不透明，缺少有效透明通道')
  if (edgeOpaqueRatio > 0.04) problems.push('主体贴边或超出画布边缘')
  if (empty) problems.push('图像为空')
  else if (subjectCoverage < 0.04) problems.push('主体在画布中占比过小')
  return {
    width, height,
    hasAlpha: transparentRatio > 0,
    transparentRatio: num(transparentRatio),
    edgeOpaqueRatio: num(edgeOpaqueRatio),
    subjectCoverage: num(subjectCoverage),
    bbox,
    pass: problems.length === 0,
    problems,
  }
}

export function resample(src, box, outW, outH) {
  const out = new Uint8Array(outW * outH * 4)
  const scaleX = box.w / outW
  const scaleY = box.h / outH
  for (let oy = 0; oy < outH; oy++) {
    const sy0 = box.y + oy * scaleY
    const sy1 = box.y + (oy + 1) * scaleY
    const iy0 = Math.max(0, Math.floor(sy0))
    const iy1 = Math.min(src.height - 1, Math.floor(Math.max(sy0, sy1 - 1e-6)))
    for (let ox = 0; ox < outW; ox++) {
      const sx0 = box.x + ox * scaleX
      const sx1 = box.x + (ox + 1) * scaleX
      const ix0 = Math.max(0, Math.floor(sx0))
      const ix1 = Math.min(src.width - 1, Math.floor(Math.max(sx0, sx1 - 1e-6)))
      let pr = 0, pg = 0, pb = 0, pa = 0, weightSum = 0
      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy1, sy + 1) - Math.max(sy0, sy)
        if (wy <= 0) continue
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx1, sx + 1) - Math.max(sx0, sx)
          if (wx <= 0) continue
          const w = wx * wy
          const idx = (sy * src.width + sx) * 4
          const a = src.data[idx + 3] / 255
          pr += src.data[idx] * a * w
          pg += src.data[idx + 1] * a * w
          pb += src.data[idx + 2] * a * w
          pa += a * w
          weightSum += w
        }
      }
      const dst = (oy * outW + ox) * 4
      if (weightSum > 0 && pa > 0) {
        const avgA = pa / weightSum
        out[dst] = Math.min(255, Math.round(pr / pa))
        out[dst + 1] = Math.min(255, Math.round(pg / pa))
        out[dst + 2] = Math.min(255, Math.round(pb / pa))
        out[dst + 3] = Math.min(255, Math.round(avgA * 255))
      }
    }
  }
  return out
}

export function fitSprite(raster, size, padding = 0.06) {
  const checks = checkSprite(raster)
  const box = checks.bbox.w > 0 ? checks.bbox : { x: 0, y: 0, w: raster.width, h: raster.height }
  const inner = Math.max(1, Math.round(size * (1 - padding * 2)))
  const scale = Math.min(inner / box.w, inner / box.h)
  const outW = Math.max(1, Math.round(box.w * scale))
  const outH = Math.max(1, Math.round(box.h * scale))
  const scaled = resample(raster, box, outW, outH)
  const out = new Uint8Array(size * size * 4)
  const offX = Math.floor((size - outW) / 2)
  const offY = Math.floor((size - outH) / 2)
  for (let y = 0; y < outH; y++) {
    out.set(scaled.subarray(y * outW * 4, (y + 1) * outW * 4), ((y + offY) * size + offX) * 4)
  }
  return { width: size, height: size, data: out }
}

export function fitToDimensions(raster, targetW, targetH, transparent) {
  if (transparent && targetW === targetH) return fitSprite(raster, targetW)
  return {
    width: targetW,
    height: targetH,
    data: resample(raster, { x: 0, y: 0, w: raster.width, h: raster.height }, targetW, targetH),
  }
}

export function shrinkToWidth(raster, maxWidth) {
  if (raster.width <= maxWidth) return raster
  const height = Math.max(1, Math.round((raster.height * maxWidth) / raster.width))
  return {
    width: maxWidth,
    height,
    data: resample(raster, { x: 0, y: 0, w: raster.width, h: raster.height }, maxWidth, height),
  }
}

export function isPng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  return buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)
}

export function removeSolidBackdrop(raster) {
  const { width, height, data } = raster
  if (!width || !height) return raster
  let borderCount = 0, borderTransparent = 0
  const borderSamples = []
  const sampleBorder = (x, y) => {
    const i = (y * width + x) * 4
    borderCount++
    if (data[i + 3] < 240) borderTransparent++
    else borderSamples.push([data[i], data[i + 1], data[i + 2]])
  }
  for (let x = 0; x < width; x++) {
    sampleBorder(x, 0)
    if (height > 1) sampleBorder(x, height - 1)
  }
  for (let y = 1; y < height - 1; y++) {
    sampleBorder(0, y)
    if (width > 1) sampleBorder(width - 1, y)
  }
  if (borderCount === 0 || borderTransparent / borderCount > 0.1 || borderSamples.length < 4) return raster

  const cornerCoords = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ]
  const corners = cornerCoords.map(([x, y]) => {
    const i = (y * width + x) * 4
    return [data[i], data[i + 1], data[i + 2], data[i + 3]]
  }).filter(c => c[3] >= 240)
  if (corners.length < 3) return raster

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  let bg = null
  for (const candidate of corners) {
    const close = corners.filter(c => dist(c, candidate) <= 42)
    if (close.length >= 3) {
      bg = [
        Math.round(close.reduce((s, c) => s + c[0], 0) / close.length),
        Math.round(close.reduce((s, c) => s + c[1], 0) / close.length),
        Math.round(close.reduce((s, c) => s + c[2], 0) / close.length),
      ]
      break
    }
  }
  if (!bg) return raster

  const out = new Uint8Array(data)
  const total = width * height
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0, tail = 0
  const hardThreshold = 38
  const softThreshold = 68

  const tryPush = (x, y) => {
    const idx = y * width + x
    if (visited[idx]) return
    const p = idx * 4
    if (out[p + 3] < ALPHA_SOLID) {
      visited[idx] = 1
      queue[tail++] = idx
      return
    }
    const d = Math.hypot(out[p] - bg[0], out[p + 1] - bg[1], out[p + 2] - bg[2])
    if (d <= hardThreshold) {
      visited[idx] = 1
      out[p + 3] = 0
      queue[tail++] = idx
    }
  }

  for (let x = 0; x < width; x++) {
    tryPush(x, 0)
    if (height > 1) tryPush(x, height - 1)
  }
  for (let y = 1; y < height - 1; y++) {
    tryPush(0, y)
    if (width > 1) tryPush(width - 1, y)
  }

  while (head < tail) {
    const idx = queue[head++]
    const x = idx % width
    const y = (idx - x) / width
    if (x > 0) tryPush(x - 1, y)
    if (x + 1 < width) tryPush(x + 1, y)
    if (y > 0) tryPush(x, y - 1)
    if (y + 1 < height) tryPush(x, y + 1)
  }

  // Soften 1px fringe adjacent to cleared background pixels.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (visited[idx]) continue
      const p = idx * 4
      if (out[p + 3] === 0) continue
      const touchesBg =
        (x > 0 && visited[idx - 1]) ||
        (x + 1 < width && visited[idx + 1]) ||
        (y > 0 && visited[idx - width]) ||
        (y + 1 < height && visited[idx + width])
      if (!touchesBg) continue
      const d = Math.hypot(out[p] - bg[0], out[p + 1] - bg[1], out[p + 2] - bg[2])
      if (d < softThreshold) {
        const ratio = Math.max(0, Math.min(1, (d - hardThreshold) / (softThreshold - hardThreshold)))
        out[p + 3] = Math.min(out[p + 3], Math.round(ratio * 255))
      }
    }
  }

  return { width, height, data: out }
}
