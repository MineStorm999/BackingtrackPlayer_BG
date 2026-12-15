- Decoder Thread
    - atomic int requested
    - ptr to audio data
        - can read current show and invoke BufferPCMFrames (requested)

- Track edits
    - BufferPCMFrames(num)
        - buffers the all requested frames (num x FRAME_COUNT) into ringbuffer with ma_decoder
    - ringbuffer

