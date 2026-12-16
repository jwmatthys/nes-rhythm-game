#include "health.h"

unsigned char health_points;

void health_init(void)
{
    health_points = HEALTH_MAX;
}

void __fastcall__ health_damage(unsigned char amount)
{
    if (amount >= health_points) {
        health_points = 0;
    } else {
        health_points -= amount;
    }
}

void __fastcall__ health_restore(unsigned char amount)
{
    if (amount >= HEALTH_MAX - health_points) {
        health_points = HEALTH_MAX;
    } else {
        health_points += amount;
    }
}

unsigned char health_get(void)
{
    return health_points;
}
