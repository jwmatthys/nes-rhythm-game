#!/usr/bin/env python3
"""Compile monophonic tick-based voices into bounded ca65 audio records."""

import json
import math
import sys

from compile_events import MAX_FRAME, bytes_le, compile_chart, integer, tick_to_frame

CHANNELS = ("pulse1", "pulse2", "triangle", "noise")
OPERATIONS = {"off": 0, "on": 1, "retrigger": 2}
MIN_PITCH = 36
MAX_PITCH = 83
MAX_RECORDS = 255


def pitch_period(pitch, divider):
    frequency = 440.0 * 2.0 ** ((pitch - 69) / 12)
    return math.floor((39375000 / 22) / (divider * frequency) - 0.5)


def compile_music(song, chart):
    if not isinstance(song, dict) or set(song) != {"bpm", "ticks_per_quarter", "instruments", "tracks"}:
        raise ValueError("song must contain bpm, ticks_per_quarter, instruments, and tracks")
    bpm = integer(song["bpm"], "song bpm", 1, 255)
    if song["ticks_per_quarter"] != 96 or type(song["ticks_per_quarter"]) is not int:
        raise ValueError("ticks_per_quarter must be 96")
    chart_bpm, preroll, _ = compile_chart(chart)
    if bpm != chart_bpm:
        raise ValueError("song bpm does not match projectile chart bpm")
    instruments = song["instruments"]
    if not isinstance(instruments, list) or len(instruments) != 4:
        raise ValueError("instruments must contain exactly four entries")
    for channel, instrument in enumerate(instruments):
        if not isinstance(instrument, dict) or set(instrument) != {"channel", "duty", "volume"}:
            raise ValueError(f"instrument {channel} must contain channel, duty, and volume")
        if instrument["channel"] != CHANNELS[channel]:
            raise ValueError(f"instrument {channel} must use channel {CHANNELS[channel]}")
        integer(instrument["duty"], f"instrument {channel} duty", 0, 3 if channel < 2 else 0)
        integer(instrument["volume"], f"instrument {channel} volume",
                1 if channel != 2 else 0, 15 if channel != 2 else 0)
    tracks = song["tracks"]
    if not isinstance(tracks, list) or len(tracks) != 4:
        raise ValueError("tracks must contain exactly four entries")
    pending = {}
    seen_channels = set()
    for track_id, track in enumerate(tracks):
        name = f"track {track_id}"
        if not isinstance(track, dict) or set(track) != {"channel", "events"}:
            raise ValueError(f"{name} must contain channel and events")
        if track["channel"] not in CHANNELS:
            raise ValueError(f"{name}: unsupported channel")
        channel = CHANNELS.index(track["channel"])
        if channel in seen_channels:
            raise ValueError(f"{name}: duplicate channel")
        seen_channels.add(channel)
        if not isinstance(track["events"], list):
            raise ValueError(f"{name}: events must be an array")
        notes = []
        for event_id, event in enumerate(track["events"]):
            label = f"{name} event {event_id}"
            if not isinstance(event, dict) or set(event) - {"tick", "duration", "pitch", "instrument", "volume"} or not {"tick", "duration", "pitch", "instrument"} <= set(event):
                raise ValueError(f"{label}: expected tick, duration, pitch, instrument, and optional volume")
            tick = integer(event["tick"], f"{label} tick", 0, MAX_FRAME)
            duration = integer(event["duration"], f"{label} duration", 1, MAX_FRAME)
            if tick + duration > MAX_FRAME:
                raise ValueError(f"{label}: end tick exceeds 32-bit range")
            instrument = integer(event["instrument"], f"{label} instrument", 0, 3)
            if instrument != channel:
                raise ValueError(f"{label}: instrument does not match channel")
            volume = integer(event.get("volume", instruments[instrument]["volume"]),
                             f"{label} volume", 0 if channel == 2 else 1,
                             0 if channel == 2 else 15)
            pitch = integer(event["pitch"], f"{label} pitch",
                            0 if channel == 3 else MIN_PITCH,
                            15 if channel == 3 else MAX_PITCH)
            start = preroll + tick_to_frame(tick, bpm)
            end = preroll + tick_to_frame(tick + duration, bpm)
            if end > MAX_FRAME:
                raise ValueError(f"{label}: end frame exceeds 32-bit range")
            if end <= start:
                raise ValueError(f"{label}: duration quantizes to zero frames")
            notes.append((tick, tick + duration, start, end, pitch, instrument, volume, label))
        notes.sort()
        previous = None
        for note in notes:
            tick, _, start, end, pitch, instrument, volume, label = note
            if previous and (tick < previous[1] or start < previous[3]):
                raise ValueError(f"{label}: overlaps {previous[7]} on {CHANNELS[channel]}")
            key = (start, channel)
            opcode = "on"
            if key in pending:
                if pending[key][0] != "off":
                    raise ValueError(f"{label}: multiple starts at frame {start}")
                opcode = "retrigger"
            pending[key] = (opcode, pitch if channel == 3 else pitch - MIN_PITCH, instrument, volume)
            if (end, channel) in pending:
                raise ValueError(f"{label}: conflicting event at frame {end}")
            pending[(end, channel)] = ("off", 0, 0, 0)
            previous = note
    records = [(frame, channel, *pending[(frame, channel)]) for frame, channel in sorted(pending)]
    if not records or len(records) > MAX_RECORDS:
        raise ValueError(f"event count must be between 1 and {MAX_RECORDS}")
    return bpm, preroll, instruments, records


def emit(song, chart):
    bpm, preroll, instruments, records = compile_music(song, chart)
    lines = [
        "; Generated by tools/compile_music.py.",
        '.segment "RODATA"',
        ".export _audio_song_bpm, _audio_song_preroll, _audio_song_count, _audio_song_data, _audio_song_end",
        ".export _audio_instrument_control, _audio_period_low, _audio_period_high",
        ".export _audio_triangle_period_low, _audio_triangle_period_high",
        "_audio_song_bpm:", f"    .byte {bpm}",
        "_audio_song_preroll:", f"    .dword {preroll}",
        "_audio_song_count:", f"    .byte {len(records)}",
        "_audio_instrument_control:",
        "    .byte " + ",".join(f"${(item['duty'] << 6) | 0x30:02x}" for item in instruments),
    ]
    for name, divider in (("audio_period", 16), ("audio_triangle_period", 32)):
        periods = [pitch_period(pitch, divider) for pitch in range(MIN_PITCH, MAX_PITCH + 1)]
        for part, shift in (("low", 0), ("high", 8)):
            lines += [f"_{name}_{part}:", "    .byte " +
                      ",".join(f"${(period >> shift) & 255:02x}" for period in periods)]
    lines.append("_audio_song_data:")
    for frame, channel, opcode, pitch, instrument, volume in records:
        data = bytes_le(frame, 4) + [(OPERATIONS[opcode] << 2) | channel, pitch, instrument, volume]
        lines += [f"    ; frame {frame}, {CHANNELS[channel]} {opcode}",
                  "    .byte " + ",".join(f"${byte:02x}" for byte in data)]
    lines.append("_audio_song_end:")
    return "\n".join(lines) + "\n"


def main():
    if len(sys.argv) != 3:
        print("usage: compile_music.py SONG.json PROJECTILE_CHART.json", file=sys.stderr)
        return 2
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            song = json.load(source)
        with open(sys.argv[2], encoding="utf-8") as source:
            chart = json.load(source)
        output = emit(song, chart)
    except (OSError, ValueError) as error:
        print(f"music compilation error: {error}", file=sys.stderr)
        return 1
    sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
