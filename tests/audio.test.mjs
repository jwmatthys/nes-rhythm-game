import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const address = name => {
  const match = labels.match(new RegExp(`^al ([0-9a-f]+) \\._${name}$`, "im"));
  assert.ok(match, name);
  return parseInt(match[1], 16);
};
const a = Object.fromEntries([
  "musical_frame", "musical_clock_fault", "event_scheduler_fault", "event_song_data",
  "event_song_bpm", "event_song_preroll", "audio_song_data", "audio_song_count",
  "audio_player_fault", "audio_playing", "audio_sounding", "audio_remaining",
  "health_points",
].map(name => [name, address(name)]));
const read32 = (mem, addr) => (mem[addr] + mem[addr + 1] * 256 +
  mem[addr + 2] * 65536 + mem[addr + 3] * 16777216) >>> 0;
const write32 = (mem, addr, value) => {
  for (let i = 0; i < 4; i++) mem[addr + i] = (value >>> (i * 8)) & 255;
};

function machine(channel) {
  const writes = [], samples = [];
  let nes;
  nes = new NES({
    sampleRate: 48000,
    onFrame() {},
    onAudioSample(left) {
      assert.ok(Number.isFinite(left));
      const frame = read32(nes.cpu.mem, a.musical_frame);
      (samples[frame] ??= []).push(left);
    },
  });
  nes.loadROM(rom);
  if (channel !== undefined) {
    nes.papu.setPanning(Array.from({ length: 5 }, (_, i) => i === channel ? 255 : 0));
  }
  const writeReg = nes.papu.writeReg.bind(nes.papu);
  nes.papu.writeReg = (addr, value) => {
    writes.push({ frame: read32(nes.cpu.mem, a.musical_frame), addr, value });
    writeReg(addr, value);
  };
  return { nes, writes, samples };
}

function until(nes, frame) {
  for (let i = 0; read32(nes.cpu.mem, a.musical_frame) < frame; i++) {
    assert.ok(i < 1000, `clock reaches ${frame}`);
    nes.frame();
  }
}

function call(nes, name, value = 0) {
  const cpu = nes.cpu;
  cpu.irqRequested = false;
  cpu.REG_ACC = value;
  cpu.push(3);
  cpu.push(255);
  cpu.REG_PC = address(name);
  let steps = 0;
  while (cpu.REG_PC !== 0x0400 && steps++ < 250000) cpu.emulate();
  assert.ok(steps < 250000, `${name} returns`);
}

test("all four ROM voices dispatch on shared frames, with independent gates and retriggers", () => {
  const { nes, writes } = machine(), mem = nes.cpu.mem;
  until(nes, 350);
  assert.equal(mem[a.audio_song_count], 29);
  assert.equal(read32(mem, a.event_song_preroll), 134);
  assert.equal(read32(mem, a.event_song_data + 6), 134);
  const to = addr => writes.filter(w => w.addr === addr).map(w => [w.frame, w.value]);
  assert.deepEqual(to(0x4017), [[0, 0x40]]);
  assert.deepEqual(to(0x4011), [[0, 0]]);
  assert.deepEqual(to(0x4015), [[0, 0], [0, 11], [134, 15], [314, 11], [314, 0]]);
  assert.deepEqual(to(0x4002), [[134, 0xab], [164, 0x52], [194, 0x1c], [224, 0x1c], [284, 0xd5]]);
  assert.deepEqual(to(0x4003).map(([frame]) => frame), [134, 164, 194, 224, 284]);
  assert.deepEqual(to(0x4006), [[134, 0x3a], [194, 0xc4], [254, 0xab]]);
  assert.deepEqual(to(0x4007).map(([frame]) => frame), [134, 194, 254]);
  assert.deepEqual(to(0x400a), [[134, 0xab], [194, 0xab], [254, 0x3a]]);
  assert.deepEqual(to(0x400b).map(([frame]) => frame), [134, 194, 254]);
  assert.deepEqual(to(0x400e), [[134, 4], [164, 9], [194, 4], [224, 9], [232, 9], [254, 4], [284, 9]]);
  assert.deepEqual(to(0x400f).map(([frame]) => frame), [134, 164, 194, 224, 232, 254, 284]);
  assert.deepEqual(to(0x400c).filter(([frame]) => frame > 0 && frame !== 134 && frame !== 164 &&
    frame !== 194 && frame !== 224 && frame !== 232 && frame !== 254 && frame !== 284).map(([frame]) => frame),
  [142, 172, 202, 239, 262, 292]);
  assert.deepEqual(to(0x4000).filter(([frame]) => frame === 254 || frame === 314),
    [[254, 0x30], [314, 0x30]]);
  assert.deepEqual(to(0x4004).filter(([frame]) => frame === 239 || frame === 314),
    [[239, 0x30], [314, 0x30]]);
  assert.equal(mem[a.audio_player_fault], 0);
  assert.equal(mem[a.audio_playing], 0);
  assert.equal(mem[a.audio_sounding], 0);
  assert.equal(mem[a.musical_clock_fault], 0);
  assert.equal(mem[a.event_scheduler_fault], 0);
  assert.ok(!writes.some(w => w.addr >= 0x4010 && w.addr <= 0x4013 && w.addr !== 0x4011));
});

