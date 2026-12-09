---
type: architecture
title: Shows and Library
description: Show/Song/Track JSON model and the Library scanning logic.
tags: [shows, library, json]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-99d0e4b795763be2d77a2a1b
    resource: repo://Library.cpp
  - id: openwiki-source-8345edad9a5277637ce57b2b
    resource: repo://Show.cpp
  - id: openwiki-source-0897ebb32675d8d6c1f8d262
    resource: repo://Song.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# Shows and Library

## Model
- A **Show** (`Show.cpp`) is a top-level `*.show.json` file. JSON requires a string `name` and a `songs` array of strings (relative paths to song configs). It is valid only if the file opens, parses, has a string name, and has at least one non-empty song path.
- A **Song** (`Song.cpp`) is a `.song.json` file with a string `name` and a `tracks` array. Each track is `{path, volume, routing}`. Invalid tracks (missing path, bad routing, or failed decoder init) are dropped; a song with zero valid tracks is invalid.
- A **Track** (`Track.cpp`) is decoded via `ma_decoder` and routed per its routing matrix (see Audio Pipeline).

## Library
`Library` scans a root directory non-recursively. For each `.show.json` entry, it builds a `Show`; the first valid one wins and is stored in an `std::atomic<std::shared_ptr<Show>>`. `GetShow()` returns that shared pointer; `GetDevice()` returns the associated device name. The destructor invalidates the show.

## Show lifecycle
`Show` tracks `m_songID` (target) and `m_currentSongID` (loaded). `GetSong()` lazily loads the current song when the index changes; `Next()`/`Prev()` wrap the index. `Play()`/`Pause()` delegate to the loaded song. `_MakeInvalid()` flips `m_ready` to false to invalidate.

## Folders / layout
Shows live at the root and reference songs by relative path (e.g. `SampleMedia/Test.song.json`). Songs reference tracks relative to the song's own directory (e.g. `Tracks/foo.wav` relative to the song config).
