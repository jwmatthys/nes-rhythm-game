# Phase D: NES audio architecture

**Status: D1 single-channel playback is implemented; D2–D4 remain
proposals.** The rules in [DESIGN-DOCUMENT.md](DESIGN-DOCUMENT.md) and the
shared clock are established. Future multichannel formats, resource budgets,
and sound-effect policies below remain recommendations, not new gameplay
decisions.

## Current system and constraints

The target is NTSC NES with cc65 and Mapper 0: 32 KiB PRG ROM, 8 KiB CHR
ROM, and the cc65 target's declared 8 KiB cartridge PRG RAM. The standard
runtime and linker configuration remain in use. Each song has one integer BPM;
tempo changes, runtime floating point, and a second musical transport are
out of scope. Eight projectiles and the current gameplay rules remain intact.

The former independent 18-frame muted test has been removed. D1 initializes
and dispatches the [audio player](../src/audio_player.c) from
[main.c](../src/main.c); its bounded, measured hot path is in
[audio_player.s](../asm/audio_player.s). The player owns the Pulse 1
registers and `$4011`, `$4015`, and write-side `$4017`. It enables only
Pulse 1, inhibits the frame IRQ, disables sweep with `$08`, and uses 50%
duty with constant volume 8. DMC and the other channels remain disabled.
The cc65 NMI does not use the `ptr1`, `tmp1` or `tmp2` scratch bytes used
by the dispatcher, and preserves CPU registers.

The ROM contains seven fixed eight-byte events, one per frame at most:

| Tick | Gameplay frame | Action |
| ---: | ---: | --- |
| 0 | 134 | C4 on |
| 96 | 164 | E4 retrigger |
| 192 | 194 | G4 retrigger |
| 288 | 224 | G4 retrigger |
| 384 | 254 | off; rest |
| 480 | 284 | C5 on |
| 576 | 314 | off; end |

These are precomputed from the shared exact 120 BPM projection and the
current 134-frame pre-roll. The period bytes encode 427, 338, 284 and 213.
The direct C byte array is a D1 fixture, not a music compiler; changing the
chart's BPM or pre-roll latches `AUDIO_FAULT_CHART` and leaves audio disabled
instead of silently desynchronizing it. The ROM stream has a fixed one-byte
count and a two-byte cursor; it is not copied into RAM.

The dispatcher decodes the timestamp bytewise without struct packing or a
cached second clock. Tag values 0, 1 and 2 mean OFF, ON and RETRIGGER for
Pulse 1; any other opcode/channel bits, instrument, pitch, volume or
inconsistent note state faults and silences playback. Timestamps must
increase strictly, the final event must be OFF, and a late event is not
replayed. `audio_player_fault` exposes invalid-stream, late and chart faults;
there is no on-screen diagnostic. ON and RETRIGGER always write timer high,
including the repeated G4. Sustains require no per-frame APU writes.
Game over, clock faults, scheduler faults and the final OFF silence the
channel once. Audio dispatch occurs after gameplay, spawning and the
health-bar queue, before the existing clock advance.

`musical_frame` is a 32-bit gameplay-frame index, processed before it is
advanced. Frame zero is the first active iteration **after** initialization,
not power-on or the first PPU vblank. The clock advances at the end of each
active iteration, including a fatal one unless the clock has faulted;
subsequent game-over iterations freeze it. An observed NMI gap latches a
clock fault and freezes the transport, while gameplay currently continues.
The projectile scheduler also stops on a late event or full pool, exposing a
separate fault. Neither fault is currently displayed.

The current chart has `bpm = 120`, 96 ticks per quarter, and calculated
pre-roll `P = 134`. Its ROM records contain an absolute spawn frame and
absolute center-arrival frame. A spawn happens after movement at frame `S`;
movement starts at `S+1`. The arrival frame is the movement iteration that
reaches or crosses center. Input is polled and judged against that same
frame *before* movement. Rotation uses the clock's exact fractional phase,
including the upcoming beat within the inclusive three-frame window.
Interception first checks spatial eligibility and then the projectile's ROM
arrival; a successful perfect shot and rotation may both reward health.
The [timing architecture](MUSICAL-TIMING-ARCHITECTURE.md) specifies these
conventions and the exact clock/fault arithmetic.

