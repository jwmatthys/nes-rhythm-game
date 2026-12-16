import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NES } from "jsnes";

test("pulse 1 plays a repeating frame-timed melody and a silent pause", () => {
  let frame = 0;
  let previousSample = 0;
  const writes = [];
  const audio = [];
  const nes = new NES({
    sampleRate: 48000,
    onFrame: () => {},
    onAudioSample: (left, right) => {
      assert.ok(Number.isFinite(left) && Number.isFinite(right));
      const stats = audio[frame] ??= { sum: 0, count: 0, risingEdges: 0 };
      stats.sum += left * left;
      stats.count++;
      if (previousSample <= 0 && left > 0) stats.risingEdges++;
      previousSample = left;
    },
  });
  nes.loadROM(fs.readFileSync("build/nes-rhythm-game.nes"));
  const writeReg = nes.papu.writeReg.bind(nes.papu);
  nes.papu.writeReg = (address, value) => {
    writes.push({ frame, address, value });
    writeReg(address, value);
  };

  for (frame = 0; frame < 210; frame++) nes.frame();

  const writesTo = address => writes.filter(write => write.address === address);
  assert.deepEqual(writesTo(0x4015).slice(0, 2).map(write => write.value), [0, 1]);
  assert.ok(writesTo(0x4017).some(write => write.value === 0x40));
  assert.ok(writesTo(0x4001).some(write => write.value === 0x08));
  assert.ok(writesTo(0x4011).some(write => write.value === 0));

  const timerLow = writesTo(0x4002);
  const timerHigh = writesTo(0x4003);
  assert.deepEqual(timerLow.slice(0, 5).map(write => write.value), [0xab, 0x52, 0x1c, 0xd5, 0xab]);
  assert.deepEqual(timerHigh.slice(0, 5).map(write => write.value), [0x09, 0x09, 0x09, 0x08, 0x09]);
  assert.deepEqual(timerLow.slice(1, 5).map((write, i) => write.frame - timerLow[i].frame), [18, 18, 18, 36]);

  const controls = writesTo(0x4000);
  for (const [index, note] of timerLow.slice(0, 4).entries()) {
    const noteControls = controls.filter(write => write.frame >= note.frame && write.frame < note.frame + 18);
    assert.deepEqual(noteControls.slice(-4).map(write => [write.frame - note.frame, write.value]), [
      [0, 0xb3], [1, 0xb6], [16, 0xb3], [17, 0xb0],
    ]);
    const active = audio[note.frame + 5];
    assert.ok(active.count > 0 && Math.sqrt(active.sum / active.count) > 0.005);
    const steady = audio.slice(note.frame + 3, note.frame + 15);
    const edges = steady.reduce((sum, stats) => sum + stats.risingEdges, 0);
    const samples = steady.reduce((sum, stats) => sum + stats.count, 0);
    const frequency = edges * 48000 / samples;
    assert.ok(Math.abs(frequency - [261.6, 329.6, 392.0, 523.3][index]) < 6);
  }
  const pause = audio[timerLow[3].frame + 22];
  assert.ok(pause.count > 0 && Math.sqrt(pause.sum / pause.count) < 0.0001);
});
