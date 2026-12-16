import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const addressOf = name => Number.parseInt(
  labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"))[1], 16,
);
const healthAddress = addressOf("health_points");
const projectilesAddress = addressOf("projectiles");
const orientationAddress = addressOf("ship_orientation");
const hullColorsAddress = addressOf("hull_colors");

function createMachine() {
  let pixels;
  let frame = 0;
  const writes = [];
  const dmas = [];
  const nes = new NES({
    emulateSound: false,
    onFrame: output => { pixels = Uint32Array.from(output); },
  });
  nes.loadROM(rom);
  const updateControlReg2 = nes.ppu.updateControlReg2.bind(nes.ppu);
  nes.ppu.updateControlReg2 = value => updateControlReg2(value & ~0x10);
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    const address = nes.ppu.vramAddress & 0x3fff;
    writes.push({ frame, address, value, line: nes.ppu.line, dot: nes.ppu.dot });
    vramWrite(value);
  };
  const startOamDma = nes.cpu.startOamDma.bind(nes.cpu);
  nes.cpu.startOamDma = page => {
    dmas.push({ frame, page, line: nes.ppu.line, dot: nes.ppu.dot });
    startOamDma(page);
  };
  return {
    nes,
    writes,
    dmas,
    advance(count = 1, clearProjectiles = false) {
      const images = [];
      for (let i = 0; i < count; i++) {
        if (clearProjectiles) {
          for (let slot = 0; slot < 8; slot++) {
            nes.cpu.mem[projectilesAddress + slot * 6] = 0;
            nes.cpu.mem[0x0200 + slot * 4] = 0xff;
          }
        }
        frame++;
        nes.frame();
        images.push(Uint32Array.from(pixels));
      }
      return images;
    },
    frame: () => frame,
    health: () => nes.cpu.mem[healthAddress],
    inject(slot, state, color, direction, speed, position) {
      nes.cpu.mem.set([state, color, direction, speed, position, slot],
        projectilesAddress + slot * 6);
    },
  };
}

function callHealth(machine, name, argument = 0) {
  const cpu = machine.nes.cpu;
  cpu.irqRequested = false;
  cpu.REG_ACC = argument;
  cpu.push(0x03);
  cpu.push(0xff);
  cpu.REG_PC = addressOf(name);
  let steps = 0;
  while (cpu.REG_PC !== 0x0400 && steps++ < 1000) cpu.emulate();
  assert.ok(steps < 1000, `${name} returns`);
  return cpu.REG_ACC;
}

test("compiled health functions initialize, saturate damage, and saturate healing", () => {
  const machine = createMachine();
  machine.advance(30);
  assert.equal(callHealth(machine, "health_get"), 100);
  callHealth(machine, "health_damage", 0);
  assert.equal(callHealth(machine, "health_get"), 100);
  callHealth(machine, "health_damage", 1);
  assert.equal(callHealth(machine, "health_get"), 99);
  callHealth(machine, "health_damage", 255);
  assert.equal(callHealth(machine, "health_get"), 0);
  callHealth(machine, "health_damage", 1);
  assert.equal(callHealth(machine, "health_get"), 0);
  callHealth(machine, "health_restore", 1);
  assert.equal(callHealth(machine, "health_get"), 1);
  callHealth(machine, "health_restore", 255);
  assert.equal(callHealth(machine, "health_get"), 100);
  callHealth(machine, "health_damage", 60);
  callHealth(machine, "health_restore", 59);
  assert.equal(callHealth(machine, "health_get"), 99);
  callHealth(machine, "health_init");
  assert.equal(callHealth(machine, "health_get"), 100);
});

function assertBar(image, health, green) {
  const black = image[0];
  for (let y = 15; y <= 20; y++) {
    for (let x = 0; x < 256; x++) {
      const filled = y >= 16 && y <= 19 && x >= 128 - health && x <= 127 + health;
      assert.equal(image[y * 256 + x], filled ? green : black, `health ${health} at ${x},${y}`);
    }
  }
}

test("the background bar is green, symmetric, pixel-accurate, and atomic for every HP value", () => {
  const machine = createMachine();
  let image = machine.advance(30, true).at(-1);
  assert.equal(machine.health(), 100);
  const green = image[16 * 256 + 128];
  assert.ok(((green >>> 8) & 0xff) > (green & 0xff) &&
    ((green >>> 8) & 0xff) > ((green >>> 16) & 0xff));
  assertBar(image, 100, green);
  assert.equal(machine.nes.ppu.vramMem[0x3f05], 0x2a);

  for (let health = 99; health >= 0; health--) {
    machine.nes.cpu.mem[healthAddress] = health;
    const frames = machine.advance(4, true);
    for (const candidate of frames) {
      const bar = candidate.slice(16 * 256, 17 * 256);
      const before = image.slice(16 * 256, 17 * 256);
      const after = frames.at(-1).slice(16 * 256, 17 * 256);
      assert.ok(bar.every((pixel, i) => pixel === before[i]) ||
        bar.every((pixel, i) => pixel === after[i]), "no partial bar update");
    }
    image = frames.at(-1);
    assertBar(image, health, green);
  }
  for (let health = 1; health <= 100; health++) {
    machine.nes.cpu.mem[healthAddress] = health;
    image = machine.advance(4, true).at(-1);
    assertBar(image, health, green);
  }
  for (let slot = 8; slot < 64; slot++) {
    assert.ok(machine.nes.ppu.spriteMem[slot * 4] >= 239, "bar consumes no sprites");
  }
});

