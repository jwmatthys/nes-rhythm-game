import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/sync/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/sync/nes.lbl", "utf8");
const chart = JSON.parse(fs.readFileSync("data/music/sync-chart.json"));
const records = [...fs.readFileSync("build/sync/events.s", "utf8").matchAll(
  /event (\d+), tick (\d+), spawn (\d+), arrival (\d+)/g,
)].map(m => ({ id: +m[1], tick: +m[2], spawn: +m[3], arrival: +m[4] }));
const address = name => {
  const match = labels.match(new RegExp(`^al ([0-9a-f]+) \\._?${name}$`, "im"));
  assert.ok(match, name);
  return Number.parseInt(match[1], 16);
};
const a = Object.fromEntries([
  "musical_frame", "musical_clock_fault", "musical_beat_boundary", "event_scheduler_fault",
  "audio_player_fault", "audio_remaining", "event_remaining", "event_song_data",
  "projectiles", "projectile_events", "health_points", "ship_orientation", "waitvsync", "nmi",
].map(name => [name, address(name)]));
const read32 = (mem, addr) => (mem[addr] + mem[addr + 1] * 256 +
  mem[addr + 2] * 65536 + mem[addr + 3] * 16777216) >>> 0;

function machine() {
  let pixels;
  const apu = [], palette = [], hullPalette = [], samples = [];
  const nes = new NES({
    sampleRate: 48000,
    onFrame: output => { pixels = Uint32Array.from(output); },
    onAudioSample: left => samples.push(left),
  });
  nes.loadROM(rom);
  nes.ppu.clipToTvSize = false;
  const mem = nes.cpu.mem;
  const audioWrite = nes.papu.writeReg.bind(nes.papu);
  nes.papu.writeReg = (addr, value) => {
    apu.push({ frame: read32(mem, a.musical_frame), addr, value });
    audioWrite(addr, value);
  };
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    if ((nes.ppu.vramAddress & 0x3fff) === 0x3f0e) {
      palette.push({ frame: read32(mem, a.musical_frame), value,
        line: nes.ppu.line, dot: nes.ppu.dot });
    }
    if ((nes.ppu.vramAddress & 0x3fff) === 0x3f01) {
      hullPalette.push({ frame: read32(mem, a.musical_frame), value });
    }
    vramWrite(value);
  };
  return { nes, mem, apu, palette, hullPalette, samples, pixels: () => pixels };
}

test("synchronization chart preserves validated full-lifetime capacity", () => {
  assert.equal(records.length, 8);
  const shuffled = JSON.parse(execFileSync("python3", ["-c",
    "import json, random; a = list(range(8)); random.Random(0x6502).shuffle(a); print(json.dumps(a))",
  ], { encoding: "utf8" }));
  assert.deepEqual(chart.events.map(e => e.direction), shuffled);
  assert.deepEqual(chart.events.map(e => e.color), [1, 0, 1, 0, 1, 0, 1, 0]);
  assert.ok(chart.events.every((e, i) => e.speed === 1 && e.tick === (i + 1) * 96));
  assert.deepEqual(records.map(e => e.spawn), [0, 30, 51, 90, 120, 141, 171, 201]);
  assert.deepEqual(records.map(e => e.arrival), [125, 155, 185, 215, 245, 275, 305, 335]);
  for (const event of records) {
    const direction = chart.events[event.id].direction;
    assert.equal(event.arrival - event.spawn, (direction + 1) & 2 ? 125 : 134);
  }
});

