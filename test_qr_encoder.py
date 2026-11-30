"""
Tests for qr_encoder.py (the pure-Python ISO/IEC 18004 QR encoder used by the Streamlit edition).

No scanner is needed: an independent mini-decoder below reads the finished symbol back the way a phone does
(format information -> mask -> zig-zag module order -> de-interleave -> Reed-Solomon syndrome check -> byte
payload) and must recover the original text. A QR code that merely "looks like" one would fail here.
Parity with the web app's js/qrcode.js (same SVG, module for module) is tested in test_app_backend.py.
"""

import unittest

import qr_encoder as qr

ECL_BITS = {"L": 1, "M": 0, "Q": 3, "H": 2}


# ---- an independent Reed-Solomon check over GF(256) (polynomial x^8+x^4+x^3+x^2+1) -------------------
def _gf_tables():
    exp, log = [0] * 512, [0] * 256
    x = 1
    for i in range(255):
        exp[i] = x
        log[x] = i
        x <<= 1
        if x & 0x100:
            x ^= 0x11D
    for i in range(255, 512):
        exp[i] = exp[i - 255]
    return exp, log


EXP, LOG = _gf_tables()


def _gf_mul(a, b):
    return 0 if a == 0 or b == 0 else EXP[LOG[a] + LOG[b]]


def _syndromes_are_zero(block, ecc_len):
    """A valid block (data + ecc) evaluates to 0 at alpha^0 .. alpha^(ecc_len-1)."""
    for root in range(ecc_len):
        acc = 0
        for coefficient in block:
            acc = _gf_mul(acc, EXP[root]) ^ coefficient
        if acc != 0:
            return False
    return True


def _bch_format_ok(bits15):
    data = (bits15 ^ 0x5412) >> 10
    rem = data << 10
    for i in range(14, 9, -1):
        if (rem >> i) & 1:
            rem ^= 0x537 << (i - 10)
    return ((data << 10) | rem) ^ 0x5412 == bits15


def _read_format(modules):
    """Both copies of the 15 format bits must agree and be a valid BCH codeword."""
    size = len(modules)
    first = 0
    spots = [(8, i) for i in range(6)] + [(8, 7), (8, 8), (7, 8)] + [(14 - i, 8) for i in range(9, 15)]
    for i, (x, y) in enumerate(spots):
        first |= int(modules[y][x]) << i
    second = 0
    for i in range(8):
        second |= int(modules[8][size - 1 - i]) << i
    for i in range(8, 15):
        second |= int(modules[size - 15 + i][8]) << i
    return first, second


def _mask_applies(mask, x, y):
    return [
        (x + y) % 2 == 0,
        y % 2 == 0,
        x % 3 == 0,
        (x + y) % 3 == 0,
        (x // 3 + y // 2) % 2 == 0,
        x * y % 2 + x * y % 3 == 0,
        (x * y % 2 + x * y % 3) % 2 == 0,
        ((x + y) % 2 + x * y % 3) % 2 == 0,
    ][mask]


def decode(symbol):
    """Reads a symbol produced by qr.encode() back into (text, ecl, mask). Raises AssertionError on any defect."""
    modules, size, ver = symbol["modules"], symbol["size"], symbol["version"]
    first, second = _read_format(modules)
    assert first == second, "the two format-information copies differ"
    assert _bch_format_ok(first), "format information is not a valid BCH codeword"
    data5 = (first ^ 0x5412) >> 10
    ecl = {v: k for k, v in ECL_BITS.items()}[data5 >> 3]
    mask = data5 & 7

    is_function = qr._make_matrix(size)
    scratch = qr._make_matrix(size)
    qr._draw_function_patterns(scratch, is_function, ver, size)

    bits = []
    right = size - 1
    while right >= 1:
        if right == 6:  # the vertical timing column is skipped
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                upward = ((right + 1) & 2) == 0
                y = size - 1 - vert if upward else vert
                if not is_function[y][x]:
                    bits.append(int(modules[y][x]) ^ int(_mask_applies(mask, x, y)))
        right -= 2
    codewords = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits) - len(bits) % 8, 8)]

    ecl_idx = qr.ECL[ecl]
    num_blocks = qr.NUM_ERROR_CORRECTION_BLOCKS[ecl_idx][ver]
    ecc_len = qr.ECC_CODEWORDS_PER_BLOCK[ecl_idx][ver]
    raw = qr.get_num_raw_data_modules(ver) // 8
    assert len(codewords) == raw, (len(codewords), raw)
    short_blocks = num_blocks - raw % num_blocks
    short_len = raw // num_blocks

    blocks = [[] for _ in range(num_blocks)]
    k = 0
    for i in range(short_len + 1):
        for j in range(num_blocks):
            if i != short_len - ecc_len or j >= short_blocks:
                blocks[j].append(codewords[k])
                k += 1
    assert k == raw
    data = []
    for index, block in enumerate(blocks):
        assert _syndromes_are_zero(block, ecc_len), f"Reed-Solomon check failed in block {index}"
        data.extend(block[: len(block) - ecc_len])

    stream = "".join(f"{b:08b}" for b in data)
    assert stream[:4] == "0100", "not byte mode"
    count_bits = 8 if ver <= 9 else 16
    length = int(stream[4:4 + count_bits], 2)
    start = 4 + count_bits
    payload = bytes(int(stream[start + 8 * i:start + 8 * i + 8], 2) for i in range(length))
    return payload.decode("utf-8"), ecl, mask


