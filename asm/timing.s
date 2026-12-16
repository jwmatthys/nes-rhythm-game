.include "zeropage.inc"

.export _target_is_perfect
.import _musical_frame, _musical_clock_fault, _interception_tolerance

.segment "CODE"

; Compare the unsigned 32-bit target and transport without wrapping at either end.
_target_is_perfect:
    sta ptr1
    stx ptr1+1
    ora ptr1+1
    beq no_match
    lda _musical_clock_fault
    bne no_match
    ldy #6
    sec
    lda (ptr1),y
    sbc _musical_frame
    sta tmp1
    iny
    lda (ptr1),y
    sbc _musical_frame+1
    sta tmp2
    iny
    lda (ptr1),y
    sbc _musical_frame+2
    sta tmp3
    iny
    lda (ptr1),y
    sbc _musical_frame+3
    bcc negative
    ora tmp2
    ora tmp3
    bne no_match
    lda _interception_tolerance
    cmp tmp1
    bcs match
    bcc no_match
negative:
    and tmp2
    and tmp3
    cmp #$ff
    bne no_match
    lda #0
    sec
    sbc _interception_tolerance
    cmp tmp1
    bcc match
    beq match
no_match:
    lda #0
    tax
    rts
match:
    lda #1
    ldx #0
    rts
