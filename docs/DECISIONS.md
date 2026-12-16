# Decision log

Design-confirmed records summarize [DESIGN-DOCUMENT.md](DESIGN-DOCUMENT.md);
implementation records describe current choices, not additional game rules.
Unknown historical motivations are identified rather than inferred. Append a
new record when a decision changes and identify the record it supersedes.

## D01 — NTSC NES target

- **Status:** Confirmed design.
- **Context:** The game targets original NES hardware.
- **Decision:** Use NTSC timing and the NES's 256-by-240 display.
- **Rationale:** Original-hardware compatibility is a stated requirement.
- **Consequences:** Timing and vblank budgets must be assessed for NTSC.
- **Related files:** [design](DESIGN-DOCUMENT.md), [ROM checker](../tools/check_rom.py).

## D02 — cc65 and NROM

- **Status:** Confirmed design target; ROM sizes, standard runtime, and RAM layout are implementation choices.
- **Context:** The initial cartridge is Mapper 0 and development is C-first.
- **Decision:** Use cc65's NES target, 32 KiB PRG ROM, and 8 KiB CHR ROM.
- **Rationale:** The specification requests cc65 and NROM; the build uses
  the standard target instead of a custom runtime.
- **Consequences:** CHR patterns are not runtime-writable; the target's
  declared 8 KiB battery-backed PRG RAM must be provided on physical hardware.
- **Related files:** [Makefile](../Makefile), [architecture](ARCHITECTURE.md).

## D03 — Background spacecraft and hull orientations

- **Status:** Confirmed design.
- **Context:** The centered hull has opposite equal-colored arcs.
- **Decision:** Render it with background tiles; keep eight logical
  orientations and four pre-rendered arrangements.
- **Rationale:** Symmetry permits arrangement reuse and leaves sprites for
  projectiles, as described in the design.
- **Consequences:** Rotation requires vblank nametable updates; logical
  collision state remains independent of temporary graphics.
- **Related files:** [generator](../tools/generate_spacecraft.py), [main](../src/main.c).

## D04 — Eight projectile sprites

- **Status:** Confirmed initial design limit.
- **Context:** The NES supports at most eight sprites per scanline.
- **Decision:** Use one 8-by-8 sprite per projectile, with eight active slots.
- **Rationale:** Projectiles alone cannot exceed that per-scanline limit.
- **Consequences:** An unexpectedly full pool faults the scheduler; adding other sprites
  requires a fresh scanline budget.
- **Related files:** [projectile header](../include/projectiles.h), [projectiles](../src/projectiles.c).

## D05 — Precomputed symmetric trajectories

- **Status:** Confirmed design; table size and fixed-point approximation are implementation choices.
- **Context:** Eight fixed trajectories and four speeds must be deterministic.
- **Decision:** Index two coordinate tables by distance and derive other
  directions through reflections and swaps.
- **Rationale:** The design calls for symmetry and no runtime trigonometry.
- **Consequences:** Movement advances in distance units, with rounded
  coordinates rather than equal integer changes on both axes.
- **Related files:** [projectiles](../src/projectiles.c).

## D06 — Symmetric health bar

- **Status:** Confirmed design.
- **Context:** Health ranges from 0 to 100 and needs a minimal display.
- **Decision:** A centered green 200-pixel maximum background bar changes
  one pixel at each end per HP.
- **Rationale:** The design specifies symmetric, pixel-accurate health;
  any further historical aesthetic rationale is not recorded.
- **Consequences:** Partial-width CHR tiles and a separate palette support
  updates and hull flashes without sprites.
- **Related files:** [main](../src/main.c), [generator](../tools/generate_spacecraft.py).

## D07 — One press intercepts all eligible projectiles

- **Status:** Confirmed design for multi-interception; pre-movement ordering
  and provisional radius are implementation choices.
- **Context:** Several admitted projectiles may reach the core together.
- **Decision:** Each new A press intercepts all eligible projectiles before
  movement; the current inclusive radius is six distance units.
- **Rationale:** Multi-projectile interception is explicitly specified;
  final early/late spatial limits remain unresolved.
- **Consequences:** Removed projectiles cannot cause same-frame inner damage.
- **Related files:** [design](DESIGN-DOCUMENT.md), [projectiles](../src/projectiles.c).

## D08 — Missed-shot lockout

- **Status:** Superseded by D17 and D19; retained for historical context.
- **Context:** A shot can miss all eligible projectiles.
- **Decision:** A miss locks firing for 60 frames; success has no cooldown.
- **Rationale:** This is the established missed-shot penalty; no further
  historical rationale is recorded.
- **Consequences:** No direct miss damage; rotation, movement, and collisions
  continue, and firing after expiry requires a new press.
- **Related files:** [design](DESIGN-DOCUMENT.md), [main](../src/main.c).

## D09 — Three-frame laser

- **Status:** Confirmed design; pre-rendered overlays are an implementation choice.
- **Context:** Every accepted shot needs visible feedback without extra sprites.
- **Decision:** Show four white diagonal beams for three frames using
  pre-rendered background tiles.
