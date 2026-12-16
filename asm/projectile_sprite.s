.include "zeropage.inc"

.export _update_projectile_sprite
.import _major_offset, _minor_offset

PROJECTILE_TILE = 54
CENTER_SPRITE_X = 124
CENTER_SPRITE_Y = 115
PROJECTILE_OUTBOUND = 3

.segment "CODE"

; __fastcall__ Projectile*: the offsets match the six-byte Projectile structure.
_update_projectile_sprite:
    sta ptr1
    stx ptr1+1
    ldy #5
    lda (ptr1),y
    asl a
    asl a
    tax
    ldy #1
    lda (ptr1),y
    sta $0202,x
    lda #PROJECTILE_TILE
    sta $0201,x

    ldy #2
    lda (ptr1),y
    sta tmp1
    ldy #0
    lda (ptr1),y
    cmp #PROJECTILE_OUTBOUND
    bne direction_ready
    lda tmp1
    eor #4
    sta tmp1
direction_ready:
    ldy #4
    lda (ptr1),y
    tay
    lda _major_offset,y
    sta tmp2
    lda _minor_offset,y
    sta tmp3

    lda tmp1
    clc
    adc #1
    and #2
    beq horizontal
    lda tmp2
    sta tmp4
    lda tmp3
    sta tmp2
    lda tmp4
    sta tmp3
horizontal:
    lda tmp1
    cmp #4
    bcs y_positive
    lda #CENTER_SPRITE_Y
    sec
    sbc tmp3
    jmp y_ready
y_positive:
    lda #CENTER_SPRITE_Y
    clc
    adc tmp3
y_ready:
    sta $0200,x

    lda tmp1
    cmp #2
    bcc x_positive
    cmp #6
    bcs x_positive
    lda #CENTER_SPRITE_X
    sec
    sbc tmp2
    jmp x_ready
x_positive:
    lda #CENTER_SPRITE_X
    clc
    adc tmp2
x_ready:
    sta $0203,x
    rts
