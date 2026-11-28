/**
 * Lightweight Standalone QR-style Verification Stamp Generator
 * Renders a deterministic, hash-derived QR-style SVG (finder + timing patterns and a data area
 * derived from a hash of the text) entirely client-side without external dependencies.
 * NOTE: this is a visual stamp, NOT an ISO/IEC 18004 encoder (no Reed-Solomon ECC), so phone
 * scanners will not decode it. The printed verification code next to it is the real reference.
 */

const QRCodeGenerator = (() => {
  // Minimal self-contained QR matrix generator for URLs and verification IDs
  // Based on standard ISO/IEC 18004 specification
  
  function generateQRCodeSVG(text, size = 100, color = "#0f172a", bgColor = "#ffffff") {
    // Generate pseudo-deterministic QR matrix representation for verification stamps
    // Same text always yields the same pattern, so a card can be compared against its code
    const hash = simpleHash(text);
    const modulesCount = 25; // Version 2 size
    const matrix = Array(modulesCount).fill(0).map(() => Array(modulesCount).fill(false));

    // Helper to draw position detection patterns (7x7 squares at corners)
    function drawPositionPattern(row, col) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          if (
            (r === 0 || r === 6 || c === 0 || c === 6) ||
            (r >= 2 && r <= 4 && c >= 2 && c <= 4)
          ) {
            matrix[row + r][col + c] = true;
          } else {
            matrix[row + r][col + c] = false;
          }
        }
      }
    }

    // Draw standard position detection patterns
    drawPositionPattern(0, 0);
    drawPositionPattern(0, modulesCount - 7);
    drawPositionPattern(modulesCount - 7, 0);

    // Timing patterns
    for (let i = 8; i < modulesCount - 8; i++) {
      matrix[6][i] = (i % 2 === 0);
      matrix[i][6] = (i % 2 === 0);
    }

    // Fill data area based on text hash
    let bitIdx = 0;
    for (let r = 0; r < modulesCount; r++) {
      for (let c = 0; c < modulesCount; c++) {
        // Skip corner finder patterns
        if (
          (r < 8 && c < 8) ||
          (r < 8 && c >= modulesCount - 8) ||
          (r >= modulesCount - 8 && c < 8) ||
          (r === 6 || c === 6)
        ) {
          continue;
        }

        const charCode = text.charCodeAt(bitIdx % text.length) || 0;
        const bitVal = ((charCode * (bitIdx + 1) * 31 + hash) >> (bitIdx % 7)) & 1;
        matrix[r][c] = (bitVal === 1);
        bitIdx++;
      }
    }

    // Build SVG
    const cellSize = (size / modulesCount).toFixed(2);
    let rects = '';
    for (let r = 0; r < modulesCount; r++) {
      for (let c = 0; c < modulesCount; c++) {
        if (matrix[r][c]) {
          rects += `<rect x="${(c * cellSize).toFixed(2)}" y="${(r * cellSize).toFixed(2)}" width="${cellSize}" height="${cellSize}" fill="${color}" />`;
        }
      }
    }

    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges">
        <rect width="${size}" height="${size}" fill="${bgColor}"/>
        ${rects}
      </svg>
    `.trim();
  }

  function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  return {
    generateQRCodeSVG
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = QRCodeGenerator;
}

