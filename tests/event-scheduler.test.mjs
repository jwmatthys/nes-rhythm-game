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
  "musical_frame", "musical_beat", "musical_beat_boundary", "musical_clock_fault",
  "event_remaining", "event_scheduler_fault", "event_song_count", "event_song_data", "projectiles",
  "projectile_events",
  "health_points", "hull_colors", "ship_orientation",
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
}
function machine() {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  for (let i = 0; i < 30; i++) nes.frame();
  return nes;
}

test("pre-roll resets the shared clock and places beat zero at its origin", () => {
  const nes = machine(), mem = nes.cpu.mem;
  call(nes, "musical_clock_init", 120);
  call(nes, "musical_clock_set_origin", 134);
  assert.equal(mem[a.musical_beat_boundary], 0);
  for (let frame = 1; frame <= 200; frame++) {
    call(nes, "musical_clock_advance");
    const boundary = frame === 134 || frame === 164 || frame === 194;
    assert.equal(mem[a.musical_beat_boundary], Number(boundary), `frame ${frame}`);
    assert.equal(read32(mem, a.musical_beat), frame < 164 ? 0 : frame < 194 ? 1 : 2);
  }
  call(nes, "musical_clock_reset");
  assert.equal(read32(mem, a.musical_frame), 0);
  assert.equal(mem[a.musical_beat_boundary], 0);
  call(nes, "musical_clock_init", 0);
  assert.equal(mem[a.musical_clock_fault], 1);
  assert.equal(mem[a.musical_beat_boundary], 1);
  call(nes, "musical_clock_init", 120);
  assert.equal(mem[a.musical_beat_boundary], 1);
});

test("compiled movement reaches the center on the predicted frame in all directions and speeds", () => {
  for (let direction = 0; direction < 8; direction++) {
    for (let speed = 1; speed <= 4; speed++) {
      const nes = machine(), mem = nes.cpu.mem;
      mem[a.event_remaining] = 0;
      mem[a.event_remaining + 1] = 0;
      for (let slot = 0; slot < 8; slot++) mem[a.projectiles + slot * 6] = 0;
      const initial = (direction + 1) & 2 ? 125 : 134;
      const color = mem[a.hull_colors + direction];
      mem.set([1, color, direction, speed, initial, 0], a.projectiles);
      const duration = Math.ceil(initial / speed);
      for (let frame = 1; frame <= duration; frame++) {
        nes.frame();
        const [state, , , , position] = mem.slice(a.projectiles, a.projectiles + 5);
        assert.equal(state === 3, frame === duration,
          `direction ${direction}, speed ${speed}, step ${frame}`);
        assert.equal(position, Math.abs(initial - frame * speed));
      }
      assert.equal(mem[a.musical_clock_fault], 0);
    }
  }
});

test("ROM records spawn on their shared-clock frames and the finite sequence does not repeat", () => {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  const mem = nes.cpu.mem;
  const expected = [...fs.readFileSync("build/events.s", "utf8").matchAll(
    /event (\d+), tick (\d+), spawn (\d+), arrival (\d+)/g,
  )].map(match => ({ id: +match[1], spawn: +match[3], arrival: +match[4] }));
  const chart = JSON.parse(fs.readFileSync("data/music/test-sequence.json"));
  let cursor = 0;
  let previousRemaining;
  for (let frame = 0; frame < 800; frame++) {
    if (frame > 20) mem[a.health_points] = 100;
    nes.frame();
    const remaining = mem[a.event_remaining] + 256 * mem[a.event_remaining + 1];
    if (previousRemaining !== undefined && remaining < previousRemaining) {
      for (let i = 0; i < previousRemaining - remaining; i++) {
        const event = expected[cursor++];
        assert.equal(read32(mem, a.musical_frame), event.spawn + 1);
        const authored = chart.events[event.id];
        const initial = (authored.direction + 1) & 2 ? 125 : 134;
        const matching = Array.from({ length: 8 }, (_, slot) =>
          [...mem.slice(a.projectiles + slot * 6, a.projectiles + slot * 6 + 6)])
          .findIndex(p => p[0] === 1 && p[1] === authored.color &&
            p[2] === authored.direction && p[3] === authored.speed && p[4] === initial);
        assert.notEqual(matching, -1, `spawned event ${event.id}`);
        const pointer = mem[a.projectile_events + matching * 2] +
          256 * mem[a.projectile_events + matching * 2 + 1];
        assert.equal(pointer, a.event_song_data + (cursor - 1) * 11);
        assert.equal(read32(mem, pointer + 6), event.arrival);
        assert.equal(event.arrival - event.spawn, Math.ceil(initial / authored.speed));
      }
    }
    if (remaining > 0) previousRemaining = remaining;
    else if (previousRemaining !== undefined) previousRemaining = 0;
    assert.equal(mem[a.event_scheduler_fault], 0);
    assert.equal(mem[a.musical_clock_fault], 0);
  }
  assert.equal(cursor, expected.length);
  assert.equal(mem[a.event_remaining], 0);
  assert.ok(read32(mem, a.musical_frame) > expected.at(-1).arrival);
});