## APU capabilities and proposed allocation

The 2A03 has five hardware channels. The APU's waveform timers and its
quarter/half-frame envelope, length, linear-counter and sweep clocks run in
hardware; the APU frame sequencer is **not** the PPU vblank or the song
clock. They may shape sound between software note events, but must not be
used as an independent tempo source.

| Channel | Capability and limitation | Proposed role |
| --- | --- | --- |
| Pulse 1 | 11-bit timer, 12.5/25/50/75% duty, 4-bit constant volume or hardware decay envelope, length counter, sweep. Sweep overflow can mute even if sweep updates are disabled. | D1 melody; D2 melody |
| Pulse 2 | Same basic facilities; negative sweep arithmetic differs from pulse 1. Both pulses share a nonlinear mixer. | Optional harmony/countermelody in D2; no channel initially reserved for effects |
| Triangle | 11-bit timer, 32-step waveform, length and linear counters; no volume register or resettable phase. Halting holds the last DAC level, rather than forcing zero. | Optional bass in D2; validate gating and clicks |
| Noise | 16 NTSC timer rates, two shift-register modes, 4-bit constant volume or decay envelope and length counter; noise is not freely pitched chromatic audio. | Optional percussion in D2 |
| DMC/DPCM | Hardware fetches delta-coded sample bytes at selected rates into a 7-bit output DAC; also permits direct `$4011` writes. Sample data consumes PRG ROM and affects triangle/noise mixing. | Disabled for D1–D3; reconsider only with a separate safety design |

Pulse frequency is `fCPU / (16 * (period + 1))`; triangle is
`fCPU / (32 * (period + 1))`, using nominal NTSC
`fCPU = 39,375,000 / 22` Hz. Periods are 11-bit; pulse periods below 8
are muted. Generate and range-check an NTSC pitch table offline; for
example C4 is approximately period 427 on pulse and 213 on triangle.
Pitch quantization, tuning and waveform accuracy require listening and
hardware testing. Noise uses a period index, not this pitch formula.

Pulse/noise envelope hardware and the length counter share a halt/loop bit.
The pulse sweep should be disabled safely, e.g. `$08` to `$4001/$4005`,
not merely by clearing enable: the target-period muting condition still
exists. `$4003/$4007` writes reload length, restart the envelope and reset
pulse phase; `$400B` reloads triangle length and sets its linear reload flag;
`$400F` reloads noise length and restarts its envelope. In particular,
register caching must not suppress a deliberate repeated-note retrigger.
Triangle gating can delay until a hardware quarter-frame clock, and may pop;
its timing and shutdown behavior need independent testing.

The pulse pair mixes nonlinearly, as do triangle/noise/DMC. `$4011` changes
the DMC DAC level and therefore the apparent triangle/noise balance even
without sample playback. Do not equate adding channel volumes with a
linear sum. DMC's sample start is `0xC000 + 64 * $4012`, length is
`16 * $4013 + 1` bytes, and the reader can wrap `$FFFF` to `$8000`;
placement must avoid unrelated code and vectors. DMC DMA steals CPU cycles,
interacts with OAM DMA, and can cause extra NTSC controller clocks. The
existing C controller poll is not certified DMC-safe merely because OAM
DMA occurs earlier. Enabling DMC requires a separate controller-read
strategy, linker placement, cycle measurements and hardware verification.

## Representation alternatives

