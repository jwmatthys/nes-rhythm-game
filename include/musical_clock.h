#ifndef MUSICAL_CLOCK_H
#define MUSICAL_CLOCK_H

#include <stdint.h>

#define MUSICAL_TICKS_PER_QUARTER 96
#define MUSICAL_DEFAULT_BPM 120

#define MUSICAL_CLOCK_INVALID_TEMPO 1
#define MUSICAL_CLOCK_OVERRUN 2
#define MUSICAL_CLOCK_EXHAUSTED 4

#define MUSICAL_CONVERSION_OK 0
#define MUSICAL_CONVERSION_INVALID_TEMPO 1
#define MUSICAL_CONVERSION_OVERFLOW 2

extern uint32_t musical_frame;
extern uint32_t musical_beat;
extern unsigned char musical_beat_boundary;
extern unsigned char musical_bpm;
extern unsigned char musical_clock_fault;
extern unsigned char musical_conversion_status;

/* Initialization sets beat zero at frame zero; setting an origin resets the clock. */
unsigned char __fastcall__ musical_clock_init(unsigned char bpm);
void musical_clock_reset(void);
void __fastcall__ musical_clock_set_origin(uint32_t frame);
void __fastcall__ musical_clock_observe(uint16_t elapsed_vblanks);
void musical_clock_advance(void);
unsigned char musical_rotation_perfect(void);
/* On failure these return UINT32_MAX and set musical_conversion_status. */
uint32_t __fastcall__ musical_ticks_to_frames(uint32_t ticks);
uint32_t __fastcall__ musical_frames_to_ticks(uint32_t frames);

#endif
