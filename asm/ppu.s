.export _ppu_queue
.import popax, ppubuf_put

.segment "CODE"

; __fastcall__: value in A, address on the C stack.
_ppu_queue:
    pha
    jsr popax
    tay
    pla
    jmp ppubuf_put