| Approach | ROM and RAM | CPU and synchronization | Authoring and tradeoff |
| --- | --- | --- | --- |
| Absolute frame-stamped commands | Fixed-size commands cost more ROM; a cursor, next timestamp and small channel state suffice. | Bounded comparisons, no division; naturally matches the existing frame and fault model. | Simple to debug but inconvenient as the source format. |
| Musical ticks compiled offline | Tick source and frame commands need not both ship; same runtime costs as above. | Exact shared projection offline; no per-frame tempo arithmetic. | Familiar durations/subdivisions and future import; recommended source plus frame-command runtime. |
| Pattern sequencing | Repeated patterns can save ROM; pattern/order cursors and channel state use RAM. | Decode and loop cost depend on patterns; must resolve all events against the shared absolute frame without a second tempo clock. | Good for repetitive songs, but harder to validate alignment, seeking and bounded worst-case work. Defer until ROM measurements justify it. |
| Existing engine, e.g. FamiTone2 | Compact tracker-oriented patterns and existing tooling, but its actual ROM, RAM, zero-page, licensing and CPU costs depend on version/configuration. | Its frame update and tracker timing must be audited: calling an update once per game frame alone does not establish identical absolute tick rounding or eliminate an internal tempo clock. An adapter or modified playback path must consume this transport's compiled event boundaries, with drift and budget tests. | Mature authoring and effects are attractive, but tracker feature limits, cc65 integration, DMC, sound ownership and licensing need verification. Do not add a dependency without that work. |

Recommendation: **offline tick-based authoring, separately emitted absolute
frame streams, minimal bounded main-loop playback**. It favors determinism
and inspection over pattern compression. A FamiTone2-compatible alternative
must prove the same frame contract rather than silently maintaining its own
song timeline. Its documented per-frame update convention alone is not
proof of synchronization with this project's exact rational quantization.

## Shared timeline, pre-roll and ordering

There is no globally meaningful absolute \"hardware frame zero\" in the
game: PPU frames and startup/vblank waits have already elapsed before
gameplay starts. In an emulator trace, define hardware frame zero as an
explicit observation point. Gameplay frame zero is the first active loop
iteration after initialization. Beat zero is gameplay frame `P`, currently
134. A first note authored at tick zero starts on `P`; if the first note is
authored later, silence continues until its own frame. Do not move `P` to
the first audible note.

Recommend silent pre-roll: no compiled music events before tick zero, no
audible count-in, and no new intro sequence. Projectiles may already appear,
move and collide during pre-roll; the player can rotate and fire, including
rotation rewards in the last three frames before beat zero. This supplies
preparation time but makes the first approach silent. An audible count-in
or other presentation remains a separate decision.

Compile every audio start and end from its **absolute** source tick, with
the existing exact rational and round-half-later convention:

```
frame(tick) = P + floor(tick * 24609375 / (655171 * bpm) + 1/2)
```

Never repeatedly add a rounded beat length or round a duration separately.
Quantization is to the nearest NTSC frame; distinct subframe times may
coalesce. With the present chart at 120 BPM, tick 0 maps to frame 134 and
tick 96 maps to frame 164. The tick-0 projectile travels from spawn frame 0
to its center crossing on frame 134. A tick-0 C4 note, an eligible A press
and that crossing all carry frame 134: the input is sampled before the
movement step, while the APU writes occur later in that iteration.
If A intercepts the projectile, it is removed before that crossing occurs.
The corresponding visible OAM movement appears on a later DMA. Same frame
is a logical timestamp, not a claim of equal CPU cycle, scanline, speaker
latency, display latency or sample-accurate onset.

Implemented D1 insertion point, retaining current order:

1. NMI flushes queued PPU updates; after `waitvsync`, restore 8-by-8 sprite
   mode, DMA OAM, apply pending palette changes, and observe the NMI counter.
2. With the current `F = musical_frame`, poll once and judge rotation and A
   edges; interception precedes projectile movement. Move, resolve collision,
   and apply the net health transaction.
3. Compose and queue graphics, then dispatch a due projectile spawn after
   movement if alive and the scheduler/clock permit it. Queue the health bar.
4. Dispatch the bounded Pulse 1 audio event for `F`, outside the
   vblank-critical PPU/DMA section and after controller polling, or mute on
   fault/game over as below.
5. Advance the shared clock once if this was an active iteration. A note
   started at `F` and its projectile/input judgment have the same timestamp.

