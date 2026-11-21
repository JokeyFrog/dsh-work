// Pure-JS ISO/IEC 18004 QR Code SVG generator (Byte mode, EC level M, Versions 1-10).
// Zero external dependencies.

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGenerator(ecCount) {
  let poly = [1]
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsEncode(data, ecCount) {
  const gen = rsGenerator(ecCount)
  const buf = new Uint8Array(data.length + ecCount)
  buf.set(data, 0)
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i]
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        buf[i + j] ^= gfMul(gen[j], coef)
      }
    }
  }
  return buf.slice(data.length)
}

// Version 1..10 EC level M table: [totalCodewords, ecPerBlock, [[count, dataCodewords], ...]]
const VERSIONS_M = [
  null,
  [26, 10, [[1, 16]]],
  [44, 16, [[1, 28]]],
  [70, 26, [[1, 44]]],
  [100, 18, [[2, 32]]],
  [134, 24, [[2, 43]]],
  [172, 16, [[4, 27]]],
  [196, 18, [[4, 31]]],
  [242, 22, [[2, 38], [2, 39]]],
  [292, 22, [[3, 36], [2, 37]]],
  [346, 26, [[4, 43], [1, 44]]],
]

const ALIGN_POS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
]

function chooseVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const dataCw = VERSIONS_M[v][2].reduce((sum, [c, d]) => sum + c * d, 0)
    const headerBits = 4 + (v >= 10 ? 16 : 8)
    const maxBytes = Math.floor((dataCw * 8 - headerBits) / 8)
    if (byteLen <= maxBytes) return v
  }
  throw new Error(`URL too long for QR code (${byteLen} bytes)`)
}

function encodeData(bytes, version) {
  const [, ecPerBlock, groups] = VERSIONS_M[version]
  const totalDataCw = groups.reduce((s, [c, d]) => s + c * d, 0)
  const bits = []
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }
  pushBits(0b0100, 4) // Byte mode
  pushBits(bytes.length, version >= 10 ? 16 : 8)
  for (const b of bytes) pushBits(b, 8)
  const maxBits = totalDataCw * 8
  const term = Math.min(4, maxBits - bits.length)
  pushBits(0, term)
  while (bits.length % 8 !== 0) bits.push(0)
  const data = []
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    data.push(b)
  }
  const pads = [0xec, 0x11]
  for (let i = 0; data.length < totalDataCw; i++) data.push(pads[i % 2])

  const blocks = []
  let offset = 0
  for (const [count, cw] of groups) {
    for (let i = 0; i < count; i++) {
      const slice = Uint8Array.from(data.slice(offset, offset + cw))
      offset += cw
      blocks.push({ data: slice, ec: rsEncode(slice, ecPerBlock) })
    }
  }

  const out = []
  const maxDataLen = Math.max(...blocks.map(b => b.data.length))
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i])
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const b of blocks) out.push(b.ec[i])
  }
  return out
}

function formatBits(maskPattern) {
  // EC level M = 00
  const data = (0b00 << 3) | maskPattern
  let rem = data << 10
  const poly = 0x537
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function versionBits(version) {
  let rem = version << 12
  const poly = 0x1f25
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12)
  }
  return (version << 12) | rem
}

function buildMatrix(version, codewords) {
  const size = version * 4 + 17
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1))
  const reserved = Array.from({ length: size }, () => new Uint8Array(size))

  const set = (r, c, val, isFunc = true) => {
    mod[r][c] = val ? 1 : 0
    if (isFunc) reserved[r][c] = 1
  }

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc
        if (r < 0 || r >= size || c < 0 || c >= size) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const onRing = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6)
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        set(r, c, onRing || inCore)
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }

  const coords = ALIGN_POS[version]
  for (const r0 of coords) {
    for (const c0 of coords) {
      if (reserved[r0][c0]) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          set(r0 + dr, c0 + dc, dark)
        }
      }
    }
  }

  set(size - 8, 8, 1) // dark module
  // Reserve format info areas
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { reserved[8][i] = 1; reserved[i][8] = 1 }
  }
  for (let i = 0; i < 8; i++) reserved[8][size - 1 - i] = 1
  for (let i = 0; i < 7; i++) reserved[size - 1 - i][8] = 1

  if (version >= 7) {
    const vb = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1
      const a = Math.floor(i / 3), b = (i % 3) + size - 11
      set(a, b, bit)
      set(b, a, bit)
    }
  }

  // Place data bits
  let bitIdx = 0
  const totalBits = codewords.length * 8
  let up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc
        if (reserved[r][c]) continue
        let bit = 0
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        mod[r][c] = bit
      }
    }
    up = !up
  }

  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ]

  const applyFormat = (grid, mask) => {
    const fb = formatBits(mask)
    for (let i = 0; i <= 5; i++) grid[8][i] = (fb >>> (14 - i)) & 1
    grid[8][7] = (fb >>> 8) & 1
    grid[8][8] = (fb >>> 7) & 1
    grid[7][8] = (fb >>> 6) & 1
    for (let i = 9; i < 15; i++) grid[14 - i][8] = (fb >>> (14 - i)) & 1
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fb >>> (14 - i)) & 1
    for (let i = 0; i < 8; i++) grid[8][size - 8 + i] = (fb >>> (7 - i)) & 1
  }

  const penalty = (g) => {
    let score = 0
    for (let r = 0; r < size; r++) {
      let run = 1
      for (let c = 1; c < size; c++) {
        if (g[r][c] === g[r][c - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1 }
        else run = 1
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1
      for (let r = 1; r < size; r++) {
        if (g[r][c] === g[r - 1][c]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1 }
        else run = 1
      }
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = g[r][c]
        if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) score += 3
      }
    }
    return score
  }

  let bestGrid = null
  let bestScore = Infinity
  for (let m = 0; m < 8; m++) {
    const grid = mod.map((row, r) => row.map((v, c) => (reserved[r][c] ? v : (maskFn[m](r, c) ? v ^ 1 : v))))
    applyFormat(grid, m)
    const s = penalty(grid)
    if (s < bestScore) { bestScore = s; bestGrid = grid }
  }
  return bestGrid
}

export function qrSvg(text) {
  const bytes = Buffer.from(String(text), 'utf8')
  const version = chooseVersion(bytes.length)
  const codewords = encodeData(bytes, version)
  const grid = buildMatrix(version, codewords)
  const size = grid.length
  const margin = 2
  const total = size + margin * 2
  const cells = []
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) cells.push(`M${c + margin},${r + margin}h1v1h-1z`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${cells.join('')}" fill="#111"/></svg>`
}
