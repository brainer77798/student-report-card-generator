"""Standards-compliant QR Code generator (ISO/IEC 18004, Model 2) - pure Python, no dependencies.

This is a line-for-line port of js/qrcode.js so the web app and the Streamlit edition print the very same,
phone-scannable QR code: byte mode, versions 1-40, error-correction levels L/M/Q/H, Reed-Solomon ECC,
all 8 mask patterns with the standard penalty scoring, and format / version information.

    encode(text, ecl="M")                      -> {"version", "size", "ecl", "mask", "modules"}
    qr_svg(text, size, color, bg_color, ecl)   -> SVG string (identical to QRCodeGenerator.generateQRCodeSVG)

test_app_backend.py compares this module with js/qrcode.js (module for module, SVG for SVG).
"""

from __future__ import annotations

import math
from typing import Any, Dict, List

ECL = {"L": 0, "M": 1, "Q": 2, "H": 3}
ECL_FORMAT_BITS = {"L": 1, "M": 0, "Q": 3, "H": 2}

# Index = version (index 0 unused), one row per error-correction level L, M, Q, H
ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
]
NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
]

MIN_VERSION = 1
MAX_VERSION = 40


# ---- helpers -----------------------------------------------------------------------------------
def _append_bits(buffer: List[int], value: int, length: int) -> None:
    for i in range(length - 1, -1, -1):
        buffer.append((value >> i) & 1)


def get_num_raw_data_modules(ver: int) -> int:
    """Data + ECC modules available in a symbol of this version."""
    result = (16 * ver + 128) * ver + 64
    if ver >= 2:
        num_align = ver // 7 + 2
        result -= (25 * num_align - 10) * num_align - 55
        if ver >= 7:
            result -= 36
    return result


def get_num_data_codewords(ver: int, ecl_idx: int) -> int:
    return get_num_raw_data_modules(ver) // 8 - ECC_CODEWORDS_PER_BLOCK[ecl_idx][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl_idx][ver]


def _alignment_pattern_positions(ver: int) -> List[int]:
    if ver == 1:
        return []
    num_align = ver // 7 + 2
    step = 26 if ver == 32 else math.ceil((ver * 4 + 4) / (num_align * 2 - 2)) * 2
    result = [6]
    pos = ver * 4 + 10
    while len(result) < num_align:
        result.insert(1, pos)
        pos -= step
    return result


# ---- Reed-Solomon over GF(2^8) / 0x11D -------------------------------------------------------------
def _rs_multiply(x: int, y: int) -> int:
    z = 0
    for i in range(7, -1, -1):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def _rs_generator(degree: int) -> List[int]:
    result = [0] * degree
    result[degree - 1] = 1
    root = 1
    for _ in range(degree):
        for j in range(len(result)):
            result[j] = _rs_multiply(result[j], root)
            if j + 1 < len(result):
                result[j] ^= result[j + 1]
        root = _rs_multiply(root, 0x02)
    return result


def _rs_remainder(data: List[int], divisor: List[int]) -> List[int]:
    result = [0] * len(divisor)
    for b in data:
        factor = b ^ result.pop(0)
        result.append(0)
        for i, coef in enumerate(divisor):
            result[i] ^= _rs_multiply(coef, factor)
    return result


def _add_ecc_and_interleave(data: List[int], ver: int, ecl_idx: int) -> List[int]:
    num_blocks = NUM_ERROR_CORRECTION_BLOCKS[ecl_idx][ver]
    block_ecc_len = ECC_CODEWORDS_PER_BLOCK[ecl_idx][ver]
    raw_codewords = get_num_raw_data_modules(ver) // 8
    num_short_blocks = num_blocks - (raw_codewords % num_blocks)
    short_block_len = raw_codewords // num_blocks

    blocks: List[List[int]] = []
    divisor = _rs_generator(block_ecc_len)
    k = 0
    for i in range(num_blocks):
        dat = data[k:k + short_block_len - block_ecc_len + (0 if i < num_short_blocks else 1)]
        k += len(dat)
        ecc = _rs_remainder(dat, divisor)
        if i < num_short_blocks:
            dat = dat + [0]  # placeholder so every block has the same length
        blocks.append(dat + ecc)

    result: List[int] = []
    for i in range(len(blocks[0])):
        for j, block in enumerate(blocks):
            if i != short_block_len - block_ecc_len or j >= num_short_blocks:  # skip the placeholder byte
                result.append(block[i])
    return result


# ---- matrix construction ---------------------------------------------------------------------------
def _make_matrix(size: int) -> List[List[bool]]:
    return [[False] * size for _ in range(size)]


