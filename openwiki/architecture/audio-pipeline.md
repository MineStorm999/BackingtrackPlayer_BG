---
type: architecture
title: Audio Pipeline
description: Track decoding, routing, mixing, fades and lifecycle for the Backing Track Player audio path.
tags: [audio, tracking, mixing, fades]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-531bc3e626939cf3fe51b67c
    resource: repo://defines.h
  - id: openwiki-source-0897ebb32675d8d6c1f8d262
    resource: repo://Song.cpp
  - id: openwiki-source-c313062fabca2763b73aa533
    resource: repo://Track.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# Audio Pipeline

## Responsibility
The audio pipeline turns a song's track definitions (JSON config + audio files) into 8-channel PCM output. It is built around two classes: `Track` (one audio file) and `Song` (a group of tracks plus playback/fade state). Both are driven from the `Backend::data_callback` audio callback on the miniaudio playback device.

## Track
`Track` (`Track.h`, `Track.cpp`) wraps a `ma_decoder`:

- Constructor validates the JSON entry: requires a string `path`, a numeric optional `volume` (defaults to 1.0), and an array `routing` whose per-input-channel entries reference output channels `< OUT_CHANNEL_COUNT` (default 8).
- It opens the decoder with `ma_decoder_init_file` at `SAMPLE_RATE` (48000) / f32; on failure the track is invalid.
- The routing matrix is stored as `m_routingMatrix[inChannel] = list of outChannels`.
- `ReadPCMFramesAndMixToOutput(outMat, count)` reads up to `count` PCM frames into a reusable temp buffer, scales by `m_volume`, and adds each input channel's frames to the mapped output rows. Short reads (end of file) are zero-padded, and the track marks itself not playing.
- Seeking/position: `Seek(pos)`, `GetPos()` (PCM frames). `Play(fromBeginning)`, `Pause()`, `Valid()`, `GetChannelCount()`.

## Song
`Song` (`Song.h`, `Song.cpp`) owns the track list and the play/fade state machine:

- Loads from a `.song.json` file: requires string `name` and array `tracks` (each entry is a track JSON object). Invalid tracks are dropped; a song with zero valid tracks is invalid.
- `Play()` sets playing, clears finished, and starts a fade to 1.0 over 4800 samples. `Pause(stop)` starts a fade to 0.0, optionally reversing tracks.
- `StartFade(target, fadeSamples, shouldStop, shouldReverse)` computes the per-sample volume delta and arms the fade. `GetVolumeForNextSample()` decrements remaining frames, clamps volume to [0,1], and on completion disables fading, stops playing if `shouldStop`, or requests a reverse if `shouldReverse`.
- `MixTracksToOut(outMat, count)` (called from the audio callback): if not valid or not playing, returns. If `MustReverse()` is pending, seeks all tracks to 0 and replays them. Mixes every valid-and-playing track into the output matrix, then scales each output frame by `(GetVolumeForNextSample())^2`. If no track is valid the song invalidates itself; if all tracks are stopped the song becomes finished.
- `Finished()` reports track-exhaustion state used by the audio callback to advance to the next song.

## Constraints and invariants
- Audio runs on the miniaudio device callback; all shared state (`m_sampleProgress`, `m_playing`, `m_fadeFramesRemaining`, `m_volume`, etc.) is `std::atomic`.
- Output is fixed at `OUT_CHANNEL_COUNT` (default 8) at `SAMPLE_RATE` (default 48000); both are compile-time defines in `defines.h`.
- `Song::MixTracksToOut` applies a squared volume envelope per output frame.

## Notable quirks
- `Track::ReadPCMFramesAndMixToOutput` treats a short read as end-of-stream and pauses the track.
- `Song::Pause()` default `stop=false`; the backend's main idle callback passes no reverse flag, so fades are stop-only.
- `ReverseTracks()` is currently only reachable via the fade-reverse path (`m_shouldReverse`), which is not currently used by `main.cpp`.
