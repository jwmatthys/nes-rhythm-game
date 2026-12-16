import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const projectilesAddress = Number.parseInt(
  labels.match(/^al ([0-9a-f]+) \._projectiles$/im)[1], 16,
);
const healthAddress = Number.parseInt(
  labels.match(/^al ([0-9a-f]+) \._health_points$/im)[1], 16,
);
const schedulerFaultAddress = Number.parseInt(
  labels.match(/^al ([0-9a-f]+) \._event_scheduler_fault$/im)[1], 16,
);

function runDemo() {
  let frame = 0;
  let pixels;
  const dmas = [];
  const nes = new NES({
    emulateSound: false,
    onFrame: output => { pixels = Uint32Array.from(output); },
  });
  nes.loadROM(rom);
  const startOamDma = nes.cpu.startOamDma.bind(nes.cpu);
  nes.cpu.startOamDma = page => {
    dmas.push({ frame, page, line: nes.ppu.line, dot: nes.ppu.dot });
    startOamDma(page);
  };
  const states = [];
  const events = [];
  const visibleColors = new Set();
  let previous;
  let previousShadow;
  let maxActive = 0;
  let deactivations = 0;
  let checkedSpriteTail = false;

  for (frame = 0; frame < 1200; frame++) {
    const displayedOam = Uint8Array.from(nes.ppu.spriteMem);
    if (frame >= 10) nes.cpu.mem[healthAddress] = 100;
    if (frame % 2 === 0) {
      nes.buttonUp(1, Controller.BUTTON_LEFT);
      nes.buttonDown(1, Controller.BUTTON_RIGHT);
    } else {
      nes.buttonUp(1, Controller.BUTTON_RIGHT);
      nes.buttonDown(1, Controller.BUTTON_LEFT);
    }
    nes.frame();
    if (frame < 10) continue;

    assert.equal(nes.ppu.f_spriteSize, 0, "projectiles use 8x8 sprites");
    const shadow = Uint8Array.from(nes.cpu.mem.slice(0x0200, 0x0220));
    const current = Array.from({ length: 8 }, (_, slot) => {
      const base = projectilesAddress + slot * 6;
      const [state, color, direction, speed, position, sprite] =
        nes.cpu.mem.slice(base, base + 6);
      return { state, color, direction, speed, position, sprite };
    });
    states.push(current);
    maxActive = Math.max(maxActive, current.filter(p => p.state).length);

    if (previousShadow) {
      for (let byte = 0; byte < 32; byte++) {
        const expected = byte % 4 === 2 ? previousShadow[byte] & 0xe3 : previousShadow[byte];
        assert.equal(nes.ppu.spriteMem[byte], expected, "DMA copies the previous completed OAM buffer");
      }
    }
    for (let slot = 8; slot < 64; slot++) {
      assert.ok(nes.ppu.spriteMem[slot * 4] >= 239, "unused sprites remain hidden");
    }

    for (let slot = 0; slot < 8; slot++) {
      const p = current[slot];
      const old = previous?.[slot];
      const vertical = (p.direction + 1) & 2;
      const initial = vertical ? 125 : 134;
      if (old?.state === 1 && old.position > 16 + old.speed) {
        assert.equal(p.state, 1);
        assert.equal(p.position, old.position - old.speed, "one deterministic step per frame");
        assert.equal(p.direction, old.direction);
        assert.equal(p.speed, old.speed);
        assert.equal(p.color, old.color);
      } else if (old?.state === 2) {
        assert.equal(p.state, old.position <= old.speed ? 3 : 2);
        assert.equal(p.position, Math.abs(old.position - old.speed));
      } else if (old?.state === 3 && old.position + old.speed < 13) {
        assert.equal(p.state, 3);
        assert.equal(p.position, old.position + old.speed);
      } else if (old?.state && !p.state) {
        deactivations++;
      }
      if (!p.state) {
        assert.equal(shadow[slot * 4], 0xff, "inactive sprite is hidden");
        continue;
      }
      assert.ok(p.direction < 8 && p.color < 2 && p.speed >= 1 && p.speed <= 4);
      assert.equal(p.sprite, slot);
      const [y, tile, attributes, x] = shadow.slice(slot * 4, slot * 4 + 4);
      assert.equal(tile, 54);
      assert.equal(attributes, p.color);
      const direction = p.state === 3 ? (p.direction + 4) & 7 : p.direction;
      const angle = (22.5 + 45 * direction) * Math.PI / 180;
      assert.ok(Math.abs((x - 124) - p.position * Math.cos(angle)) < 0.52);
      assert.ok(Math.abs((115 - y) - p.position * Math.sin(angle)) < 0.52);
      assert.ok(Math.abs(Math.hypot(x - 124, 115 - y) - p.position) < 0.8);
      if (p.state === 1 && p.position === initial) {
        assert.ok(vertical ? (y <= 1 || y >= 229) : (x <= 1 || x >= 247));
        events.push({ frame, direction: p.direction, color: p.color, speed: p.speed });
      }
    }

    if (frame >= 35) {
      assert.equal(nes.ppu.vramMem[0x3f11], 0x16);
      assert.equal(nes.ppu.vramMem[0x3f15], 0x21);
      for (let slot = 0; slot < 8; slot++) {
        const [y, , color, x] = displayedOam.slice(slot * 4, slot * 4 + 4);
        if (x < 8 || x > 240 || y < 24 || y > 220) continue;
        const pixel = pixels[(y + 4) * 256 + x + 3];
        const red = pixel & 0xff;
        const blue = (pixel >>> 16) & 0xff;
        if (color === 0 ? red > blue : blue > red) visibleColors.add(color);
        if (pixels[(y + 10) * 256 + x + 3] === pixels[0]) checkedSpriteTail = true;
      }
    }
    previous = current;
    previousShadow = shadow;
  }
  return { states, events, dmas, maxActive, deactivations, visibleColors, checkedSpriteTail };
}