test("large health changes update symmetrically in one frame", () => {
  const machine = createMachine();
  let image = machine.advance(30, true).at(-1);
  const green = image[16 * 256 + 128];
  for (const health of [99, 50, 1, 50, 99, 100, 0]) {
    machine.nes.cpu.mem[healthAddress] = health;
    const frames = machine.advance(5, true);
    for (const candidate of frames) {
      const row = candidate.slice(16 * 256, 17 * 256);
      assert.ok(row.every((pixel, i) => pixel === image[16 * 256 + i]) ||
        row.every((pixel, i) => pixel === frames.at(-1)[16 * 256 + i]),
      "large change never displays a partial bar");
    }
    image = frames.at(-1);
    assertBar(image, health, green);
  }
});

test("inner damage is unconditional and each projectile damages only once", () => {
  const machine = createMachine();
  machine.advance(30, true);
  for (let orientation = 0; orientation < 8; orientation++) {
    machine.nes.cpu.mem[orientationAddress] = orientation;
    for (let direction = 0; direction < 8; direction++) {
      for (let color = 0; color < 2; color++) {
        for (let slot = 0; slot < 7; slot++) {
          machine.nes.cpu.mem[projectilesAddress + slot * 6] = 0;
        }
        machine.nes.cpu.mem[healthAddress] = 100;
        machine.inject(7, 3, color, direction, 4, 12);
        machine.advance();
        assert.equal(machine.health(), 95);
        assert.equal(machine.nes.cpu.mem[projectilesAddress + 7 * 6], 0);
        assert.equal(machine.nes.cpu.mem[0x0200 + 7 * 4], 0xff);
        machine.advance();
        assert.equal(machine.health(), 95, "the resolved projectile cannot damage twice");
        assert.equal(machine.nes.ppu.vramMem[0x3f01], 0x30, "inner impact flashes");
      }
    }
  }
});

test("simultaneous damage saturates health and game over freezes play with safe vblank updates", () => {
  const machine = createMachine();
  machine.advance(30, true);
  machine.nes.cpu.mem[healthAddress] = 1;
  const membraneAfterRight = machine.nes.cpu.mem[hullColorsAddress + 8 + 1];
  machine.inject(7, 1, 1 - membraneAfterRight, 1, 1, 17);
  machine.inject(6, 3, 0, 3, 4, 12);
  machine.inject(5, 1, 0, 0, 1, 80);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  const collisionFrame = machine.frame() + 1;
  machine.advance();
  assert.equal(machine.health(), 0, "multiple impacts cannot underflow");
  assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
  assert.equal(machine.nes.cpu.mem[projectilesAddress + 7 * 6], 0);
  assert.equal(machine.nes.cpu.mem[projectilesAddress + 6 * 6], 0);
  const frozen = [...machine.nes.cpu.mem.slice(projectilesAddress, projectilesAddress + 48)];

  const frames = machine.advance(12);
  for (const image of frames) {
    const row = image.slice(16 * 256, 17 * 256);
    const black = image[0];
    assert.ok(row.every(pixel => pixel === black) ||
      row.filter(pixel => pixel !== black).length === 200,
    "bar remains atomic while the hull rotates and flashes");
  }
  assert.equal(machine.health(), 0);
  assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
  assert.deepEqual([...machine.nes.cpu.mem.slice(projectilesAddress, projectilesAddress + 48)], frozen);
  const finalImage = frames.at(-1);
  assert.ok(finalImage.slice(16 * 256, 17 * 256).every(pixel => pixel === finalImage[0]));
  assert.equal(machine.nes.ppu.vramMem[0x3f01], 0x16, "flash finishes after game over");
  assert.equal(machine.nes.ppu.vramMem[0x3f05], 0x2a);
  const oam = Uint8Array.from(machine.nes.ppu.spriteMem);
  machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
  machine.nes.buttonDown(1, Controller.BUTTON_LEFT);
  const later = machine.advance(90).at(-1);
  assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
  assert.deepEqual([...machine.nes.cpu.mem.slice(projectilesAddress, projectilesAddress + 48)], frozen);
  assert.deepEqual(Uint8Array.from(machine.nes.ppu.spriteMem), oam);
  assert.deepEqual(later, finalImage, "the final screen remains stable");

  const updateFrame = collisionFrame + 1;
  const barWrites = machine.writes.filter(write =>
    write.frame === updateFrame && write.address >= 0x2043 && write.address <= 0x205c);
  const hullWrites = machine.writes.filter(write =>
    write.frame === updateFrame && write.address >= 0x21ae && write.address <= 0x2211);
  const paletteWrites = machine.writes.filter(write =>
    write.frame === updateFrame && (write.address === 0x3f01 || write.address === 0x3f02));
  const dma = machine.dmas.find(write => write.frame === updateFrame);
  const ticks = event => (event.line - 241) * 341 + event.dot;
  assert.equal(barWrites.length, 26);
  assert.equal(hullWrites.length, 12);
  assert.equal(paletteWrites.length, 2);
  assert.equal(dma.page, 2);
  assert.ok(ticks(dma) + 514 * 3 < ticks(paletteWrites[0]));
  assert.ok(ticks(paletteWrites.at(-1)) + 250 < 20 * 341,
    "VRAM, DMA, palette, and cleanup finish in vblank");
});