No phase-locked guarantee exists for the APU write within the hardware
frame: gameplay and PPU workload vary before it. This placement keeps
audio work out of NMI and out of the controller-poll path; it does not
claim the dispatch will always occur at the same cycle. A main-loop path
is simplest and keeps the existing runtime. NMI dispatch competes with the
already tight vblank and would require preserving cc65 scratch state;
a hybrid adds synchronization/queue complexity without a demonstrated need.
Do not replace the runtime NMI.

The player mutes music once on a clock fault, projectile-scheduler fault,
or game over, suppressing further note-ons and not replaying overdue events.
On a fatal frame, finish the existing gameplay transaction, do **not** start
that frame's pending note, silence already-active channels and retain the
existing one final clock advance. After the finite stream's final note-off,
remain silent while the existing clock/gameplay continue; do not invent a
loop, completion screen, or restart. Pause is not implemented and its
audio resume/envelope policy remains open.

## Event and instrument data

D1 implements the eight-byte record below with one Pulse 1 instrument and
one event per frame. The shared authoring format and multichannel limits in
the rest of this section are future proposals.

Author a fixed-tempo JSON intermediate representation with one song-level
`bpm`, 96 ticks per quarter, projectile arrival events, and note objects
with integer start tick, positive duration in ticks, channel/voice, note
number or noise period, instrument ID, and optional velocity/volume.
Projectiles retain direction/color/speed. Rests are gaps, not channel
commands. Preserve stable source IDs for diagnostics and a shared `P`.
The existing [compiler](../tools/compile_events.py) accepts only projectile
fields today; this is a future extension, not a format it already accepts.
Future MusicXML import would translate offline into this IR and reject
unsupported pitches, tuplets or tempo changes; the ROM never parses XML.

For an initial uncompressed runtime, propose a little-endian 8-byte wire
record, decoded as bytes rather than relying on C struct packing:

| Byte(s) | Meaning |
| --- | --- |
| 0–3 | absolute `u32` gameplay frame |
| 4 | opcode and physical channel (two bits each; remaining bits zero) |
| 5 | pitch-table index for pulse/triangle, or noise period 0–15 |
| 6 | ROM instrument index |
| 7 | normalized constant volume 0–15; triangle uses a validated fixed value |

Opcodes are `OFF`, `ON`, and `RETRIGGER`; unused payload bytes on `OFF`
are zero. A count and pointer delimit the stream, and a cached next frame
avoids copying the song to RAM. Notes have an explicit start and end in the
source; the compiler projects both endpoints and emits `ON`/`OFF`, or folds
an `OFF` and a new `ON` for the *same* channel/frame into one `RETRIGGER`.
The latter means a fresh attack without an intervening silent frame.
Consecutive same-pitch notes are still retriggered. A rest simply has no
active note. A sustained note has no per-frame duration decrement.

Normalize to at most one action per physical channel on any frame; at most
four normalized actions are due on a frame. Within a frame dispatch pulse 1,
pulse 2, triangle, then noise. Reject overlapping notes on one channel,
two starts quantizing to one channel/frame, zero-frame durations after
projection, unrepresentable endpoints, invalid fields, and any case
normalization cannot represent. Do not silently drop, delay, or reorder a
note. Four distinct simultaneous channel actions are a **provisional
compiler limit**, not proof they fit the CPU budget. D1 uses a smaller
one-channel, hard-coded fixture; D2 must verify the full bound.

An illustrative instrument is a compact ROM record with channel type,
pulse duty or noise mode, and a default constant volume. Normalize any
source volume override into the note record; reject unsupported triangle
volume rather than pretending it has one. D1 uses one fixed pulse timbre
and constant volume, with no software envelope; D2 may add measured,
bounded envelope definitions. Instrument identifiers and note numbers are
not runtime pointers to authoring objects. Separate pulse and triangle
period tables for a provisional 60-note range cost 120 bytes each; a
shared table is possible if its octave/range tradeoff is validated. Noise
periods are 4-bit indices. Generate tables offline and test against an
independent NTSC frequency oracle.