test("real gameplay admits and resolves eight arrivals on beats with four-channel audio", () => {
  const m = machine(), { nes, mem } = m;
  const previous = new Map(), spawned = [], crossed = [], healthChanges = [], counts = [];
  let lastFrame, previousHealth = 100;
  const cpuWork = [], ppuWrites = [], dmas = [], orientations = [];
  let nmiStart;
  const cpu = nes.cpu, ppu = nes.ppu;
  const emulate = cpu.emulate.bind(cpu);
  cpu.emulate = () => {
    while (!ppu.frameEnded) {
      if (cpu.REG_PC === a.nmi) nmiStart = cpu.cycles - 7;
      if (cpu.REG_PC === a.waitvsync && nmiStart !== undefined &&
          read32(mem, a.musical_frame) > 0) {
        cpuWork.push({ frame: read32(mem, a.musical_frame) - 1, cycles: cpu.cycles - nmiStart });
        nmiStart = undefined;
      }
      emulate(false);
    }
  };
  const regWrite = nes.mmap.regWrite.bind(nes.mmap);
  nes.mmap.regWrite = (addr, value) => {
    if (read32(mem, a.musical_frame) > 0 &&
        [0x2000, 0x2003, 0x2005, 0x2006, 0x2007].includes(addr)) {
      ppuWrites.push({ frame: read32(mem, a.musical_frame), line: ppu.line, dot: ppu.dot });
    }
    regWrite(addr, value);
  };
  const runDma = cpu._runDma.bind(cpu);
  cpu._runDma = addr => {
    const start = { line: ppu.line, dot: ppu.dot };
    runDma(addr);
    if (read32(mem, a.musical_frame) > 0) {
      dmas.push({ frame: read32(mem, a.musical_frame), start, end: { line: ppu.line, dot: ppu.dot } });
    }
  };
  for (let hardwareFrame = 0; hardwareFrame < 1500; hardwareFrame++) {
    const before = read32(mem, a.musical_frame);
    if (records.some(event => before === event.arrival + 1)) {
      nes.buttonDown(1, Controller.BUTTON_A);
    } else {
      nes.buttonUp(1, Controller.BUTTON_A);
    }
    for (const [button, pressed] of [
      [Controller.BUTTON_RIGHT, before === 40],
      [Controller.BUTTON_LEFT, before === 42],
    ]) {
      if (pressed) nes.buttonDown(1, button);
      else nes.buttonUp(1, button);
    }
    nes.frame();
    const frame = read32(mem, a.musical_frame);
    if (lastFrame !== undefined && frame !== 0) {
      assert.equal(frame, lastFrame + 1, `clock advances once at hardware frame ${hardwareFrame}`);
    }
    lastFrame = frame || undefined;
    assert.equal(mem[a.musical_clock_fault], 0);
    assert.equal(mem[a.event_scheduler_fault], 0);
    assert.equal(mem[a.audio_player_fault], 0);
    if (!frame) continue;
    const active = new Map();
    for (let slot = 0; slot < 8; slot++) {
      const base = a.projectiles + slot * 6;
      if (!mem[base]) continue;
      const pointer = mem[a.projectile_events + 2 * slot] +
        256 * mem[a.projectile_events + 2 * slot + 1];
      const record = (pointer - a.event_song_data) / 11;
      assert.ok(Number.isInteger(record) && record >= 0 && record < records.length);
      const id = records[record].id;
      active.set(id, { state: mem[base], position: mem[base + 4] });
      if (!previous.has(id)) spawned.push({ id, frame: frame - 1 });
      if (mem[base] === 3 && previous.get(id)?.state !== 3) {
        assert.equal(mem[base + 4], 0);
        crossed.push({ id, frame: frame - 1 });
      }
    }
    for (let slot = 8; slot < 64; slot++) {
      assert.ok(nes.ppu.spriteMem[slot * 4] >= 239, "the border uses no sprites");
    }
    for (const [id, state] of previous) {
      if (!active.has(id)) {
        assert.ok(state.state === 3 && state.position === 0,
          `event ${id} is not removed before its center crossing`);
      }
    }
    counts.push({ frame: frame - 1, active: active.size, health: mem[a.health_points] });
    if (frame >= 40 && frame <= 45) orientations.push([frame - 1, mem[a.ship_orientation]]);
    const health = mem[a.health_points];
    if (health !== previousHealth) healthChanges.push({ frame: frame - 1, health });
    previousHealth = health;
    previous.clear();
    for (const [id, state] of active) previous.set(id, state);
    if (frame > 1400) break;
  }
  assert.deepEqual(spawned, records.map(e => ({ id: e.id, frame: e.spawn })));
  assert.deepEqual(crossed, records.map(e => ({ id: e.id, frame: e.arrival })));
  assert.ok(counts.every(count => count.active <= 8));
  assert.ok(counts.some(count => count.active === 5));
  assert.ok(orientations.some(([, orientation]) => orientation === 1));
  assert.equal(mem[a.ship_orientation], 0);
  assert.equal(mem[a.health_points], 100);
  assert.deepEqual(healthChanges, []);
  assert.equal(mem[a.event_remaining], 0);
  assert.equal(mem[a.event_remaining + 1], 0);
  assert.equal(mem[a.audio_remaining], 0);
  const starts = m.palette.filter(w => w.value === 0x00).map(w => w.frame);
  const beat = n => 95 + Math.floor((2 * n * 96 * 24609375 + 655171 * 120) /
    (2 * 655171 * 120));
  assert.deepEqual(starts, Array.from({ length: starts.length }, (_, i) => beat(i)));
  assert.deepEqual(starts.slice(0, 9), [95, 125, 155, 185, 215, 245, 275, 305, 335]);
  assert.deepEqual(m.palette.filter(w => w.value === 0x0f && w.frame >= 95)
    .map(w => w.frame), starts.map(frame => frame + 3));
  assert.deepEqual(m.apu.filter(w => w.addr === 0x400f && w.frame >= 95)
    .map(w => w.frame), starts.slice(0, 9));
  for (const register of [0x4003, 0x4007, 0x400b, 0x400f]) {
    assert.ok(m.apu.some(write => write.addr === register && write.frame === 95),
      `channel trigger $${register.toString(16)} at beat zero`);
  }
  assert.ok(m.palette.every(w => w.line >= 241 && w.line <= 260));
  const inVblank = ({ line, dot }) =>
    line >= 241 && line <= 260 && (line !== 241 || dot >= 1);
  assert.ok(ppuWrites.every(inVblank));
  assert.ok(dmas.every(dma => inVblank(dma.start) && inVblank(dma.end)));
  assert.ok(cpuWork.length >= 1400);
  assert.ok(cpuWork.every(work => work.cycles < 29780));
  assert.deepEqual(cpuWork.map(work => work.frame), counts.map(count => count.frame));
  assert.ok(m.samples.some(sample => Math.abs(sample) > 0.001));
  if (process.env.FRAME_PROFILE) {
    const maxDot = Math.max(...ppuWrites.map(p => (p.line - 241) * 341 + p.dot),
      ...dmas.map(p => (p.end.line - 241) * 341 + p.end.dot));
    console.log("sync", JSON.stringify({ spawned, crossed, healthChanges,
      peakActive: Math.max(...counts.map(count => count.active)),
      maxCpuWork: Math.max(...cpuWork.map(work => work.cycles)), maxVblankDot: maxDot, starts }));
  }
  if (process.env.SYNC_TRACE) {
    console.log("sync-frame-trace", JSON.stringify({ counts, cpuWork, spawned, crossed,
      healthChanges, palette: m.palette, apu: m.apu, ppuWrites, dmas }));
  }
});

