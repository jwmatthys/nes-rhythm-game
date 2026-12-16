.include "zeropage.inc"

.export _ppu_queue, _ppu_queue_bar_pair
.import popax, ppubuf_put

.segment "CODE"

; __fastcall__: value in A, address on the C stack.
_ppu_queue:
    pha
    jsr popax
    tay
    pla
    jmp ppubuf_put

; Two adjacent byte arguments are popped together; ppubuf_put uses tmp4.
_ppu_queue_bar_pair:
    sta tmp2
    jsr popax
    stx tmp1
    sta tmp3
    txa
    clc
    adc #$40
    tay
    ldx #$20
    lda tmp3
    jsr ppubuf_put
    lda #$5f
    sec
    sbc tmp1
    tay
    ldx #$20
    lda tmp2
    jmp ppubuf_put
