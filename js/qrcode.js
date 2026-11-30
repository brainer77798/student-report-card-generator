/**
 * Student Grade & Report Card Generator
 * Standards-compliant QR Code generator (qrcode.js)
 *
 * A real ISO/IEC 18004 encoder (Model 2): byte mode, versions 1-40, error
 * correction levels L/M/Q/H, Reed-Solomon ECC, all 8 mask patterns with the
 * standard penalty scoring, format + version information.  The result can be
 * scanned by any phone camera.  No network access or external library needed.
 *
 * Public API:
 *   QRCodeGenerator.encode(text, ecl = 'M')  -> { version, size, modules[][] }
 *   QRCodeGenerator.generateQRCodeSVG(text, pixelSize, color, bgColor, ecl)
 */

const QRCodeGenerator = (() => {
  // ---- Error-correction tables (index = version, index 0 unused) ----------
  const ECL = { L: 0, M: 1, Q: 2, H: 3 };
  const ECL_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];

  const NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  const MIN_VERSION = 1;
  const MAX_VERSION = 40;

  // ---- Helpers --------------------------------------------------------------
  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str));
    const out = [];
    const s = unescape(encodeURIComponent(str));
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function appendBits(buffer, value, length) {
    for (let i = length - 1; i >= 0; i--) buffer.push((value >>> i) & 1);
  }

  /** Number of data+ecc bits available in a symbol of this version (before ECC split). */
  function getNumRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function getNumDataCodewords(ver, eclIdx) {
    return Math.floor(getNumRawDataModules(ver) / 8)
      - ECC_CODEWORDS_PER_BLOCK[eclIdx][ver] * NUM_ERROR_CORRECTION_BLOCKS[eclIdx][ver];
  }

  function getAlignmentPatternPositions(ver) {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  // ---- Reed-Solomon over GF(2^8) / 0x11D ------------------------------------
  function rsMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsGenerator(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = rsMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = rsMultiply(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= rsMultiply(coef, factor); });
    }
    return result;
  }

  /** Split data codewords into blocks, add ECC to each, and interleave. */
  function addEccAndInterleave(data, ver, eclIdx) {
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[eclIdx][ver];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[eclIdx][ver];
    const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const divisor = rsGenerator(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, divisor);
      if (i < numShortBlocks) dat.push(0); // placeholder so all blocks have equal length
      blocks.push(dat.concat(ecc));
    }

    const result = [];
    for (let i = 0; i < blocks[0].length; i++) {
      blocks.forEach((block, j) => {
        // Skip the placeholder byte in short blocks
        if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
      });
    }
    return result;
  }

  // ---- Matrix construction ----------------------------------------------------
  function makeMatrix(size) {
    return Array.from({ length: size }, () => new Array(size).fill(false));
  }

  function drawFunctionPatterns(modules, isFunction, ver, size) {
    function setFunc(x, y, dark) {
      modules[y][x] = dark;
      isFunction[y][x] = true;
    }

    // Timing patterns
    for (let i = 0; i < size; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Finder patterns with separators
    function drawFinder(cx, cy) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) setFunc(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    // Alignment patterns
    const alignPos = getAlignmentPatternPositions(ver);
    const n = alignPos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            setFunc(alignPos[i] + dx, alignPos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }

    // Reserve format areas (real values written later) and draw version info
    drawFormatBits(modules, isFunction, size, 0, 0);
    drawVersion(modules, isFunction, ver, size);
  }

  function drawFormatBits(modules, isFunction, size, eclFormatBits, mask) {
    const data = (eclFormatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    function setFunc(x, y, dark) {
      modules[y][x] = dark;
      isFunction[y][x] = true;
    }
    const bit = (i) => ((bits >>> i) & 1) !== 0;

    for (let i = 0; i <= 5; i++) setFunc(8, i, bit(i));
    setFunc(8, 7, bit(6));
    setFunc(8, 8, bit(7));
    setFunc(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setFunc(14 - i, 8, bit(i));

    for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, bit(i));
    setFunc(8, size - 8, true); // always-dark module
  }

  function drawVersion(modules, isFunction, ver, size) {
    if (ver < 7) return;
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[b][a] = dark; isFunction[b][a] = true;
      modules[a][b] = dark; isFunction[a][b] = true;
    }
  }

  function drawCodewords(modules, isFunction, size, codewords) {
    let i = 0; // bit index into codewords
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunction[y][x] && i < codewords.length * 8) {
            modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  }

  function applyMask(modules, isFunction, size, mask) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!isFunction[y][x] && maskBit(mask, x, y)) modules[y][x] = !modules[y][x];
      }
    }
  }

  function penaltyScore(modules, size) {
    let result = 0;

    // Rule 1 (runs) + Rule 3 (finder-like patterns), rows then columns
    const scanLine = (getter) => {
      let score = 0;
      let runColor = false;
      let runLen = 0;
      const history = [0, 0, 0, 0, 0, 0, 0];

      const finderPenaltyAddHistory = (len) => {
        if (history[0] === 0) len += size; // virtual light border
        history.pop();
        history.unshift(len);
      };
      const finderPenaltyCount = () => {
        const n = history[1];
        const core = n > 0 && history[2] === n && history[3] === n * 3 && history[4] === n && history[5] === n;
        return (core && history[0] >= n * 4 && history[6] >= n ? 1 : 0)
             + (core && history[6] >= n * 4 && history[0] >= n ? 1 : 0);
      };
      const finderPenaltyTerminate = (currentRunColor, currentRunLen) => {
        if (currentRunColor) {
          finderPenaltyAddHistory(currentRunLen);
          currentRunLen = 0;
        }
        currentRunLen += size;
        finderPenaltyAddHistory(currentRunLen);
        return finderPenaltyCount();
      };

      for (let i = 0; i < size; i++) {
        const cell = getter(i);
        if (cell === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score++;
        } else {
          finderPenaltyAddHistory(runLen);
          if (!runColor) score += finderPenaltyCount() * 40;
          runColor = cell;
          runLen = 1;
        }
      }
      score += finderPenaltyTerminate(runColor, runLen) * 40;
      return score;
    };

    for (let y = 0; y < size; y++) result += scanLine((x) => modules[y][x]);
    for (let x = 0; x < size; x++) result += scanLine((y) => modules[y][x]);

    // Rule 2: 2x2 blocks of the same colour
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
      }
    }

    // Rule 4: dark/light balance
    let dark = 0;
    for (const row of modules) for (const cell of row) if (cell) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * 10;
    return result;
  }

  // ---- Public API -----------------------------------------------------------
  /**
   * Encode text (UTF-8, byte mode) into a QR symbol.
   * @returns {{version:number,size:number,ecl:string,mask:number,modules:boolean[][]}}
   */
  function encode(text, ecl = 'M') {
    const eclKey = ECL[ecl] !== undefined ? ecl : 'M';
    const eclIdx = ECL[eclKey];
    const bytes = utf8Bytes(String(text));

    // Choose the smallest version that can hold the data
    let ver = MIN_VERSION;
    let dataUsedBits = 0;
    for (; ; ver++) {
      if (ver > MAX_VERSION) throw new RangeError('Text is too long to encode as a QR code.');
      const capacityBits = getNumDataCodewords(ver, eclIdx) * 8;
      const countBits = ver <= 9 ? 8 : 16;
      dataUsedBits = 4 + countBits + bytes.length * 8;
      if (bytes.length < (1 << countBits) && dataUsedBits <= capacityBits) break;
    }

    // Build the bit stream
    const bits = [];
    appendBits(bits, 0x4, 4); // byte mode
    appendBits(bits, bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach((b) => appendBits(bits, b, 8));

    const capacityBits = getNumDataCodewords(ver, eclIdx) * 8;
    appendBits(bits, 0, Math.min(4, capacityBits - bits.length)); // terminator
    appendBits(bits, 0, (8 - (bits.length % 8)) % 8);             // byte align
    for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) appendBits(bits, pad, 8);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCodewords.push(v);
    }

    const allCodewords = addEccAndInterleave(dataCodewords, ver, eclIdx);
    const size = ver * 4 + 17;
    const modules = makeMatrix(size);
    const isFunction = makeMatrix(size);
    drawFunctionPatterns(modules, isFunction, ver, size);
    drawCodewords(modules, isFunction, size, allCodewords);

    // Try every mask, keep the one with the lowest penalty
    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(modules, isFunction, size, m);
      drawFormatBits(modules, isFunction, size, ECL_FORMAT_BITS[eclKey], m);
      const p = penaltyScore(modules, size);
      if (p < bestPenalty) { bestPenalty = p; bestMask = m; }
      applyMask(modules, isFunction, size, m); // undo (XOR)
    }
    applyMask(modules, isFunction, size, bestMask);
    drawFormatBits(modules, isFunction, size, ECL_FORMAT_BITS[eclKey], bestMask);

    return { version: ver, size, ecl: eclKey, mask: bestMask, modules };
  }

  /** Render a QR code as a self-contained SVG string (includes the 4-module quiet zone). */
  function generateQRCodeSVG(text, size = 100, color = '#0f172a', bgColor = '#ffffff', ecl = 'M') {
    const qr = encode(text, ecl);
    const border = 4;
    const dim = qr.size + border * 2;
    let path = '';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) path += `M${x + border} ${y + border}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Verification QR code"><rect width="${dim}" height="${dim}" fill="${bgColor}"/><path d="${path}" fill="${color}"/></svg>`;
  }

  return {
    encode,
    generateQRCodeSVG,
    _internals: { getNumDataCodewords, getNumRawDataModules }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = QRCodeGenerator;
}
