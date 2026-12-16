#include <nes.h>
#include <time.h>
#include "health.h"
#include "musical_clock.h"
#include "projectiles.h"

#define PULSE1_CONTROL (*(volatile unsigned char*)0x4000)
#define PULSE1_SWEEP   (*(volatile unsigned char*)0x4001)
#define PULSE1_TIMER   (*(volatile unsigned char*)0x4002)
#define PULSE1_LENGTH  (*(volatile unsigned char*)0x4003)
#define DMC_OUTPUT     (*(volatile unsigned char*)0x4011)
#define APU_STATUS     (*(volatile unsigned char*)0x4015)
#define APU_FRAME      (*(volatile unsigned char*)0x4017)
#define CONTROLLER1    (*(volatile unsigned char*)0x4016)
#define PPU_CONTROL    (*(volatile unsigned char*)0x2000)
#define OAM_ADDRESS    (*(volatile unsigned char*)0x2003)
#define OAM_DMA        (*(volatile unsigned char*)0x4014)
#define PPU_SCROLL     (*(volatile unsigned char*)0x2005)
#define PPU_ADDRESS    (*(volatile unsigned char*)0x2006)
#define PPU_DATA       (*(volatile unsigned char*)0x2007)

#define NOTE_FRAMES 18
#define NOTE_COUNT 4
#define PULSE_SILENT 0xb0
#define FLASH_FRAMES 6
#define LASER_FRAMES 3
#define SHOT_COST 1
#define CROSSHAIR_TILE 50
#define LASER_CORNER_TILE 70
#define LASER_NEAR_TILE 86
#define LASER_FULL_TILE 90
#define PALETTE_WHITE 1
#define PALETTE_NORMAL 2
#define BAR_BLANK_TILE 0x20
#define BAR_FULL_TILE 55
#define BAR_LEFT_BASE 62

void __fastcall__ ppu_queue(unsigned int address, unsigned char value);
extern const unsigned char star_count;
extern const unsigned int star_addresses[];
extern const unsigned char star_tiles[];
extern const unsigned char star_attributes[64];

unsigned char ship_orientation;

static const unsigned int hull_addresses[12] = {
    0x21ae, 0x21af, 0x21b0, 0x21b1,
    0x21ce, 0x21d1, 0x21ee, 0x21f1,
    0x220e, 0x220f, 0x2210, 0x2211
};
static const unsigned int crosshair_addresses[4] = {
    0x21cf, 0x21d0, 0x21ef, 0x21f0
};
static const unsigned char corner_indices[4] = {0, 3, 8, 11};

/* NTSC pulse timer periods for C4, E4, G4, and C5. */
static const unsigned int note_periods[NOTE_COUNT] = {427, 338, 284, 213};

static unsigned char read_controller(void)
{
    unsigned char i;
    unsigned char buttons = 0;

    CONTROLLER1 = 1;
    CONTROLLER1 = 0;
    for (i = 0; i < 8; ++i) {
        buttons = (buttons << 1) | (CONTROLLER1 & 1);
    }
    return buttons;
}

static void queue_hull(unsigned char laser)
{
    unsigned char i;
    unsigned char corner = 0;
    unsigned char arrangement = ship_orientation & 3;
    unsigned char tile = 1 + arrangement * 12;

    if (tile >= 0x20) {
        ++tile;
    }
    for (i = 0; i < 12; ++i) {
        if (tile == 0x20) {
            ++tile;
        }
        if (laser && i == corner_indices[corner]) {
            ppu_queue(hull_addresses[i], LASER_CORNER_TILE + arrangement * 4 + corner);
            ++corner;
        } else {
            ppu_queue(hull_addresses[i], tile);
        }
        ++tile;
    }
}

static void queue_laser_corners(unsigned char laser)
{
    unsigned char i;
    unsigned char index;
    unsigned char arrangement = ship_orientation & 3;
    unsigned char tile;

    for (i = 0; i < 4; ++i) {
        index = corner_indices[i];
        tile = 1 + arrangement * 12 + index;
        if (tile >= 0x20) {
            ++tile;
        }
        if (laser) {
            tile = LASER_CORNER_TILE + arrangement * 4 + i;
        }
        ppu_queue(hull_addresses[index], tile);
    }
}

static void queue_crosshair(unsigned char tile)
{
    unsigned char i;

    for (i = 0; i < 4; ++i) {
        ppu_queue(crosshair_addresses[i], tile + i);
    }
}

