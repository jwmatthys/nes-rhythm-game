#include <conio.h>
#include <nes.h>

#define TILE_BORDER 1
#define TILE_CENTER 2

#define PULSE1_CONTROL (*(volatile unsigned char*)0x4000)
#define PULSE1_SWEEP   (*(volatile unsigned char*)0x4001)
#define PULSE1_TIMER   (*(volatile unsigned char*)0x4002)
#define PULSE1_LENGTH  (*(volatile unsigned char*)0x4003)
#define DMC_OUTPUT     (*(volatile unsigned char*)0x4011)
#define APU_STATUS     (*(volatile unsigned char*)0x4015)
#define APU_FRAME      (*(volatile unsigned char*)0x4017)

#define NOTE_FRAMES 18
#define NOTE_COUNT 4
#define PULSE_SILENT 0xb0

/* NTSC pulse timer periods for C4, E4, G4, and C5. */
static const unsigned int note_periods[NOTE_COUNT] = {427, 338, 284, 213};

static void start_note(unsigned char note)
{
    unsigned int period = note_periods[note];

    PULSE1_TIMER = (unsigned char)period;
    PULSE1_LENGTH = 0x08 | (unsigned char)(period >> 8);
    PULSE1_CONTROL = PULSE_SILENT | 3;
}

int main(void)
{
    unsigned char x;
    unsigned char y;
    unsigned char note = 0;
    unsigned char note_frame = 0;

    APU_STATUS = 0;
    APU_FRAME = 0x40;
    DMC_OUTPUT = 0;
    PULSE1_CONTROL = PULSE_SILENT;
    PULSE1_SWEEP = 0x08;
    APU_STATUS = 0x01;

    /* The runtime's initial clear requests OAM DMA on the next NMI. */
    waitvsync();
    bgcolor(COLOR_BLUE);

    for (y = 5; y <= 22; ++y) {
        gotoxy(5, y);
        for (x = 5; x <= 26; ++x) {
            if (y == 5 || y == 22 || x == 5 || x == 26) {
                cputc(TILE_BORDER);
            } else if (x >= 14 && x <= 17 && y >= 12 && y <= 15) {
                cputc(TILE_CENTER);
            } else {
                cputc(0);
            }
        }
    }

    start_note(note);

    for (;;) {
        waitvsync();
        ++note_frame;
        if (note_frame == NOTE_FRAMES) {
            note_frame = 0;
            ++note;
            if (note > NOTE_COUNT) {
                note = 0;
            }
            if (note < NOTE_COUNT) {
                start_note(note);
            }
        } else if (note < NOTE_COUNT) {
            if (note_frame == 1) {
                PULSE1_CONTROL = PULSE_SILENT | 6;
            } else if (note_frame == NOTE_FRAMES - 2) {
                PULSE1_CONTROL = PULSE_SILENT | 3;
            } else if (note_frame == NOTE_FRAMES - 1) {
                PULSE1_CONTROL = PULSE_SILENT;
            }
        }
    }
}
