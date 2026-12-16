import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const address = name => {
  const match = labels.match(new RegExp(`^al ([0-9a-f]+) \\._?${name}$`, "im"));
  assert.ok(match, name);
  return Number.parseInt(match[1], 16);
};
const a = Object.fromEntries([
  "musical_frame", "musical_clock_fault", "event_song_count", "event_song_data",
  "event_scheduler_fault", "projectiles", "health_points", "hull_colors", "waitvsync", "nmi",
].map(name => [name, address(name)]));
const read32 = (mem, addr) => (mem[addr] + mem[addr + 1] * 256 +
  mem[addr + 2] * 65536 + mem[addr + 3] * 16777216) >>> 0;
const write32 = (mem, addr, value) => {
  for (let i = 0; i < 4; i++) mem[addr + i] = (value >>> (i * 8)) & 255;
};
const vblank = ({ line, dot }) =>
  line >= 241 && line <= 260 && (line !== 241 || dot >= 1);

function measure({ active = 0, collisions = 0, shoot = false, rotate = false,
  spawn = false, initialHealth = 100, outerCrossings = false, collisionLast = false }) {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  const cpu = nes.cpu, ppu = nes.ppu, mem = cpu.mem;
  mem[a.event_song_count] = Number(spawn);
  mem[a.event_song_count + 1] = 0;
  write32(mem, a.event_song_data, 50);
  while (read32(mem, a.musical_frame) < 49) nes.frame();
  const waits = [], nmis = [], writes = [], registers = [], dmas = [];
  let pendingWait, pendingNmi;
  const emulate = cpu.emulate.bind(cpu);
  const vramWrite = ppu.vramWrite.bind(ppu);
  ppu.vramWrite = value => {
    writes.push({ cycle: cpu.cycles, line: ppu.line, dot: ppu.dot });
    vramWrite(value);
  };
  const regWrite = nes.mmap.regWrite.bind(nes.mmap);
  nes.mmap.regWrite = (addr, value) => {
    if ([0x2000, 0x2003, 0x2005, 0x2006, 0x2007].includes(addr)) {
      registers.push({ cycle: cpu.cycles, line: ppu.line, dot: ppu.dot });
    }
    regWrite(addr, value);
  };
  const runDma = cpu._runDma.bind(cpu);
  cpu._runDma = addr => {
    const start = { cycle: cpu.cycles, line: ppu.line, dot: ppu.dot };
    runDma(addr);
    dmas.push({ start, end: { cycle: cpu.cycles, line: ppu.line, dot: ppu.dot } });
  };
  cpu.emulate = () => {
    while (!ppu.frameEnded) {
      const pc = cpu.REG_PC, sp = cpu.REG_SP;
      if (pendingWait && pc === pendingWait.returnAddress && sp === pendingWait.returnSp) {
        waits.push({ start: pendingWait.start, end: cpu.cycles });
        pendingWait = undefined;
      }
      if (pc === a.waitvsync) {
        const lo = mem[0x100 | ((sp + 1) & 255)];
        const hi = mem[0x100 | ((sp + 2) & 255)];
        pendingWait = { start: cpu.cycles, returnAddress: (((hi << 8) | lo) + 1) & 0xffff,
          returnSp: (sp + 2) & 255 };
      }
      if (pc === a.nmi) pendingNmi = cpu.cycles - 7;
      const returningFromNmi = mem[pc] === 0x40 && pendingNmi !== undefined;
      emulate(false);
      if (returningFromNmi) {
        nmis.push({ start: pendingNmi, end: cpu.cycles });
        pendingNmi = undefined;
      }
    }
  };
  while (read32(mem, a.musical_frame) < 50) nes.frame();
  for (let slot = 0; slot < 8; slot++) {
    mem[a.projectiles + slot * 6] = 0;
    if (slot < active) {
      const color = mem[a.hull_colors + (rotate ? 8 : 0) + slot];
      const collides = collisionLast ? slot >= active - collisions : slot < collisions;
      mem.set(outerCrossings ? [1, color ^ Number(collides), slot, 4, 17, slot] :
        collides ? [3, 0, slot, 4, 12, slot] :
          [1, slot & 1, slot, 1, 90, slot], a.projectiles + slot * 6);
    }
  }
  mem[a.health_points] = initialHealth;
  if (shoot) nes.buttonDown(1, Controller.BUTTON_A);
  if (rotate) nes.buttonDown(1, Controller.BUTTON_RIGHT);
  for (let frame = 0; frame < 5; frame++) nes.frame();
  assert.equal(mem[a.musical_clock_fault], 0);
  assert.equal(mem[a.event_scheduler_fault], 0);
  assert.equal(read32(mem, a.musical_frame), 55);
  assert.ok(waits.length >= 5);
  assert.ok(writes.every(vblank), "all PPU data writes occur in vblank");
  assert.ok(registers.every(vblank), "PPU address, scroll and control writes occur in vblank");
  assert.ok(dmas.every(dma => vblank(dma.start) && vblank(dma.end)),
    "OAM DMA starts and finishes in vblank");
  const main = waits[1].start - waits[0].end;
  const firstNmi = nmis.find(nmi => nmi.start >= waits[0].start && nmi.end <= waits[0].end);
  const nextNmi = nmis.find(nmi => nmi.start >= waits[1].start && nmi.end <= waits[1].end);
  const nextDma = dmas.find(dma => dma.start.cycle >= waits[1].end);
  const nextWrites = writes.filter(write =>
    write.cycle >= waits[1].start && write.cycle < waits[1].end);
  assert.ok(firstNmi && nextNmi && nextDma);
  const finalRegisters = registers.filter(write =>
    write.cycle >= nextNmi.start && write.cycle < waits[2].start);
  const endDot = Math.max((nextDma.end.line - 241) * 341 + nextDma.end.dot,
    ...finalRegisters.map(write => (write.line - 241) * 341 + write.dot));
  return { main, busy: waits[1].start - firstNmi.start,
    firstNmi: firstNmi.end - firstNmi.start, nmi: nextNmi.end - nextNmi.start, writes: nextWrites.length,
    dma: nextDma.end.cycle - nextDma.start.cycle, endDot };
}