test("spawned slots retain their own ROM arrival records across directions, speeds and reuse", () => {
  for (let direction = 0; direction < 8; direction++) {
    for (let speed = 1; speed <= 4; speed++) {
      const nes = new NES({ emulateSound: false, onFrame() {} });
      nes.loadROM(rom);
      const mem = nes.cpu.mem, first = a.event_song_data, second = first + 11;
      mem[a.event_song_count] = 2;
      mem[a.event_song_count + 1] = 0;
      write32(mem, first, 0);
      write32(mem, first + 6, 0x12345678);
      mem[first + 10] = direction | ((speed - 1) << 4);
      write32(mem, second, 2);
      write32(mem, second + 6, 0xfedcba98);
      mem[second + 10] = direction | ((speed - 1) << 4);
      while (read32(mem, a.musical_frame) < 1) nes.frame();
      assert.equal(mem[a.projectiles + 2], direction);
      assert.equal(mem[a.projectiles + 3], speed);
      let pointer = mem[a.projectile_events] + 256 * mem[a.projectile_events + 1];
      assert.equal(pointer, first);
      assert.equal(read32(mem, pointer + 6), 0x12345678);
      mem[a.projectiles] = 0;
      while (read32(mem, a.musical_frame) < 3) nes.frame();
      pointer = mem[a.projectile_events] + 256 * mem[a.projectile_events + 1];
      assert.equal(pointer, second, `reused slot ${direction}/${speed}`);
      assert.equal(read32(mem, pointer + 6), 0xfedcba98);
    }
  }
});

test("late events and clock faults stop dispatch without retry", () => {
  const nes = machine(), mem = nes.cpu.mem;
  call(nes, "event_scheduler_init");
  write32(mem, a.musical_frame, 1);
  call(nes, "event_scheduler_step");
  assert.equal(mem[a.event_scheduler_fault], 2);
  const remaining = mem[a.event_remaining];
  write32(mem, a.musical_frame, 0);
  call(nes, "event_scheduler_step");
  assert.equal(mem[a.event_remaining], remaining);
  call(nes, "event_scheduler_init");
  mem[a.musical_clock_fault] = 2;
  call(nes, "event_scheduler_step");
  assert.equal(mem[a.event_scheduler_fault], 0);
  assert.equal(mem[a.event_remaining], remaining);
});

