---
type: operations
title: Build and Run
description: Build system, dependencies, and how to build and run the Backing Track Player.
tags: [build, cmake, run]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-09T16:17:25.564Z
sources:
  - id: openwiki-source-d44494ef3e497fea81240ef8
    resource: repo://CMakeLists.txt
  - id: openwiki-source-23775c3de52f3ab95a13cb8b
    resource: repo://README.md
generated: { by: "pi", at: "2026-12-09T16:17:25.564Z" }
---

# Build and Run

## Toolchain
- CMake 3.20+, C++20, Makefile/Ninja generator.
- `FetchContent` pulls Eigen 5.0.1 from gitlab.com/libeigen/eigen.
- Requires `udisks2` via PkgConfig (`pkg_check_modules(UDISKS2 REQUIRED ...)`).
- Third-party sources vendored in `thirdparty/`: miniaudio (`miniaudio.c`/`.h`) and nlohmann `json.hpp`.

## Build
```
mkdir build && cd build
cmake ..
make
```
Target: `BTP_Backend` (main.cpp + Track, Song, Show, Library, Backend). Compile options are architecture-conditional: x86_64/AMD64 get `-O3 -mavx2`, aarch64/arm64 get `-O3 -mcpu=cortex-a76`.

## Run
From the project root: `./build/BTP_Backend`. The process runs an audio playback device and a UDisks2 USB watcher; Enter toggles play/pause via the idle callback in `main.cpp`.

## Notable build details
- `thirdparty` is added to the include path.
- Eigen is a header-only dependency fetched at configure time; no network needed at runtime.
- There is currently no dedicated test target; `test.show.json` and `SampleMedia/` provide sample data.

## TODO / known gaps
See `TODO.md`: shows/songs handling, USB removal handling, multi-show support, async sync to internal storage and lock-free song lists are all pending.
