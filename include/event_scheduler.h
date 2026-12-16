#ifndef EVENT_SCHEDULER_H
#define EVENT_SCHEDULER_H

#include <stdint.h>

#define EVENT_SCHEDULER_FULL 1
#define EVENT_SCHEDULER_LATE 2

extern const unsigned char event_song_bpm;
extern const uint32_t event_song_preroll;
extern const uint16_t event_song_count;
extern const unsigned char event_song_data[];
extern uint16_t event_remaining;
extern unsigned char event_scheduler_fault;

void event_scheduler_init(void);
void event_scheduler_step(void);

#endif
