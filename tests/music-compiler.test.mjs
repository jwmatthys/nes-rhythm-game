import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const source = JSON.parse(fs.readFileSync("data/music/four-channel.json", "utf8"));
const chart = "data/music/test-sequence.json";

function compile(song) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nes-music-test-"));
  const file = path.join(dir, "song.json");
  try {
    fs.writeFileSync(file, JSON.stringify(song));
    return spawnSync("python3", ["tools/compile_music.py", file, chart], { encoding: "utf8" });
  } finally {
    fs.rmSync(file);
    fs.rmdirSync(dir);
  }
}

test("music compilation is deterministic and uses the projectile timeline", () => {
  const result = compile(source);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, compile(source).stdout);
  assert.match(result.stdout, /_audio_song_preroll:\n\s+\.dword 134/);
  const records = [...result.stdout.matchAll(/; frame (\d+), (\w+) (\w+)\n\s+\.byte ([^\n]+)/g)]
    .map(([, frame, channel, action, bytes]) =>
      ({ frame: Number(frame), channel, action, bytes: bytes.split(",").map(x => parseInt(x.slice(1), 16)) }));
  assert.deepEqual(records.slice(0, 4).map(r => [r.frame, r.channel, r.action]), [
    [134, "pulse1", "on"], [134, "pulse2", "on"],
    [134, "triangle", "on"], [134, "noise", "on"],
  ]);
  assert.ok(records.some(r => r.frame === 164 && r.channel === "pulse1" && r.action === "retrigger"));
  assert.ok(records.some(r => r.frame === 142 && r.channel === "noise" && r.action === "off"));
  assert.deepEqual(records[0].bytes.slice(4), [4, 24, 0, 8]);
  assert.match(result.stdout, /; frame 314, triangle off/);
});

test("invalid tracks and incompatible timing are rejected", () => {
  for (const [mutate, message] of [
    [s => { s.bpm = 90; }, /does not match/],
    [s => { s.ticks_per_quarter = 48; }, /96/],
    [s => { s.tracks[0].events[0].duration = 0; }, /duration/],
    [s => { s.tracks[0].events[0].pitch = 100; }, /pitch/],
    [s => { s.tracks[0].events[0].instrument = 1; }, /instrument/],
    [s => { s.tracks[0].events[0].volume = 16; }, /volume/],
    [s => { s.tracks[3].events[0].pitch = 16; }, /pitch/],
    [s => { s.tracks[0].events[1].tick = 50; }, /overlaps/],
    [s => { s.tracks[0].events[0].duration = 1; }, /zero frames/],
    [s => { s.tracks[1].channel = "pulse1"; }, /duplicate channel/],
  ]) {
    const song = structuredClone(source);
    mutate(song);
    const result = compile(song);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
  }
});

test("generated periods match an independent NTSC frequency calculation", () => {
  const result = compile(source);
  assert.equal(result.status, 0, result.stderr);
  for (const [name, divider] of [["audio_period", 16], ["audio_triangle_period", 32]]) {
    const table = part => {
      const match = result.stdout.match(new RegExp(`_${name}_${part}:\\n\\s+\\.byte ([^\\n]+)`));
      assert.ok(match);
      return match[1].split(",").map(x => parseInt(x.slice(1), 16));
    };
    const low = table("low"), high = table("high");
    for (let midi = 36; midi <= 83; midi++) {
      const period = low[midi - 36] + 256 * high[midi - 36];
      const ideal = 440 * 2 ** ((midi - 69) / 12);
      const actual = (39375000 / 22) / (divider * (period + 1));
      for (const neighbor of [period - 1, period + 1]) {
        const alternative = (39375000 / 22) / (divider * (neighbor + 1));
        assert.ok(Math.abs(1 / actual - 1 / ideal) <= Math.abs(1 / alternative - 1 / ideal),
          `${name} MIDI ${midi} uses the nearest timer period`);
      }
    }
  }
});
