---
type: guide
title: Quickstart
description: Task-routing map and quick start for the Backing Track Player.
tags: [quickstart, guide]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-d44494ef3e497fea81240ef8
    resource: repo://CMakeLists.txt
  - id: openwiki-source-e79c79d6b982276fae7c3f44
    resource: repo://main.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# Quickstart

## What it is
A USB-driven, 8-channel audio playback tool for brass band backing tracks. Shows (a folder of `.show.json` + `.song.json` + audio files) are scanned from a removable device or an internal path; pressing Enter toggles play/pause.

## Build and run
```
mkdir build && cd build
cmake ..
make
cd ..
./build/BTP_Backend
```
<!-- openwiki: broken internal link [/openwiki/architecture/build-and-run.md] link "/openwiki/architecture/build-and-run.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
See [Build and Run](/openwiki/architecture/build-and-run.md).

## Task routing
<!-- openwiki: broken internal link [/openwiki/architecture/overview.md] link "/openwiki/architecture/overview.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
- Understand the system: [Architecture Overview](/openwiki/architecture/overview.md)
<!-- openwiki: broken internal link [/openwiki/architecture/audio-pipeline.md] link "/openwiki/architecture/audio-pipeline.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
- Audio path (Track, Song, mixing, fades): [Audio Pipeline](/openwiki/architecture/audio-pipeline.md)
<!-- openwiki: broken internal link [/openwiki/architecture/shows-and-library.md] link "/openwiki/architecture/shows-and-library.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
- Shows, Library, song indexing: [Shows and Library](/openwiki/architecture/shows-and-library.md)
<!-- openwiki: broken internal link [/openwiki/architecture/usb-detection.md] link "/openwiki/architecture/usb-detection.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
- USB detection and the main loop: [USB Detection and Main Loop](/openwiki/architecture/usb-detection.md)
<!-- openwiki: broken internal link [/openwiki/configuration/json-config.md] link "/openwiki/configuration/json-config.md" is root-absolute, which no real consumer resolves against the repository root (not a coding agent reading the page, not GitHub's Markdown renderer, not a local viewer); use a path relative to this file instead. Fix the href or restore the target, then delete this comment. -->
- Configure a show/song: [JSON Configuration](/openwiki/configuration/json-config.md)
- Known gaps and roadmap: see `TODO.md`

## Using the app
1. Plug in a USB device with a show, or set the internal path in `defines.h`.
2. The app starts, scans the device, and loads the first valid show.
3. Press Enter to toggle play/pause; the current song is printed.

## Notes
- There are no automated tests yet; `test.show.json` and `SampleMedia/` are the sample data.
- The current design supports a single show and a single song at a time; multi-show support is on the TODO list.