test("maximum combined gameplay retains CPU and vblank headroom", () => {
  const scenarios = [
    { name: "idle", active: 0 },
    { name: "one", active: 1 },
    { name: "four", active: 4 },
    { name: "eight", active: 8 },
    { name: "eight-rotation", active: 8, rotate: true },
    { name: "eight-laser", active: 8, shoot: true },
    { name: "rotation-laser", active: 0, shoot: true, rotate: true },
    { name: "original-no-spawn", active: 7, collisions: 1, collisionLast: true, shoot: true, rotate: true, initialHealth: 50 },
    { name: "original-spawn", active: 7, collisions: 1, collisionLast: true, shoot: true, rotate: true, spawn: true, initialHealth: 50 },
    ...Array.from({ length: 9 }, (_, collisions) => ({
      name: `eight-${collisions}-collisions`, active: 8, collisions,
      shoot: true, rotate: true, spawn: collisions > 0,
    })),
    ...Array.from({ length: 9 }, (_, collisions) => ({
      name: `eight-outer-${collisions}-rejected`, active: 8, collisions, outerCrossings: true,
      shoot: true, rotate: true, spawn: collisions > 0,
    })),
    ...Array.from({ length: 8 }, (_, count) => ({
      name: `eight-outer-${count + 1}-rejected-last`, active: 8, collisions: count + 1,
      outerCrossings: true, collisionLast: true, shoot: true, rotate: true, spawn: true,
    })),
  ];
  const results = [];
  for (const scenario of scenarios) {
    const result = measure(scenario);
    results.push(result);
    assert.ok(result.main < 26000, `${scenario.name}: ${result.main} main-loop cycles`);
    assert.ok(result.endDot < 20 * 341, `${scenario.name}: vblank ends at dot ${result.endDot}`);
    if (process.env.FRAME_PROFILE) console.log(scenario.name, JSON.stringify(result));
  }
  const maxNmi = Math.max(...results.map(result => result.nmi));
  const combined = Math.max(...results.map(result => result.busy - result.firstNmi + maxNmi));
  assert.ok(combined < 27000, `combined measured main-loop and worst NMI cost: ${combined} cycles`);
});
