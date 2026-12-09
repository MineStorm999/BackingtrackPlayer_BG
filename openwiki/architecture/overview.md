---
type: architecture
title: Architecture Overview
description: System structure and responsibilities of the Backing Track Player components.
tags: [architecture, overview]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-1c12f8b79d21745b204af89e
    resource: repo://Backend.cpp
  - id: openwiki-source-99d0e4b795763be2d77a2a1b
    resource: repo://Library.cpp
  - id: openwiki-source-e79c79d6b982276fae7c3f44
    resource: repo://main.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# Architecture Overview

## Components
- `main.cpp` — entry point. Constructs a `Backend` and runs it with an idle callback that toggles play/pause on Enter and prints the song name.
- `Backend` (`Backend.h`/`.cpp`) — owns the audio device (miniaudio) and the USB/UDisks2 watcher. Threading: a D-Bus object manager watches removable devices; the audio device runs `data_callback` in the audio thread.
- `Library` (`Library.h`/`.cpp`) — scans a directory for `*.show.json` (non-recursive, first valid one wins) and holds the current `Show`.
- `Show` (`Show.h`/`.cpp`) — parses a show JSON, owns a list of song config paths, and tracks the current song index with Next/Prev.
- `Song` (`Song.h`/`.cpp`) — parses a song JSON, holds tracks, and runs the play/fade state machine plus mixing.
- `Track` (`Track.h`/`.cpp`) — wraps a `ma_decoder` for one audio file with routing and volume.
- `defines.h` — compile-time constants: `SAMPLE_RATE` (48000), `OUT_CHANNEL_COUNT` (8), `INTERNAL_LIB_PATH`.

## Data flow
USB device inserted → `Backend::DiscLoop`/`on_object_added` → `Library` created from mount path → `Show` parsed from `.show.json` → `Song` loaded by index → `Track`s opened → audio callback pulls the current song each callback and mixes tracks through `Show`/`Song` into the 8-channel output buffer.

## Concurrency
- `Library` holds the show in an `std::atomic<std::shared_ptr<Show>>`; `Backend` guards access with `std::shared_mutex`.
- Audio thread reads `Data` (shared with the USB watcher thread) under a shared lock; mutations (song change, removal) take unique locks.
- `Show`/`Song`/`Track` use `std::atomic` for state.

## Entry points
- `Backend::Run()` → `DiscLoop()` (UDisks watcher + `AudioLoop()`).
- Audio thread: `Backend::AudioLoop()` creates the miniaudio device with `data_callback`.

## Extension seams
`Backend::Run(IdleFunc)` takes an idle callback; `main.cpp` implements the Enter-to-toggle behavior. USB events and show validity are the primary extension points; multi-show support is a known TODO.
