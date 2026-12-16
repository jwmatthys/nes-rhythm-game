# Development guidelines

## Authority and discrepancies

1. Explicit user instructions for the current task override previous design
   decisions.
2. [DESIGN-DOCUMENT.md](DESIGN-DOCUMENT.md) defines intended game behavior.
3. [DECISIONS.md](DECISIONS.md) records established design and technical
   decisions, distinguishing confirmed design from implementation choices.
4. [ARCHITECTURE.md](ARCHITECTURE.md) describes the actual implementation.
5. [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) records progress and
   evidence.
6. This document defines the development workflow.

Source code and tests provide evidence of actual implemented behavior; they
do not automatically override intended design. When sources disagree,
determine whether the difference is intentional, stale documentation, or a
bug. Update documentation when intent is clear; otherwise record and report
the discrepancy for resolution. Never change gameplay solely to match an
outdated document.

## Standard workflow

1. Read the relevant documentation before coding.
2. Inspect the existing implementation and tests rather than assuming the
   documentation describes current behavior.
3. Identify applicable constraints and decisions, including any decision
   the request explicitly supersedes.
4. Implement the requested change in a small, incremental phase.
5. Preserve existing coverage and add focused regression tests for new or
   changed behavior.
6. Build and verify with appropriate automated and emulator checks.
7. Update relevant documentation proportionally, as described below.
8. Report changes, verification, discrepancies, and remaining limitations.

Keep changes within scope and preserve unrelated working behavior. Avoid
unnecessary dependencies and do not implement deferred features without
permission. Document provisional values as provisional; do not resolve open
design questions by assumption.

## NES constraints

- Preserve original NTSC NES compatibility and deterministic frame-based
  gameplay; do not base game state on wall-clock timing or nondeterministic
  randomness.
- Respect PRG/CHR/RAM and vblank limits, OAM and per-scanline sprite limits,
  PPU attribute palettes, and the existing cc65 NMI/DMA and sprite-size
  workarounds. Reassess the worst simultaneous updates after changes.
- Prefer precomputed data where appropriate. CHR ROM cannot be updated at
  runtime on the current cartridge.
- Keep logical gameplay state separate from graphics and temporary effects.
- Distinguish automated JSNES checks from visual emulator verification.
  Do not claim physical hardware verification unless it actually occurred.

## Documentation maintenance

Before coding, consult the design for gameplay, controls, graphics, music, or
rules; architecture for implementation structure and hardware-facing code;
the decision log for established choices; and status for completed and
deferred work. Record newly discovered technical constraints during work.

After an implementation task:

- Update architecture when implementation changes, and design only when the
  requested task changes intended game design.
- Append or supersede significant decision records rather than silently
  rewriting their history.
- Update implementation status and verification evidence.
- Update these guidelines only when the development process changes.
- Identify unresolved discrepancies and report which documentation changed.

Do not edit every document mechanically; updates should be proportional to the
change. Build, test, and preview instructions are in [README.md](../README.md).
