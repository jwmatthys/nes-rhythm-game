# Implementation architecture

This describes the current implementation, not a commitment that every
planned rule is complete. See [DESIGN-DOCUMENT.md](DESIGN-DOCUMENT.md) for
intended behavior and [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) for
verification and discrepancies.

## Build and cartridge

[Makefile](../Makefile) invokes `cl65 -t nes -O`, which drives cc65, ca65,
and ld65 using the installed cc65 NES runtime and linker configuration.
[generate_spacecraft.py](../tools/generate_spacecraft.py) produces
`build/spacecraft.s`; it is assembled with the C files and
[ppu.s](../asm/ppu.s) and [projectile_sprite.s](../asm/projectile_sprite.s).
[compile_events.py](../tools/compile_events.py)
compiles [the test sequence](../data/music/test-sequence.json) into
`build/events.s`. The linker writes a ROM, map, and labels under
`build/`. [check_rom.py](../tools/check_rom.py) checks the header, NTSC
timing, Mapper 0, 32 KiB PRG ROM, 8 KiB CHR ROM, and file length.

The current cc65 target emits a NES 2.0 header and declares 8 KiB
battery-backed cartridge PRG RAM. Its default configuration places C data,
BSS, and the 512-byte software stack in cartridge RAM; this is a physical
cartridge requirement, not merely the console's internal RAM. The 6502 zero
page and hardware stack are internal; `$0200` is the OAM shadow and `$0300`
is the cc65 PPU update buffer. The linker map describes the actual build;
do not assume that another cc65 version uses identical defaults.

C owns game state, frame scheduling, collision, audio-register writes, and
most PPU orchestration. One assembly wrapper adapts the C calling convention
to cc65's `ppubuf_put`; a measured hot path prepares projectile OAM using
the same lookup tables and reflection rules as the original C. A compile-time
layout check and exhaustive compiled-ROM tests guard its C interface.
NROM CHR is ROM: all tile patterns are
generated at build time, and runtime effects select nametable tiles rather
than writing CHR. No CHR RAM or mapper bank switching is used.

## Background and PPU

The generator rasterizes four 32-by-32 hull arrangements with approximately
three-pixel-thick membranes, an 11-by-11 one-pixel crosshair,
projectile, health-bar edges, laser overlays, and eight reusable one-pixel
star patterns. It also emits collision color samples and a fixed-seed
50-star layout. The current 102 tiles occupy 1,632 bytes of CHR ROM. Tile
`$20` stays blank because the cc65 runtime clears the
nametable with it. Eight logical hull orientations select arrangements
modulo four; artwork updates never replace the logical orientation.

Background palette 0 uses black, red, blue, and white, filling its available
non-background colors. Palette 1 supplies green for the health bar; palette
2 supplies dim gray for stars. NES attribute entries select a palette for
each 16-by-16-pixel quadrant, so regions containing stars must not overlap
the dynamic ship or HUD regions. Stars avoid those areas and projectile
routes; nonzero star attributes and tile addresses are queued once at startup
in batches of at most 24 writes per vblank. Stars require no runtime updates.

The cc65 runtime initializes the PPU and clears the nametable. The program
waits for its initial clear/DMA, sets palettes, queues hull, crosshair, and
health graphics, then queues stars. Palette writes leave palette RAM via
`$3f00` and restore scroll to avoid the NTSC palette-corruption hazard.

## Frame and vblank sequencing

The loop in [main.c](../src/main.c) waits for vblank before each gameplay
iteration. In the current cc65 NES runtime, the NMI flushes queued PPU writes
**or** performs its built-in OAM DMA, not both. The game therefore queues
nametable changes for the next NMI, then after `waitvsync()` selects 8-by-8
sprites and explicitly DMAs the completed shadow page at `$0200`. This
sprite-size write is necessary because that NMI restores 8-by-16 sprites.
Any hull palette change follows the DMA and restores the PPU address and
scroll. OAM shadow updates prepared afterward appear on the next transfer.
Do not remove or reorder these workarounds without revalidating the runtime.

PPU writes and DMA must finish within NTSC vblank. The JSNES stress tests
exercise a simultaneous 26-tile health update, 12 hull tiles, four crosshair
tiles, DMA, and two palette writes; they check vblank timing with a 250-PPU-dot
cleanup allowance. This is coverage of that scenario, not a proof for every
future combination or physical PPU. Rotation/laser updates are queued
atomically, so visible graphics can follow logical input by a frame.

### Measured frame budget