Illustrative compiler and playback pseudocode, not an implementation:

```
compile_note(note):
    start = project_absolute_tick(note.start_tick, bpm, P)
    end = project_absolute_tick(note.start_tick + note.duration_ticks, bpm, P)
    reject_if(end <= start or invalid_channel_instrument_or_pitch(note))
    emit(start, ON, note.channel, note.pitch, note.instrument, note.volume)
    emit(end, OFF, note.channel)

normalize_and_validate_stream():
    reject_overlaps_and_unrepresentable_frame_collisions()
    fold_same_frame_off_then_on_to_retrigger_per_channel()
    sort_by_frame_then_channel()
    reject_if_more_than_four_actions_are_due_on_any_frame()
    reject_if_stream_exceeds_address_or_rom_limits()

audio_step(F, game_over, clock_fault, scheduler_fault):
    if game_over or clock_fault or scheduler_fault:
        mute_once_and_latch_stopped()
        return
    if stopped: return
    if next_event_is_before(F):
        latch_audio_fault_and_mute()
        return
    for at most four records due at F:
        apply_note_or_retrigger_with_required_register_side_effects()
        advance_stream_cursor()
    if another_record_is_due_at_or_before(F):
        latch_audio_fault_and_mute()
```

Compiler diagnostics must name the source note(s) and conflicting channel
and frame; a runtime stream violation must latch an observable fault and
silence playback rather than failing silently. Exhausting the stream is
normal only after all active notes have valid end events.

## Register ownership and update policy

D1 owns `$4000–$4003`, `$4011`, `$4015`, and its APU use of `$4017`;
the old muted pattern has been removed. A later multi-channel driver must
retain single ownership of its additional registers. `$4017` writes control the APU frame sequencer, whereas
reads address controller port 2; they are not interchangeable. Inhibit the
frame IRQ, initialize known silent values, keep DMC disabled, and only then
enable selected channels. `$4015` must be managed through one shadow:
disabling a channel clears its length counter; re-enabling it alone does
not reload that counter. Do not write `$4014` as part of APU initialization:
it is OAM DMA.

On a pulse `ON`/`RETRIGGER`, write the constant-volume/duty control, timer
low and timer high/length after the channel is enabled. Set a nonzero
length on the high write even when the length-halt flag is used. Write
`$4000/$4004` volume zero for an `OFF`, preserving the chosen control
bits. Cache unchanged low/control values where safe, but write high/length
on each intended retrigger even when its byte is unchanged. Set sweep
once unless deliberately changed. Noise similarly updates `$400C/$400E`
and retriggers `$400F`; triangle uses `$4008/$400A/$400B` and the shared
`$4015` shadow for a robust stop/reload sequence, with phase/DAC caveats
above. Explicitly test same-frame OFF→ON normalization and clicks rather
than assuming all high-register writes are redundant.

APU writes need not occur in vblank. Write only changed values **except**
required trigger side effects; use no per-frame writes for a sustained
constant-volume note. Do not reset `$4017` every frame or use its IRQ as a
song clock. Any optional hardware envelope can continue to evolve while
the CPU is busy; note-on/off frame IDs remain transport-driven.

## Future sound effects

D1 reserves no separate effects channel and implements no sound effects.
D2–D3 also propose no effects. Later, prefer one
small arbiter over multiple independent register overlays: music continues
to consume the same events and maintain logical channel state while a
bounded, priority-ranked effect temporarily owns a chosen channel. Define
tie-breaking, effect duration, interruption, and register ownership in D4.
Candidate cues include laser fire, interception, either hull collision,
health recovery and game over; their sound design and priorities are open.
On release, restore the *current* music state, not the state at stealing;
if its note has ended, leave it silent. Restoring a still-active note may
require an audible retrigger, which must be tested. A dedicated channel
would be simpler but permanently costs polyphony; a raw overlay without
ownership risks conflicting writes. Effect arbitration must not change
projectile timestamps, clock advancement or event density guarantees.

