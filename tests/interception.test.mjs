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
const orientation = addressOf("ship_orientation");
const hullColors = addressOf("hull_colors");
const crosshair = [0x21cf, 0x21d0, 0x21ef, 0x21f0];

function createMachine() {
  let frame = 0;
  let pixels;
  const writes = [];
  const dmas = [];
  const nes = new NES({
    emulateSound: false,
    onFrame: output => { pixels = Uint32Array.from(output); },
  });
  nes.loadROM(rom);
  const updateMask = nes.ppu.updateControlReg2.bind(nes.ppu);
  nes.ppu.updateControlReg2 = value => updateMask(value & ~0x10);
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    writes.push({
      frame, address: nes.ppu.vramAddress & 0x3fff,
      line: nes.ppu.line, dot: nes.ppu.dot,
    });
    vramWrite(value);
  };
  const startOamDma = nes.cpu.startOamDma.bind(nes.cpu);
  nes.cpu.startOamDma = page => {
    dmas.push({ frame, page, line: nes.ppu.line, dot: nes.ppu.dot });
    startOamDma(page);
  };
  return {
    nes, writes, dmas,
    frame: () => frame,
    advance(count = 1, clearProjectiles = false) {
      for (let i = 0; i < count; i++) {
        if (clearProjectiles) this.clear();
        frame++;
        nes.frame();
      }
    },
    clear() {
      for (let slot = 0; slot < 8; slot++) {
        nes.cpu.mem[projectiles + slot * 6] = 0;
        nes.cpu.mem[0x0200 + slot * 4] = 0xff;
      }
    },
    inject(slot, state, color, direction, speed, position) {
      nes.cpu.mem.set([state, color, direction, speed, position, slot],
        projectiles + slot * 6);
      nes.cpu.mem[0x0200 + slot * 4] = 100;
    },
    state(slot) { return nes.cpu.mem[projectiles + slot * 6]; },
    position(slot) { return nes.cpu.mem[projectiles + slot * 6 + 4]; },
    tiles() { return crosshair.map(address => nes.ppu.vramMem[address]); },
    image() {
      return Array.from({ length: 32 * 32 }, (_, i) =>
        pixels[(104 + Math.floor(i / 32)) * 256 + 112 + i % 32]);
    },
  };
}

function releaseA(machine) {
  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.clear();
  machine.nes.cpu.mem[health] = 100;
  machine.advance();
  machine.clear();
}

test("the pre-movement window is inclusive on both sides for every color, direction, and speed", () => {
  const machine = createMachine();
  machine.advance(30);
  for (const state of [2, 3]) {
    for (let direction = 0; direction < 8; direction++) {
      for (let color = 0; color < 2; color++) {
        for (let speed = 1; speed <= 4; speed++) {
          for (const position of [0, 6, 7]) {
            releaseA(machine);
            machine.inject(7, state, color, direction, speed, position);
            machine.nes.buttonDown(1, Controller.BUTTON_A);
            machine.advance();
            if (position <= 6) {
              assert.equal(machine.state(7), 0);
              assert.equal(machine.nes.cpu.mem[0x021c], 0xff);
            } else {
              assert.notEqual(machine.state(7), 0, "outside the window before movement");
              assert.equal(machine.position(7), state === 2 ? 7 - speed : 7 + speed);
            }
            assert.equal(machine.nes.cpu.mem[health], 100);
            if (position === 7) {
              machine.nes.buttonUp(1, Controller.BUTTON_A);
              machine.advance(60, true);
            }
          }
        }
      }
    }
  }
});

