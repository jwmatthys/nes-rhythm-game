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
- **Consequences:** A full pool defers demo events; adding other sprites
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
  the final timing windows remain unresolved.
- **Consequences:** Removed projectiles cannot cause same-frame inner damage.
- **Related files:** [design](DESIGN-DOCUMENT.md), [projectiles](../src/projectiles.c).

## D08 — Missed-shot lockout

- **Status:** Confirmed one-second design; 60 NTSC frames is provisional implementation.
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