## CPU, RAM and ROM planning

The historical Phase B/C build artifacts and instruction-stepped JSNES tests
before D1 showed:

- Phase B original seven-projectile spawn fixture: 25,092 main-loop cycles;
  Phase C equivalent: **25,589**. The fixture injects a large, synthetic
  health-bar discrepancy.
- Phase C largest sampled main loop: 25,908 cycles. Combining its measured
  NMI-entry-to-wait span with the separately largest sampled NMI gives
  **26,948** of approximately 29,780 cycles, leaving about 2,832.
- The largest sampled update ends at PPU dot 5,150 of 6,820 vblank dots,
  about **556 CPU cycles** before vblank ends. This is a separate constraint,
  not spare budget for music in NMI.
- Phase C link map: **7,816 / 32,768 PRG bytes**, including DATA initializer
  and vectors; **1,632 / 8,192 CHR bytes**; **153 bytes DATA+BSS** and
  **26 zero-page bytes**, plus a reserved 512-byte software stack. Cartridge
  declares 8 KiB PRG RAM. Stack high-water is unmeasured.

These are historical, sampled JSNES measurements, not guaranteed capacity
for every physical frame. DMC steals and future gameplay are not included.
The four-byte transport and existing NMI/DMA work must not be counted twice.

The D1 ROM uses **8,101 / 32,768 PRG bytes**, **1,632 / 8,192 CHR
bytes**, **159 bytes DATA+BSS**, **26 zero-page bytes**, and the existing
512-byte software stack. The current map places six additional persistent
audio bytes in BSS; stack high-water remains unmeasured.
Instruction-stepped JSNES measures the dispatcher, including its JSR but
excluding caller argument setup, at
**108 cycles idle, 334 note-on, 332 retrigger and 285 note-off** in the
sampled cases. With eight projectiles, rotation, firing, a collision, spawn
and a settled health bar, the conservative separately combined worst NMI
plus gameplay and a note-on/retrigger is **25,941 cycles**, leaving about
3,839 of 29,780. The largest sampled vblank update finishes at dot **5,162
of 6,820**, leaving about 552 CPU cycles.

An additional deliberately artificial stress fixture forces an 8-projectile
note-on/spawn frame with the health value changed from 100 to 50 without
updating the displayed bar. Its observed NMI-to-wait cost is **27,674
cycles**, within one frame. Combining its work with the separately largest
sampled NMI gives **28,602**, above the provisional 28,000-cycle target,
and leaves only about 1,178 cycles against 29,780. The bulk is the
pre-existing gameplay and unusually large health-bar redraw, not the
334-cycle audio dispatch. This is a conservative combination, not a
measured missed frame; it remains a limitation for future work.

Provisional **additional** audio budget: at most **1,000 CPU cycles per
gameplay frame**, including empty-stream check, event decoding, up to four
normalized channel operations, bookkeeping, and all APU writes. Aim for
well below that on idle frames. Require the measured combined
NMI+gameplay+audio workload to stay below **28,000 cycles** in every
selected heavy fixture, leaving at least about 1,780 of 29,780 cycles for
future work and uncertainty. Against the 26,948-cycle sampled combination,
1,000 extra would leave about 1,832 cycles; this arithmetic is planning,
not a guarantee. Keep the 556-cycle sampled vblank margin separate and
retest it without allowing audio to consume that window.

An absolute `STA $4000` costs four CPU cycles, and an immediate `LDA` plus
that store costs six; reading a variable, branching, decoding, calls,
instrument lookup, register shadows and page crossings add costs. For
planning only, assume roughly 50–150 cycles on an empty frame, roughly
150–250 per normalized command, and up to roughly 1,000–1,200 for four
commands including overhead. These are **unmeasured estimates**, not
benchmarks: the upper estimate exceeds the proposed budget, so D2 must
measure, optimize or reject a lower event-density limit before approval.
One note might entail three or four writes; four channel changes might
involve approximately 12–16 writes, plus a shared status write. These
are instruction-level estimates, not complete driver timings.

