import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const address = name => {
  const match = labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"));
  assert.ok(match, name);
  return Number.parseInt(match[1], 16);
};
const a = Object.fromEntries([
  "musical_frame", "musical_clock_fault", "projectiles", "projectile_events",
  "health_points", "ship_orientation", "event_song_count", "event_song_data",
  "interception_tolerance",
].map(name => [name, address(name)]));
const read32 = (mem, addr) => (mem[addr] + mem[addr + 1] * 256 +
  mem[addr + 2] * 65536 + mem[addr + 3] * 16777216) >>> 0;
const write32 = (mem, addr, value) => {
  for (let i = 0; i < 4; i++) mem[addr + i] = (value >>> (i * 8)) & 255;
};
function call(nes, name, value = 0) {
  const cpu = nes.cpu;
  cpu.irqRequested = false;
  cpu.REG_ACC = value & 255;
  cpu.REG_X = (value >>> 8) & 255;
  cpu.mem[4] = (value >>> 16) & 255;
  cpu.mem[5] = (value >>> 24) & 255;
  cpu.push(3);
  cpu.push(255);
  cpu.REG_PC = address(name);
  let steps = 0;
  while (cpu.REG_PC !== 0x0400 && steps++ < 200000) cpu.emulate();
  assert.ok(steps < 200000, `${name} returns`);
  return cpu.REG_ACC;
}
function machine(frame = 140) {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  const mem = nes.cpu.mem;
  mem[a.event_song_count] = mem[a.event_song_count + 1] = 0;
  while (read32(mem, a.musical_frame) < frame) nes.frame();
  for (let slot = 0; slot < 8; slot++) mem[a.projectiles + slot * 6] = 0;
  mem[a.health_points] = 50;
  return nes;
}
function target(nes, slot, arrival, state = 2, position = 1) {
  const mem = nes.cpu.mem;
  const record = a.event_song_data + slot * 11;
  write32(mem, record + 6, arrival);
  mem[a.projectile_events + slot * 2] = record & 255;
  mem[a.projectile_events + slot * 2 + 1] = record >> 8;
  mem.set([state, slot & 1, slot, 1, position, slot], a.projectiles + slot * 6);
}
function press(nes, button) {
  nes.buttonDown(1, button);
  nes.frame();
}

test("quarter-beat rotation boundaries, pre-roll and repeated input edges", () => {
  for (const [frame, reward] of [[130, 0], [131, 1], [134, 1], [137, 1],
    [138, 0], [149, 0], [160, 0], [161, 1], [164, 1], [167, 1], [168, 0]]) {
    const nes = machine(frame);
    press(nes, Controller.BUTTON_RIGHT);
    assert.equal(nes.cpu.mem[a.health_points], 50 + reward, `frame ${frame}`);
    assert.equal(nes.cpu.mem[a.ship_orientation], 1);
  }
  const nes = machine(131), mem = nes.cpu.mem;
  press(nes, Controller.BUTTON_RIGHT);
  nes.frame();
  assert.equal(mem[a.health_points], 51, "holding does not repeat");
  nes.buttonUp(1, Controller.BUTTON_RIGHT);
  nes.frame();
  press(nes, Controller.BUTTON_RIGHT);
  assert.equal(mem[a.health_points], 52, "another edge in the window earns another reward");
  mem[a.health_points] = 100;
  nes.buttonUp(1, Controller.BUTTON_RIGHT);
  nes.frame();
  press(nes, Controller.BUTTON_RIGHT);
  assert.equal(mem[a.health_points], 100);
});

test("rotation judgments match independently rounded quarter beats across tempos", () => {
  const nes = machine();
  for (const bpm of [1, 60, 90, 120, 150, 255]) {
    call(nes, "musical_clock_init", bpm);
    call(nes, "musical_clock_set_origin", 11);
    const step = 655171n * BigInt(bpm);
    const anchors = Array.from({ length: 15 }, (_, beat) =>
      11 + Number((BigInt(beat) * 2362500000n * 2n + step) / (step * 2n)));
    let frame = 0;
    for (const anchor of anchors) {
      for (let wanted = Math.max(frame, anchor - 4); wanted <= anchor + 4; wanted++) {
        while (frame < wanted) {
          call(nes, "musical_clock_advance");
          frame++;
        }
        assert.equal(call(nes, "musical_rotation_perfect"), Number(Math.abs(frame - anchor) <= 3),
          `${bpm} BPM at frame ${frame}`);
      }
    }
  }
});

