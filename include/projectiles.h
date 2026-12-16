#ifndef PROJECTILES_H
#define PROJECTILES_H

#define PROJECTILE_LIMIT 8
#define PROJECTILE_INACTIVE 0
#define PROJECTILE_APPROACHING 1
#define PROJECTILE_INSIDE 2
#define PROJECTILE_OUTBOUND 3
#define INTERCEPTION_HIT 1
#define INTERCEPTION_PERFECT 2

typedef struct {
    unsigned char state;
    unsigned char color;
    unsigned char direction;
    unsigned char speed;
    unsigned char position;
    unsigned char sprite;
} Projectile;

extern Projectile projectiles[PROJECTILE_LIMIT];
extern const unsigned char* projectile_events[PROJECTILE_LIMIT];

unsigned char projectile_spawn(unsigned char direction, unsigned char color,
                               unsigned char speed, const unsigned char* event);
unsigned char __fastcall__ interception_set_tolerance(unsigned char frames);
unsigned char projectiles_intercept(void);
unsigned char projectiles_step(unsigned char hull_orientation);

#endif