def _set_func(modules, is_function, x: int, y: int, dark: bool) -> None:
    modules[y][x] = dark
    is_function[y][x] = True


def _draw_format_bits(modules, is_function, size: int, ecl_format_bits: int, mask: int) -> None:
    data = (ecl_format_bits << 3) | mask
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    bits = ((data << 10) | rem) ^ 0x5412

    def bit(i: int) -> bool:
        return ((bits >> i) & 1) != 0

    for i in range(0, 6):
        _set_func(modules, is_function, 8, i, bit(i))
    _set_func(modules, is_function, 8, 7, bit(6))
    _set_func(modules, is_function, 8, 8, bit(7))
    _set_func(modules, is_function, 7, 8, bit(8))
    for i in range(9, 15):
        _set_func(modules, is_function, 14 - i, 8, bit(i))

    for i in range(0, 8):
        _set_func(modules, is_function, size - 1 - i, 8, bit(i))
    for i in range(8, 15):
        _set_func(modules, is_function, 8, size - 15 + i, bit(i))
    _set_func(modules, is_function, 8, size - 8, True)  # always-dark module


def _draw_version(modules, is_function, ver: int, size: int) -> None:
    if ver < 7:
        return
    rem = ver
    for _ in range(12):
        rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
    bits = (ver << 12) | rem
    for i in range(18):
        dark = ((bits >> i) & 1) != 0
        a = size - 11 + (i % 3)
        b = i // 3
        modules[b][a] = dark
        is_function[b][a] = True
        modules[a][b] = dark
        is_function[a][b] = True


def _draw_function_patterns(modules, is_function, ver: int, size: int) -> None:
    for i in range(size):  # timing patterns
        _set_func(modules, is_function, 6, i, i % 2 == 0)
        _set_func(modules, is_function, i, 6, i % 2 == 0)

    def draw_finder(cx: int, cy: int) -> None:
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                dist = max(abs(dx), abs(dy))
                x, y = cx + dx, cy + dy
                if 0 <= x < size and 0 <= y < size:
                    _set_func(modules, is_function, x, y, dist not in (2, 4))

    draw_finder(3, 3)
    draw_finder(size - 4, 3)
    draw_finder(3, size - 4)

    align_pos = _alignment_pattern_positions(ver)
    n = len(align_pos)
    for i in range(n):
        for j in range(n):
            if (i == 0 and j == 0) or (i == 0 and j == n - 1) or (i == n - 1 and j == 0):
                continue
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    _set_func(modules, is_function, align_pos[i] + dx, align_pos[j] + dy, max(abs(dx), abs(dy)) != 1)

    _draw_format_bits(modules, is_function, size, 0, 0)  # reserve; the real values are written after masking
    _draw_version(modules, is_function, ver, size)


def _draw_codewords(modules, is_function, size: int, codewords: List[int]) -> None:
    i = 0
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                upward = ((right + 1) & 2) == 0
                y = size - 1 - vert if upward else vert
                if not is_function[y][x] and i < len(codewords) * 8:
                    modules[y][x] = ((codewords[i >> 3] >> (7 - (i & 7))) & 1) != 0
                    i += 1
        right -= 2


