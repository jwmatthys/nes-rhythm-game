.include "zeropage.inc"

.export _audio_player_step
.import _audio_player_fault, _audio_remaining, _audio_playing, _audio_sounding
.import _audio_next_event, _audio_period_low, _audio_period_high
.import _musical_frame, _musical_clock_fault, _event_scheduler_fault

.segment "CODE"

; Compare the shared frame with the little-endian ROM timestamp at ptr1.
compare_frame:
    ldy #3
    lda _musical_frame+3
    cmp (ptr1),y
    bne compare_done
    dey
    lda _musical_frame+2
    cmp (ptr1),y
    bne compare_done
    dey
    lda _musical_frame+1
    cmp (ptr1),y
    bne compare_done
    dey
    lda _musical_frame
    cmp (ptr1),y
compare_done:
    rts

; Fastcall argument A is game_over. The stream admits one action per frame.
_audio_player_step:
    ldx _audio_playing
    bne :+
    rts
:
    ora _musical_clock_fault
    ora _event_scheduler_fault
    beq :+
    jmp stop
:
    lda _audio_next_event
    sta ptr1
    lda _audio_next_event+1
    sta ptr1+1
    jsr compare_frame
    bcs :+
    rts
:
    beq :+
    jmp late
:

    ldy #4
    lda (ptr1),y
    cmp #3
    bcc :+
    jmp invalid
:
    tax
    lda _audio_remaining
    cmp #1
    bne :+
    cpx #0
    beq :+
    jmp invalid
:
    iny
    lda (ptr1),y
    sta tmp1
    iny
    lda (ptr1),y
    beq :+
    jmp invalid
:
    iny
    lda (ptr1),y
    sta tmp2
    cpx #0
    bne note
    ora tmp1
    bne invalid
    lda _audio_sounding
    beq invalid
    lda #$b0
    sta $4000
    lda #0
    sta _audio_sounding
    beq advance

note:
    cmp #1
    bcc invalid
    cmp #16
    bcs invalid
    lda tmp1
    cmp #4
    bcs invalid
    cpx #1
    bne retrigger
    lda _audio_sounding
    bne invalid
    beq trigger
retrigger:
    lda _audio_sounding
    beq invalid
trigger:
    lda tmp2
    ora #$b0
    sta $4000
    ldx tmp1
    lda _audio_period_low,x
    sta $4002
    lda _audio_period_high,x
    ora #$08
    sta $4003
    lda #1
    sta _audio_sounding

advance:
    clc
    lda _audio_next_event
    adc #8
    sta _audio_next_event
    sta ptr1
    lda _audio_next_event+1
    adc #0
    sta _audio_next_event+1
    sta ptr1+1
    dec _audio_remaining
    beq end_stream
    jsr compare_frame
    bcs invalid
done:
    rts

end_stream:
    lda _audio_sounding
    bne invalid
    sta $4015
    sta _audio_playing
    rts
late:
    lda #2
    bne fault
invalid:
    lda #1
fault:
    sta _audio_player_fault
stop:
    lda #$b0
    sta $4000
    lda #0
    sta $4015
    sta _audio_sounding
    sta _audio_playing
    rts
