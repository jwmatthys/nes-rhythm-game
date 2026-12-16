# NES Rhythm Game

A C-first rhythm game for the original NTSC NES. The gameplay and hardware
requirements are described in [DESIGN-DOCUMENT.md](docs/DESIGN-DOCUMENT.md); this
README documents the development setup and current implementation status.

## Documentation

The [docs/](docs/) directory contains the
[game design](docs/DESIGN-DOCUMENT.md), [implementation architecture](docs/ARCHITECTURE.md),
[status and verification](docs/IMPLEMENTATION-STATUS.md),
[decision log](docs/DECISIONS.md), and
[development guidelines](docs/DEVELOPMENT-GUIDELINES.md). The
[musical timing architecture](docs/MUSICAL-TIMING-ARCHITECTURE.md) describes
the implemented clock, event scheduler and timing judgments. The
[audio architecture](docs/AUDIO-ARCHITECTURE.md) describes the D1 Pulse 1
player and proposed later work.

## Toolchain

- cc65, including `cl65`, `cc65`, `ca65`, and `ld65`
- GNU Make
- Python 3 (used by asset generation and the ROM layout check)
- Mesen 2 or another NES emulator for execution testing
- Node.js and npm for the optional local JSNES preview and automated screen test

The Makefile uses the cc65 `nes` target. `cl65` drives C compilation,
assembly, and linking, and the target provides the standard NES runtime and
linker configuration.

### Linux installation

On Ubuntu or another Debian-based distribution:

```sh
sudo apt update
sudo apt install cc65 make python3
```

Check the installed cc65 version and NES runtime: the stable 2.19 runtime
described below is incompatible with this project on Linux as well. A newer
cc65 revision is needed if the distribution still ships that runtime.

