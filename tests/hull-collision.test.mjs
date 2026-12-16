import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const addressOf = name => Number.parseInt(
  labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"))[1], 16,
);
const projectilesAddress = addressOf("projectiles");
const orientationAddress = addressOf("ship_orientation");
const healthAddress = addressOf("health_points");
const perimeter = [
  [0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [3, 1],
  [0, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3],
];
const contacts = [
  [29, 11], [21, 3], [11, 3], [3, 11],
  [3, 21], [11, 29], [21, 29], [29, 21],
];

function artworkColor(orientation, direction) {
  const [x, y] = contacts[direction];
  const perimeterIndex = perimeter.findIndex(([tx, ty]) =>
    tx === Math.floor(x / 8) && ty === Math.floor(y / 8));
  assert.notEqual(perimeterIndex, -1);
  let tile = 1 + (orientation & 3) * 12 + perimeterIndex;
  if (tile >= 0x20) tile++;
  const start = 16 + 32768 + tile * 16;
  const mask = 0x80 >> (x & 7);
  const color = (rom[start + (y & 7)] & mask ? 1 : 0) |
    (rom[start + 8 + (y & 7)] & mask ? 2 : 0);
  assert.ok(color === 1 || color === 2, "contact samples an actual membrane pixel");
  return color - 1;
}

function createMachine() {
  let frame = 0;
  let pixels;
  const paletteWrites = [];
  const hullWrites = [];
  const dmas = [];
  const registers = [];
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
    if (frame > 10 && (address === 0x3f01 || address === 0x3f02)) {
      paletteWrites.push({ frame, address, value, line: nes.ppu.line, dot: nes.ppu.dot });
    }
    if (frame > 10 && address >= 0x21ae && address <= 0x2211) {
      hullWrites.push({ frame, address, line: nes.ppu.line, dot: nes.ppu.dot });
    }
    vramWrite(value);
  };
  const startOamDma = nes.cpu.startOamDma.bind(nes.cpu);
  nes.cpu.startOamDma = page => {
    dmas.push({ frame, page, line: nes.ppu.line, dot: nes.ppu.dot });
    startOamDma(page);
  };
  const regWrite = nes.mmap.regWrite.bind(nes.mmap);
  nes.mmap.regWrite = (address, value) => {
    if (frame > 10 && (address === 0x2005 || address === 0x2006 || address === 0x2007)) {
      registers.push({ frame, address, value });
    }
    regWrite(address, value);
  };
  return {
    nes,
    paletteWrites,
    hullWrites,
    dmas,
    registers,
    advance(count = 1) {
      for (let i = 0; i < count; i++) {
        frame++;
        nes.frame();
      }
    },
    inject(slot, direction, color, speed, position) {
      nes.cpu.mem.set([1, color, direction, speed, position, slot], projectilesAddress + slot * 6);
    },
    projectile(slot) {
      return [...nes.cpu.mem.slice(projectilesAddress + slot * 6, projectilesAddress + slot * 6 + 6)];
    },
    image() {
      return Array.from({ length: 32 * 32 }, (_, i) =>
        pixels[(104 + Math.floor(i / 32)) * 256 + 112 + i % 32]);
    },
    palette() {
      return [...nes.ppu.vramMem.slice(0x3f01, 0x3f04)];
    },
  };
}