test("unassisted projectiles cross the center and cause normal inner-hull damage", () => {
  const m = machine(), { nes, mem } = m;
  const changes = [];
  const oamCrossings = [];
  let health = 100;
  for (let i = 0; i < 450; i++) {
    nes.frame();
    const frame = read32(mem, a.musical_frame);
    if (frame && mem[a.health_points] !== health) {
      health = mem[a.health_points];
      changes.push([frame - 1, health]);
    }
    for (const event of records) {
      if (frame - 1 !== event.arrival && frame - 1 !== event.arrival + 1) continue;
      const record = records.indexOf(event);
      const slot = Array.from({ length: 8 }, (_, index) => index).find(index =>
        mem[a.projectiles + 6 * index] !== 0 &&
        mem[a.projectile_events + 2 * index] + 256 * mem[a.projectile_events + 2 * index + 1] ===
          a.event_song_data + record * 11);
      assert.notEqual(slot, undefined);
      const y = nes.ppu.spriteMem[slot * 4], x = nes.ppu.spriteMem[slot * 4 + 3];
      oamCrossings.push({ id: event.id, frame: frame - 1, centered: x === 124 && y === 115 });
    }
    assert.equal(mem[a.musical_clock_fault], 0);
    assert.equal(mem[a.event_scheduler_fault], 0);
    if (frame > 360) break;
  }
  assert.deepEqual(changes, records.map((event, index) => [event.arrival + 13, 95 - index * 5]));
  assert.deepEqual(oamCrossings, records.flatMap(event => [
    { id: event.id, frame: event.arrival, centered: false },
    { id: event.id, frame: event.arrival + 1, centered: true },
  ]));
  assert.deepEqual(m.hullPalette.filter(write => write.value === 0x30).map(write => write.frame),
    records.map(event => event.arrival + 14));
  assert.deepEqual(m.hullPalette.filter(write => write.value === 0x16 && write.frame > 100)
    .map(write => write.frame), records.map(event => event.arrival + 20));
  assert.equal(health, 60);
});