test("each independent channel produces samples and the sequence stops", () => {
  for (let channel = 0; channel < 4; channel++) {
    const { nes, samples } = machine(channel);
    until(nes, 350);
    const take = (first, last) => samples.slice(first, last).flatMap(values => values ?? []);
    const amplitude = values => Math.max(...values.map(Math.abs));
    assert.ok(amplitude(take(100, 120)) < 0.0001, `channel ${channel} pre-roll`);
    const active = channel === 3 ? take(135, 141) : take(140, 158);
    assert.ok(active.length > 1000);
    assert.ok(amplitude(active) > 0.001, `channel ${channel} generates samples`);
    if (channel < 3) {
      let crossings = 0;
      for (let i = 1; i < active.length; i++) {
        if (active[i - 1] <= 0 && active[i] > 0) crossings++;
      }
      const actual = crossings * 48000 / active.length;
      const expected = [261.63, 196.00, 130.81][channel];
      assert.ok(Math.abs(actual - expected) < 8, `channel ${channel}: ${actual} Hz`);
    } else {
      assert.ok(amplitude(take(165, 171)) > 0.001, "second percussion pitch generates samples");
    }
    assert.ok(amplitude(take(335, 345)) < 0.0001, `channel ${channel} settles after ending`);
  }
});

test("percussion ends without interrupting sustained voices", () => {
  const { nes } = machine();
  until(nes, 145);
  assert.equal(nes.cpu.mem[a.audio_sounding], 7);
  assert.ok(nes.papu.square1.lengthCounter > 0);
  assert.ok(nes.papu.square2.lengthCounter > 0);
  assert.ok(nes.papu.triangle.lengthCounter > 0);
  assert.ok(nes.papu.triangle.linearCounter > 0);
  assert.equal(nes.papu.noise.masterVolume, 0);
  until(nes, 320);
  assert.equal(nes.papu.triangle.lengthCounter, 0);
});

test("invalid ROM streams are rejected before playback", () => {
  for (const [offset, value] of [
    [4, 12], [5, 48], [6, 1], [7, 0], [7, 16],
    [8 + 4, 4], [16 + 7, 1], [24 + 5, 16],
  ]) {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    mem[a.audio_song_data + offset] = value;
    call(nes, "audio_player_init");
    assert.equal(mem[a.audio_player_fault], 1, `byte ${offset}=${value}`);
    assert.equal(mem[a.audio_playing], 0);
    assert.equal(mem[a.audio_sounding], 0);
  }
  for (const broken of ["order", "tail", "count", "bpm", "preroll"]) {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    if (broken === "order") write32(mem, a.audio_song_data + 8, 133);
    if (broken === "tail") mem[a.audio_song_data + 28 * 8 + 4] = 6;
    if (broken === "count") mem[a.audio_song_count] = 1;
    if (broken === "bpm") mem[a.event_song_bpm] = 90;
    if (broken === "preroll") write32(mem, a.event_song_preroll, 135);
    call(nes, "audio_player_init");
    assert.equal(mem[a.audio_player_fault], broken === "bpm" || broken === "preroll" ? 3 : 1, broken);
    assert.equal(mem[a.audio_playing], 0);
  }
});

test("game over and clock or scheduler faults mute all channels once", () => {
  for (const fault of ["game-over", "musical_clock_fault", "event_scheduler_fault"]) {
    const { nes, writes } = machine(), mem = nes.cpu.mem;
    until(nes, 140);
    assert.equal(mem[a.audio_sounding], 15);
    if (fault === "game-over") mem[a.health_points] = 0;
    else mem[a[fault]] = 1;
    const before = writes.length;
    for (let i = 0; i < 10; i++) nes.frame();
    assert.equal(mem[a.audio_playing], 0, fault);
    assert.equal(mem[a.audio_sounding], 0, fault);
    assert.deepEqual(writes.slice(before).filter(w => w.addr === 0x4015).map(w => w.value), [0]);
    assert.equal(writes.slice(before).filter(w => [0x4003, 0x4007, 0x400b, 0x400f].includes(w.addr)).length, 0);
  }
  const { nes, writes } = machine(), mem = nes.cpu.mem;
  until(nes, 134);
  mem[a.health_points] = 0;
  nes.frame();
  assert.equal(mem[a.audio_playing], 0);
  assert.equal(writes.filter(w => [0x4003, 0x4007, 0x400b, 0x400f].includes(w.addr)).length, 0,
    "a fatal frame suppresses all four pending attacks");
});