The compiled ROM is stepped one 6502 instruction at a time in
[frame-budget.test.mjs](../tests/frame-budget.test.mjs). JSNES advances three
PPU dots per CPU cycle and models 262 lines of 341 dots, including the
rendering-enabled odd-frame skip: about 29,780 CPU cycles per frame and
2,273 in vblank. The table shows cycles from `waitvsync` return to the next
call, including the explicit OAM DMA. Before optimization an NMI interrupted
the two overrun cases, so those numbers include that interrupt:

| Scenario | Before | After |
| --- | ---: | ---: |
| Idle / one / four / eight projectiles | 3,774 / 5,584 / 10,988 / 18,294 | 3,774 / 4,893 / 8,296 / 12,818 |
| Eight plus rotation / firing | 22,128 / 25,714 | 16,653 / 19,592 |
| Outer / inner collision and bar update | 7,632 / 7,383 | 6,267 / 6,019 |
| Rotation and firing | 12,810 | 12,165 |
| Seven-projectile heavy frame with normal 100-to-94 bar update, no spawn / spawn | 25,530 / 28,548 | 20,107 / 22,428 |
| Original seven-projectile collision, rotation and firing, no spawn | 33,412 | 22,771 |
| Same fixture with a scheduled spawn | 36,285 | 25,092 |

The original fixture has six approaching projectiles and one outgoing
inner-hull collision in slot 6. A and Right are pressed, orientation goes
from zero to one, the laser is initially inactive, and the collision starts
a hull flash. It forcibly changes health memory from 100 to 50 while the
displayed bar still shows 100; the shot and collision reduce health to 44.
Thus its 100-to-44 bar redraw is deliberately larger than that single
gameplay frame alone can cause. Before the fix, the clock remained at frame
50 after one hardware frame, advanced to 51 after two, then latched the
overrun fault and froze, both with and without a due spawn. Its no-spawn
run spent an interrupt-inclusive 10,638 cycles
in the health-bar queue and 4,996 in six sprite-coordinate updates; afterward
those paths take 4,056 and 935 cycles respectively. The old NMI occurred
while the frame was still executing; the NMI counter advanced twice between
samples and correctly latched overrun. Its spawn case split the queued writes
across NMIs taking 765 and 359 cycles rather than completing one atomic update.

The bar now queues only changed columns and calculates each new tile once.
The hottest sprite-coordinate calculation is assembly; collision, movement,
controller, clock, and scheduler ordering are unchanged. In the optimized
sample, controller polling costs 520 cycles, interception 1,725, hull and
crosshair queueing 4,439 and 1,071, health damage 78, and clock advancement
884; scheduler dispatch costs 68 without a due event or 2,389 with one
(including 1,581 for spawning). These are inclusive function costs; do not
add nested functions twice.
An idle NMI takes 98 cycles; the elapsed wait varies with remaining idle time
and is not additional work to add to the frame budget.

The largest sampled current-frame cost is 25,505 cycles from NMI entry to
the next wait, with seven admitted outer crossings, a rejected last slot,
rotation, firing and a spawn. Combining that frame with the largest sampled
preceding NMI yields a conservative estimate of 26,433 cycles, approximately
3,347 cycles below 29,780. The largest sampled update flush used 1,026 NMI
cycles for 32 nametable writes; the 513–514-cycle DMA, palette writes and
cleanup finished by PPU dot 5,162 of the 6,820-dot vblank, leaving about
552 CPU cycles. This is measured JSNES coverage and a conservative
combination of sampled paths, not a proof of every possible frame or
original-hardware behavior.

## Input, projectiles, and health

Controller 1 is strobed at `$4016` and read serially. Only Left, Right, and
A are used. New presses are detected against the previous frame; simultaneous
opposing directions cancel, and a held direction or A does not repeat.

Each active gameplay frame applies rotation first, then checks a new
A press against the pre-movement projectile state. The interception removes
all admitted projectiles at distance 0 through 6 on either side of center;
6 is provisional. The remaining projectiles advance and resolve collisions.
The shot costs 1 HP and a hit offsets that cost once, regardless of target
count. Net shot loss and collision damage are combined and applied once,
then visual updates are queued, and any event due on the shared frame is
spawned after movement, provided the game is still alive. A newly spawned
projectile first moves on the next frame.

[projectiles.c](../src/projectiles.c) holds eight six-byte projectile
records with inactive, approaching, inside, and outbound states. Two
135-entry precomputed distance tables, reflections, and coordinate swaps
yield the eight 22.5-degree-offset paths. Speed advances one to four distance
units per frame; table offsets are rounded from 473/512 and 196/512.
Each projectile occupies one 8-by-8 OAM sprite; inactive
slots are hidden. Outer-radius crossing compares the projectile color with
the generated sample for the current hull orientation. Contact samples use
the artwork midway through the membrane, with half-pixel ties rounded toward
increasing screen coordinates. Outer contact uses a 16-pixel radius. An
admitted projectile stays admitted through later rotations; crossing the
opposite 13-pixel inner radius
always damages the ship. Crossing checks account for movement steps that
skip a boundary.

