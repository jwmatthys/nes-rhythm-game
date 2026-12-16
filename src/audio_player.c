#include "audio_player.h"
#include "event_scheduler.h"

#define PULSE1_CONTROL (*(volatile unsigned char*)0x4000)
#define PULSE1_SWEEP   (*(volatile unsigned char*)0x4001)
#define DMC_OUTPUT     (*(volatile unsigned char*)0x4011)
#define APU_STATUS     (*(volatile unsigned char*)0x4015)
#define APU_FRAME      (*(volatile unsigned char*)0x4017)

#define PULSE_SILENT 0xb0
#define AUDIO_EVENT_SIZE 8
#define AUDIO_OFF 0
#define AUDIO_ON 1
#define AUDIO_RETRIGGER 2

#define AUDIO_EVENT(frame, opcode, pitch, volume) \
    (frame) & 0xff, ((frame) >> 8) & 0xff, 0, 0, opcode, pitch, 0, volume

/* Absolute 120 BPM quarter-note frames, including the test chart's pre-roll. */
const unsigned char audio_song_data[] = {
    AUDIO_EVENT(134, AUDIO_ON,        0, 8), /* tick 0: C4 */
    AUDIO_EVENT(164, AUDIO_RETRIGGER, 1, 8), /* tick 96: E4 */
    AUDIO_EVENT(194, AUDIO_RETRIGGER, 2, 8), /* tick 192: G4 */
    AUDIO_EVENT(224, AUDIO_RETRIGGER, 2, 8), /* tick 288: G4 */
    AUDIO_EVENT(254, AUDIO_OFF,       0, 0), /* tick 384: rest */
    AUDIO_EVENT(284, AUDIO_ON,        3, 8), /* tick 480: C5 */
    AUDIO_EVENT(314, AUDIO_OFF,       0, 0)  /* tick 576: end */
};
const unsigned char audio_song_count = sizeof(audio_song_data) / AUDIO_EVENT_SIZE;

/* Nearest NTSC pulse periods for C4, E4, G4 and C5. */
const unsigned char audio_period_low[] = {0xab, 0x52, 0x1c, 0xd5};
const unsigned char audio_period_high[] = {0x01, 0x01, 0x01, 0x00};

unsigned char audio_player_fault;
unsigned char audio_remaining;
unsigned char audio_playing;
unsigned char audio_sounding;
const unsigned char* audio_next_event;

void audio_player_init(void)
{
    APU_STATUS = 0;
    APU_FRAME = 0x40;
    DMC_OUTPUT = 0;
    PULSE1_CONTROL = PULSE_SILENT;
    PULSE1_SWEEP = 0x08;
    audio_player_fault = 0;
    audio_sounding = 0;
    audio_playing = 0;
    if (event_song_bpm != 120 || event_song_preroll != 134) {
        audio_player_fault = AUDIO_FAULT_CHART;
        return;
    }
    if (audio_song_count != sizeof(audio_song_data) / AUDIO_EVENT_SIZE) {
        audio_player_fault = AUDIO_FAULT_INVALID;
        return;
    }
    audio_next_event = audio_song_data;
    audio_remaining = audio_song_count;
    APU_STATUS = 1;
    audio_playing = 1;
}