Install Mesen 2 from its official releases
([Mesen 2 releases](https://github.com/SourMesen/Mesen2/releases)). The
available Linux package depends on the system architecture. If its executable
is not named `mesen` or is not on `PATH`, provide its path when running the
game:

```sh
make run EMULATOR=/path/to/Mesen
```

Other Linux distributions should use their package manager for cc65, Make,
and Python 3, then install a compatible Mesen 2 release.

### macOS considerations

Install Homebrew, then install cc65 persistently:

```sh
brew install cc65
```

The Homebrew stable 2.19 NES runtime uses `$0200` for its PPU buffer and is
incompatible with this game's OAM layout. Use a newer cc65 HEAD instead:

```sh
brew unlink cc65
brew install --HEAD cc65
command -v cl65 ca65 ld65
cl65 --version
```

If Homebrew refuses the HEAD build because the Xcode command-line tools are
too old, update them or follow the documented source-build fallback in
[development guidelines](docs/DEVELOPMENT-GUIDELINES.md). Revision
`02647328e` was tested. Ensure the intended `bin` directory is on `PATH`
before the Homebrew stable binaries, and run `make` and `npm test` after
changing toolchain versions.

Make is commonly available through the Xcode command-line tools. Install the
Mesen 2 macOS application separately and set `EMULATOR` to its executable
path if it is not on `PATH`. The toolchain and emulator must match the host
architecture.

## Build and test

```sh
make            # Build the ROM and validate its header/layout
make clean      # Remove generated build artifacts
make run        # Build, validate, and launch the ROM in Mesen
```

To select another emulator executable:

```sh
make run EMULATOR=/path/to/emulator
```

For a local JSNES preview inside VS Code or a browser, install Node.js and npm,
then run:

```sh
npm ci
npm run preview
```

In VS Code, run **Simple Browser: Show** from the Command Palette and open
`http://127.0.0.1:8000/`. Alternatively, open that address in a browser.
Click **Enable Audio**, then **Restart ROM** to hear the test melody from
the beginning. After approximately 2.2 seconds of silent pre-roll it plays
C4, E4, G4, repeated G4, a rest, and C5, then stops. Game over or a timing
fault silences it early. The preview binds only to localhost; set `PORT` to
use another port. Rebuild with `make` and reload the page after changes.
Stop the preview with Ctrl+C.

For independent verification, open `build/nes-rhythm-game.nes` in
NEStopia/NEStopia UE in NTSC mode, enable its audio, and listen for the
same melody, rest and ending while checking gameplay. NEStopia and actual
speaker output have not yet been verified for this ROM.

Use the **Left** and **Right** arrow keys to rotate the hull. Each new press
rotates 45 degrees; holding a key does not repeat. Opposing directions cancel,
and releasing one while still holding the other does not count as a new press.
Press **X** (NES A) to intercept projectiles near the crosshair. Each new press
intercepts all eligible projectiles; holding X does not repeat the attempt.
Each shot costs 1 HP; an imperfect hit offsets the cost, while a perfect hit
nets +5 HP. Accurate quarter-note rotations recover 1 HP. Interception
defaults to Normal (±2 frames); there is no difficulty menu or firing cooldown.

Run `npm test` for ROM layout, JSNES musical-clock, spacecraft, projectile
collisions, health, interception, stars, game over, input, vblank, and
audio event, sample and timing checks.
JSNES is an additional development aid, not a substitute for testing on
accurate emulators or original hardware.

`make run` reports an actionable error if the configured emulator is missing.
The ROM is written to `build/nes-rhythm-game.nes`. The cc65 driver manages its
temporary compiler and linker intermediates. Use `make check-rom` to validate
an existing build without rebuilding it.

The cc65 `nes` target currently emits a NES 2.0 header. The ROM uses Mapper 0,
32 KiB of PRG ROM, 8 KiB of CHR ROM, and the NTSC timing mode. It also inherits
the target's default declaration of 8 KiB of battery-backed PRG RAM, used by
the cc65 runtime for C data and stack. This is a cartridge-hardware
consideration for any future physical release; the project does not add
custom startup or linker code to override cc65's standard target.

### Editing the test sequence

Edit [test-sequence.json](data/music/test-sequence.json), then run `make`.
Each event has integer `tick` (96 per quarter), `direction` (0–7),
`color` (0–1), and `speed` (1–4); `bpm` is fixed for the song.
An optional `preroll` specifies gameplay frames before beat zero.
The compiler calculates the minimum when omitted, rejects invalid or
overlapping arrivals, more than eight conservatively active projectiles,
and multiple spawns on one frame. It emits `build/events.s`.
The 16-event, 120-BPM test ends without looping.

The scheduler's original heavy-frame overrun is fixed and its sampled
frame budget is regression-tested in JSNES. To print instruction-stepped
CPU, NMI and vblank measurements after building, run:

```sh
FRAME_PROFILE=1 node --test tests/frame-budget.test.mjs
```

These are emulator measurements, not exhaustive or physical-hardware
guarantees. See [architecture](docs/ARCHITECTURE.md) and
[implementation status](docs/IMPLEMENTATION-STATUS.md).

## Project structure

```text
src/                  C source
include/              Project headers
asm/                  Small 6502 assembly routines
assets/graphics/      Future graphics source assets
assets/music/         Future music and sound assets
data/trajectories/    Future projectile trajectory data
data/music/           Authored musical event sequence
config/               Future custom linker/tool configuration, if needed
docs/                 Design, architecture, status, decisions, and guidelines
tests/                Tests
tools/                CHR/event generation and ROM validation utilities
build/                Generated ROM and intermediate build files (ignored)
```

The standard cc65 linker configuration is used for now, so no project-specific
linker configuration is needed. The design document remains the authoritative
game specification.

## Current implementation status

The ROM displays a rotating spacecraft, health bar, and finite scheduled
projectile sequence against a static star field, with a short Pulse 1 melody.
Left and Right rotate, and A intercepts. A fixed-tempo musical clock drives
spawning, timing judgments and the D1 music fixture; the ROM does not yet
include pause, menus, multichannel music or a general music compiler. See the
[implementation status](docs/IMPLEMENTATION-STATUS.md) for verification,
provisional values, and known differences from the design, and the
[architecture](docs/ARCHITECTURE.md) for rendering and hardware details.
