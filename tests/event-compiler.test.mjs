import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const event = (tick, direction = 0, speed = 1, color = 0) =>
  ({ tick, direction, color, speed });
const compile = chart => spawnSync("python3", ["tools/compile_events.py", "-"], {
  input: JSON.stringify(chart), encoding: "utf8",
});
const round = (n, d) => (2n * n + d) / (2n * d);

test("absolute musical positions compile deterministically at supported tempos", () => {
  for (const bpm of [60, 90, 120, 150]) {
    for (const tick of [0, 16, 24, 32, 48, 96, 9600, 2620684]) {
      const chart = { bpm, events: [event(tick)] };
      const result = compile(chart);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, compile(chart).stdout);
      const [, pre] = result.stdout.match(/_event_song_preroll:\n\s+\.dword (\d+)/);
      const [, spawn, arrival] = result.stdout.match(/spawn (\d+), arrival (\d+)/);
      const expected = round(BigInt(tick) * 24609375n, 655171n * BigInt(bpm));
      assert.equal(BigInt(arrival), BigInt(pre) + expected);
      assert.equal(BigInt(spawn) + 134n, BigInt(arrival));
    }
  }
  const tie = compile({ bpm: 120, events: [event(2620684)] });
  assert.match(tie.stdout, /arrival 820313/);
});

test("invalid inputs, duplicate arrivals, overflow, and insufficient pre-roll are rejected", () => {
  for (const [chart, message] of [
    [{ bpm: 0, events: [event(0)] }, /bpm/],
    [{ bpm: 120, events: [event(-1)] }, /tick/],
    [{ bpm: 120, events: [event(0, 8)] }, /direction/],
    [{ bpm: 120, events: [event(0, 0, 0)] }, /speed/],
    [{ bpm: 120, events: [event(0, 0, 1, 2)] }, /color/],
    [{ bpm: 120, events: [event(0), event(0)] }, /duplicates arrival tick/],
    [{ bpm: 120, events: [event(0), event(1)] }, /shares quantized arrival/],
    [{ bpm: 120, preroll: 133, events: [event(0)] }, /at least 134/],
    [{ bpm: 1, events: [event(0xffffffff)] }, /32-bit frame range/],
    [{ bpm: 120, events: [{ ...event(0), extra: 1 }] }, /must contain/],
  ]) {
    const result = compile(chart);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

test("capacity includes the opposite inner hull and permits reuse on the deactivation frame", () => {
  const eight = [0, 3, 6, 9, 13, 16, 19, 22].map(tick => event(tick));
  assert.match(compile({ bpm: 120, events: [...eight, event(466)] }).stderr, /capacity exceeded/);
  const reused = compile({ bpm: 120, events: [...eight, event(470)] });
  assert.equal(reused.status, 0, reused.stderr);
  assert.match(reused.stdout, /spawn 147, arrival 281/);
});

test("simultaneous spawns are bounded separately from simultaneous arrivals", () => {
  const pair = { bpm: 120, events: [event(0, 0, 4), event(106, 0, 2)] };
  assert.match(compile(pair).stderr, /more than 1 spawn per frame at frame 0/);
});
