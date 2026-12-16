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
  "musical_frame", "musical_clock_fault", "event_scheduler_fault", "event_song_bpm",
  "event_song_preroll", "event_song_data", "audio_song_data", "audio_song_count",
  "audio_player_fault", "audio_playing", "audio_sounding", "audio_remaining",
  "health_points", "projectiles",
].map(name => [name, address(name)]));
const read32 = (mem, addr) => (mem[addr] + mem[addr + 1] * 256 +
  mem[addr + 2] * 65536 + mem[addr + 3] * 16777216) >>> 0;
const write32 = (mem, addr, value) => {
  for (let i = 0; i < 4; i++) mem[addr + i] = (value >>> (i * 8)) & 255;
};

function machine() {
  const writes = [], samples = [];
  let nes;
  nes = new NES({
    sampleRate: 48000,
    onFrame() {},
    onAudioSample(left, right) {
      assert.ok(Number.isFinite(left) && Number.isFinite(right));
      const frame = read32(nes.cpu.mem, a.musical_frame);
      (samples[frame] ??= []).push(left);
    },
  });
  nes.loadROM(rom);
  const writeReg = nes.papu.writeReg.bind(nes.papu);
  nes.papu.writeReg = (addr, value) => {
    writes.push({ frame: read32(nes.cpu.mem, a.musical_frame), addr, value });
    writeReg(addr, value);
  };
  return { nes, writes, samples };
}