test("one press intercepts every eligible slot and leaves other states untouched", () => {
  const machine = createMachine();
  machine.advance(30);
  for (const count of [2, 5, 8]) {
    releaseA(machine);
    for (let slot = 0; slot < count; slot++) {
      machine.inject(slot, slot % 2 ? 3 : 2, slot % 2, slot, 1 + slot % 4, slot % 7);
    }
    if (count === 2) {
      machine.inject(2, 2, 0, 2, 1, 7);
      machine.inject(3, 3, 1, 3, 1, 7);
      machine.inject(4, 1, machine.nes.cpu.mem[hullColors + 4], 4, 1, 3);
      machine.inject(5, 0, 0, 5, 1, 0);
    }
    machine.nes.buttonDown(1, Controller.BUTTON_A);
    machine.advance();
    for (let slot = 0; slot < count; slot++) {
      assert.equal(machine.state(slot), 0, `slot ${slot} intercepted`);
      assert.equal(machine.nes.cpu.mem[0x0200 + slot * 4], 0xff);
    }
    if (count === 2) {
      assert.notEqual(machine.state(2), 0);
      assert.notEqual(machine.state(3), 0);
      assert.notEqual(machine.state(4), 0, "approaching state cannot be intercepted");
      assert.equal(machine.state(5), 0);
      assert.equal(machine.nes.cpu.mem[0x0200 + 5 * 4], 100, "inactive slot was not processed");
    }
    assert.equal(machine.nes.cpu.mem[health], 100);
    machine.advance();
    for (let slot = 0; slot < count; slot++) {
      assert.ok(machine.nes.ppu.spriteMem[slot * 4] >= 239, "DMA hides intercepted sprites");
    }
  }
});

test("A uses press edges independently of rotation and cannot act after game over", () => {
  const machine = createMachine();
  machine.advance(30);
  machine.clear();
  machine.inject(7, 2, 0, 0, 1, 6);
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance();
  assert.equal(machine.state(7), 0);
  assert.equal(machine.nes.cpu.mem[orientation], 1);
  machine.inject(7, 2, 1, 3, 1, 6);
  machine.advance();
  assert.equal(machine.state(7), 2, "holding A does not repeat");
  assert.equal(machine.position(7), 5);
  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.advance();
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  assert.equal(machine.state(7), 0, "release and press triggers a new attempt");
  assert.equal(machine.nes.cpu.mem[orientation], 1, "holding Right does not repeat");
  machine.advance();
  assert.deepEqual(machine.tiles(), [86, 87, 88, 89], "a successful shot restarts the blast");
  machine.advance(2);
  assert.deepEqual(machine.tiles(), [90, 91, 92, 93]);
  machine.advance();
  assert.deepEqual(machine.tiles(), [50, 51, 52, 53], "the restarted blast lasts three frames");

  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
  machine.advance();
  machine.clear();
  machine.inject(7, 2, 0, 0, 1, 2);
  machine.nes.cpu.mem[health] = 0;
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.nes.buttonDown(1, Controller.BUTTON_LEFT);
  machine.advance(3);
  assert.equal(machine.state(7), 2);
  assert.equal(machine.position(7), 2);
  assert.equal(machine.nes.cpu.mem[orientation], 1);
});

test("successful and missed shots show the same three-frame one-pixel laser", () => {
  const animations = [];
  for (const hit of [false, true]) {
    const machine = createMachine();
    machine.advance(30);
    machine.clear();
    const normal = machine.image();
    const chr = Uint8Array.from(machine.nes.ppu.vramMem.slice(0, 8192));
    if (hit) machine.inject(7, 2, 0, 0, 1, 2);
    machine.nes.buttonDown(1, Controller.BUTTON_A);
    machine.advance();
    assert.equal(machine.nes.cpu.mem[health], 100);
    if (hit) assert.equal(machine.state(7), 0);
    machine.advance();
    assert.deepEqual(machine.tiles(), [86, 87, 88, 89], "one near-hull frame");
    const near = machine.image();
    machine.advance();
    assert.deepEqual(machine.tiles(), [90, 91, 92, 93]);
    const full = machine.image();
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(machine.tiles(), [90, 91, 92, 93], "two extended frames");
      machine.advance();
    }
    assert.deepEqual(machine.tiles(), [50, 51, 52, 53]);
    machine.advance();
    assert.deepEqual(machine.image(), normal, "all background tiles are restored");
    assert.deepEqual(Uint8Array.from(machine.nes.ppu.vramMem.slice(0, 8192)), chr);
    for (let slot = 8; slot < 64; slot++) {
      assert.ok(machine.nes.ppu.spriteMem[slot * 4] >= 239, "lasers use no sprites");
    }
    assert.deepEqual([...machine.nes.ppu.vramMem.slice(0x3f01, 0x3f04)], [0x16, 0x21, 0x30]);
    assert.equal(machine.nes.ppu.vramMem[0x3f05], 0x2a);
    const white = normal[15 * 32 + 15];
    for (const [image, length] of [[near, 3], [full, 7]]) {
      const expected = new Set();
      for (let step = 0; step < length; step++) {
        for (const [x, y] of [[7 + step, 7 + step], [24 - step, 7 + step],
          [7 + step, 24 - step], [24 - step, 24 - step]]) expected.add(y * 32 + x);
      }
      for (let i = 0; i < image.length; i++) {
        assert.equal(image[i], expected.has(i) ? white : normal[i], `laser pixel ${i}`);
      }
    }
    animations.push([near, full]);
  }
  assert.deepEqual(animations[0], animations[1], "miss and hit use identical graphics");
});

