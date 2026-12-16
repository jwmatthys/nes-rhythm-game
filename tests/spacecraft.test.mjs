import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Controller, NES } from "jsnes";

const rom = fs.readFileSync("build/nes-rhythm-game.nes");
const labels = fs.readFileSync("build/nes.lbl", "utf8");
const orientationAddress = Number.parseInt(
  labels.match(/^al ([0-9a-f]+) \._ship_orientation$/im)[1], 16,
);
const hullAddresses = new Set([
  0x21ae, 0x21af, 0x21b0, 0x21b1,
  0x21ce, 0x21d1, 0x21ee, 0x21f1,
  0x220e, 0x220f, 0x2210, 0x2211,
]);

function createMachine() {
  let pixels;
  let frame = 0;
  const writes = [];
  const nes = new NES({
    emulateSound: false,
    onFrame: output => { pixels = Uint32Array.from(output); },
  });
  nes.loadROM(rom);
  const updateControlReg2 = nes.ppu.updateControlReg2.bind(nes.ppu);
  nes.ppu.updateControlReg2 = value => updateControlReg2(value & ~0x10);
  const vramWrite = nes.ppu.vramWrite.bind(nes.ppu);
  nes.ppu.vramWrite = value => {
    const address = nes.ppu.vramAddress & 0x3fff;
    if (hullAddresses.has(address)) {
      writes.push({ frame, address, line: nes.ppu.line, dot: nes.ppu.dot });
    }
    vramWrite(value);
  };
  return {
    nes,
    writes,
    orientation: () => nes.cpu.mem[orientationAddress],
    pixel: (x, y) => pixels[y * 256 + x],
    image: () => Array.from({ length: 32 * 32 }, (_, i) =>
      pixels[(104 + Math.floor(i / 32)) * 256 + 112 + i % 32]),
    advance(count) {
      const images = [];
      for (let i = 0; i < count; i++) {
        frame++;
        nes.frame();
        images.push(this.image());
      }
      return images;
    },
  };
}

test("ship is centered and all eight orientations update atomically in vblank", () => {
  const machine = createMachine();
  machine.advance(30);
  assert.equal(machine.orientation(), 0);

  const background = machine.pixel(100, 100);
  const white = machine.pixel(127, 119);
  const red = machine.pixel(142, 125);
  const blue = machine.pixel(122, 134);
  assert.ok((red & 0xff) > ((red >>> 16) & 0xff), "hull red is visibly red");
  assert.ok(((blue >>> 16) & 0xff) > (blue & 0xff), "hull blue is visibly blue");
  assert.notEqual(white, background);
  assert.notEqual(red, blue);

  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const isCrosshair = (x === 15 && y >= 10 && y <= 20) ||
        (y === 15 && x >= 10 && x <= 20);
      assert.equal(machine.pixel(112 + x, 104 + y) === white, isCrosshair);
    }
  }
  assert.equal(machine.pixel(111, 119), background);
  assert.equal(machine.pixel(144, 119), background);
  assert.equal(machine.pixel(127, 103), background);
  assert.equal(machine.pixel(127, 136), background);
  for (const [x, y, dx, dy] of [
    [15, 0, 0, 1], [31, 15, -1, 0], [15, 31, 0, -1], [0, 15, 1, 0],
  ]) {
    for (let depth = 0; depth < 3; depth++) {
      const pixel = machine.pixel(112 + x + dx * depth, 104 + y + dy * depth);
      assert.ok(pixel === red || pixel === blue, "membrane is three pixels thick");
    }
    assert.equal(machine.pixel(112 + x + dx * 3, 104 + y + dy * 3), background);
  }
  for (let y = 8; y < 24; y++) {
    for (let x = 8; x < 24; x++) {
      const isCrosshair = (x === 15 && y >= 10 && y <= 20) ||
        (y === 15 && x >= 10 && x <= 20);
      assert.equal(machine.pixel(112 + x, 104 + y), isCrosshair ? white : background);
    }
  }
  for (let y = 0; y < 240; y++) {
    for (let x = 0; x < 256; x++) {
      if ((x < 112 || x >= 144 || y < 104 || y >= 136) &&
          !(x >= 28 && x <= 227 && y >= 16 && y <= 19)) {
        const pixel = machine.pixel(x, y);
        assert.ok(pixel === background || pixel === machine.nes.ppu.palTable.getEntry(0x00));
      }
    }
  }

  const samplePoints = [[30, 21], [21, 30], [10, 30], [1, 21],
    [1, 10], [10, 1], [21, 1], [30, 10]];
  const arrangements = [
    "RRBBRRBB",
    "BRRBBRRB",
    "BBRRBBRR",
    "RBBRRBBR",
  ];
  const patterns = [];
  const chrBefore = Uint8Array.from(machine.nes.ppu.vramMem.slice(0, 8192));

  for (let orientation = 0; orientation < 8; orientation++) {
    assert.equal(machine.orientation(), orientation);
    const actual = samplePoints.map(([x, y]) => {
      const pixel = machine.pixel(112 + x, 104 + y);
      assert.ok(pixel === red || pixel === blue);
      return pixel === red ? "R" : "B";
    }).join("");
    assert.equal(actual, arrangements[orientation % 4]);
    const before = machine.image();
    if (orientation > 0) {
      assert.deepEqual(
        before.map(pixel => pixel === red || pixel === blue),
        patterns[0].map(pixel => pixel === red || pixel === blue),
        "rotations preserve the complete membrane shape",
      );
    }
    for (let y = 10; y <= 20; y++) {
      for (let x = 10; x <= 20; x++) {
        assert.equal(before[y * 32 + x] === white, x === 15 || y === 15);
      }
    }
    if (orientation < 4) {
      patterns.push(before);
    } else {
      assert.deepEqual(before, patterns[orientation - 4]);
    }

    const writeStart = machine.writes.length;
    machine.nes.buttonDown(1, Controller.BUTTON_RIGHT);
    const frames = machine.advance(5);
    const after = machine.image();
    assert.equal(machine.orientation(), (orientation + 1) & 7);
    for (const image of frames) {
      assert.ok(
        image.every((pixel, i) => pixel === before[i]) ||
        image.every((pixel, i) => pixel === after[i]),
        "no partial-frame hull update",
      );
    }
    const writes = machine.writes.slice(writeStart);
    assert.equal(writes.length, 12);
    assert.equal(new Set(writes.map(write => write.address)).size, 12);
    assert.equal(new Set(writes.map(write => write.frame)).size, 1);
    assert.ok(writes.every(write => write.line >= 241 && write.line <= 260));
    assert.ok(writes.every(write => (write.line - 241) * 341 + write.dot < 20 * 341));

    machine.nes.buttonUp(1, Controller.BUTTON_RIGHT);
    machine.advance(3);
  }
  assert.equal(machine.orientation(), 0);
  assert.deepEqual(Uint8Array.from(machine.nes.ppu.vramMem.slice(0, 8192)), chrBefore);
});