test("difficulty boundaries use scheduled arrivals and retain spatial eligibility", () => {
  for (const tolerance of [1, 2, 3]) {
    for (let offset = -tolerance - 1; offset <= tolerance + 1; offset++) {
      const nes = machine(), mem = nes.cpu.mem;
      mem[a.interception_tolerance] = tolerance;
      target(nes, 0, 140 + offset);
      press(nes, Controller.BUTTON_A);
      assert.equal(mem[a.health_points], 50 + (Math.abs(offset) <= tolerance ? 5 : 0),
        `tolerance ${tolerance}, offset ${offset}`);
      assert.equal(mem[a.projectiles], 0);
    }
  }
  const nes = machine(), mem = nes.cpu.mem;
  assert.equal(mem[a.interception_tolerance], 2);
  target(nes, 0, 143);
  press(nes, Controller.BUTTON_A);
  assert.equal(mem[a.health_points], 50, "invalid settings preserve Normal's tolerance");
  nes.buttonUp(1, Controller.BUTTON_A);
  nes.frame();
  target(nes, 0, read32(mem, a.musical_frame), 2, 7);
  press(nes, Controller.BUTTON_A);
  assert.equal(mem[a.health_points], 49, "time-perfect but spatially ineligible is a miss");
  assert.notEqual(mem[a.projectiles], 0);
  const isolated = machine();
  for (const tolerance of [1, 2, 3]) {
    assert.equal(call(isolated, "interception_set_tolerance", tolerance), 1);
    assert.equal(isolated.cpu.mem[a.interception_tolerance], tolerance);
  }
  for (const invalid of [0, 4, 255]) {
    assert.equal(call(isolated, "interception_set_tolerance", invalid), 0);
    assert.equal(isolated.cpu.mem[a.interception_tolerance], 3);
  }
});

test("mixed targets, simultaneous rotation, shot and collision use one atomic net transaction", () => {
  for (const initial of [1, 50, 100]) {
    const nes = machine(134), mem = nes.cpu.mem;
    mem[a.health_points] = initial;
    target(nes, 0, 124);
    target(nes, 1, 134);
    target(nes, 2, 144);
    mem.set([3, 0, 3, 4, 12, 3], a.projectiles + 3 * 6);
    nes.buttonDown(1, Controller.BUTTON_RIGHT);
    press(nes, Controller.BUTTON_A);
    assert.equal(mem[a.health_points], Math.min(100, initial + 1),
      "+1 rotation +5 perfect shot -5 collision, clamped only once");
    for (let slot = 0; slot < 4; slot++) assert.equal(mem[a.projectiles + slot * 6], 0);
    assert.equal(mem[a.ship_orientation], 1);
    assert.equal(mem[a.musical_clock_fault], 0);
  }
});

test("a perfect shot at one health never transiently causes game over", () => {
  const nes = machine(), mem = nes.cpu.mem;
  mem[a.health_points] = 1;
  target(nes, 0, read32(mem, a.musical_frame));
  const writes = [];
  const write = nes.mmap.write.bind(nes.mmap);
  nes.mmap.write = (addr, value) => {
    if (addr === a.health_points) writes.push(value);
    write(addr, value);
  };
  press(nes, Controller.BUTTON_A);
  assert.equal(mem[a.health_points], 6);
  assert.ok(!writes.includes(0));
  press(nes, Controller.BUTTON_RIGHT);
  assert.equal(mem[a.ship_orientation], 1, "gameplay continues after the perfect shot");
});

test("frame comparisons do not wrap near the 32-bit transport limit", () => {
  for (const [frame, arrival, expected] of [
    [0xfffffffe, 0xffffffff, 55], [0xfffffffe, 0, 50],
    [1, 0xffffffff, 50],
  ]) {
    const nes = machine(), mem = nes.cpu.mem;
    write32(mem, a.musical_frame, frame);
    target(nes, 0, arrival);
    press(nes, Controller.BUTTON_A);
    assert.equal(mem[a.health_points], expected, `${frame} vs ${arrival}`);
  }
});

test("compiled timestamp comparison handles carries and borrows at every byte boundary", () => {
  const nes = machine(), mem = nes.cpu.mem;
  const record = a.event_song_data;
  for (const tolerance of [1, 2, 3]) {
    mem[a.interception_tolerance] = tolerance;
    for (const frame of [0, 1, 0xfe, 0xff, 0x100, 0xfffe, 0xffff, 0x10000,
      0xfffffe, 0xffffff, 0x1000000, 0xfffffffd, 0xfffffffe, 0xffffffff]) {
      write32(mem, a.musical_frame, frame);
      for (const offset of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
        const targetFrame = frame + offset;
        if (targetFrame < 0 || targetFrame > 0xffffffff) continue;
        write32(mem, record + 6, targetFrame);
        assert.equal(call(nes, "target_is_perfect", record),
          Number(Math.abs(offset) <= tolerance), `${frame}, ${targetFrame}, ${tolerance}`);
      }
      for (const distant of [0, 0xffffffff]) {
        write32(mem, record + 6, distant);
        assert.equal(call(nes, "target_is_perfect", record),
          Number(Math.abs(frame - distant) <= tolerance));
      }
    }
  }
  assert.equal(call(nes, "target_is_perfect", 0), 0);
  mem[a.musical_clock_fault] = 2;
  assert.equal(call(nes, "target_is_perfect", record), 0);
});