- **Rationale:** The specified effect must coexist with NROM CHR ROM and
  the projectile sprite budget.
- **Consequences:** Tile restoration follows current hull orientation and
  collision palette flashes remain independent.
- **Related files:** [main](../src/main.c), [generator](../tools/generate_spacecraft.py).

## D10 — Static background stars

- **Status:** Confirmed design; 50 stars and palette 2 are implementation choices.
- **Context:** The design calls for a sparse static space background.
- **Decision:** Generate 50 fixed dim stars from eight reusable background
  tiles and initialize them once.
- **Rationale:** Background tiles preserve the projectile sprite budget;
  a separate palette avoids changing existing ship and HUD colors.
- **Consequences:** Attribute regions and paths near dynamic graphics must
  remain protected; no runtime randomness or star animation is needed.
- **Related files:** [generator](../tools/generate_spacecraft.py), [main](../src/main.c).

## D11 — Defer audio integration

- **Status:** Current development decision; music remains planned.
- **Context:** A frame-timed APU register test exists, but gameplay is not
  synchronized to music.
- **Decision:** Keep pulse playback disabled while retaining the scheduler
  for later work.
- **Rationale:** Deferral is an established development constraint; the
  original reason for muting the test is not recorded here.
- **Consequences:** The ROM is intentionally silent; no music engine or
  musical rewards should be inferred from register writes.
- **Related files:** [main](../src/main.c), [audio test](../tests/audio.test.mjs).

## D12 — Compiled musical timeline and shared transport

- **Status:** Proposed architecture; tempo-change aspects superseded by D15.
- **Context:** Gameplay and future audio need a common musical reference,
  while the 6502 has limited CPU and RAM.
- **Decision:** Recommend authoring in musical ticks and compiling the
  song tempo with exact rational arithmetic into absolute NTSC
  frame events consumed by one runtime transport.
- **Rationale:** Offline integration avoids cumulative beat-rounding drift,
  runtime floating point, and independent audio/gameplay clocks.
- **Consequences:** The earlier proposal allowed compiled tempo changes;
  D15 supersedes that aspect. Event storage and frame-level quantization
  must be measured and tested.
- **Related files:** [timing proposal](MUSICAL-TIMING-ARCHITECTURE.md).

## D13 — Arrival-driven projectile scheduling

- **Status:** Implemented and tested in JSNES; physical timing unverified.
- **Context:** Different paths and speeds require different travel times,
  and a musical spawn cannot be retried late without losing its timing.
- **Decision:** Recommend compiling each arrival to a target frame, deriving
  its spawn frame from the existing movement order, and rejecting charts
  that exceed the eight-slot or event-work budget.
- **Rationale:** A fixed arrival cannot be guaranteed by retrying a late
  spawn; current incremental movement can retain its collision checks.
- **Consequences:** Charts need pre-roll and capacity validation; the
  center-crossing, input, and OAM-display frames must be distinguished.
- **Related files:** [timing proposal](MUSICAL-TIMING-ARCHITECTURE.md),
  [projectiles](../src/projectiles.c).

## D14 — Frame-stamped judgments and future audio

- **Status:** Proposed architecture, not implemented or finalized.
- **Context:** Input, multiple projectile targets, and future APU commands
  must remain synchronized without changing current interception semantics.
- **Decision:** Recommend one controller sample per active frame, judgments
  against compiled target/beat frames, and APU events on the same transport.
- **Rationale:** A shared frame reference prevents independent timing clocks
  from drifting while preserving pre-movement interception.
- **Consequences:** Accuracy is limited by frame sampling and output latency;
  timing windows, reward policies, pause behavior, and audio engine details
  require approval and verification.
- **Related files:** [timing proposal](MUSICAL-TIMING-ARCHITECTURE.md),
  [main](../src/main.c).

## D15 — Fixed song tempo and unique scheduled arrivals

- **Status:** Confirmed design; integrated into gameplay.
- **Context:** The earlier timing proposal allowed authored tempo changes.
- **Decision:** Each song has one fixed tempo; no in-song tempo changes.
  At most one projectile is authored per musical arrival time, while up to
  eight can travel simultaneously.
- **Rationale:** Explicit user design decision; no additional rationale recorded.
- **Consequences:** Supersedes the tempo-change aspect of D12. Future chart
  validation must enforce the arrival constraint without reducing sprite capacity.
- **Related files:** [design](DESIGN-DOCUMENT.md), [timing](MUSICAL-TIMING-ARCHITECTURE.md).

## D16 — Rotation and interception timing rewards

- **Status:** Confirmed design; rotation tolerance and repeated rewards provisional.
- **Context:** Musical judgment and health rewards are not yet implemented.
- **Decision:** Each distinct rotation within ±3 frames of a quarter beat
  earns 1 HP, even repeatedly or without an approaching projectile.
  Interception perfect windows are inclusive: Easy ±3, Normal ±2 (default),
  Hard ±1 frames, separate from spatial eligibility.
