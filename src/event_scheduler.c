#include "event_scheduler.h"
#include "musical_clock.h"
#include "projectiles.h"

#define EVENT_SIZE 11

uint16_t event_remaining;
unsigned char event_scheduler_fault;
static const unsigned char* next_event;
static uint32_t next_frame;

static void read_next_frame(void)
{
    next_frame = (uint32_t)next_event[0] |
                 ((uint32_t)next_event[1] << 8) |
                 ((uint32_t)next_event[2] << 16) |
                 ((uint32_t)next_event[3] << 24);
}

void event_scheduler_init(void)
{
    next_event = event_song_data;
    event_remaining = event_song_count;
    event_scheduler_fault = 0;
    if (event_remaining != 0) {
        read_next_frame();
    }
}

void event_scheduler_step(void)
{
    unsigned char packed;

    if (event_scheduler_fault != 0 || musical_clock_fault != 0) {
        return;
    }
    while (event_remaining != 0 && musical_frame >= next_frame) {
        if (musical_frame != next_frame) {
            event_scheduler_fault = EVENT_SCHEDULER_LATE;
            return;
        }
        packed = next_event[10];
        if (!projectile_spawn(packed & 7, (packed >> 3) & 1, ((packed >> 4) & 3) + 1,
                              next_event)) {
            event_scheduler_fault = EVENT_SCHEDULER_FULL;
            return;
        }
        next_event += EVENT_SIZE;
        --event_remaining;
        if (event_remaining != 0) {
            read_next_frame();
        }
    }
}
