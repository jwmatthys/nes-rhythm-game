#include "projectiles.h"
#include <stddef.h>

#define OAM_SHADOW ((unsigned char*)0x0200)
#define HULL_OUTER_RADIUS 16
#define HULL_INNER_RADIUS 13
#define INTERCEPTION_RADIUS 6
#define OUTER_HULL_DAMAGE 5
#define INNER_HULL_DAMAGE 5

typedef char ProjectileSpriteLayoutCheck[
    sizeof(Projectile) == 6 &&
    offsetof(Projectile, state) == 0 &&
    offsetof(Projectile, color) == 1 &&
    offsetof(Projectile, direction) == 2 &&
    offsetof(Projectile, position) == 4 &&
    offsetof(Projectile, sprite) == 5 &&
    PROJECTILE_OUTBOUND == 3 ? 1 : -1];

Projectile projectiles[PROJECTILE_LIMIT];
const unsigned char* projectile_events[PROJECTILE_LIMIT];
unsigned char interception_tolerance = 2;
extern const unsigned char hull_colors[32];

/* Distance-indexed offsets, rounded from 473/512 and 196/512. */
const unsigned char major_offset[135] = {
    0, 1, 2, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    15, 16, 17, 18, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
    30, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 42, 43,
    44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 55, 56, 57, 58,
    59, 60, 61, 62, 63, 64, 65, 66, 67, 67, 68, 69, 70, 71, 72, 73,
    74, 75, 76, 77, 78, 79, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88,
    89, 90, 91, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103,
    103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 115, 116, 117,
    118, 119, 120, 121, 122, 123, 124
};
const unsigned char minor_offset[135] = {
    0, 0, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 5, 5, 5, 6,
    6, 7, 7, 7, 8, 8, 8, 9, 9, 10, 10, 10, 11, 11, 11, 12,
    12, 13, 13, 13, 14, 14, 15, 15, 15, 16, 16, 16, 17, 17, 18, 18,
    18, 19, 19, 20, 20, 20, 21, 21, 21, 22, 22, 23, 23, 23, 24, 24,
    25, 25, 25, 26, 26, 26, 27, 27, 28, 28, 28, 29, 29, 29, 30, 30,
    31, 31, 31, 32, 32, 33, 33, 33, 34, 34, 34, 35, 35, 36, 36, 36,
    37, 37, 38, 38, 38, 39, 39, 39, 40, 40, 41, 41, 41, 42, 42, 42,
    43, 43, 44, 44, 44, 45, 45, 46, 46, 46, 47, 47, 47, 48, 48, 49,
    49, 49, 50, 50, 51, 51, 51
};

void __fastcall__ update_projectile_sprite(const Projectile* projectile);

static void deactivate_projectile(Projectile* projectile)
{
    projectile->state = PROJECTILE_INACTIVE;
    OAM_SHADOW[projectile->sprite << 2] = 0xff;
}

static unsigned char advance_projectile(Projectile* projectile,
                                        unsigned char hull_orientation)
{
    if (projectile->state == PROJECTILE_APPROACHING &&
        projectile->position <= HULL_OUTER_RADIUS + projectile->speed) {
        if (projectile->color !=
            hull_colors[(hull_orientation & 3) * 8 + projectile->direction]) {
            deactivate_projectile(projectile);
            return OUTER_HULL_DAMAGE;
        }
        projectile->state = PROJECTILE_INSIDE;
    }

    if (projectile->state == PROJECTILE_OUTBOUND) {
        if (projectile->position + projectile->speed >= HULL_INNER_RADIUS) {
            deactivate_projectile(projectile);
            return INNER_HULL_DAMAGE;
        }
        projectile->position += projectile->speed;
    } else if (projectile->position <= projectile->speed) {
        projectile->position = projectile->speed - projectile->position;
        projectile->state = PROJECTILE_OUTBOUND;
    } else {
        projectile->position -= projectile->speed;
    }
    update_projectile_sprite(projectile);
    return 0;
}

unsigned char projectile_spawn(unsigned char direction, unsigned char color,
                               unsigned char speed, const unsigned char* event)
{
    unsigned char i;
    Projectile* projectile;

    for (i = 0; i < PROJECTILE_LIMIT; ++i) {
        projectile = &projectiles[i];
        if (projectile->state == PROJECTILE_INACTIVE) {
            projectile->state = PROJECTILE_APPROACHING;
            projectile->color = color;
            projectile->direction = direction;
            projectile->speed = speed;
            projectile->position = ((direction + 1) & 2) ? 125 : 134;
            projectile->sprite = i;
            projectile_events[i] = event;
            update_projectile_sprite(projectile);
            return 1;
        }
    }
    return 0;
}

unsigned char __fastcall__ interception_set_tolerance(unsigned char frames)
{
    if (frames < 1 || frames > 3) {
        return 0;
    }
    interception_tolerance = frames;
    return 1;
}

unsigned char __fastcall__ target_is_perfect(const unsigned char* event);

unsigned char projectiles_intercept(void)
{
    unsigned char i;
    unsigned char result = 0;
    Projectile* projectile;

    for (i = 0; i < PROJECTILE_LIMIT; ++i) {
        projectile = &projectiles[i];
        if ((projectile->state == PROJECTILE_INSIDE ||
             projectile->state == PROJECTILE_OUTBOUND) &&
            projectile->position <= INTERCEPTION_RADIUS) {
            if (target_is_perfect(projectile_events[i])) {
                result |= INTERCEPTION_PERFECT;
            }
            deactivate_projectile(projectile);
            result |= INTERCEPTION_HIT;
        }
    }
    return result;
}

unsigned char projectiles_step(unsigned char hull_orientation)
{
    unsigned char i;
    unsigned char damage = 0;
    for (i = 0; i < PROJECTILE_LIMIT; ++i) {
        if (projectiles[i].state != PROJECTILE_INACTIVE) {
            damage += advance_projectile(&projectiles[i], hull_orientation);
        }
    }
    return damage;
}