static void start_note(unsigned char note)
{
    unsigned int period = note_periods[note];

    PULSE1_TIMER = (unsigned char)period;
    PULSE1_LENGTH = 0x08 | (unsigned char)(period >> 8);
    PULSE1_CONTROL = PULSE_SILENT | 3;
}

static void finish_palette_update(void)
{
    /* Leave palette RAM through $3f00 to avoid NTSC palette corruption. */
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0;
    PPU_ADDRESS = 0;
    PPU_ADDRESS = 0;
    PPU_SCROLL = 0;
    PPU_SCROLL = 0;
}

static void set_initial_palette(void)
{
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0;
    PPU_DATA = 0x0f;
    PPU_DATA = 0x16;
    PPU_DATA = 0x21;
    PPU_DATA = 0x30;
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x05;
    PPU_DATA = 0x2a;
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x09;
    PPU_DATA = 0x00;
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x11;
    PPU_DATA = 0x16;
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x15;
    PPU_DATA = 0x21;
    finish_palette_update();
}

static void set_hull_palette(unsigned char white)
{
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x01;
    PPU_DATA = white ? 0x30 : 0x16;
    PPU_DATA = white ? 0x30 : 0x21;
    finish_palette_update();
}

static unsigned char bar_left_tile(unsigned char column, unsigned char edge)
{
    unsigned char x = column << 3;

    if (edge >= x + 8) {
        return BAR_BLANK_TILE;
    }
    if (edge <= x) {
        return BAR_FULL_TILE;
    }
    return BAR_FULL_TILE + x + 8 - edge;
}

static unsigned char bar_right_tile(unsigned char left_tile)
{
    if (left_tile > BAR_FULL_TILE) {
        return left_tile + (BAR_LEFT_BASE - BAR_FULL_TILE);
    }
    return left_tile;
}

static void queue_health_bar(unsigned char previous, unsigned char current)
{
    unsigned char old_edge = 128 - previous;
    unsigned char new_edge = 128 - current;
    unsigned char first = (old_edge < new_edge ? old_edge : new_edge) >> 3;
    unsigned char last = (old_edge > new_edge ? old_edge : new_edge) >> 3;
    unsigned char column;
    unsigned char old_tile;
    unsigned char new_tile;

    if (last > 15) {
        last = 15;
    }
    for (column = first; column <= last; ++column) {
        old_tile = bar_left_tile(column, old_edge);
        new_tile = bar_left_tile(column, new_edge);
        if (old_tile != new_tile) {
            ppu_queue(0x2040 + column, new_tile);
            ppu_queue(0x2040 + 31 - column, bar_right_tile(new_tile));
        }
    }
}

static void initialize_stars(void)
{
    unsigned char i;
    unsigned char queued = 0;

    for (i = 0; i < 64; ++i) {
        if (star_attributes[i] != 0) {
            ppu_queue(0x23c0 + i, star_attributes[i]);
            if (++queued == 24) {
                waitvsync();
                queued = 0;
            }
        }
    }
    for (i = 0; i < star_count; ++i) {
        ppu_queue(star_addresses[i], star_tiles[i]);
        if (++queued == 24) {
            waitvsync();
            queued = 0;
        }
    }
    if (queued != 0) {
        waitvsync();
    }
}

