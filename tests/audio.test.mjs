import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

test("the frame-timed note sequence continues while audio output is disabled", () => {
  let frame = 0;
  const writes = [];
  const audio = [];
  let hullUpdates = 0;
  const nes = new NES({
    sampleRate: 48000,
    onFrame: () => {},
    onAudioSample: (left, right) => {
      assert.ok(Number.isFinite(left) && Number.isFinite(right));
      const stats = audio[frame] ??= { peak: 0, count: 0 };
      stats.peak = Math.max(stats.peak, Math.abs(left), Math.abs(right));
      stats.count++;
    },
  });
  nes.loadROM(fs.readFileSync("build/nes-rhythm-game.nes"));
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    if ((nes.ppu.vramAddress & 0x3fff) === 0x21ae) hullUpdates++;
    vramWrite(value);
  };
  const writeReg = nes.papu.writeReg.bind(nes.papu);
  nes.papu.writeReg = (address, value) => {
    writes.push({ frame, address, value });
    writeReg(address, value);
  };

  for (frame = 0; frame < 210; frame++) {
    const active = frame % 2 === 0 ? Controller.BUTTON_RIGHT : Controller.BUTTON_LEFT;
    const released = frame % 2 === 0 ? Controller.BUTTON_LEFT : Controller.BUTTON_RIGHT;
    nes.buttonUp(1, released);
    nes.buttonDown(1, active);
    nes.frame();
  }

  assert.ok(hullUpdates >= 10, "audio is tested while the hull rotates");
  const writesTo = address => writes.filter(write => write.address === address);
  assert.deepEqual(writesTo(0x4015).map(write => write.value), [0]);
  assert.ok(writesTo(0x4017).some(write => write.value === 0x40));
  assert.ok(writesTo(0x4001).some(write => write.value === 0x08));
  assert.ok(writesTo(0x4011).some(write => write.value === 0));

  const timerLow = writesTo(0x4002);
  const timerHigh = writesTo(0x4003);
  assert.deepEqual(timerLow.slice(0, 5).map(write => write.value), [0xab, 0x52, 0x1c, 0xd5, 0xab]);
  assert.deepEqual(timerHigh.slice(0, 5).map(write => write.value), [0x09, 0x09, 0x09, 0x08, 0x09]);
  assert.deepEqual(timerLow.slice(1, 5).map((write, i) => write.frame - timerLow[i].frame), [18, 18, 18, 36]);

  const controls = writesTo(0x4000);
  for (const note of timerLow.slice(0, 4)) {
    const noteControls = controls.filter(write => write.frame >= note.frame && write.frame < note.frame + 18);
    assert.deepEqual(noteControls.slice(-4).map(write => [write.frame - note.frame, write.value]), [
      [0, 0xb3], [1, 0xb6], [16, 0xb3], [17, 0xb0],
    ]);
  }
  assert.ok(audio.length >= 200, "JSNES generated audio samples");
  for (const stats of audio.slice(5)) {
    assert.ok(stats.count > 0 && stats.peak < 0.0001, "both audio channels remain silent");
  }
});
