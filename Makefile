CL65 ?= cl65
PYTHON ?= python3
EMULATOR ?= mesen
BUILD_DIR ?= build
ROM ?= $(BUILD_DIR)/nes-rhythm-game.nes
MUSIC_SOURCE ?= data/music/four-channel.json
CHART_SOURCE ?= data/music/test-sequence.json
SOURCES := src/main.c src/projectiles.c src/health.c src/musical_clock.c src/event_scheduler.c src/audio_player.c asm/ppu.s asm/projectile_sprite.s asm/timing.s asm/audio_player.s $(BUILD_DIR)/spacecraft.s $(BUILD_DIR)/events.s $(BUILD_DIR)/music.s

.DELETE_ON_ERROR:

.PHONY: all clean run check-rom test-fixture sync-fixture

all: $(ROM) check-rom

$(BUILD_DIR):
	mkdir -p "$@"

$(BUILD_DIR)/spacecraft.s: tools/generate_spacecraft.py | $(BUILD_DIR)
	$(PYTHON) "$<" > "$@"

$(BUILD_DIR)/events.s: tools/compile_events.py $(CHART_SOURCE) | $(BUILD_DIR)
	$(PYTHON) tools/compile_events.py "$(CHART_SOURCE)" > "$@"

$(BUILD_DIR)/music.s: tools/compile_music.py tools/compile_events.py $(MUSIC_SOURCE) $(CHART_SOURCE) | $(BUILD_DIR)
	$(PYTHON) tools/compile_music.py "$(MUSIC_SOURCE)" "$(CHART_SOURCE)" > "$@"

$(ROM): $(SOURCES) include/projectiles.h include/health.h include/musical_clock.h include/event_scheduler.h include/audio_player.h Makefile | $(BUILD_DIR)
	@if ! command -v "$(CL65)" >/dev/null 2>&1; then \
		printf '%s\n' "error: cc65 (cl65) was not found; install cc65 and ensure cl65 is on PATH."; \
		exit 127; \
	fi
	$(CL65) -t nes -O -I include -m "$(BUILD_DIR)/nes.map" -Ln "$(BUILD_DIR)/nes.lbl" -o "$@" $(SOURCES)

check-rom: $(ROM)
	$(PYTHON) tools/check_rom.py "$(ROM)"

test-fixture:
	$(MAKE) BUILD_DIR="$(BUILD_DIR)/d1" MUSIC_SOURCE=data/music/d1-melody.json

sync-fixture:
	$(MAKE) BUILD_DIR="$(BUILD_DIR)/sync" CHART_SOURCE=data/music/sync-chart.json MUSIC_SOURCE=data/music/sync-music.json

run: $(ROM) check-rom
	@if ! command -v "$(firstword $(EMULATOR))" >/dev/null 2>&1; then \
		printf '%s\n' "error: emulator '$(firstword $(EMULATOR))' was not found; install Mesen or set EMULATOR=/path/to/emulator."; \
		exit 127; \
	fi
	$(EMULATOR) "$(ROM)"

clean:
	rm -rf "$(BUILD_DIR)"