test("miss cooldown lasts 60 frames and ignores presses, including a held press at expiry", () => {
  const machine = createMachine();
  machine.advance(30);
  machine.clear();
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  assert.equal(machine.nes.cpu.mem[health], 100, "a miss causes no direct damage");
  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.advance();
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance(56, true);
  machine.clear();
  machine.inject(7, 2, 0, 0, 1, 6);
  machine.advance(3);
  assert.equal(machine.state(7), 2, "holding through expiry never fires");
  assert.equal(machine.position(7), 3);
  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.advance();
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  assert.equal(machine.state(7), 0, "a fresh press after expiry works");

  const boundary = createMachine();
  boundary.advance(30);
  boundary.clear();
  boundary.nes.buttonDown(1, Controller.BUTTON_A);
  boundary.advance();
  boundary.nes.buttonUp(1, Controller.BUTTON_A);
  boundary.advance(59, true);
  boundary.clear();
  boundary.inject(7, 2, 0, 0, 1, 6);
  boundary.nes.buttonDown(1, Controller.BUTTON_A);
  boundary.advance();
  assert.equal(boundary.state(7), 0, "frame 60 after the miss is available");

  const early = createMachine();
  early.advance(30);
  early.clear();
  early.nes.buttonDown(1, Controller.BUTTON_A);
  early.advance();
  early.nes.buttonUp(1, Controller.BUTTON_A);
  early.advance(58, true);
  early.clear();
  early.inject(7, 2, 0, 0, 1, 6);
  early.nes.buttonDown(1, Controller.BUTTON_A);
  early.advance();
  assert.equal(early.state(7), 2, "frame 59 remains locked");
  early.advance();
  assert.deepEqual(early.tiles(), [50, 51, 52, 53], "an ignored press produces no blast");
});

test("cooldown ignores shots while rotation, movement, and collisions continue", () => {
  const machine = createMachine();
  machine.advance(30);
  machine.clear();
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  machine.nes.buttonUp(1, Controller.BUTTON_A);
  machine.inject(0, 1, 0, 0, 1, 80);
  machine.advance();
  assert.equal(machine.position(0), 79);
  machine.inject(7, 2, 0, 0, 1, 6);
  machine.inject(6, 3, 1, 1, 4, 12);
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance();
  assert.equal(machine.state(7), 2, "ignored press cannot intercept");
  assert.equal(machine.position(7), 5);
  assert.equal(machine.position(0), 78);
  assert.equal(machine.nes.cpu.mem[orientation], 1);
  assert.equal(machine.nes.cpu.mem[health], 99, "inner collision still damages");
  assert.deepEqual(machine.tiles(), [90, 91, 92, 93], "ignored press does not restart the blast");
  machine.inject(6, 1, 1 - machine.nes.cpu.mem[hullColors + 8 + 1], 1, 1, 17);
  machine.advance();
  assert.equal(machine.state(6), 0);
  assert.equal(machine.nes.cpu.mem[health], 98, "outer collision still damages");
});

