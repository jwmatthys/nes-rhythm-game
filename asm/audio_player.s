.include "zeropage.inc"

.export _audio_player_step, _audio_validate_song
.import _audio_player_fault, _audio_remaining, _audio_playing, _audio_sounding
.import _audio_next_event
.import _audio_period_low, _audio_period_high, _audio_instrument_control
.import _audio_triangle_period_low, _audio_triangle_period_high
.import _audio_song_data, _audio_song_count
.import _musical_frame, _musical_clock_fault, _event_scheduler_fault

.segment "RODATA"
channel_bit: .byte 1, 2, 4, 8
channel_clear: .byte $fe, $fd, $fb, $f7

.segment "CODE"

; Validate the immutable, count-bounded stream before enabling playback.
_audio_validate_song:
    lda #<_audio_song_data
    sta ptr1
    lda #>_audio_song_data
    sta ptr1+1
    lda #0
    sta ptr2
    sta ptr2+1
    sta tmp1
    lda _audio_song_count
    sta tmp2
validate_next:
    ldy #4
    lda (ptr1),y
    cmp #12
    bcc :+
    jmp validate_bad
:
    sta tmp4
    and #3
    tax
    lda ptr2+1
    beq validate_payload
    ldy #3
validate_order:
    lda (ptr1),y
    cmp (ptr2),y
    bcc validate_bad_near
    bne validate_payload
    dey
    bpl validate_order
    ldy #4
    lda (ptr2),y
    and #3
    sta tmp3
    txa
    cmp tmp3
    bcc validate_bad_near
    beq validate_bad_near
validate_payload:
    lda tmp4
    cmp #4
    bcs validate_note
    ldy #5
    lda (ptr1),y
    iny
    ora (ptr1),y
    iny
    ora (ptr1),y
    bne validate_bad_near
    lda tmp1
    and channel_bit,x
    beq validate_bad_near
    lda tmp1
    and channel_clear,x
    sta tmp1
    jmp validate_advance
validate_bad_near:
    jmp validate_bad
validate_note:
    ldy #5
    lda (ptr1),y
    cpx #3
    beq validate_noise_pitch
    cmp #48
    bcs validate_bad_near
    bcc validate_instrument
validate_noise_pitch:
    cmp #16
    bcs validate_bad_near
validate_instrument:
    iny
    txa
    cmp (ptr1),y
    bne validate_bad_near
    iny
    lda (ptr1),y
    cpx #2
    beq validate_triangle_volume
    cmp #1
    bcc validate_bad_near
    cmp #16
    bcs validate_bad_near
    bcc validate_state
validate_triangle_volume:
    cmp #0
    bne validate_bad_near
validate_state:
    lda tmp1
    and channel_bit,x
    ldy tmp4
    cpy #8
    bcs validate_retrigger
    cmp #0
    bne validate_bad_near
    beq validate_start
validate_retrigger:
    cmp #0
    beq validate_bad_near
validate_start:
    lda tmp1
    ora channel_bit,x
    sta tmp1
validate_advance:
    lda ptr1
    sta ptr2
    clc
    adc #8
    sta ptr1
    lda ptr1+1
    sta ptr2+1
    adc #0
    sta ptr1+1
    dec tmp2
    beq :+
    jmp validate_next
:
    lda tmp1
    bne validate_bad
    lda #1
    rts
validate_bad:
    lda #0
    rts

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

; The immutable ROM stream is validated once at initialization.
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
    beq next_event
    lda #2
    sta _audio_player_fault
    jmp stop

next_event:
    ldy #4
    lda (ptr1),y
    tax
    and #3
    tay
    txa
    cmp #4
    bcs note
    lda _audio_sounding
    and channel_clear,y
    sta _audio_sounding
    cpy #2
    beq triangle_off
    tya
    asl a
    asl a
    tax
    lda #$30
    sta $4000,x
    jmp advance
triangle_off:
    lda #$0b
    sta $4015
    jmp advance
note:
    lda _audio_sounding
    ora channel_bit,y
    sta _audio_sounding
    cpy #2
    beq triangle_on
    cpy #3
    beq noise_on
    lda _audio_instrument_control,y
    sta tmp1
    tya
    asl a
    asl a
    tax
    ldy #7
    lda (ptr1),y
    ora tmp1
    sta $4000,x
    ldy #5
    lda (ptr1),y
    tay
    lda _audio_period_low,y
    sta $4002,x
    lda _audio_period_high,y
    ora #$08
    sta $4003,x
    jmp advance
triangle_on:
    cpx #8
    bcs :+
    lda #$0f
    sta $4015
:
    ldy #5
    lda (ptr1),y
    tay
    lda _audio_triangle_period_low,y
    sta $400a
    lda _audio_triangle_period_high,y
    ora #$08
    sta $400b
    jmp advance
noise_on:
    ldy #7
    lda (ptr1),y
    ora #$30
    sta $400c
    ldy #5
    lda (ptr1),y
    sta $400e
    lda #$08
    sta $400f

advance:
    clc
    lda ptr1
    adc #8
    sta ptr1
    lda ptr1+1
    adc #0
    sta ptr1+1
    dec _audio_remaining
    beq end_stream
    jsr compare_frame
    bcs :+
    lda ptr1
    sta _audio_next_event
    lda ptr1+1
    sta _audio_next_event+1
    rts
:
    bne :+
    jmp next_event
:
    lda #1
    sta _audio_player_fault
    jmp stop
end_stream:
    lda #0
    sta $4015
    sta _audio_playing
    rts
stop:
    lda #$30
    sta $4000
    sta $4004
    sta $400c
    lda #0
    sta $4015
    sta _audio_sounding
    sta _audio_playing
    rts
