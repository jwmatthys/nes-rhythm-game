import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NES } from "jsnes";

test("boot ROM displays a stable background-tile pattern", () => {
  const rom = fs.readFileSync("build/nes-rhythm-game.nes");
  const chr = rom.subarray(16 + 32768);
  assert.deepEqual([...chr.subarray(0, 16)], Array(16).fill(0));
  assert.deepEqual([...chr.subarray(16, 32)], [...Array(8).fill(255), ...Array(8).fill(0)]);
  assert.deepEqual([...chr.subarray(32, 48)], Array(16).fill(255));

  let frame;
  const nes = new NES({
    emulateSound: false,
    onFrame: pixels => { frame = Uint32Array.from(pixels); },
  });
  nes.loadROM(rom);
  for (let i = 0; i < 120; i++) nes.frame();

  const pixel = (x, y) => frame[y * 256 + x];
  const background = pixel(80, 80);
  const border = pixel(44, 80);
  const center = pixel(128, 120);
  assert.notEqual(background, border);
  assert.notEqual(background, center);
  assert.notEqual(border, center);
  assert.equal(pixel(80, 52), border);
  assert.equal(pixel(128, 188), border);
  assert.equal(pixel(212, 80), border);
  assert.equal(pixel(80, 120), background);

  const previous = frame;
  for (let i = 0; i < 10; i++) nes.frame();
  assert.deepEqual(frame, previous);
});
