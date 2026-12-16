#ifndef AUDIO_PLAYER_H
#define AUDIO_PLAYER_H

#define AUDIO_FAULT_INVALID 1
#define AUDIO_FAULT_LATE 2
#define AUDIO_FAULT_CHART 3

extern unsigned char audio_player_fault;
extern const unsigned char audio_song_data[];
extern const unsigned char audio_song_count;

void audio_player_init(void);
void __fastcall__ audio_player_step(unsigned char game_over);

#endif