class TestQrEncoder(unittest.TestCase):
    def test_round_trip_through_an_independent_decoder(self):
        samples = [
            "A",
            "REP-AB12-CD34-EF56",
            "https://example.edu/verify?roll=2026-CS-101&code=REP-5E01-FDB3-108B",
            "Zoë Müller · 山田太郎 · ✓ 100%",
            "x" * 150,
            "The quick brown fox jumps over the lazy dog. " * 12,
        ]
        for text in samples:
            for ecl in ("L", "M", "Q", "H"):
                with self.subTest(text=text[:20], ecl=ecl):
                    symbol = qr.encode(text, ecl)
                    decoded, decoded_ecl, mask = decode(symbol)
                    self.assertEqual(decoded, text)
                    self.assertEqual(decoded_ecl, ecl)
                    self.assertEqual(mask, symbol["mask"])

    def test_large_versions_carry_version_information_and_several_blocks(self):
        text = "".join(chr(33 + (i * 7) % 90) for i in range(700))
        symbol = qr.encode(text, "Q")
        self.assertGreaterEqual(symbol["version"], 7, "version information blocks only exist from version 7")
        self.assertEqual(decode(symbol)[0], text)

    def test_function_patterns(self):
        symbol = qr.encode("REP-ABCD-1234-5678", "M")
        modules, size = symbol["modules"], symbol["size"]
        self.assertEqual(size, 17 + 4 * symbol["version"])
        for ox, oy in ((0, 0), (size - 7, 0), (0, size - 7)):
            for dy in range(7):
                for dx in range(7):
                    ring = max(abs(dx - 3), abs(dy - 3))
                    self.assertEqual(modules[oy + dy][ox + dx], ring != 2, f"finder at ({ox},{oy}) module ({dx},{dy})")
        for i in range(8, size - 8):
            self.assertEqual(modules[6][i], i % 2 == 0, "horizontal timing pattern")
            self.assertEqual(modules[i][6], i % 2 == 0, "vertical timing pattern")
        self.assertTrue(modules[size - 8][8], "the always-dark module")

    def test_deterministic_and_text_sensitive(self):
        self.assertEqual(qr.encode("same", "M")["modules"], qr.encode("same", "M")["modules"])
        self.assertNotEqual(qr.encode("one", "M")["modules"], qr.encode("two", "M")["modules"])
        self.assertNotEqual(qr.encode("same", "L")["modules"], qr.encode("same", "H")["modules"])

    def test_too_long_text_is_refused_instead_of_truncated(self):
        with self.assertRaises(ValueError):
            qr.encode("y" * 3000, "L")

    def test_svg_is_self_contained_and_scales(self):
        svg = qr.qr_svg("REP-ABCD-1234-5678", 100)
        self.assertTrue(svg.startswith("<svg"))
        self.assertTrue(svg.rstrip().endswith("</svg>"))
        self.assertIn('width="100"', svg)
        self.assertNotIn("<script", svg)
        self.assertNotIn("http://", svg.replace("http://www.w3.org/2000/svg", ""))


if __name__ == "__main__":
    unittest.main()
