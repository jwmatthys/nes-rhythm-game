; The cc65 NES startup imports NESfont. Supply the test tiles instead.
.export NESfont
.segment "CHARS"

NESfont:
    ; Tile 0: transparent background
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    ; Tile 1: palette color 1 (white border)
    .byte $ff,$ff,$ff,$ff,$ff,$ff,$ff,$ff
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    ; Tile 2: palette color 3 (cyan center)
    .byte $ff,$ff,$ff,$ff,$ff,$ff,$ff,$ff
    .byte $ff,$ff,$ff,$ff,$ff,$ff,$ff,$ff
