#include <nes.h>
#include <time.h>
#include "audio_player.h"
#include "event_scheduler.h"
#include "health.h"
#include "musical_clock.h"
#include "projectiles.h"

#define CONTROLLER1    (*(volatile unsigned char*)0x4016)
#define PPU_CONTROL    (*(volatile unsigned char*)0x2000)
#define OAM_ADDRESS    (*(volatile unsigned char*)0x2003)
#define OAM_DMA        (*(volatile unsigned char*)0x4014)
#define PPU_SCROLL     (*(volatile unsigned char*)0x2005)
#define PPU_ADDRESS    (*(volatile unsigned char*)0x2006)
#define PPU_DATA       (*(volatile unsigned char*)0x2007)

#define FLASH_FRAMES 6
#define LASER_FRAMES 3
#define SHOT_COST 1
#define PERFECT_SHOT_AWARD 6
#define CROSSHAIR_TILE 50
#define LASER_CORNER_TILE 70
#define LASER_NEAR_TILE 86
#define LASER_FULL_TILE 90
#define PALETTE_WHITE 1
#define PALETTE_NORMAL 2
#define BAR_BLANK_TILE 0x20
#define BAR_FULL_TILE 55
#define BAR_LEFT_BASE 62
#define BORDER_TOP_TILE 102
#define BORDER_BOTTOM_TILE 103
#define BORDER_LEFT_TILE 104
#define BORDER_RIGHT_TILE 105
#define BORDER_TOP_LEFT_TILE 106
#define BORDER_TOP_RIGHT_TILE 107
#define BORDER_BOTTOM_LEFT_TILE 108
#define BORDER_BOTTOM_RIGHT_TILE 109
#define BEAT_FLASH_FRAMES 3

void __fastcall__ ppu_queue(unsigned int address, unsigned char value);
void __fastcall__ ppu_queue_bar_pair(unsigned char column, unsigned char tile,
                                    unsigned char right_tile);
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
    PPU_ADDRESS = 0x0d;
    PPU_DATA = 0x00;
    PPU_DATA = 0x0f;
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

static void set_border_palette(unsigned char visible)
{
    PPU_ADDRESS = 0x3f;
    PPU_ADDRESS = 0x0e;
    PPU_DATA = visible ? 0x00 : 0x0f;
    finish_palette_update();
}

static void queue_health_bar(unsigned char previous, unsigned char current)
{
    unsigned char old_edge = 128 - previous;
    unsigned char new_edge = 128 - current;
    unsigned char first = (old_edge < new_edge ? old_edge : new_edge) >> 3;
    unsigned char last = ((old_edge > new_edge ? old_edge : new_edge) - 1) >> 3;
    unsigned char edge_column = new_edge >> 3;
    unsigned char edge_offset = new_edge & 7;
    unsigned char column;
    unsigned char tile;
    unsigned char right_tile;

    if (last > 15) {
        last = 15;
    }
    for (column = first; column <= last; ++column) {
        if (column < edge_column) {
            tile = BAR_BLANK_TILE;
        } else if (column > edge_column || edge_offset == 0) {
            tile = BAR_FULL_TILE;
        } else {
            tile = BAR_FULL_TILE + 8 - edge_offset;
        }
        right_tile = tile > BAR_FULL_TILE ? tile + (BAR_LEFT_BASE - BAR_FULL_TILE) : tile;
        ppu_queue_bar_pair(column, tile, right_tile);
    }
}

static void startup_wait(void)
{
    waitvsync();
    PPU_CONTROL = 0x80;
    OAM_ADDRESS = 0;
    OAM_DMA = 2;
}

static void initialize_stars(void)
{
    unsigned char i;
    unsigned char queued = 0;

    for (i = 0; i < 64; ++i) {
        if (star_attributes[i] != 0) {
            ppu_queue(0x23c0 + i, star_attributes[i]);
            if (++queued == 24) {
                startup_wait();
                queued = 0;
            }
        }
    }
    for (i = 0; i < star_count; ++i) {
        ppu_queue(star_addresses[i], star_tiles[i]);
        if (++queued == 24) {
            startup_wait();
            queued = 0;
        }
    }
    if (queued != 0) {
        startup_wait();
    }
}

