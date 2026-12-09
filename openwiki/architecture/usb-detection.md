---
type: architecture
title: USB Detection and Main Loop
description: UDisks2 USB watcher, auto-mount and the audio loop that drives all playback.
tags: [usb, udisks, main-loop]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-1c12f8b79d21745b204af89e
    resource: repo://Backend.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# USB Detection and Main Loop

## USB watcher (`Backend::DiscLoop`)
- `udisks_client_new_sync()` creates a UDisks2 client; failure prints an error and returns.
- `UData` bundles the shared `Data` (mutex + atomic show pointer) and the client.
- `on_object_added`: for each object with a block and a filesystem, mounts it if unmounted (or reuses an existing mount), then checks `is_removable_device` (via `UDisksDrive`; falls back to the internal lib path for non-removable devices). It then creates a `Library` from the mount path; if the library yields a valid show, it atomically assigns it.
- `on_object_removed`: prints device removal and clears the current library if its device matches.
- `g_main_loop` runs in a background `std::thread`; `object-added`/`object-removed` signals are connected to the callbacks.

## Audio loop (`Backend::AudioLoop`)
- Creates a miniaudio device (`ma_device_type_playback`, f32, 8 channels, 48000 Hz), sets `dataCallback = &Backend::data_callback`.
- Each callback: takes a shared lock on `Data`, loads the current show and song, and calls `Show::Next()`/`Prev()` if the song is invalid/finished, otherwise mixes the song into the output and applies the fade.
- If there is no show or the show is invalid, the callback returns silently (black output).

## Main flow
`Backend::Run(idleFunc)` → `DiscLoop` (spawns the watcher, `m_data = udata`) → `AudioLoop(data, idleFunc)` → `std::cin.get()` to wait for Enter → quits the D-Bus loop and frees resources.

`main.cpp` supplies the idle callback: on Enter it toggles play/pause via `Backend::Play()`/`Pause()` and prints the current song name.

## Failure behavior
- No show loaded → audio callback exits early (silence).
- Show invalid → callback calls `show->Prev()` and returns.
- Song finished → callback advances `show->Next()`.
- USB removal: library for that device is dropped; audio callback sees no show and stays silent until a new device is inserted.