test("outer crossings match actual CHR colors for every direction, orientation, and speed", () => {
  const machine = createMachine();
  machine.advance(30);
  for (let orientation = 0; orientation < 8; orientation++) {
    machine.nes.cpu.mem[orientationAddress] = orientation;
    for (let direction = 0; direction < 8; direction++) {
      const membrane = artworkColor(orientation, direction);
      for (let speed = 1; speed <= 4; speed++) {
        for (let slot = 0; slot < 7; slot++) {
          machine.nes.cpu.mem[projectilesAddress + slot * 6] = 0;
          machine.nes.cpu.mem[0x0200 + slot * 4] = 0xff;
        }
        machine.nes.cpu.mem[healthAddress] = 100;
        machine.inject(7, direction, membrane, speed, 17 + speed);
        machine.advance();
        assert.deepEqual(machine.projectile(7).slice(0, 5), [1, membrane, direction, speed, 17]);
        machine.advance();
        assert.equal(machine.projectile(7)[0], 2, "the next step crosses the hull");

        for (let gap = 1; gap <= speed; gap++) {
          for (let color = 0; color < 2; color++) {
            for (let slot = 0; slot < 7; slot++) {
              machine.nes.cpu.mem[projectilesAddress + slot * 6] = 0;
              machine.nes.cpu.mem[0x0200 + slot * 4] = 0xff;
            }
            machine.nes.cpu.mem[healthAddress] = 100;
            machine.inject(7, direction, color, speed, 16 + gap);
            machine.advance();
            const projectile = machine.projectile(7);
            if (color === membrane) {
              assert.equal(projectile[0], 2, "matching color is admitted");
              assert.equal(projectile[4], 16 + gap - speed);
              assert.equal(machine.nes.cpu.mem[healthAddress], 100);
            } else {
              assert.equal(projectile[0], 0,
                `mismatch rejected: orientation ${orientation}, direction ${direction}, speed ${speed}, gap ${gap}`);
              assert.equal(machine.nes.cpu.mem[0x0200 + 7 * 4], 0xff);
              assert.equal(machine.nes.cpu.mem[healthAddress], 95);
            }
          }
        }
      }
    }
  }
});

test("rotation is applied before a crossing on the same frame", () => {
  const machine = createMachine();
  machine.advance(30);
  const color = artworkColor(1, 1);
  assert.notEqual(color, artworkColor(0, 1));
  machine.inject(7, 1, color, 4, 17);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance();
  assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
  assert.equal(machine.projectile(7)[0], 2);
  machine.advance(2);
  assert.deepEqual(machine.palette(), [0x16, 0x21, 0x30]);
});

test("admitted projectiles survive rotation, cross the center, and stop at the opposite inner hull", () => {
  for (let direction = 0; direction < 8; direction++) {
    for (let speed = 1; speed <= 4; speed++) {
      const machine = createMachine();
      machine.advance(30);
      const color = artworkColor(0, direction);
      machine.inject(7, direction, color, speed, 16 + speed);
      machine.advance();
      assert.equal(machine.projectile(7)[0], 2);
      machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
      machine.advance();
      machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
      assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
      let sawOutbound = false;
      let last;
      for (let frame = 0; frame < 40; frame++) {
        const projectile = machine.projectile(7);
        if (projectile[0] === 0) break;
        if (projectile[0] === 3 && projectile[4] > 0) {
          sawOutbound = true;
          const x = machine.nes.cpu.mem[0x0200 + 7 * 4 + 3];
          const y = machine.nes.cpu.mem[0x0200 + 7 * 4];
          const angle = (22.5 + 45 * direction) * Math.PI / 180;
          assert.ok(Math.abs((x - 124) + projectile[4] * Math.cos(angle)) < 0.52);
          assert.ok(Math.abs((115 - y) + projectile[4] * Math.sin(angle)) < 0.52);
        }
        last = projectile;
        machine.advance();
      }
      assert.ok(sawOutbound, "the projectile continues beyond the center");
      assert.equal(machine.projectile(7)[0], 0);
      assert.equal(last[0], 3);
      assert.ok(last[4] < 13 && last[4] + speed >= 13);
      assert.equal(machine.nes.cpu.mem[0x0200 + 7 * 4], 0xff);
      assert.equal(machine.nes.cpu.mem[healthAddress], 95);
      machine.advance();
      assert.deepEqual(machine.palette(), [0x30, 0x30, 0x30], "inner impact flashes");
    }
  }
});

