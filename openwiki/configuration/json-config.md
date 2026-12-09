---
type: configuration
title: JSON Configuration
description: Show and song JSON schemas and file layout conventions.
tags: [configuration, json]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-23775c3de52f3ab95a13cb8b
    resource: repo://README.md
  - id: openwiki-source-01883f0d423393e03622b3c4
    resource: repo://test.show.json
  - id: openwiki-source-c313062fabca2763b73aa533
    resource: repo://Track.cpp
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# JSON Configuration

## Conventions
- All paths are **relative**.
- Shows are top-level `*.show.json` files.
- Songs are `.song.json` files; they reference tracks relative to the song's own directory.

## Show config (`*.show.json`)
```json
{
  "name": "My Show",
  "songs": [
    "SampleMedia/Test.song.json",
    "SampleMedia/2.song.json"
  ]
}
```
- `name` (required, string): show display name.
- `songs` (required, array of strings): relative paths to song configs. A song that does not parse or is invalid is skipped; a show with zero valid songs is invalid.

## Song config (`.song.json`)
```json
{
  "name": "Shake It Rap",
  "tracks": [
    {
      "path": "Tracks/foo.wav",
      "volume": 0.1,
      "routing": [
        [0, 1, 2, 3, 4, 5, 6, 7],
        [0, 1, 2, 3]
      ]
    }
  ]
}
```
- `name` (required, string): song display name.
- `tracks` (required, array): each track object:
  - `path` (required, string): relative audio file path.
  - `volume` (optional, number): defaults to 1.0.
  - `routing` (required, array): per-input-channel list of output-channel indices. Output channel must be `< OUT_CHANNEL_COUNT` (8).

## Example (root folder)
```
root/
├── my_show.show.json
├── my_song/
│   ├── my_song.song.json
│   └── tracks/
│       └── track.wav
└── my_song2/
    └── my_song2.song.json
```

## Validation rules (from source)
- Show: file must open, JSON must parse, `name` must be a string, `songs` must be an array, at least one usable song entry, otherwise the show is invalid and is skipped.
- Song: `name` must be a string, `tracks` must be an array; tracks that fail validation are dropped and the song is invalid if no tracks survive.
- Track: `path` must be a string, `routing` must be an array whose entries are arrays of in-range integers; the decoder must open the file successfully.
