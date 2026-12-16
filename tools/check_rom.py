#!/usr/bin/env python3
"""Validate the NROM layout produced by the cc65 NES target."""

import argparse
from pathlib import Path
import sys


PRG_ROM_BYTES = 32 * 1024
CHR_ROM_BYTES = 8 * 1024
HEADER_BYTES = 16


def nes2_rom_size(lsb: int, msb: int, unit: int) -> int:
    if msb != 0x0F:
        return ((msb << 8) | lsb) * unit

    exponent = lsb >> 2
    multiplier = lsb & 0x03
    return (1 << exponent) * (2 * multiplier + 1)


def validate_rom(path: Path) -> None:
    try:
        rom = path.read_bytes()
    except OSError as error:
        raise ValueError(f"cannot read ROM '{path}': {error}") from error

    if len(rom) < HEADER_BYTES:
        raise ValueError("file is too short to contain a complete iNES header")

    header = rom[:HEADER_BYTES]
    if header[:4] != b"NES\x1a":
        raise ValueError("missing iNES magic signature (NES\\x1a)")

    nes2 = header[7] & 0x0C == 0x08
    if nes2:
        mapper = (header[6] >> 4) | (header[7] & 0xF0) | ((header[8] & 0x0F) << 8)
        prg_bytes = nes2_rom_size(header[4], header[9] & 0x0F, 16 * 1024)
        chr_bytes = nes2_rom_size(header[5], header[9] >> 4, 8 * 1024)
        ntsc = header[12] & 0x03 == 0
        header_format = "NES 2.0"
    else:
        mapper = (header[6] >> 4) | (header[7] & 0xF0)
        prg_bytes = header[4] * 16 * 1024
        chr_bytes = header[5] * 8 * 1024
        ntsc = header[9] & 0x01 == 0
        header_format = "iNES 1.0"

    if mapper != 0:
        raise ValueError(f"expected Mapper 0 (NROM), found Mapper {mapper}")
    if prg_bytes != PRG_ROM_BYTES:
        raise ValueError(f"expected 32 KiB PRG ROM, header declares {prg_bytes} bytes")
    if chr_bytes != CHR_ROM_BYTES:
        raise ValueError(f"expected 8 KiB CHR ROM, header declares {chr_bytes} bytes")
    if not ntsc:
        raise ValueError("header does not declare NTSC timing")

    trainer_bytes = 512 if header[6] & 0x04 else 0
    expected_size = HEADER_BYTES + trainer_bytes + prg_bytes + chr_bytes
    if len(rom) != expected_size:
        raise ValueError(f"expected {expected_size} bytes, found {len(rom)}")

    print(
        f"ROM OK: {header_format}, NTSC, Mapper 0, "
        "32 KiB PRG + 8 KiB CHR"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rom", type=Path, help="path to the NES ROM")
    args = parser.parse_args()

    try:
        validate_rom(args.rom)
    except ValueError as error:
        print(f"ROM check failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