test("symmetric projectiles move deterministically using sprites and safe vblank DMA", () => {
  const result = runDemo();
  assert.ok(result.maxActive <= 8 && result.maxActive > 1);
  assert.ok(result.deactivations >= 15);
  assert.ok(result.checkedSpriteTail);
  assert.deepEqual([...result.visibleColors].sort(), [0, 1]);
  assert.deepEqual(new Set(result.events.map(event => event.direction)), new Set([0, 1, 2, 3, 4, 5, 6, 7]));
  assert.deepEqual(new Set(result.events.map(event => event.speed)), new Set([1, 2, 3, 4]));
  assert.equal(result.events.length, 16, "the chart does not repeat");
  const dmaFrames = result.dmas.filter(dma => dma.frame >= 10);
  assert.equal(dmaFrames.length, 1190, "one DMA per frame during rapid rotation");
  assert.ok(dmaFrames.every(dma =>
    dma.page === 2 && dma.line >= 241 && dma.line <= 260 &&
    (dma.line - 241) * 341 + dma.dot + 514 * 3 < 20 * 341),
  "DMA finishes during vblank");
  assert.deepEqual(runDemo().states, result.states, "the entire frame sequence repeats on reset");
});

test("a full projectile pool latches a fault instead of retrying a late event", () => {
  const nes = new NES({ emulateSound: false, onFrame: () => {} });
  nes.loadROM(rom);
  for (let frame = 0; frame < 50; frame++) nes.frame();
  for (let slot = 0; slot < 8; slot++) {
    const base = projectilesAddress + slot * 6;
    nes.cpu.mem.set([1, 0, slot, 1, 100, slot], base);
  }
  for (let frame = 1; frame <= 40; frame++) {
    nes.frame();
    for (let slot = 0; slot < 8; slot++) {
      const base = projectilesAddress + slot * 6;
      assert.equal(nes.cpu.mem[base], 1);
      assert.equal(nes.cpu.mem[base + 2], slot);
      assert.equal(nes.cpu.mem[base + 4], 100 - frame);
    }
  }
  assert.equal(nes.cpu.mem[schedulerFaultAddress], 1);
  for (let frame = 0; frame < 100; frame++) {
    nes.frame();
  }
  assert.equal(nes.cpu.mem[schedulerFaultAddress], 1, "the fault stays latched");
  assert.ok(Array.from({ length: 8 }, (_, slot) => nes.cpu.mem[projectilesAddress + slot * 6])
    .every(state => state === 0), "no deferred event is spawned after slots become available");
});

test("projectile CHR is one small circular, transparent-background tile", () => {
  const chrStart = 16 + 32768;
  const tile = rom.subarray(chrStart + 54 * 16, chrStart + 55 * 16);
  assert.deepEqual([...tile.slice(0, 8)], [0x00, 0x18, 0x3c, 0x7e, 0x7e, 0x3c, 0x18, 0x00]);
  assert.ok(tile.slice(8).every(byte => byte === 0));
});

test("compiled sprite preparation preserves every reflected trajectory position", () => {
  const nes = new NES({ emulateSound: false, onFrame() {} });
  nes.loadROM(rom);
  for (let frame = 0; frame < 30; frame++) nes.frame();
  const cpu = nes.cpu;
  const spriteFunction = Number.parseInt(
    labels.match(/^al ([0-9a-f]+) \._update_projectile_sprite$/im)[1], 16,
  );
  for (let state = 1; state <= 3; state++) {
    for (let direction = 0; direction < 8; direction++) {
      for (let position = 0; position <= 134; position++) {
        const slot = direction;
        const color = (state + position) & 1;
        cpu.mem.set([state, color, direction, 1, position, slot], projectilesAddress);
        cpu.irqRequested = false;
        cpu.REG_ACC = projectilesAddress & 255;
        cpu.REG_X = projectilesAddress >> 8;
        cpu.push(3);
        cpu.push(255);
        cpu.REG_PC = spriteFunction;
        let steps = 0;
        while (cpu.REG_PC !== 0x0400 && steps++ < 1000) cpu.emulate();
        assert.ok(steps < 1000);
        const actualDirection = state === 3 ? direction ^ 4 : direction;
        const major = Math.floor((position * 473 + 256) / 512);
        const minor = Math.floor((position * 196 + 256) / 512);
        const vertical = (actualDirection + 1) & 2;
        const x = vertical ? minor : major;
        const y = vertical ? major : minor;
        assert.deepEqual([...cpu.mem.slice(0x0200 + 4 * slot, 0x0204 + 4 * slot)], [
          (115 + (actualDirection < 4 ? -y : y)) & 255,
          54,
          color,
          (124 + (actualDirection >= 2 && actualDirection < 6 ? -x : x)) & 255,
        ], `state ${state}, direction ${direction}, position ${position}`);
      }
    }
  }
});
