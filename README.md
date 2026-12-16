# NES Rhythm Game

A C-first rhythm game for the original NTSC NES. The gameplay and hardware
requirements are described in [DESIGN-DOCUMENT.md](DESIGN-DOCUMENT.md); this
README documents the development setup and current implementation status.

## Toolchain

- cc65, including `cl65`, `cc65`, `ca65`, and `ld65`
- GNU Make
- Python 3 (used by the ROM layout check)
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

Install cc65 with Homebrew (`brew install cc65`) or use another cc65
distribution. Make is commonly available through the Xcode command-line
tools. Install the Mesen 2 macOS application separately and set `EMULATOR` to
its executable path if it is not on `PATH`. The toolchain and emulator must
match the host architecture.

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
`http://127.0.0.1:8000/`. Alternatively, open that address in a browser. Click
**Enable Audio** after the preview loads, and check browser and system volume.
The preview uses JSNES's Web Audio output; a user gesture may be required by
the browser's autoplay policy. It binds only to localhost; set `PORT` to use
another port. Rebuild with `make` and reload the page after changes. Stop the
preview with Ctrl+C.

Run `npm test` for ROM layout, JSNES framebuffer, CHR, and audio-generation
checks. These do not verify that sound is audible through your speakers.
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

## Project structure

```text
src/                  C source
include/              Project headers
asm/                  Optional 6502 assembly routines
assets/graphics/      Graphics and CHR source assets
assets/music/         Future music and sound assets
data/trajectories/    Future projectile trajectory data
config/               Future custom linker/tool configuration, if needed
tests/                Tests
tools/                Development utilities, including ROM validation
build/                Generated ROM and intermediate build files (ignored)
```

The standard cc65 linker configuration is used for now, so no project-specific
linker configuration is needed. The design document remains the authoritative
game specification.

## Manual audio test

The test plays C4, E4, G4, and C5 in ascending order, each for 18 NTSC frames
(about 0.3 seconds), followed by an 18-frame pause, then repeats. Each note has
a brief volume ramp to reduce clicks.

- **JSNES:** Start the preview as above, click **Enable Audio**, and listen for
  the repeating four-note sequence and pause. If silent, check the page's audio
  status, browser permissions, and system volume.
- **NEStopia:** Build with `make`, open `build/nes-rhythm-game.nes` using
  NEStopia's Open command, enable sound, and select NTSC if needed. Listen for
  the same repeating melody and pause while the graphics remain visible.

## Current implementation status

The ROM is an initialization/toolchain check only. It displays a white
rectangular border and cyan center on a dark blue background, using explicitly
linked background tiles. It waits for the runtime's initial OAM DMA before
queuing PPU updates, which the cc65 runtime applies during vblank. A minimal
APU pulse-1 test sequence advances on the same frame signal; it is not a music
engine. The ROM does not implement gameplay, controller input, menus, or game
states.