[health.c](../src/health.c) clamps health to 0–100; restoration exists as an
API but the net-zero hit needs no health update. Both collision types inflict
5-HP damage per projectile. The green background bar uses partial-width CHR
tiles and changes symmetrically by two pixels per HP. At zero health,
spawning, movement, rotation, and shooting stop; the final display remains
and ongoing flash/laser and muted audio timing can finish or continue.

## Laser and collision feedback

An accepted A press starts or restarts three displayed laser frames: one
near-hull frame and two extended frames. Four diagonal white beams are
pre-rendered over hull-corner and crosshair tiles. Rotation and laser updates
are composed from the current orientation, then normal tiles are restored.
Both hits and misses show the same effect. Every new A press fires without
lockout, and a new shot restarts the animation. Movement, rotation, and
collision processing remain independent.
Independent six-frame hull flashes change palette 0, not collision colors,
and do not alter the star, health, or projectile palettes.

## Audio, preview, and tests

The APU pulse-1 register test retains frame-based C4/E4/G4/C5 scheduling and
a pause in [main.c](../src/main.c), but `$4015` leaves the channel disabled.
There is no music engine or rhythmic judgment. The browser preview serves
the ROM and pinned JSNES dependency from localhost using
[preview-server.js](../tools/preview-server.js) and
[preview.html](../tools/preview.html). Its Web Audio control does not enable
the ROM's disabled pulse channel.

`npm test` builds and checks the ROM, then runs the Node tests in
[tests/](../tests/). They exercise compiled code through JSNES, inspect
framebuffers, registers, OAM, labels, and PPU timing, and sometimes inject
controlled state to cover edge cases. They are emulator-based tests, not
proof of original-hardware behavior. See [README.md](../README.md) for
commands and dependencies.

## Musical clock

[musical_clock.c](../src/musical_clock.c) provides a 32-bit active-frame
transport, quarter-beat counter and boundary flag, with one integer tempo
from 1 through 255 BPM (currently 120). Frame zero is the first gameplay
iteration. The clock advances after each active iteration, including one
that causes game over, then freezes. Its exact fractional remainder projects
absolute beats to the nearest NTSC frame, with ties later; it does not
repeatedly round a beat duration. Conversion functions support 96 ticks per
quarter using bounded 32-bit arithmetic. Conversions are separate absolute
projections, not exact inverses, and are not called in the frame loop.
Invalid tempo, conversion overflow, frame exhaustion and missed vblanks are
exposed through the API. See
[MUSICAL-TIMING-ARCHITECTURE.md](MUSICAL-TIMING-ARCHITECTURE.md) for formulas,
fault semantics and limitations.

The loop samples cc65's atomically read `clock()` NMI counter after its
time-critical PPU/DMA work, detects gaps with 16-bit modular subtraction,
and freezes the transport on a detected gap. The standard runtime's NMI and
PPU ordering remain unchanged. The detection cannot distinguish one NMI from
1 plus a multiple of 65,536 NMIs between samples; it is not a general
long-duration watchdog.

### Event scheduler

The fixed-tempo JSON chart uses 96 ticks per quarter. The compiler projects
absolute ticks using exact nominal NTSC rational arithmetic and rounds
half-frames later. Its common pre-roll is
`max(0, max(ceil(distance / speed) - relative_arrival))`; the test chart uses
134 frames, so gameplay frame 134 is beat zero. `musical_clock_set_origin`
resets the clock to gameplay frame zero; before the origin no quarter boundary
is flagged, and at the origin beat zero is flagged. Normal initialization
uses origin zero.

Each 11-byte ROM record contains little-endian `u32 spawn_frame`,
`u16 source_id`, `u32 arrival_frame`, and one packed byte with direction in
bits 0–2, color in bit 3, and speed minus one in bits 4–5. The stream is
sorted by spawn frame; the runtime keeps a pointer, remaining count and next
frame, not a RAM copy. The spawn frame is the crossing frame minus
`ceil(distance/speed)` where distance is 125 or 134. An interpolated crossing
may fall between positions; OAM displays movement on the following DMA.

Validation includes unique authored and quantized arrivals, timestamp limits,
pre-roll, conservative occupancy through the opposite inner-hull collision,
and at most one spawn per frame. An unexpected full pool or late event latches
an explicit scheduler fault and stops dispatch; an existing clock fault also
stops dispatch. After the last spawn the clock and remaining gameplay continue
until game over. Neither fault is currently shown to the player. See the
sampled frame-budget measurements above and
[implementation status](IMPLEMENTATION-STATUS.md).
