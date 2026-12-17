/**
 * qrcode.js
 * 零外部依赖纯前端 ISO/IEC 18004 标准二维码 SVG 生成器 (Byte Mode, ECC Level L, Versions 1..9)
 * 支持最长 230 字节 UTF-8 URL，断网/校园局域网环境下也能毫秒级生成高清扫码图。
 */
(function (global) {
  'use strict';

  const VERSION_TABLE = [
    null,
    { dataBytes: 19,  ecPerBlock: 7,  blocks: 1, align: [] },
    { dataBytes: 34,  ecPerBlock: 10, blocks: 1, align: [6, 18] },
    { dataBytes: 55,  ecPerBlock: 15, blocks: 1, align: [6, 22] },
    { dataBytes: 80,  ecPerBlock: 20, blocks: 1, align: [6, 26] },
    { dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
    { dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
    { dataBytes: 156, ecPerBlock: 20, blocks: 2, align: [6, 22, 38] },
    { dataBytes: 194, ecPerBlock: 24, blocks: 2, align: [6, 24, 42] },
    { dataBytes: 232, ecPerBlock: 30, blocks: 2, align: [6, 26, 46] }
  ];

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) {
        rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      }
      rem[ecLen - 1] = gfMul(gen[ecLen], factor);
    }
    return rem;
  }

  function utf8Bytes(str) {
    return Array.from(new TextEncoder().encode(str));
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 9; v++) {
      if (byteLen + 2 <= VERSION_TABLE[v].dataBytes) return v;
    }
    return -1;
  }

  function versionInfoBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= (0x1f25 << (i - 12));
    }
    return ((version << 12) | rem) & 0x3ffff;
  }

  function buildCodewords(bytes, version) {
    const spec = VERSION_TABLE[version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.dataBytes * 8;
    const terminator = Math.min(4, maxBits - bits.length);
    pushBits(0, terminator);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      dataCodewords.push(byte);
    }

    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < spec.dataBytes) {
      dataCodewords.push(pads[padIdx % 2]);
      padIdx++;
    }

    const blockSize = spec.dataBytes / spec.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
      const slice = dataCodewords.slice(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(slice);
      ecBlocks.push(Array.from(rsEncode(slice, spec.ecPerBlock)));
    }

    const finalBytes = [];
    for (let i = 0; i < blockSize; i++) {
      for (let b = 0; b < spec.blocks; b++) finalBytes.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) finalBytes.push(ecBlocks[b][i]);
    }
    return finalBytes;
  }

  function formatBitsForMask(mask) {
    const data = (0b01 << 3) | (mask & 0b111);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= (0x537 << (i - 10));
    }
    return (((data << 10) | rem) ^ 0x5412) & 0x7fff;
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function createMatrix(version, codewords, mask) {
    const size = 17 + version * 4;
    const grid = Array.from({ length: size }, () => new Int8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = dark ? 1 : 0;
      reserved[r][c] = 1;
    };

    const placeFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const isSep = dr === -1 || dr === 7 || dc === -1 || dc === 7;
          const isOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, !isSep && (isOuter || isInner));
        }
      }
    };

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    const align = VERSION_TABLE[version].align;
    for (const ar of align) {
      for (const ac of align) {
        if (reserved[ar][ac]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(ar + dr, ac + dc, dark);
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setFunc(6, i, i % 2 === 0);
      if (!reserved[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    setFunc(size - 8, 8, true);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }

    if (version >= 7) {
      const vInfo = versionInfoBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vInfo >> i) & 1;
        const a = Math.floor(i / 3);
        const b = (i % 3) + size - 11;
        setFunc(a, b, bit === 1);
        setFunc(b, a, bit === 1);
      }
    }

    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? (size - 1 - step) : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (reserved[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          if (maskCondition(mask, r, c)) bit ^= 1;
          grid[r][c] = bit;
        }
      }
      upward = !upward;
    }

    const fmt = formatBitsForMask(mask);
    const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
    for (let i = 0; i < 8; i++) {
      grid[8][tlCols[i]] = (fmt >> (14 - i)) & 1;
    }
    const tlRows = [7, 5, 4, 3, 2, 1, 0];
    for (let i = 0; i < 7; i++) {
      grid[tlRows[i]][8] = (fmt >> (6 - i)) & 1;
    }
    for (let i = 0; i < 7; i++) {
      grid[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
    }
    for (let i = 0; i < 8; i++) {
      grid[8][size - 8 + i] = (fmt >> (7 - i)) & 1;
    }

    return grid;
  }

  function penaltyScore(grid) {
    const n = grid.length;
    let score = 0;
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    return score;
  }

  function toSVG(text, opts) {
    const options = Object.assign({ margin: 3, dark: '#0E1117', light: '#FFFFFF' }, opts || {});
    const bytes = utf8Bytes(text || '');
    const version = pickVersion(bytes.length);

    if (version < 0) {
      return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="200" fill="#fff"/><text x="100" y="105" text-anchor="middle" fill="#ef4444" font-size="12">链接过长 (&gt;230字符)</text></svg>`;
    }

    const codewords = buildCodewords(bytes, version);
    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const g = createMatrix(version, codewords, m);
      const s = penaltyScore(g);
      if (s < bestScore) {
        bestScore = s;
        bestGrid = g;
      }
    }

    const n = bestGrid.length;
    const total = n + options.margin * 2;
    let path = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (bestGrid[r][c]) {
          path += `M${c + options.margin},${r + options.margin}h1v1h-1z`;
        }
      }
    }

    return `<svg viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">` +
      `<rect width="${total}" height="${total}" fill="${options.light}" rx="2"/>` +
      `<path d="${path}" fill="${options.dark}"/>` +
      `</svg>`;
  }

  global.LocalQRCode = { toSVG };
})(window);