test("rotation during a laser restores the current hull without altering the crosshair", () => {
  const machine = createMachine();
  const baseline = createMachine();
  for (const current of [machine, baseline]) {
    current.advance(30);
    current.clear();
    current.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  }
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.advance();
  baseline.advance();
  const beamPixels = new Set();
  for (let step = 0; step < 7; step++) {
    for (const [x, y] of [[7 + step, 7 + step], [24 - step, 7 + step],
      [7 + step, 24 - step], [24 - step, 24 - step]]) beamPixels.add(y * 32 + x);
  }
  for (const current of [machine, baseline]) {
    current.nes.buttonUp(1, Controller.BUTTON_RIGHT);
  }
  for (let frame = 0; frame < 8; frame++) {
    if (frame === 1) {
      machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
      baseline.nes.buttonDown(1, Controller.BUTTON_RIGHT);
    } else if (frame === 2) {
      machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
      baseline.nes.buttonUp(1, Controller.BUTTON_RIGHT);
    }
    machine.advance();
    baseline.advance();
    const actual = machine.image();
    const expected = baseline.image();
    for (let i = 0; i < actual.length; i++) {
      if (!beamPixels.has(i)) assert.equal(actual[i], expected[i], "no partial hull update");
    }
  }
  assert.equal(machine.nes.cpu.mem[orientation], 2);
  assert.deepEqual(machine.image(), baseline.image());
  assert.deepEqual(machine.tiles(), [50, 51, 52, 53]);
});

test("interception and damaging collision coexist with independent flashes and safe vblank", () => {
  const machine = createMachine();
  machine.advance(30);
  machine.clear();
  machine.nes.cpu.mem[health] = 1;
  machine.inject(7, 2, 0, 0, 1, 6);
  machine.inject(6, 3, 1, 1, 4, 12);
  for (let slot = 0; slot < 6; slot++) {
    machine.inject(slot, slot % 2 ? 3 : 2, slot % 2, slot, 1 + slot % 4, slot);
  }
  machine.nes.buttonDown(1, Controller.BUTTON_A);
  machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
  const collisionFrame = machine.frame() + 1;
  machine.advance();
  assert.equal(machine.state(7), 0, "interception resolves before movement");
  assert.equal(machine.state(6), 0, "unintercepted projectile reaches the inner hull");
  for (let slot = 0; slot < 6; slot++) {
    assert.equal(machine.state(slot), 0, "every eligible projectile is intercepted");
  }
  assert.equal(machine.nes.cpu.mem[health], 0);
  assert.equal(machine.nes.cpu.mem[orientation], 1);

  for (let i = 1; i <= 6; i++) {
    machine.advance();
    const expected = i === 1 ? [86, 87, 88, 89] :
      i <= 3 ? [90, 91, 92, 93] : [50, 51, 52, 53];
    assert.deepEqual(machine.tiles(), expected);
    assert.equal(machine.nes.ppu.vramMem[0x3f01], 0x30, "hull flash remains independent");
    assert.equal(machine.nes.ppu.vramMem[0x3f05], 0x2a, "health palette remains green");
  }
  machine.advance();
  assert.equal(machine.nes.ppu.vramMem[0x3f01], 0x16);
  assert.equal(machine.nes.cpu.mem[health], 0);

  const updateFrame = collisionFrame + 1;
  const updates = machine.writes.filter(write => write.frame === updateFrame);
  const barWrites = updates.filter(write => write.address >= 0x2043 && write.address <= 0x205c);
  const hullWrites = updates.filter(write =>
    write.address >= 0x21ae && write.address <= 0x2211 && !crosshair.includes(write.address));
  const crosshairWrites = updates.filter(write => crosshair.includes(write.address));
  const paletteWrites = updates.filter(write => write.address === 0x3f01 || write.address === 0x3f02);
  const dma = machine.dmas.find(event => event.frame === updateFrame);
  const ticks = event => (event.line - 241) * 341 + event.dot;
  assert.equal(barWrites.length, 26);
  assert.equal(hullWrites.length, 12);
  assert.equal(crosshairWrites.length, 4);
  assert.equal(paletteWrites.length, 2);
  assert.equal(dma.page, 2);
  assert.ok(ticks(dma) + 514 * 3 < ticks(paletteWrites[0]));
  assert.ok(ticks(paletteWrites.at(-1)) + 250 < 20 * 341,
    "all updates, DMA, palette writes, and cleanup finish in vblank");
});
