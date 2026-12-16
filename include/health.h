#ifndef HEALTH_H
#define HEALTH_H

#define HEALTH_MAX 100

void health_init(void);
void __fastcall__ health_damage(unsigned char amount);
void __fastcall__ health_restore(unsigned char amount);
unsigned char health_get(void);

#endif