function until(nes, frame) {
  for (let i = 0; read32(nes.cpu.mem, a.musical_frame) < frame; i++) {
    assert.ok(i < 1000, `clock reaches frame ${frame}`);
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
  while (cpu.REG_PC !== 0x0400 && steps++ < 10000) cpu.emulate();
  assert.ok(steps < 10000, `${name} returns`);
}

const rounded = (numerator, denominator) =>
  (numerator * 2n + denominator) / (denominator * 2n);

test("ROM music events, register writes and projectile timestamps share the clock", () => {
  const { nes, writes } = machine(), mem = nes.cpu.mem;
  until(nes, 350);
  assert.equal(read32(mem, a.event_song_preroll), 134);
  assert.equal(read32(mem, a.event_song_data + 6), 134);
  assert.equal(mem[a.audio_song_count], 7);
  const ticks = [0, 96, 192, 288, 384, 480, 576];
  const frames = ticks.map(tick => 134 + Number(rounded(
    BigInt(tick) * 24609375n, 655171n * 120n)));
  const stream = ticks.map((_, i) => [...mem.slice(a.audio_song_data + 8 * i, a.audio_song_data + 8 * i + 8)]);
  assert.deepEqual(stream.map(record => read32(record, 0)), frames);
  assert.deepEqual(stream.map(record => record.slice(4)), [
    [1, 0, 0, 8], [2, 1, 0, 8], [2, 2, 0, 8], [2, 2, 0, 8],
    [0, 0, 0, 0], [1, 3, 0, 8], [0, 0, 0, 0],
  ]);
  const to = addr => writes.filter(write => write.addr === addr);
  assert.deepEqual(to(0x4015).map(write => write.value), [0, 1, 0]);
  assert.deepEqual(to(0x4017).map(write => write.value), [0x40]);
  assert.deepEqual(to(0x4011).map(write => write.value), [0]);
  assert.deepEqual(to(0x4001).map(write => write.value), [0x08]);
  const ons = [frames[0], frames[1], frames[2], frames[3], frames[5]];
  assert.deepEqual(to(0x4002).map(write => [write.frame, write.value]),
    ons.map((frame, i) => [frame, [0xab, 0x52, 0x1c, 0x1c, 0xd5][i]]));
  assert.deepEqual(to(0x4003).map(write => [write.frame, write.value]),
    ons.map((frame, i) => [frame, [0x09, 0x09, 0x09, 0x09, 0x08][i]]));
  assert.deepEqual(to(0x4000).map(write => [write.frame, write.value]), [
    [0, 0xb0], ...ons.map(frame => [frame, 0xb8]).slice(0, 4),
    [frames[4], 0xb0], [frames[5], 0xb8], [frames[6], 0xb0],
  ]);
  assert.ok(writes.every(write => write.addr < 0x4004 || write.addr > 0x4010));
  assert.equal(mem[a.audio_player_fault], 0);
  assert.equal(mem[a.audio_playing], 0);
  assert.equal(mem[a.musical_clock_fault], 0);
  assert.equal(mem[a.event_scheduler_fault], 0);
});

test("pulse periods generate distinct expected pitches and silence during rests", () => {
  const { nes, samples } = machine();
  until(nes, 350);
  const take = (first, last) => samples.slice(first, last).flatMap(values => values ?? []);
  const peak = values => Math.max(...values.map(Math.abs));
  const frequency = values => {
    let crossings = 0;
    for (let i = 1; i < values.length; i++) {
      if (values[i - 1] <= 0 && values[i] > 0) crossings++;
    }
    return crossings * 48000 / values.length;
  };
  assert.ok(peak(take(100, 120)) < 0.0001, "pre-roll is silent");
  const windows = [[140, 158], [170, 188], [200, 218], [290, 308]];
  const expected = [261.6256, 329.6276, 391.9954, 523.2511];
  for (let i = 0; i < windows.length; i++) {
    const values = take(...windows[i]);
    assert.ok(values.length > 10000);
    assert.ok(peak(values) > 0.01, `note ${i} produces samples`);
    const actual = frequency(values);
    assert.ok(Math.abs(actual - expected[i]) < 8, `note ${i}: ${actual} Hz`);
  }
  assert.ok(peak(take(265, 280)) < 0.0001, "the rest is silent after filter settling");
  assert.ok(peak(take(325, 340)) < 0.0001, "the stream remains silent after its final note");
});

test("invalid events, late events and mismatched charts fail closed", () => {
  for (const [offset, value] of [[4, 3], [4, 4], [5, 4], [6, 1], [7, 0], [7, 16]]) {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    mem[a.audio_song_data + offset] = value;
    write32(mem, a.musical_frame, 134);
    call(nes, "audio_player_step");
    assert.equal(mem[a.audio_player_fault], 1, `invalid byte ${offset}=${value}`);
    assert.equal(mem[a.audio_playing], 0);
    assert.equal(mem[a.audio_sounding], 0);
  }
  {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    write32(mem, a.audio_song_data + 8, 134);
    write32(mem, a.musical_frame, 134);
    call(nes, "audio_player_step");
    assert.equal(mem[a.audio_player_fault], 1, "same-frame events are rejected");
    assert.equal(mem[a.audio_playing], 0);
  }
  {
    const { nes, writes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    mem[a.audio_remaining] = 1;
    write32(mem, a.musical_frame, 134);
    call(nes, "audio_player_step");
    assert.equal(mem[a.audio_player_fault], 1, "a stream cannot end on a note-on");
    assert.equal(writes.filter(write => write.addr === 0x4003).length, 0);
  }
  {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    write32(mem, a.musical_frame, 135);
    call(nes, "audio_player_step");
    assert.equal(mem[a.audio_player_fault], 2);
    assert.equal(mem[a.audio_playing], 0);
  }
  {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    mem[a.event_song_bpm] = 90;
    call(nes, "audio_player_init");
    assert.equal(mem[a.audio_player_fault], 3);
    assert.equal(mem[a.audio_playing], 0);
  }
  {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    write32(mem, a.event_song_preroll, 135);
    call(nes, "audio_player_init");
    assert.equal(mem[a.audio_player_fault], 3);
    assert.equal(mem[a.audio_playing], 0);
  }
  {
    const { nes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    mem[a.audio_song_count] = 0;
    call(nes, "audio_player_init");
    assert.equal(mem[a.audio_player_fault], 1);
    assert.equal(mem[a.audio_playing], 0);
  }
});

test("the audio cursor compares all four timestamp bytes without wrapping", () => {
  for (const target of [0x100, 0x10000, 0x1000000, 0xffffffff]) {
    const { nes, writes } = machine(), mem = nes.cpu.mem;
    until(nes, 30);
    write32(mem, a.audio_song_data, target);
    write32(mem, a.musical_frame, target - 1);
    call(nes, "audio_player_step");
    assert.equal(mem[a.audio_player_fault], 0);
    assert.equal(mem[a.audio_playing], 1);
    assert.equal(writes.filter(write => write.addr === 0x4003).length, 0);
    if (target !== 0xffffffff) {
      write32(mem, a.musical_frame, target + 1);
      call(nes, "audio_player_step");
      assert.equal(mem[a.audio_player_fault], 2);
      assert.equal(mem[a.audio_playing], 0);
    }
  }
});

test("game over and clock or projectile faults stop audio once without late notes", () => {
  for (const fault of ["game-over", "musical_clock_fault", "event_scheduler_fault"]) {
    const { nes, writes } = machine(), mem = nes.cpu.mem;
    until(nes, 140);
    assert.equal(mem[a.audio_sounding], 1);
    if (fault === "game-over") mem[a.health_points] = 0;
    else mem[a[fault]] = 1;
    const before = writes.length;
    for (let i = 0; i < 10; i++) nes.frame();
    assert.equal(mem[a.audio_playing], 0, fault);
    assert.equal(mem[a.audio_sounding], 0, fault);
    assert.deepEqual(writes.slice(before).filter(write => write.addr === 0x4015).map(write => write.value), [0]);
    assert.equal(writes.slice(before).filter(write => write.addr === 0x4003).length, 0);
  }
  const { nes, writes } = machine(), mem = nes.cpu.mem;
  until(nes, 134);
  for (let i = 0; i < 8; i++) mem[a.projectiles + 6 * i] = 0;
  mem[a.health_points] = 1;
  nes.buttonDown(1, Controller.BUTTON_A);
  nes.frame();
  assert.equal(mem[a.health_points], 0);
  assert.equal(mem[a.audio_playing], 0);
  assert.equal(writes.filter(write => write.addr === 0x4003).length, 0,
    "a fatal frame suppresses its due note");
});