test("rejection flashes the whole hull for six frames and retriggers during rotation", () => {
  const machine = createMachine();
  machine.advance(30);
  const original = machine.image();
  const background = original[0];
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.inject(7, 1, 1 - artworkColor(1, 1), 1, 17);
  machine.advance();
  machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
  assert.equal(machine.nes.cpu.mem[orientationAddress], 1);
  assert.equal(machine.projectile(7)[0], 0);
  assert.equal(machine.nes.cpu.mem[healthAddress], 95);
  machine.advance();
  assert.deepEqual(machine.palette(), [0x30, 0x30, 0x30]);
  machine.advance();
  const flashed = machine.image();
  const white = original[15 * 32 + 15];
  for (let i = 0; i < original.length; i++) {
    assert.equal(flashed[i], original[i] === background ? background : white);
  }

  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance();
  machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
  assert.equal(machine.nes.cpu.mem[orientationAddress], 2);
  const matching = artworkColor(2, 1);
  machine.inject(6, 1, matching, 1, 17);
  machine.inject(7, 1, 1 - matching, 1, 17);
  machine.advance();
  assert.equal(machine.projectile(6)[0], 2, "logical colors still admit matches while white");
  assert.equal(machine.projectile(7)[0], 0, "logical colors still reject mismatches while white");
  assert.equal(machine.nes.cpu.mem[healthAddress], 90, "only the mismatch causes damage");
  const position = machine.projectile(6)[4];
  for (let frame = 0; frame < 6; frame++) {
    machine.advance();
    assert.deepEqual(machine.palette(), [0x30, 0x30, 0x30]);
  }
  assert.equal(machine.projectile(6)[0], 2);
  assert.equal(machine.projectile(6)[4], position - 6, "projectiles move during the flash");
  machine.advance();
  assert.deepEqual(machine.palette(), [0x16, 0x21, 0x30]);
  machine.advance();
  const restored = machine.image();
  assert.equal(machine.nes.cpu.mem[orientationAddress], 2);
  for (let direction = 0; direction < 8; direction++) {
    const [x, y] = contacts[direction];
    const color = restored[y * 32 + x];
    assert.notEqual(color, white);
    const red = color & 0xff;
    const blue = (color >>> 16) & 0xff;
    assert.ok(artworkColor(2, direction) === 0 ? red > blue : blue > red);
  }
  assert.equal(restored[15 * 32 + 15], white);
  assert.equal(machine.nes.ppu.vramMem[0x3f11], 0x16);
  assert.equal(machine.nes.ppu.vramMem[0x3f15], 0x21);
  assert.deepEqual(machine.paletteWrites.map(write => write.value), [0x30, 0x30, 0x16, 0x21]);
  const ticks = write => (write.line - 241) * 341 + write.dot;
  assert.ok(machine.paletteWrites.every(write =>
    write.line >= 241 && ticks(write) + 250 < 20 * 341), "palette and cleanup finish in vblank");
  const firstFlashFrame = machine.paletteWrites[0].frame;
  const hullWrites = machine.hullWrites.filter(write => write.frame === firstFlashFrame);
  const dma = machine.dmas.find(write => write.frame === firstFlashFrame);
  assert.equal(hullWrites.length, 12, "rotation is flushed with the flash");
  assert.equal(dma.page, 2);
  assert.ok(ticks(hullWrites.at(-1)) < ticks(dma));
  assert.ok(ticks(dma) + 514 * 3 < ticks(machine.paletteWrites[0]));
  const lastWrites = machine.registers.filter(write => write.frame === firstFlashFrame)
    .slice(-10).map(({ address, value }) => [address, value]);
  assert.deepEqual(lastWrites, [
    [0x2006, 0x3f], [0x2006, 1], [0x2007, 0x30], [0x2007, 0x30],
    [0x2006, 0x3f], [0x2006, 0], [0x2006, 0], [0x2006, 0],
    [0x2005, 0], [0x2005, 0],
  ], "palette cleanup and scroll restoration follow the flash writes");
});