Planning RAM: approximately 8–12 bytes for stream pointer/count, cached
frame and fault/enable state; approximately 4–8 bytes per active channel
for shadows/instrument/note state, or about **24–44 bytes** total for four
channels before stack and compiler padding. Start with **zero new reserved
zero-page bytes**; cc65 scratch use, reentrancy with NMI and any dedicated
zero-page request must be inspected and measured. A 60-note pair of period
tables uses about 240 ROM bytes; eight illustrative 4-byte instruments
use 32. With 8-byte commands, 360 notes with separate on/off events use
5,760 bytes before headers; 360 notes on *each* of four channels use
23,040 bytes before code, tables, chart and instruments. The Phase C map
had 24,952 PRG bytes unused, not all available for music. Equal-frame
normalization can reduce records, but no assumed compression makes an
oversized song fit. Check linker output and reject oversized songs.

Offline work should calculate pre-roll, exact absolute start/end frames,
pitch periods, per-frame density, legal channel assignments, retriggers,
instrument validity, stream order and memory limits. The future runtime
must not use floating point, division, per-frame pitch multiplication,
unbounded scans or a second tempo accumulator.

## Testing and verification plan

D1 has compiled-ROM JSNES register, timing, frequency/sample, fault and
frame-budget tests. The browser preview has a running AudioContext and
produces the expected notes and rests, but actual speaker listening,
NEStopia and original-hardware verification remain outstanding. For each
later milestone:

1. **Compiler:** use an independent rational oracle over 60/90/120/150 BPM,
   long sequences, ties, tick-zero/pre-roll and endpoints; check
   deterministic bytes, monophony, normalized simultaneous actions,
   overflow, invalid instruments, zero-length notes and density rejection.
   Assert C4 pulse period and a range of pitch errors against an independent
   frequency calculation, not the same table generator.
2. **Compiled ROM in JSNES:** trace `$4015/$4017`, channel control, timer
   and length writes tagged with `musical_frame`; verify safe initialization,
   nonzero lengths, intended trigger writes, exact on/off frames, repeated
   notes, rests, staccato, sustained notes, channel assignments and shutdown.
   Explicitly test tick-0 note/projectile/quarter boundary at frame 134,
   pre-movement A on that frame, slot reuse, long-run no drift, fatal frame,
   scheduler fault and clock-overrun silence. Assert no duplicate or late
   events. Test all four simultaneous channel actions once D2 exists.
3. **Samples:** with sound emulation enabled, capture generated samples in
   steady-state windows, check non-silence and frequency/tolerance for
   known notes, and confirm silence after filtering settles. Test triangle
   held-DAC and transients separately. This establishes emulator sample
   generation, **not** audible output or physical sound quality.
4. **Performance:** extend [frame-budget.test.mjs](../tests/frame-budget.test.mjs)
   without removing its current heavy fixtures. Instruction-step an
   audio-enabled compiled ROM and include eight projectiles, spawning,
   rotation and interception judgments, collision/flash, health updates,
   maximum due note actions, OAM DMA, PPU and palette writes. Report separate
   main/NMI and vblank margins, event count and hardware-frame/clock gaps.
   Reject the implementation if measured bounds fail; do not defer due notes.
5. **Preview:** run `npm run preview`, open the JSNES page and explicitly
   click **Enable Audio** in a user gesture after the future ROM is built.
   Verify browser audio permission, system output, audible start/stop,
   instruments, and gameplay. A successful Web Audio resume does not prove
   the ROM enabled a channel. Compare heard attacks against known gameplay
   frames, but record browser/display/audio latency separately.
6. **Independent emulator:** open the same ROM in NEStopia/NEStopia UE in
   NTSC mode, enable its audio and check the same short test melody,
   rests, game-over silence and gameplay; capture audio or use debugging
   facilities only if the installed version supports them. Compare register
   traces where available and listen independently. Do not claim a run
   until one actually occurs.
