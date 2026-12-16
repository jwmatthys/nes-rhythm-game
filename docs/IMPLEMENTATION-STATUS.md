# Implementation status

This tracker distinguishes existing code from intended design. The most
recent development verification built the ROM without warnings, validated
its NTSC Mapper 0 header/layout, and passed all 32 JSNES tests using a
persistent cc65 HEAD toolchain. The browser preview received a visual spot
check, not a complete manual playthrough.
No original NES hardware verification is recorded.

## Implemented and verified

In this section, **automated** means the compiled ROM or its header was
checked by the named tools; **visual** means a JSNES browser spot check,
not full manual coverage. None has recorded original-hardware verification.

| Milestone | Implementation and automated coverage | Emulator visual evidence | Original NES |
| --- | --- | --- | --- |
| Toolchain and graphics initialization | cc65 build and ROM header/layout check; JSNES startup and vblank tests | ROM and screen displayed in JSNES | Not verified |
| Spacecraft and rotation | Eight logical orientations, four arrangements, input edges, atomic tile updates: `tests/spacecraft.test.mjs` | Ship and rotation spot-checked | Not verified |
| Projectiles and trajectories | Eight sprites, eight paths, four speeds, deterministic demo and pool retry: `tests/projectiles.test.mjs` | Moving projectiles visible | Not verified |
| Outer- and inner-hull collisions | Crossing, color, orientation, damage and flash: `tests/hull-collision.test.mjs` and `tests/health.test.mjs` | Controlled collision flash observed | Not verified |
| Health, bar and game over | Clamping, bar at every HP, simultaneous damage and freeze: `tests/health.test.mjs` | Health bar visible; controlled damage observed | Not verified |
| Core interception | Pre-movement window, multiple targets and edge input: `tests/interception.test.mjs` | Laser shot observed; multi-target behavior covered automatically, not visually confirmed | Not verified |
| Three-frame laser and shot health cost | Hit/miss animation, restart, net shot cost, multi-target interception and game over: `tests/interception.test.mjs` | Earlier laser frame observed; revised health rules covered automatically | Not verified |
| Static star field | Layout, palettes, spacing, vblank startup and persistence: `tests/stars.test.mjs` | Stars visible with ship, bar, projectiles and flash | Not verified |
| Shared musical clock | Exact-rational projections, long runs, fault handling, game over and NMI rollover: `tests/musical-clock.test.mjs` | Existing demo displayed; clock has no visual indicator | Not verified |

## Implemented but requiring additional verification

| Feature | Evidence and remaining work |
| --- | --- |
| Audio hardware test infrastructure | A frame-timed pulse-register sequence was implemented; prior JSNES tests covered non-silent samples. Playback is **intentionally disabled** now. `tests/audio.test.mjs` checks current register timing and silent JSNES samples. Current audible output and original APU hardware have not been verified. This is not a music engine. |
| Hardware timing and cartridge | JSNES checks exercise update ordering and selected vblank stress cases. Validate on a hardware-accurate emulator and original NTSC NES with a Mapper 0 cartridge providing the PRG RAM declared by the cc65 target. No such hardware verification is recorded. |

## Planned

- Music-synchronized projectile scheduling and early,
  perfect, and late judgments.
- The designed +1 HP rotation and +6 HP perfect-shot awards; musical
  judgments and mixed-target shot judgment are not implemented.
- Start-button pause, which is listed in the design controls but is not read
  by the current game loop.
- A music engine and authored song/event data.

## Deferred

B-button mechanics, MusicXML conversion, menus and song selection, difficulty
progression, and additional polish remain future work. Audio integration is
deliberately deferred; do not enable playback just because the test scheduler
exists.

## Known issues and open differences

- The design specifies music-driven arrivals and rewards; the current
  32-event projectile sequence is a deterministic demonstration and has no
  musical judgments or gameplay healing. Its six-distance-unit spatial
  radius remains provisional and distinct from musical judgment windows.
- The design lists Start as pause, but the code currently ignores it. The
  game-over freeze has no restart control.
- The precise membrane-boundary rule is unresolved in the design. The
  implementation uses deterministic generated contact samples for the
  current eight rays; this does not settle a general boundary policy.
- The standard cc65 target declares battery-backed PRG RAM; physical board
  selection and hardware validation remain open. Local builds require cc65
  on `PATH`; Homebrew's stable 2.19 NES runtime is incompatible with the
  current OAM layout. See [development guidelines](DEVELOPMENT-GUIDELINES.md).
- The clock detects missed NMI counts modulo 65,536; gaps of 65,537 or
  131,073, etc. NMIs are indistinguishable from one. The fault is exposed
  in state, not displayed to the player.
