#include "musical_clock.h"

#define FRAME_RATE_DENOMINATOR 655171UL
#define QUARTER_FRAME_NUMERATOR 2362500000UL
#define TICK_FRAME_NUMERATOR 24609375UL

uint32_t musical_frame;
uint32_t musical_beat;
unsigned char musical_beat_boundary;
unsigned char musical_bpm;
unsigned char musical_clock_fault;
unsigned char musical_conversion_status;

static uint32_t phase;
static uint32_t increment;
static uint32_t origin;
static uint32_t preroll_window_start;
static uint32_t recent_limit;
static uint32_t upcoming_limit;

unsigned char __fastcall__ musical_clock_init(unsigned char bpm)
{
    musical_bpm = bpm;
    origin = 0;
    preroll_window_start = 0;
    if (bpm == 0) {
        musical_clock_reset();
        return 0;
    }
    increment = (uint32_t)bpm * FRAME_RATE_DENOMINATOR;
    recent_limit = increment << 2;
    upcoming_limit = QUARTER_FRAME_NUMERATOR - increment - increment - increment;
    musical_clock_reset();
    return 1;
}

void musical_clock_reset(void)
{
    musical_frame = 0;
    musical_beat = 0;
    musical_beat_boundary = origin == 0;
    musical_conversion_status = MUSICAL_CONVERSION_OK;
    if (musical_bpm == 0) {
        musical_clock_fault = MUSICAL_CLOCK_INVALID_TEMPO;
        return;
    }
    musical_clock_fault = 0;
    phase = (increment - 1) / 2;
}

void __fastcall__ musical_clock_set_origin(uint32_t frame)
{
    origin = frame;
    preroll_window_start = frame > 3 ? frame - 3 : 0;
    musical_clock_reset();
}

void __fastcall__ musical_clock_observe(uint16_t elapsed_vblanks)
{
    if (elapsed_vblanks != 1) {
        musical_clock_fault |= MUSICAL_CLOCK_OVERRUN;
    }
}

void musical_clock_advance(void)
{
    if (musical_clock_fault != 0) {
        return;
    }
    if (musical_frame == UINT32_MAX) {
        musical_clock_fault |= MUSICAL_CLOCK_EXHAUSTED;
        return;
    }
    ++musical_frame;
    if (musical_frame <= origin) {
        musical_beat_boundary = musical_frame == origin;
        return;
    }
    phase += increment;
    musical_beat_boundary = 0;
    if (phase >= QUARTER_FRAME_NUMERATOR) {
        phase -= QUARTER_FRAME_NUMERATOR;
        ++musical_beat;
        musical_beat_boundary = 1;
    }
}

static unsigned char rotation_near_frame_limit(void)
{
    uint32_t remaining = UINT32_MAX - musical_frame;
    uint32_t distance = QUARTER_FRAME_NUMERATOR - phase;
    unsigned char frames;

    for (frames = 1; frames <= remaining; ++frames) {
        if (distance <= increment) {
            return 1;
        }
        distance -= increment;
    }
    return 0;
}

unsigned char musical_rotation_perfect(void)
{
    if (musical_clock_fault != 0) {
        return 0;
    }
    if (musical_frame < preroll_window_start) {
        return 0;
    }
    if (musical_frame < origin) {
        return 1;
    }
    if (phase < recent_limit) {
        return 1;
    }
    if (phase < upcoming_limit) {
        return 0;
    }
    if (musical_frame <= UINT32_MAX - 3) {
        return 1;
    }
    return rotation_near_frame_limit();
}

/* Binary multiply/divide avoids a 64-bit intermediate on cc65. */
static uint32_t convert(uint32_t value, uint32_t numerator, uint32_t denominator)
{
    uint32_t whole;
    uint32_t fraction;
    uint32_t remainder = 0;
    uint32_t result = 0;
    unsigned char i;

    musical_conversion_status = MUSICAL_CONVERSION_OK;
    if (musical_bpm == 0) {
        musical_conversion_status = MUSICAL_CONVERSION_INVALID_TEMPO;
        return UINT32_MAX;
    }
    whole = numerator / denominator;
    fraction = numerator % denominator;
    for (i = 0; i < 32; ++i) {
        unsigned char bit = (value & 0x80000000UL) != 0;
        value <<= 1;
        if (result & 0x80000000UL) {
            musical_conversion_status = MUSICAL_CONVERSION_OVERFLOW;
            return UINT32_MAX;
        }
        result <<= 1;
        remainder <<= 1;
        if (bit) {
            if (UINT32_MAX - result < whole) {
                musical_conversion_status = MUSICAL_CONVERSION_OVERFLOW;
                return UINT32_MAX;
            }
            result += whole;
            remainder += fraction;
        }
        while (remainder >= denominator) {
            remainder -= denominator;
            if (result == UINT32_MAX) {
                musical_conversion_status = MUSICAL_CONVERSION_OVERFLOW;
                return UINT32_MAX;
            }
            ++result;
        }
    }
    if (remainder * 2 >= denominator) {
        if (result == UINT32_MAX) {
            musical_conversion_status = MUSICAL_CONVERSION_OVERFLOW;
            return UINT32_MAX;
        }
        ++result;
    }
    return result;
}

uint32_t __fastcall__ musical_ticks_to_frames(uint32_t ticks)
{
    return convert(ticks, TICK_FRAME_NUMERATOR, increment);
}

uint32_t __fastcall__ musical_frames_to_ticks(uint32_t frames)
{
    return convert(frames, increment, TICK_FRAME_NUMERATOR);
}