7. **Hardware:** test an original NTSC NES with a Mapper 0 board supplying
   the declared PRG RAM, controller and audio output; inspect real playback,
   input and long-run timing. Neither JSNES nor NEStopia alone proves
   original-hardware compatibility.

## Failure modes and safeguards

| Failure | Detection or prevention |
| --- | --- |
| Drift or wrong beat | Compare absolute compiled note/projectile frames and the exact clock oracle over long runs; forbid a second tempo clock. |
| Off-by-one start/end or pre-roll | Trace frame IDs at tick zero, beat boundaries, rests and fatal frame; distinguish gameplay frame from later OAM display and actual APU write cycle. |
| Excessive writes or CPU overrun | Trace writes/retriggers; enforce compiler density and measured cycle limits; keep audio out of NMI; never silently defer due notes. |
| Wrong pitch, sweep muting, envelope retrigger or clicks | Validate NTSC period tables, initialize sweep/length, test repeated notes and triangle stop, trace high-register writes and listen. |
| Channel conflict or stale restore | Single driver owns registers and `$4015` shadow; reject same-channel overlaps; later effects restore current music state. |
| DMC/controller corruption or OAM interference | DMC disabled initially; before enabling, implement and validate a DMC-safe poll and DMA budget on hardware, not JSNES alone. |
| Audio after death, fault, or stream end | Tests assert one-time mute and no further note-ons; the old free-running muted test was removed. |
| Emulator/browser discrepancy or autoplay block | Separate register traces, sample analysis, user-gesture audio and manual listening; cross-check NEStopia and hardware. |

## Incremental implementation roadmap

D1 is implemented. Each later milestone requires separate authorization,
full gameplay regression, compiled-ROM tests and measured frame/vblank budgets.

| Step | Scope | Required evidence and boundary |
| --- | --- | --- |
| D1 | **Implemented:** replace the muted test with one pulse, fixed timbre and a precompiled deterministic melody driven by `musical_frame`; no effects or DMC. | JSNES register/sample, fault, timing and heavy-frame tests pass; manual listening, NEStopia and hardware remain unverified. |
| D2 | Add pulse 2, triangle, noise, bounded instruments/articulation and offline music compilation; no SFX/DMC. | Multi-channel/retrigger/overlap rejection, pitch, sample and hardware-register tests; establish a measured safe density and full CPU/PPU margin. |
| D3 | Compile music and projectile streams from one fixed-tempo IR and common pre-roll; no MusicXML parser. | Exact long-run cross-stream alignment, all arrival paths, compilation limits, heavy gameplay and audio timing; no gameplay changes. |
| D4 | Add separately approved SFX arbitration and optimize only measured hotspots; DMC still requires separate approval. | Priority/restore/termination tests, no timing interference, full heavy-frame/vblank measurements and listening. |

## Open decisions

- Song length and note density after actual ROM/CPU measurements; whether
  pattern compression or an external engine is ever justified.
- Final instruments, tuning and acceptable audible/display/input latency;
  whether user calibration is needed.
- Pause/resume, loop/end presentation, audio behavior on detected faults,
  effects priorities and channel stealing.
- Whether a count-in, DMC, hardware envelopes, or MusicXML import is worth
  its own design and verification effort.

## Hardware references

- NESdev: [APU overview](https://www.nesdev.org/wiki/APU),
  [pulse](https://www.nesdev.org/wiki/APU_Pulse),
  [triangle](https://www.nesdev.org/wiki/APU_Triangle),
  [noise](https://www.nesdev.org/wiki/APU_Noise),
  [DMC](https://www.nesdev.org/wiki/APU_DMC),
  [frame counter](https://www.nesdev.org/wiki/APU_Frame_Counter),
  [mixer](https://www.nesdev.org/wiki/APU_Mixer) and
  [DMA/controller conflict](https://www.nesdev.org/wiki/Controller_reading).
- FamiTone2-family tooling and its documented per-frame update:
  [nesdoug/famitone2d](https://github.com/nesdoug/famitone2d).