static void initialize_border(void)
{
    unsigned char i;
    unsigned char queued = 0;

    for (i = 0; i < 32; ++i) {
        ppu_queue(0x2000 + i, i == 0 ? BORDER_TOP_LEFT_TILE :
                  i == 31 ? BORDER_TOP_RIGHT_TILE : BORDER_TOP_TILE);
        ppu_queue(0x23a0 + i, i == 0 ? BORDER_BOTTOM_LEFT_TILE :
                  i == 31 ? BORDER_BOTTOM_RIGHT_TILE : BORDER_BOTTOM_TILE);
        queued += 2;
        if (queued == 24) {
            startup_wait();
            queued = 0;
        }
    }
    for (i = 1; i < 29; ++i) {
        ppu_queue(0x2000 + (unsigned int)i * 32, BORDER_LEFT_TILE);
        ppu_queue(0x201f + (unsigned int)i * 32, BORDER_RIGHT_TILE);
        queued += 2;
        if (queued == 24) {
            startup_wait();
            queued = 0;
        }
    }
    if (queued != 0) {
        startup_wait();
    }
}

int main(void)
{
    unsigned char buttons;
    unsigned char directions;
    unsigned char pressed;
    unsigned char previous_buttons = 0;
    unsigned char flash_frames = 0;
    unsigned char laser_frames = 0;
    unsigned char laser_stage = 0;
    unsigned char previous_laser_stage;
    unsigned char hull_changed;
    unsigned char intercepted;
    signed char health_change;
    unsigned char palette_update = 0;
    unsigned char border_frames = 0;
    unsigned char border_visible = 0;
    unsigned char border_next;
    unsigned char displayed_health = HEALTH_MAX;
    unsigned char damage;
    unsigned char current_health;
    unsigned char game_over = 0;
    unsigned char active_frame;
    unsigned int previous_vblank;
    unsigned int current_vblank;

    health_init();
    audio_player_init();

    /* The runtime's initial clear requests OAM DMA on the next NMI. */
    startup_wait();
    set_initial_palette();
    queue_crosshair(CROSSHAIR_TILE);
    queue_hull(0);
    startup_wait();
    queue_health_bar(0, HEALTH_MAX);
    startup_wait();
    initialize_stars();
    initialize_border();
    musical_clock_init(event_song_bpm);
    musical_clock_set_origin(event_song_preroll);
    event_scheduler_init();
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
        if (!game_over && !musical_clock_fault && musical_beat_boundary) {
            border_frames = BEAT_FLASH_FRAMES;
        }
        border_next = border_frames != 0 && !game_over && !musical_clock_fault;
        if (border_frames != 0) {
            --border_frames;
        }
        if (border_next != border_visible) {
            set_border_palette(border_next);
            border_visible = border_next;
        }
        current_vblank = (unsigned int)clock();
        musical_clock_observe(current_vblank - previous_vblank);
        previous_vblank = current_vblank;
        if (health_get() == 0) {
            game_over = 1;
        }
        active_frame = !game_over;
        damage = 0;
        health_change = 0;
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
            if (hull_changed && musical_rotation_perfect()) {
                ++health_change;
            }
            if (pressed & JOY_BTN_A_MASK) {
                intercepted = projectiles_intercept();
                laser_frames = LASER_FRAMES;
                if (intercepted & INTERCEPTION_PERFECT) {
                    health_change += PERFECT_SHOT_AWARD - SHOT_COST;
                } else if (!(intercepted & INTERCEPTION_HIT)) {
                    health_change -= SHOT_COST;
                }
            }
            damage = projectiles_step(ship_orientation);
            health_change -= damage;
            if (health_change < 0) {
                health_damage(-health_change);
                if (health_get() == 0) {
                    game_over = 1;
                }
            } else if (health_change > 0) {
                health_restore(health_change);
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
            event_scheduler_step();
        }
        current_health = health_get();
        if (current_health != displayed_health) {
            queue_health_bar(displayed_health, current_health);
            displayed_health = current_health;
        }

        audio_player_step(game_over);
        if (active_frame) {
            musical_clock_advance();
        }
    }
}
