import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const addressOf = name => Number.parseInt(
  labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"))[1], 16,
);
const projectiles = addressOf("projectiles");
const health = addressOf("health_points");
const hullColors = addressOf("hull_colors");

function createMachine() {
  let frame = 0;
  let pixels;
  const writes = [];
  const nes = new NES({
    emulateSound: false,
    onFrame: output => { pixels = Uint32Array.from(output); },
  });
  nes.loadROM(rom);
  const updateMask = nes.ppu.updateControlReg2.bind(nes.ppu);
  nes.ppu.updateControlReg2 = value => updateMask(value & ~0x10);
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    writes.push({ frame, address: nes.ppu.vramAddress & 0x3fff, value,
      line: nes.ppu.line, dot: nes.ppu.dot });
    vramWrite(value);
  };
  return {
    nes, writes,
    advance(count = 1) {
      for (let i = 0; i < count; i++) {
        frame++;
        nes.frame();
      }
    },
    stars() {
      const color = nes.ppu.palTable.getEntry(0x00);
      const positions = [];
      for (let y = 0; y < 240; y++) {
        for (let x = 0; x < 256; x++) {
          if (pixels[y * 256 + x] === color) positions.push([x, y]);
        }
      }
      return positions;
    },
  };
}

test("the compiled ROM initializes a deterministic, sparse, dim background star field", () => {
  const machine = createMachine();
  machine.advance(30);
  const stars = machine.stars();
  assert.ok(stars.length >= 40 && stars.length <= 60);
  assert.equal(stars.length, 50);
  assert.equal(machine.nes.ppu.vramMem[0x3f09], 0x00);
  const gray = machine.nes.ppu.palTable.getEntry(0x00);
  const channel = gray & 0xff;
  assert.equal((gray >>> 8) & 0xff, channel);
  assert.equal((gray >>> 16) & 0xff, channel);
  assert.ok(channel > 0 && channel < 128, "stars are dim gray");
  assert.notEqual(gray, machine.nes.ppu.palTable.getEntry(0x16));
  assert.notEqual(gray, machine.nes.ppu.palTable.getEntry(0x21));

  const starTiles = new Set();
  const quadrants = new Set();
  for (const [x, y] of stars) {
    assert.ok(x >= 8 && x < 248 && y >= 32 && y < 232);
    assert.ok(x < 88 || x >= 168 || y < 80 || y >= 160, "ship surroundings stay clear");
    quadrants.add(`${x < 128}-${y < 120}`);
    const tile = `${Math.floor(x / 8)}-${Math.floor(y / 8)}`;
    assert.ok(!starTiles.has(tile), "each star occupies its own tile");
    starTiles.add(tile);
    const dx = x - 128, dy = y - 120;
    for (const [vx, vy] of [[473, 196], [196, 473], [473, -196], [196, -473]]) {
      assert.ok(Math.abs(dx * vy - dy * vx) >= 6 * 512, "projectile routes remain clear");
    }
  }
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const dx = stars[i][0] - stars[j][0], dy = stars[i][1] - stars[j][1];
      assert.ok(dx * dx + dy * dy >= 14 * 14, "stars do not form dense clusters");
    }
  }
  assert.equal(quadrants.size, 4);
  const second = createMachine();
  second.advance(30);
  assert.deepEqual(second.stars(), stars, "layout is identical on reset");
  for (let slot = 8; slot < 64; slot++) {
    assert.ok(machine.nes.ppu.spriteMem[slot * 4] >= 239, "stars use no sprites");
  }

  const starAddresses = new Set(stars.map(([x, y]) =>
    0x2000 + Math.floor(y / 8) * 32 + Math.floor(x / 8)));
  const attributes = new Set(stars.map(([x, y]) =>
    0x23c0 + Math.floor(y / 32) * 8 + Math.floor(x / 32)));
  const starWrites = machine.writes.filter(write =>
    starAddresses.has(write.address) && write.value >= 94 && write.value <= 101);
  assert.equal(starWrites.length, stars.length, "each star is initialized once");
  const initialization = machine.writes.filter(write => starWrites.includes(write) ||
    (attributes.has(write.address) && write.value !== 0));
  assert.ok(initialization.every(write => write.line >= 241 && write.line <= 260));
  assert.ok(initialization.every(write =>
    (write.line - 241) * 341 + write.dot + 250 < 20 * 341), "startup writes finish in vblank");
  const batches = new Map();
  for (const write of initialization) batches.set(write.frame, (batches.get(write.frame) || 0) + 1);
  assert.ok([...batches.values()].every(count => count <= 24));
});

test("stars survive rotation, laser, and a collision flash without runtime writes", () => {
  const machine = createMachine();
  machine.advance(30);
  const stars = machine.stars();
  const starAddresses = new Set(stars.map(([x, y]) =>
    0x2000 + Math.floor(y / 8) * 32 + Math.floor(x / 8)));
  const attributes = new Set(stars.map(([x, y]) =>
    0x23c0 + Math.floor(y / 32) * 8 + Math.floor(x / 32)));
  const memory = machine.nes.cpu.mem;
  for (let slot = 0; slot < 8; slot++) {
    memory[projectiles + slot * 6] = 0;
    memory[0x0200 + slot * 4] = 0xff;
  }
  memory[health] = 100;
  memory.set([1, 1 - memory[hullColors + 8 + 1], 1, 1, 17, 7], projectiles + 42);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  assert.equal(memory[health], 94, "a miss and an outer collision both cost health");
  for (let frame = 0; frame < 40; frame++) {
    if (frame % 2 === 0) {
      machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
      machine.nes.buttonDown(1, Controller.BUTTON_LEFT);
    } else {
      machine.nes.buttonUp(1, Controller.BUTTON_LEFT);
      machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
    }
    machine.advance();
    assert.deepEqual(machine.stars(), stars, "stars remain fixed through effects");
    assert.equal(machine.nes.ppu.vramMem[0x3f09], 0x00);
    assert.equal(machine.nes.ppu.vramMem[0x3f05], 0x2a);
    if (frame < 6) assert.equal(machine.nes.ppu.vramMem[0x3f01], 0x30);
  }
  assert.ok(machine.writes.every(write => write.frame <= 30 ||
    (!starAddresses.has(write.address) && !attributes.has(write.address))),
  "star nametable and attribute entries are not updated during gameplay");
});
