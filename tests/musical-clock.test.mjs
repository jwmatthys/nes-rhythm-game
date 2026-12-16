import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const addressOf = name => {
  const match = labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"));
  assert.ok(match, `missing label ${name}`);
  return Number.parseInt(match[1], 16);
};
const addresses = Object.fromEntries([
  "musical_frame", "musical_beat", "musical_beat_boundary", "musical_bpm",
  "musical_clock_fault", "musical_conversion_status", "health_points", "projectiles",
].map(name => [name, addressOf(name)]));
const max = 0xffffffffn;
const step = bpm => 655171n * BigInt(bpm);
const rounded = (numerator, denominator) =>
  (numerator * 2n + denominator) / (denominator * 2n);

function machine() {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  for (let i = 0; i < 30; i++) nes.frame();
  return nes;
}

function read32(nes, name) {
  const a = addresses[name];
  return (nes.cpu.mem[a] + nes.cpu.mem[a + 1] * 256 +
    nes.cpu.mem[a + 2] * 65536 + nes.cpu.mem[a + 3] * 16777216) >>> 0;
}

function write32(nes, name, value) {
  const a = addresses[name];
  for (let i = 0; i < 4; i++) nes.cpu.mem[a + i] = (value >>> (i * 8)) & 255;
}

function call(nes, name, value = 0) {
  const cpu = nes.cpu;
  cpu.irqRequested = false;
  cpu.REG_ACC = value & 255;
  cpu.REG_X = (value >>> 8) & 255;
  cpu.mem[4] = (value >>> 16) & 255;
  cpu.mem[5] = (value >>> 24) & 255;
  cpu.push(0x03);
  cpu.push(0xff);
  cpu.REG_PC = addressOf(name);
  let steps = 0;
  while (cpu.REG_PC !== 0x0400 && steps++ < 200000) cpu.emulate();
  assert.ok(steps < 200000, `${name} returns`);
  return (cpu.REG_ACC + cpu.REG_X * 256 +
    cpu.mem[4] * 65536 + cpu.mem[5] * 16777216) >>> 0;
}

test("compiled clock projects quarter boundaries without cumulative drift", () => {
  const nes = machine();
  assert.equal(nes.cpu.mem[addresses.musical_bpm], 120);
  for (const bpm of [1, 60, 90, 120, 150, 255]) {
    call(nes, "musical_clock_init", bpm);
    assert.equal(read32(nes, "musical_frame"), 0);
    assert.equal(read32(nes, "musical_beat"), 0);
    assert.equal(nes.cpu.mem[addresses.musical_beat_boundary], 1);
    let beat = 0n;
    const duration = bpm === 120 || bpm === 150 ? 600000 : 6000;
    for (let frame = 1; frame <= duration; frame++) {
      call(nes, "musical_clock_advance");
      const boundary = BigInt(frame) === rounded((beat + 1n) * 2362500000n, step(bpm));
      if (boundary) beat++;
      assert.equal(read32(nes, "musical_frame"), frame);
      assert.equal(read32(nes, "musical_beat"), Number(beat), `beat at ${bpm} BPM, frame ${frame}`);
      assert.equal(nes.cpu.mem[addresses.musical_beat_boundary], Number(boundary));
    }
    call(nes, "musical_clock_reset");
    assert.equal(read32(nes, "musical_frame"), 0);
    assert.equal(read32(nes, "musical_beat"), 0);
    assert.equal(nes.cpu.mem[addresses.musical_beat_boundary], 1);
  }
});

test("compiled tick and frame conversions match exact rational rounding and report overflow", () => {
  const nes = machine();
  let random = 0x12345678;
  for (const bpm of [1, 60, 90, 120, 150, 255]) {
    call(nes, "musical_clock_init", bpm);
    for (const [name, numerator, denominator] of [
      ["musical_ticks_to_frames", 24609375n, step(bpm)],
      ["musical_frames_to_ticks", step(bpm), 24609375n],
    ]) {
      const inputs = [0, 1, 2, 24, 48, 96, 192, 1000, 2620684, 10000000, 0x7fffffff, 0xffffffff];
      for (let i = 0; i < 64; i++) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        inputs.push(random);
      }
      for (const input of inputs) {
        const expected = rounded(BigInt(input) * numerator, denominator);
        const actual = call(nes, name, input);
        assert.equal(actual, Number(expected > max ? max : expected), `${name}(${input}), ${bpm} BPM`);
        assert.equal(nes.cpu.mem[addresses.musical_conversion_status], expected > max ? 2 : 0);
      }
    }
  }
  call(nes, "musical_clock_init", 120);
  const tie = 2620684n * 24609375n;
  assert.equal((tie * 2n) % (step(120) * 2n), step(120));
  assert.equal(call(nes, "musical_ticks_to_frames", Number(2620684n)),
    Number((tie / step(120)) + 1n), "an exact half frame rounds later");
});