test("direction input uses press edges, wraps, and cancels opposing directions", () => {
  const machine = createMachine();
  machine.advance(30);
  const { nes } = machine;

  nes.buttonDown(1, Controller.BUTTON_LEFT);
  machine.advance(5);
  assert.equal(machine.orientation(), 7);
  machine.advance(15);
  assert.equal(machine.orientation(), 7, "holding Left must not repeat");
  nes.buttonUp(1, Controller.BUTTON_LEFT);
  machine.advance(3);
  nes.buttonDown(1, Controller.BUTTON_LEFT);
  machine.advance(5);
  assert.equal(machine.orientation(), 6);
  nes.buttonUp(1, Controller.BUTTON_LEFT);
  machine.advance(3);

  nes.buttonDown(1, Controller.BUTTON_LEFT);
  nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance(5);
  assert.equal(machine.orientation(), 6, "simultaneous directions cancel");
  nes.buttonUp(1, Controller.BUTTON_LEFT);
  machine.advance(5);
  assert.equal(machine.orientation(), 6, "a held direction is not a new press");
  nes.buttonUp(1, Controller.BUTTON_RIGHT);
  machine.advance(3);
  nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance(5);
  assert.equal(machine.orientation(), 7);
  machine.advance(15);
  assert.equal(machine.orientation(), 7, "holding Right must not repeat");
  nes.buttonUp(1, Controller.BUTTON_RIGHT);
  machine.advance(3);
  nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance(5);
  assert.equal(machine.orientation(), 0, "Right wraps from 315 to 0 degrees");
});

test("frame-by-frame reversals never render a partially changed hull", () => {
  const machine = createMachine();
  machine.advance(30);
  const { nes } = machine;
  const first = machine.image();
  nes.buttonDown(1, Controller.BUTTON_RIGHT);
  machine.advance(4);
  const second = machine.image();
  nes.buttonUp(1, Controller.BUTTON_RIGHT);
  nes.buttonDown(1, Controller.BUTTON_LEFT);
  machine.advance(4);
  assert.deepEqual(machine.image(), first);
  nes.buttonUp(1, Controller.BUTTON_LEFT);
  machine.advance(2);
  const writeStart = machine.writes.length;

  for (let frame = 0; frame < 80; frame++) {
    const active = frame % 2 === 0 ? Controller.BUTTON_RIGHT : Controller.BUTTON_LEFT;
    const released = frame % 2 === 0 ? Controller.BUTTON_LEFT : Controller.BUTTON_RIGHT;
    nes.buttonUp(1, released);
    nes.buttonDown(1, active);
    machine.advance(1);
    const image = machine.image();
    assert.ok(
      image.every((pixel, i) => pixel === first[i]) ||
      image.every((pixel, i) => pixel === second[i]),
      "rapid reversals must not display mixed hull tiles",
    );
  }
  const writesByFrame = new Map();
  for (const write of machine.writes.slice(writeStart)) {
    writesByFrame.set(write.frame, (writesByFrame.get(write.frame) || 0) + 1);
    assert.ok(write.line >= 241 && write.line <= 260);
  }
  assert.ok(writesByFrame.size >= 75);
  assert.ok([...writesByFrame.values()].every(count => count === 12));
});