def _mask_bit(mask: int, x: int, y: int) -> bool:
    if mask == 0:
        return (x + y) % 2 == 0
    if mask == 1:
        return y % 2 == 0
    if mask == 2:
        return x % 3 == 0
    if mask == 3:
        return (x + y) % 3 == 0
    if mask == 4:
        return (x // 3 + y // 2) % 2 == 0
    if mask == 5:
        return ((x * y) % 2) + ((x * y) % 3) == 0
    if mask == 6:
        return (((x * y) % 2) + ((x * y) % 3)) % 2 == 0
    return (((x + y) % 2) + ((x * y) % 3)) % 2 == 0


def _apply_mask(modules, is_function, size: int, mask: int) -> None:
    for y in range(size):
        for x in range(size):
            if not is_function[y][x] and _mask_bit(mask, x, y):
                modules[y][x] = not modules[y][x]


def _penalty_score(modules, size: int) -> int:
    result = 0

    def scan_line(getter) -> int:
        score = 0
        run_color = False
        run_len = 0
        history = [0] * 7

        def add_history(length: int) -> None:
            if history[0] == 0:
                length += size  # virtual light border
            history.pop()
            history.insert(0, length)

        def count_patterns() -> int:
            n = history[1]
            core = n > 0 and history[2] == n and history[3] == n * 3 and history[4] == n and history[5] == n
            return (1 if core and history[0] >= n * 4 and history[6] >= n else 0) + (1 if core and history[6] >= n * 4 and history[0] >= n else 0)

        def terminate(current_color: bool, current_len: int) -> int:
            if current_color:
                add_history(current_len)
                current_len = 0
            current_len += size
            add_history(current_len)
            return count_patterns()

        for i in range(size):
            cell = getter(i)
            if cell == run_color:
                run_len += 1
                if run_len == 5:
                    score += 3
                elif run_len > 5:
                    score += 1
            else:
                add_history(run_len)
                if not run_color:
                    score += count_patterns() * 40
                run_color = cell
                run_len = 1
        score += terminate(run_color, run_len) * 40
        return score

    for y in range(size):
        result += scan_line(lambda x, y=y: modules[y][x])
    for x in range(size):
        result += scan_line(lambda y, x=x: modules[y][x])

    for y in range(size - 1):  # rule 2: 2x2 blocks of one colour
        for x in range(size - 1):
            c = modules[y][x]
            if c == modules[y][x + 1] and c == modules[y + 1][x] and c == modules[y + 1][x + 1]:
                result += 3

    dark = sum(1 for row in modules for cell in row if cell)  # rule 4: dark / light balance
    total = size * size
    k = math.ceil(abs(dark * 20 - total * 10) / total) - 1
    return result + k * 10


# ---- public API -------------------------------------------------------------------------------------
def encode(text: str, ecl: str = "M") -> Dict[str, Any]:
    """Encode text (UTF-8, byte mode) into a QR symbol. Raises ValueError when it does not fit."""
    ecl_key = ecl if ecl in ECL else "M"
    ecl_idx = ECL[ecl_key]
    data = list(str(text).encode("utf-8"))

    ver = MIN_VERSION
    while True:
        if ver > MAX_VERSION:
            raise ValueError("Text is too long to encode as a QR code.")
        capacity_bits = get_num_data_codewords(ver, ecl_idx) * 8
        count_bits = 8 if ver <= 9 else 16
        if len(data) < (1 << count_bits) and 4 + count_bits + len(data) * 8 <= capacity_bits:
            break
        ver += 1

    bits: List[int] = []
    _append_bits(bits, 0x4, 4)  # byte mode
    _append_bits(bits, len(data), 8 if ver <= 9 else 16)
    for b in data:
        _append_bits(bits, b, 8)

    capacity_bits = get_num_data_codewords(ver, ecl_idx) * 8
    _append_bits(bits, 0, min(4, capacity_bits - len(bits)))  # terminator
    _append_bits(bits, 0, (8 - len(bits) % 8) % 8)            # byte align
    pad = 0xEC
    while len(bits) < capacity_bits:
        _append_bits(bits, pad, 8)
        pad ^= 0xEC ^ 0x11

    data_codewords = []
    for i in range(0, len(bits), 8):
        v = 0
        for j in range(8):
            v = (v << 1) | bits[i + j]
        data_codewords.append(v)

    all_codewords = _add_ecc_and_interleave(data_codewords, ver, ecl_idx)
    size = ver * 4 + 17
    modules = _make_matrix(size)
    is_function = _make_matrix(size)
    _draw_function_patterns(modules, is_function, ver, size)
    _draw_codewords(modules, is_function, size, all_codewords)

    best_mask, best_penalty = 0, float("inf")
    for m in range(8):
        _apply_mask(modules, is_function, size, m)
        _draw_format_bits(modules, is_function, size, ECL_FORMAT_BITS[ecl_key], m)
        p = _penalty_score(modules, size)
        if p < best_penalty:
            best_penalty, best_mask = p, m
        _apply_mask(modules, is_function, size, m)  # undo (XOR)
    _apply_mask(modules, is_function, size, best_mask)
    _draw_format_bits(modules, is_function, size, ECL_FORMAT_BITS[ecl_key], best_mask)

    return {"version": ver, "size": size, "ecl": ecl_key, "mask": best_mask, "modules": modules}


def qr_svg(text: str, size: int = 100, color: str = "#0f172a", bg_color: str = "#ffffff", ecl: str = "M") -> str:
    """Self-contained SVG with a 4-module quiet zone; identical to QRCodeGenerator.generateQRCodeSVG."""
    qr = encode(text, ecl)
    border = 4
    dim = qr["size"] + border * 2
    parts = []
    for y in range(qr["size"]):
        row = qr["modules"][y]
        for x in range(qr["size"]):
            if row[x]:
                parts.append(f"M{x + border} {y + border}h1v1h-1z")
    path = "".join(parts)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {dim} {dim}" width="{size}" height="{size}" '
        f'shape-rendering="crispEdges" role="img" aria-label="Verification QR code">'
        f'<rect width="{dim}" height="{dim}" fill="{bg_color}"/><path d="{path}" fill="{color}"/></svg>'
    )