test("invalid tempo, counter exhaustion, and missed vblanks are explicit and resettable", () => {
  const nes = machine();
  call(nes, "musical_clock_init", 0);
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 1);
  assert.equal(call(nes, "musical_ticks_to_frames", 96), 0xffffffff);
  assert.equal(nes.cpu.mem[addresses.musical_conversion_status], 1);
  call(nes, "musical_clock_advance");
  call(nes, "musical_clock_init", 120);
  call(nes, "musical_clock_observe", 1);
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 0);
  call(nes, "musical_clock_observe", 2);
  call(nes, "musical_clock_advance");
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 2);
  assert.equal(read32(nes, "musical_frame"), 0);
  call(nes, "musical_clock_reset");
  write32(nes, "musical_frame", 0xffffffff);
  call(nes, "musical_clock_advance");
  assert.equal(read32(nes, "musical_frame"), 0xffffffff);
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 4);
});

test("main loop clocks active frames, catches NMI gaps, and freezes at game over", () => {
  const nes = machine();
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 0);
  const start = read32(nes, "musical_frame");
  for (let i = 0; i < 60; i++) nes.frame();
  assert.equal(read32(nes, "musical_frame"), start + 60);
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 0);
  nes.cpu.mem[0x6b] = (nes.cpu.mem[0x6b] + 1) & 255;
  for (let i = 0; i < 3; i++) nes.frame();
  assert.equal(nes.cpu.mem[addresses.musical_clock_fault] & 2, 2);
  const frozen = read32(nes, "musical_frame");
  for (let i = 0; i < 5; i++) nes.frame();
  assert.equal(read32(nes, "musical_frame"), frozen);

  const gameOver = machine();
  gameOver.cpu.mem[addresses.health_points] = 0;
  for (let i = 0; i < 3; i++) gameOver.frame();
  const last = read32(gameOver, "musical_frame");
  for (let i = 0; i < 20; i++) gameOver.frame();
  assert.equal(read32(gameOver, "musical_frame"), last);
  assert.equal(gameOver.cpu.mem[addresses.musical_clock_fault], 0);

  const fatal = machine();
  const before = read32(fatal, "musical_frame");
  fatal.cpu.mem[addresses.health_points] = 1;
  for (let slot = 0; slot < 8; slot++) fatal.cpu.mem[addresses.projectiles + slot * 6] = 0;
  fatal.cpu.mem.set([3, 0, 0, 4, 12, 7], addresses.projectiles + 7 * 6);
  for (let i = 0; i < 3; i++) fatal.frame();
  assert.equal(fatal.cpu.mem[addresses.health_points], 0);
  assert.equal(read32(fatal, "musical_frame"), before + 1, "fatal active frame advances once");
});

test("hardware counter rollover and a full projectile pool do not stop the clock", () => {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  nes.cpu.mem[0x6b] = 0xc0;
  nes.cpu.mem[0x6c] = 0xff;
  for (let frame = 0; frame < 30; frame++) nes.frame();
  const start = read32(nes, "musical_frame");
  for (let frame = 0; frame < 150; frame++) {
    for (let slot = 0; slot < 8; slot++) {
      nes.cpu.mem.set([1, slot & 1, slot, 1 + (slot & 3), 80, slot],
        addresses.projectiles + slot * 6);
    }
    if (frame & 1) nes.buttonDown(1, Controller.BUTTON_RIGHT);
    else nes.buttonUp(1, Controller.BUTTON_RIGHT);
    nes.frame();
    assert.equal(nes.cpu.mem[addresses.musical_clock_fault], 0);
  }
  assert.equal(read32(nes, "musical_frame"), start + 150);
  assert.ok(nes.cpu.mem[0x6c] < 0xff, "16-bit NMI counter rolled over");
});