- **Rationale:** Explicit user design decision; the provisional rotation
  rules are subject to playtesting.
- **Consequences:** Subdivisions do not independently reward rotations;
  difficulty selection and timing judgments remain future work.
- **Related files:** [design](DESIGN-DOCUMENT.md), [timing](MUSICAL-TIMING-ARCHITECTURE.md).

## D17 — Shot costs and collision damage

- **Status:** Superseded in part by D19, which changes awards to per shot.
- **Context:** At that phase, the prototype had a miss cooldown and 1-HP collisions.
- **Decision:** Shots cost 1 HP; misses receive no award, imperfect
  interceptions award 1 HP and perfect interceptions 6 HP per projectile.
  Outer and inner collisions each cost 5 HP; there is no miss cooldown.
- **Rationale:** Explicit user design decision; no additional rationale recorded.
- **Consequences:** Phase A retained the prototype behavior; D19 resolves
  the current shot and collision implementation.
- **Related files:** [design](DESIGN-DOCUMENT.md), [status](IMPLEMENTATION-STATUS.md).

## D18 — Exact shared frame clock

- **Status:** Implemented; audio remains proposed.
- **Context:** The game needs a fixed-tempo musical reference without
  changing current gameplay.
- **Decision:** Advance one 32-bit transport per active frame and derive
  quarter beats with an exact fractional remainder. Use the cc65 NMI
  counter to detect gaps and freeze on an exposed fault.
- **Rationale:** Absolute rational projection avoids cumulative rounding
  drift without replacing the standard NMI or adding an independent clock.
- **Consequences:** Tempo is 1–255 integer BPM, currently 120; conversion
  APIs report invalid input or overflow. NMI gap detection has the
  documented 16-bit aliasing limit. No musical judgments or audio are
  implemented.
- **Related files:** [clock](../src/musical_clock.c),
  [architecture](MUSICAL-TIMING-ARCHITECTURE.md).

## D19 — Net shot cost and per-shot award

- **Status:** Confirmed design; imperfect shots and collision damage implemented.
- **Context:** A shot can intercept multiple projectiles, and a temporary
  zero health must not end the game before its award.
- **Decision:** Each shot costs 1 HP; any successful imperfect shot awards
  1 HP once, irrespective of target count. A future perfect shot awards
  6 HP once. Each hull collision costs 5 HP. There is no shot lockout.
- **Rationale:** Explicit user decision; the net shot result is calculated
  before health is updated.
- **Consequences:** Current misses lose 1 HP and hits are net zero; net shot
  loss and collision damage are combined after movement. Perfect judgment,
  rotation rewards, and mixed-target musical judgment remain future work.
- **Related files:** [design](DESIGN-DOCUMENT.md), [main](../src/main.c),
  [projectiles](../src/projectiles.c).

## D20 — Finite compiled projectile stream

- **Status:** Implemented and tested in JSNES; physical timing unverified.
- **Context:** The shared transport must schedule arrivals without late retries.
- **Decision:** Compile fixed-tempo JSON ticks into sorted 11-byte ROM records
  with absolute spawn and arrival frames. Apply a common calculated pre-roll,
  reject duplicate arrivals, more than eight conservative active projectiles,
  and more than one spawn on a frame. Stop dispatch on late/full-pool or clock
  faults; keep the clock running after the final spawn until game over.
- **Rationale:** Precomputation avoids runtime division and guarantees the
  authored relative timing without silently shifting individual events.
- **Consequences:** The one-spawn limit is conservative, not a proof of the
  full gameplay CPU budget. The formerly failing heavy-frame fixture and
  other sampled workloads now meet the JSNES budget after D21.
- **Related files:** [compiler](../tools/compile_events.py),
  [scheduler](../src/event_scheduler.c), [status](IMPLEMENTATION-STATUS.md).

## D21 — Measured frame-loop hot paths

- **Status:** Implemented; physical hardware remains unverified.
- **Context:** The original seven-projectile collision, input and health-bar
  fixture missed a frame, with or without a scheduled spawn. Profiling
  identified repeated bar tile calculations and sprite-coordinate preparation
  as the principal costs.
- **Decision:** Queue only changed health-bar columns and use a small 6502
  routine for sprite preparation. Preserve the C movement and collision logic,
  existing coordinate tables, standard runtime and PPU/DMA ordering.
- **Rationale:** These measured changes recover frame time without changing
  gameplay, clock semantics, cartridge layout or chart limits.
- **Consequences:** The assembly depends on the checked projectile layout and
  cc65 scratch-register/NMI conventions; tests cover all table distances and
  directions. Reprofile future workload changes. Sampled margins are not an
  exhaustive guarantee.
- **Related files:** [sprite routine](../asm/projectile_sprite.s),
  [architecture](ARCHITECTURE.md), [frame budget test](../tests/frame-budget.test.mjs).