test("the finite chart and shared clock remain synchronized through repeated high-load intervals", () => {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  const mem = nes.cpu.mem;
  const spawns = [...fs.readFileSync("build/events.s", "utf8").matchAll(
    /event (\d+), tick (\d+), spawn (\d+), arrival (\d+)/g,
  )].map(match => ({ id: +match[1], spawn: +match[3], arrival: +match[4] }));
  const chart = JSON.parse(fs.readFileSync("data/music/test-sequence.json"));
  const tracked = new Map();
  let cursor = 0;
  let arrivals = 0;
  let previousRemaining;
  let heavyFrames = 0;
  for (let frame = 0; frame < 1800; frame++) {
    const now = read32(mem, a.musical_frame);
    const temporary = [];
    const nearArrival = spawns.some(event => Math.abs(event.arrival - now) <= 8);
    const heavy = frame > 20 && frame % 30 === 0 && !nearArrival &&
      (cursor === spawns.length || spawns[cursor].spawn > now + 2);
    if (frame > 20) mem[a.health_points] = 100;
    for (const [slot] of tracked) {
      const base = a.projectiles + slot * 6;
      if (mem[base] === 1 && mem[base + 4] <= 16 + mem[base + 3]) {
        const orientation = (mem[a.ship_orientation] + Number(heavy)) & 3;
        mem[base + 1] = mem[a.hull_colors + orientation * 8 + mem[base + 2]];
      }
    }
    if (heavy) {
      for (let slot = 0; slot < 8; slot++) {
        const base = a.projectiles + slot * 6;
        if (mem[base] === 0) {
          mem.set([1, slot & 1, slot, 1 + (slot & 3), 90, slot], base);
          temporary.push(slot);
        }
      }
      if (temporary.length) {
        const slot = temporary.at(-1);
        mem.set([3, 0, slot, 4, 12, slot], a.projectiles + slot * 6);
      }
      nes.buttonDown(1, Controller.BUTTON_A);
      nes.buttonDown(1, Controller.BUTTON_RIGHT);
      heavyFrames++;
    } else {
      nes.buttonUp(1, Controller.BUTTON_A);
      nes.buttonUp(1, Controller.BUTTON_RIGHT);
    }
    nes.frame();
    for (const slot of temporary) mem[a.projectiles + slot * 6] = 0;
    for (const [slot, event] of tracked) {
      const state = mem[a.projectiles + slot * 6];
      if (state === 3 && !event.crossed) {
        assert.equal(read32(mem, a.musical_frame), event.arrival + 1);
        event.crossed = true;
        arrivals++;
      }
      if (state === 0) {
        assert.ok(event.crossed, `event ${event.id} reached the center`);
        tracked.delete(slot);
      }
    }
    const remaining = mem[a.event_remaining] + 256 * mem[a.event_remaining + 1];
    if (previousRemaining !== undefined && remaining < previousRemaining) {
      for (let i = 0; i < previousRemaining - remaining; i++) {
        const event = spawns[cursor++];
        assert.equal(read32(mem, a.musical_frame), event.spawn + 1);
        const authored = chart.events[event.id];
        const initial = (authored.direction + 1) & 2 ? 125 : 134;
        const slot = Array.from({ length: 8 }, (_, index) => index).find(index => {
          const base = a.projectiles + index * 6;
          return !tracked.has(index) && mem[base] === 1 &&
            mem[base + 1] === authored.color && mem[base + 2] === authored.direction &&
            mem[base + 3] === authored.speed && mem[base + 4] === initial;
        });
        assert.notEqual(slot, undefined, `event ${event.id} has a sprite slot`);
        tracked.set(slot, { ...event, crossed: false });
      }
    }
    if (remaining > 0) previousRemaining = remaining;
    else if (previousRemaining !== undefined) previousRemaining = 0;
    assert.equal(mem[a.event_scheduler_fault], 0);
    assert.equal(mem[a.musical_clock_fault], 0);
    if (frame > 20) assert.equal(read32(mem, a.musical_frame), now + 1);
  }
  assert.equal(cursor, spawns.length);
  assert.equal(arrivals, spawns.length);
  assert.ok(heavyFrames >= 40);
});

for (const [approaching, events] of [[3, 1], [6, 1], [6, 0]]) {
test(`${events} spawn and ${approaching + 1} moving projectiles stay synchronized`, () => {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  const mem = nes.cpu.mem;
  mem[a.event_song_count] = events;
  mem[a.event_song_count + 1] = 0;
  for (let i = 0; i < events; i++) {
    const record = a.event_song_data + i * 11;
    write32(mem, record, 50);
    mem[record + 10] = i;
  }
  while (read32(mem, a.musical_frame) < 50) nes.frame();
  for (let slot = 0; slot < approaching; slot++) {
    mem.set([1, slot & 1, slot, 1, 90, slot], a.projectiles + slot * 6);
  }
  mem.set([3, 0, 0, 4, 12, 6], a.projectiles + 36);
  mem[a.projectiles + 42] = 0;
  mem[a.health_points] = 50;
  const writes = [], dmas = [];
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    writes.push({ line: nes.ppu.line, dot: nes.ppu.dot });
    vramWrite(value);
  };
  const dma = nes.cpu.startOamDma.bind(nes.cpu);
  nes.cpu.startOamDma = page => {
    dmas.push({ page, line: nes.ppu.line, dot: nes.ppu.dot });
    dma(page);
  };
  nes.buttonDown(1, Controller.BUTTON_A);
  nes.buttonDown(1, Controller.BUTTON_RIGHT);
  for (let frame = 0; frame < 5; frame++) nes.frame();
  assert.equal(mem[a.event_remaining], 0);
  assert.equal(mem[a.event_scheduler_fault], 0);
  assert.equal(mem[a.musical_clock_fault], 0);
  assert.equal(read32(mem, a.musical_frame), 55, "five hardware frames process five gameplay frames");
  assert.equal(mem[a.health_points], 44);
  assert.ok(writes.length > 0 && writes.every(({ line }) => line >= 241 && line <= 260));
  assert.equal(dmas.length, 5);
  assert.ok(dmas.every(({ page, line, dot }) =>
    page === 2 && line >= 241 && (line - 241) * 341 + dot + 514 * 3 < 20 * 341));
});
}