int main(void)
{
    unsigned char i;
    unsigned char buttons;
    unsigned char directions;
    unsigned char pressed;
    unsigned char previous_buttons = 0;
    unsigned char note = 0;
    unsigned char note_frame = 0;
    unsigned char demo_frame = 0;
    unsigned char demo_event = 0;
    unsigned char flash_frames = 0;
    unsigned char laser_frames = 0;
    unsigned char laser_stage = 0;
    unsigned char previous_laser_stage;
    unsigned char hull_changed;
    unsigned char intercepted;
    unsigned char shot_damage;
    unsigned char palette_update = 0;
    unsigned char displayed_health = HEALTH_MAX;
    unsigned char damage;
    unsigned char current_health;
    unsigned char game_over = 0;
    unsigned char active_frame;
    unsigned int previous_vblank;
    unsigned int current_vblank;

    health_init();
    APU_STATUS = 0;
    APU_FRAME = 0x40;
    DMC_OUTPUT = 0;
    PULSE1_CONTROL = PULSE_SILENT;
    PULSE1_SWEEP = 0x08;
    /* Keep pulse 1 disabled while preserving the frame-timed test sequence. */

    /* The runtime's initial clear requests OAM DMA on the next NMI. */
    waitvsync();
    PPU_CONTROL = 0x80;
    set_initial_palette();
    ppu_queue(0x23c0, 0x40);
    for (i = 1; i < 7; ++i) {
        ppu_queue(0x23c0 + i, 0x50);
    }
    ppu_queue(0x23c7, 0x10);
    queue_crosshair(CROSSHAIR_TILE);
    queue_hull(0);
    waitvsync();
    queue_health_bar(0, HEALTH_MAX);
    waitvsync();
    initialize_stars();
    start_note(note);
    musical_clock_init(MUSICAL_DEFAULT_BPM);
    previous_vblank = (unsigned int)clock();

    for (;;) {
        waitvsync();
        /* cc65's NMI restores 8x16 sprites; select 8x8 before rendering. */
        PPU_CONTROL = 0x80;
        /* cc65's NMI flushes VRAM instead of DMA, so transfer OAM after it. */
        OAM_ADDRESS = 0;
        OAM_DMA = 2;
        if (palette_update != 0) {
            set_hull_palette(palette_update == PALETTE_WHITE);
            palette_update = 0;
        }
        current_vblank = (unsigned int)clock();
        musical_clock_observe(current_vblank - previous_vblank);
        previous_vblank = current_vblank;
        if (health_get() == 0) {
            game_over = 1;
        }
        active_frame = !game_over;
        damage = 0;
        shot_damage = 0;
        intercepted = 0;
        hull_changed = 0;
        previous_laser_stage = laser_stage;
        if (laser_frames != 0) {
            --laser_frames;
        }
        if (!game_over) {
            buttons = read_controller() &
                (JOY_LEFT_MASK | JOY_RIGHT_MASK | JOY_BTN_A_MASK);
            pressed = buttons & ~previous_buttons;
            previous_buttons = buttons;
            directions = buttons & (JOY_LEFT_MASK | JOY_RIGHT_MASK);
            if (directions == JOY_LEFT_MASK && (pressed & JOY_LEFT_MASK)) {
                ship_orientation = (ship_orientation + 7) & 7;
                hull_changed = 1;
            } else if (directions == JOY_RIGHT_MASK && (pressed & JOY_RIGHT_MASK)) {
                ship_orientation = (ship_orientation + 1) & 7;
                hull_changed = 1;
            }
            if (pressed & JOY_BTN_A_MASK) {
                intercepted = projectiles_intercept();
                laser_frames = LASER_FRAMES;
                if (intercepted == 0) {
                    shot_damage = SHOT_COST;
                }
            }
            damage = projectiles_step(ship_orientation);
            if (damage != 0 || shot_damage != 0) {
                health_damage(damage + shot_damage);
                if (health_get() == 0) {
                    game_over = 1;
                }
            }
        }
        laser_stage = laser_frames == LASER_FRAMES ? 1 : (laser_frames != 0 ? 2 : 0);
        if (hull_changed) {
            queue_hull(laser_stage != 0);
        } else if ((laser_stage == 0) != (previous_laser_stage == 0)) {
            queue_laser_corners(laser_stage != 0);
        }
        if (laser_stage != previous_laser_stage) {
            queue_crosshair(laser_stage == 1 ? LASER_NEAR_TILE :
                            laser_stage == 2 ? LASER_FULL_TILE : CROSSHAIR_TILE);
        }
        if (damage != 0) {
            if (flash_frames == 0) {
                palette_update = PALETTE_WHITE;
            }
            flash_frames = FLASH_FRAMES;
        } else if (flash_frames != 0 && --flash_frames == 0) {
            palette_update = PALETTE_NORMAL;
        }
        if (!game_over) {
            if (demo_frame == 0) {
                if (projectile_spawn(demo_event & 7,
                                     (demo_event ^ (demo_event >> 3)) & 1,
                                     1 + (demo_event >> 3))) {
                    demo_event = (demo_event + 1) & 31;
                }
            }
            if (++demo_frame == 18) {
                demo_frame = 0;
            }
        }
        current_health = health_get();
        if (current_health != displayed_health) {
            queue_health_bar(displayed_health, current_health);
            displayed_health = current_health;
        }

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
        if (active_frame) {
            musical_clock_advance();
        }
    }
}
