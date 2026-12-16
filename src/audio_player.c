#include "audio_player.h"
#include "event_scheduler.h"

#define PULSE1_CONTROL (*(volatile unsigned char*)0x4000)
#define PULSE1_SWEEP   (*(volatile unsigned char*)0x4001)
#define PULSE2_CONTROL (*(volatile unsigned char*)0x4004)
#define PULSE2_SWEEP   (*(volatile unsigned char*)0x4005)
#define TRIANGLE_CONTROL (*(volatile unsigned char*)0x4008)
#define NOISE_CONTROL  (*(volatile unsigned char*)0x400c)
#define DMC_OUTPUT     (*(volatile unsigned char*)0x4011)
#define APU_STATUS     (*(volatile unsigned char*)0x4015)
#define APU_FRAME      (*(volatile unsigned char*)0x4017)

extern const unsigned char audio_song_bpm;
extern const unsigned long audio_song_preroll;
extern const unsigned char audio_song_end[];

unsigned char audio_player_fault;
unsigned char audio_remaining;
unsigned char audio_playing;
unsigned char audio_sounding;
const unsigned char* audio_next_event;

unsigned char audio_validate_song(void);

void audio_player_init(void)
{
    APU_STATUS = 0;
    APU_FRAME = 0x40;
    DMC_OUTPUT = 0;
    PULSE1_CONTROL = 0x30;
    PULSE2_CONTROL = 0x30;
    PULSE1_SWEEP = 0x08;
    PULSE2_SWEEP = 0x08;
    TRIANGLE_CONTROL = 0xff;
    NOISE_CONTROL = 0x30;
    audio_player_fault = 0;
    audio_sounding = 0;
    audio_playing = 0;
    if (event_song_bpm != audio_song_bpm || event_song_preroll != audio_song_preroll) {
        audio_player_fault = AUDIO_FAULT_CHART;
        return;
    }
    if (!audio_song_count ||
        (unsigned int)(audio_song_end - audio_song_data) != (unsigned int)audio_song_count * 8 ||
        !audio_validate_song()) {
        audio_player_fault = AUDIO_FAULT_INVALID;
        return;
    }
    audio_next_event = audio_song_data;
    audio_remaining = audio_song_count;
    APU_STATUS = 0x0b;
    audio_playing = 1;
}
