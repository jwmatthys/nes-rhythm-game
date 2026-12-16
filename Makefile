CL65 ?= cl65
PYTHON ?= python3
EMULATOR ?= mesen
BUILD_DIR ?= build
ROM ?= $(BUILD_DIR)/nes-rhythm-game.nes
SOURCES := src/main.c asm/boot-tiles.s

.PHONY: all clean run check-rom

all: $(ROM) check-rom

$(BUILD_DIR):
	mkdir -p "$@"

$(ROM): $(SOURCES) Makefile | $(BUILD_DIR)
	@if ! command -v "$(CL65)" >/dev/null 2>&1; then \
		printf '%s\n' "error: cc65 (cl65) was not found; install cc65 and ensure cl65 is on PATH."; \
		exit 127; \
	fi
	$(CL65) -t nes -O -o "$@" $(SOURCES)

check-rom: $(ROM)
	$(PYTHON) tools/check_rom.py "$(ROM)"

run: $(ROM) check-rom
	@if ! command -v "$(firstword $(EMULATOR))" >/dev/null 2>&1; then \
		printf '%s\n' "error: emulator '$(firstword $(EMULATOR))' was not found; install Mesen or set EMULATOR=/path/to/emulator."; \
		exit 127; \
	fi
	$(EMULATOR) "$(ROM)"

clean:
	rm -rf "$(BUILD_DIR)"