test("metronome uses one-pixel outer edges and leaves existing palettes intact", () => {
  const m = machine(), { nes, mem } = m;
  let checked = false;
  const flash = [];
  let starsBefore;
  for (let i = 0; i < 180; i++) {
    nes.frame();
    const frame = read32(mem, a.musical_frame);
    if (frame >= 93 && frame <= 100) {
      const pixels = m.pixels();
      const borderGray = nes.ppu.palTable.getEntry(0x00);
      flash.push([frame - 1, pixels[100] === borderGray]);
      if (frame === 95 || frame === 97) {
        const stars = Array.from(pixels, (pixel, index) =>
          pixel === borderGray && index % 256 > 0 && index % 256 < 255 &&
          index >= 256 && index < 239 * 256 ? index : -1)
          .filter(index => index !== -1);
        if (frame === 95) starsBefore = stars;
        else assert.deepEqual(stars, starsBefore, "the border palette does not recolor stars");
      }
    }
    if (read32(mem, a.musical_frame) !== 97) continue;
    const pixels = m.pixels();
    const borderGray = nes.ppu.palTable.getEntry(0x00);
    const channel = borderGray & 0xff;
    assert.ok(channel > 0 && channel < (nes.ppu.palTable.getEntry(0x30) & 0xff));
    assert.equal((borderGray >>> 8) & 0xff, channel);
    assert.equal((borderGray >>> 16) & 0xff, channel);
    for (let x = 0; x < 256; x++) {
      assert.equal(pixels[x], borderGray, `top x=${x}`);
      assert.equal(pixels[239 * 256 + x], borderGray, `bottom x=${x}`);
    }
    for (let y = 0; y < 240; y++) {
      assert.equal(pixels[y * 256], borderGray, `left y=${y}`);
      assert.equal(pixels[y * 256 + 255], borderGray, `right y=${y}`);
    }
    assert.notEqual(pixels[1 * 256 + 100], borderGray);
    assert.notEqual(pixels[238 * 256 + 100], borderGray);
    assert.notEqual(pixels[100 * 256 + 1], borderGray);
    assert.notEqual(pixels[100 * 256 + 254], borderGray);
    assert.equal(nes.ppu.vramMem[0x3f01], 0x16);
    assert.equal(nes.ppu.vramMem[0x3f02], 0x21);
    assert.equal(nes.ppu.vramMem[0x3f05], 0x2a);
    assert.equal(nes.ppu.vramMem[0x3f09], 0x00);
    assert.equal(nes.ppu.vramMem[0x3f0d], 0x00);
    checked = true;
  }
  assert.ok(checked);
  assert.deepEqual(flash, [[92, false], [93, false], [94, false], [95, true],
    [96, true], [97, true], [98, false], [99, false]]);
});
