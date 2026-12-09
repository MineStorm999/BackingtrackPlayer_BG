# FIXME — BackingtrackPlayer_BG Code Challenge

> Interactive code-challenge run (deep). Findings are **deferred — not applied**.
> Each item is a prompt for the user before any code change is made.

```text
┌──────────────────────────────────────────────────────────────────┐
│  TARGET   whole repository (C++20, ~1300 lines, no tests)        │
│  RUN      20261209-173611-backingtrackplayer                      │
│  DEPTH    deep   MODE  interactive                               │
│  STATUS   30 findings · 0 accepted · 29 deferred · 1 dropped    │
│  REFUTE   27 kept · 2 downgraded · 1 dropped                     │
│  FROZEN   no fixes applied · README JSON schema unchanged        │
└──────────────────────────────────────────────────────────────────┘
```

## Dashboard

| Status | Count | Items |
|:------:|:-----:|-------|
| [KEPT] | 27 | F1 F2 F3 F4 F5 F7 F8 F9 F10 F11 F12 F13 F14 F15 F16 F17 F18 F20 F21 F22 F23 F24 F25 F27 F28 F29 F30 |
| [DOWNGRADED] | 2 | F19 F26 |
| [DROPPED] | 1 | F6 |
| **Total** | **30** | |

Legend: `[KEPT]` = REFUTE-confirmed, held as-is · `[DOWNGRADED]` = real but reframed · `[DROPPED]` = refuted as framed

**No fix is applied.** All kept/downgraded findings are `deferred` — your call.

---

## 1. Core correctness + stability — HIGH

| ID | Lens | Severity | Location | One-line |
|:--:|------|:--------:|----------|----------|
| F1 | stability | **high** | [Backend.cpp:366](Backend.cpp#L366) | `Data *data = new Data()` (366) and `UData *udata = new UData()` (375) are released with `free()` (403,404) and `data` is then freed a third time at... |
| F2 | stability | **high** | [Track.cpp:52](Track.cpp#L52) | `if (jDstChannels[j] >= OUT_CHANNEL_COUNT \|\| jDstChannels < 0)` compares the whole routing array (json) to 0 |
| F5 | stability | **high** | [Backend.cpp:247](Backend.cpp#L247) | `data_callback` takes `std::shared_lock` (line 252) then calls `show->Prev()`, `show->Next()`, `show->GetSong()` |
| F7 | scope | **high** | [README.md:60](README.md#L60) | README.md's Show Config documents `"songs":[{"path":"..."}]` objects, but `Show.cpp:34-37` only accepts plain strings (`if (!jSong.is_string())... |
| F10 | tests | **high** | [CMakeLists.txt:24](CMakeLists.txt#L24) | CMakeLists.txt builds only `BTP_Backend` |
| F27 | stability | **high** | [Show.cpp:14](Show.cpp#L14) | `nlohmann::json::parse(f)` (Show.cpp:14, Song.cpp:14) throws on malformed JSON |

### F1 — DiscLoop frees Data/UData twice and with the wrong pairing (new/free mismatch)

- **Lens**: `stability` · **Impact**: high · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Backend.cpp:366](Backend.cpp#L366) (also [Backend.cpp:403](Backend.cpp#L403), [Backend.cpp:412](Backend.cpp#L412))
- **Claim**: `Data *data = new Data()` (366) and `UData *udata = new UData()` (375) are released with `free()` (403,404) and `data` is then freed a third time at line 412 after `g_object_unref(client)`. Double free + allocation/dealloc mismatch = UB on every clean exit.
- **Evidence (proven)**: Backend.cpp:366 `Data *data = new Data();`, 375 `UData *udata = new UData();`, 403-404 `free(data); free(udata);`, 412 `free(data);` — double free and new/free mismatch.
- **Proposal**: Release `data`/`udata` exactly once with `delete` at the end of DiscLoop; remove the first `free` pair.
- **Status**: `deferred` (REFUTE: kept)

### F2 — Track routing check is broken: json array compared to int; no type/range validation

- **Lens**: `stability` · **Impact**: high · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Track.cpp:52](Track.cpp#L52)
- **Claim**: `if (jDstChannels[j] >= OUT_CHANNEL_COUNT || jDstChannels < 0)` compares the whole routing array (json) to 0 — always meaningless — instead of the element. A negative or non-numeric dst channel id passes the check and is used as `outMat.row(out)` at line ~147, an out-of-bounds write. `m_routingMatrix[i][j] = jDstChannels[j]` (line 64) also lacks a type check.
- **Evidence (proven)**: Track.cpp:64-67 — `jDstChannels[j]` (the value) is checked against `OUT_CHANNEL_COUNT`, then `jDstChannels < 0` (the array) is checked too; negative/non-numeric values are not rejected.
- **Proposal**: Validate `jDstChannels[j].is_number_integer()`, `0 <= id < OUT_CHANNEL_COUNT`, and only then assign.
- **Status**: `deferred` (REFUTE: kept)

### F5 — Audio callback + Play/Pause/Next/Previous mutate Show/Song under only a shared lock

- **Lens**: `stability` · **Impact**: high · **Blast radius**: medium · **Test protection**: not-applicable
- **Location**: [Backend.cpp:247](Backend.cpp#L247) (also [Backend.cpp:131](Backend.cpp#L131), [Backend.cpp:149](Backend.cpp#L149), [Backend.cpp:167](Backend.cpp#L167), [Backend.cpp:185](Backend.cpp#L185), [Backend.cpp:202](Backend.cpp#L202), [Backend.cpp:224](Backend.cpp#L224))
- **Claim**: `data_callback` takes `std::shared_lock` (line 252) then calls `show->Prev()`, `show->Next()`, `show->GetSong()` — `Next`/`Prev` mutate `m_songID` (atomic) and trigger lazy `Song`/`Track` construction (file I/O + decoder init) inside the real-time audio thread, while holding only a shared lock that does not exclude the DiscLoop writer (`on_object_added`/`on_object_removed` hold `unique_lock`). Backend::Play/Pause/Next/Previous/Playing/GetSongName take the same shared lock and mutate state.
- **Evidence (proven)**: Backend.cpp:252 shared_lock; data_callback calls show->Prev()/Next()/GetSong() (273-285); Play/Pause/Next/Previous/Playing/GetSongName (131-245) hold shared_lock and mutate via show->Play()/Next()/Prev().
- **Proposal**: Serialize state transitions in the idle thread; make the audio callback read-only (MixTracksToOut only); use unique_lock for mutations.
- **Status**: `deferred` (REFUTE: kept)

### F7 — README Show config schema does not match the parser

- **Lens**: `scope` · **Impact**: high · **Blast radius**: medium · **Test protection**: not-applicable
- **Location**: [README.md:60](README.md#L60)
- **Claim**: README.md's Show Config documents `"songs":[{"path":"..."}]` objects, but `Show.cpp:34-37` only accepts plain strings (`if (!jSong.is_string()) continue;`) and `test.show.json` uses the string form. A config written exactly as documented fails to load (every entry skipped → `m_songs.empty()` → show invalid). Doc and code disagree — frozen surface (JSON schema + README).
- **Evidence (proven)**: README.md:60-67 documents songs as array of {path} objects; Show.cpp:34-37 requires is_string(); test.show.json uses strings.
- **Proposal**: Pick one: make the parser accept objects (`{"path":"..."}`) with a string fallback, or fix README to the string-array form — user decision, changes frozen contract.
- **Status**: `deferred` (REFUTE: kept)

### F10 — No test suite, no CI test workflow, no tests/ dir

- **Lens**: `tests` · **Impact**: high · **Blast radius**: high · **Test protection**: not-applicable
- **Location**: [CMakeLists.txt:24](CMakeLists.txt#L24)
- **Claim**: CMakeLists.txt builds only `BTP_Backend`; `.github/workflows/` contains only `openwiki-update.yml`; no tests/ directory exists. Hot paths (Show/Song/Track JSON parse and validation, Show Next/Prev wraparound, Track routing validation, Song fade logic, AudioLoop) are all untested.
- **Evidence (proven)**: Read CMakeLists.txt:24; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Add Catch2/GTest via CMake (FetchContent), a `ctest` target, and a CI workflow; unit-test Show wraparound, Song _FromJSON error paths, Track routing validation, and the shipped example configs.
- **Status**: `deferred` (REFUTE: kept)

### F27 — Uncaught nlohmann::json::parse exceptions terminate the process

- **Lens**: `stability` · **Impact**: high · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Show.cpp:14](Show.cpp#L14)
- **Claim**: `nlohmann::json::parse(f)` (Show.cpp:14, Song.cpp:14) throws on malformed JSON; no try/catch anywhere — the player aborts with no message on a bad config.
- **Evidence (proven)**: Read Show.cpp:14; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Wrap parse in try/catch and degrade to an invalid state with a logged reason.
- **Status**: `deferred` (REFUTE: kept)

## 2. Real but bounded — MEDIUM

| ID | Lens | Severity | Location | One-line |
|:--:|------|:--------:|----------|----------|
| F3 | stability | **medium** | [Backend.cpp:304](Backend.cpp#L304) | `ma_decoder decoder |
| F4 | stability | **medium** | [Backend.cpp:341](Backend.cpp#L341) | `while (true) { idleFunc(this) |
| F6 | observability | **medium** | [Backend.cpp:273](Backend.cpp#L273) | `printf("Gone\n")`, `printf("Invalid\n")`, `printf("Finished\n")`, `Song::Play`/`Pause`/`ReverseTracks` printf every call,... |
| F9 | scope | **medium** | [Backend.cpp:308](Backend.cpp#L308) | The AudioLoop show-creation block (Backend.cpp:309-312) is commented out |
| F21 | performance | **medium** | [CMakeLists.txt:33](CMakeLists.txt#L33) | `target_compile_options(BTP_Backend PRIVATE -O3 -mavx2)` (CMakeLists.txt:33-35) makes binaries SIGILL on machines without AVX2 (and -mcpu=cortex-a76... |
| F23 | structure | **medium** | [Library.cpp:15](Library.cpp#L15) | The constructor breaks on the first valid `.show.json` |
| F24 | structure | **medium** | [Show.h:14](Show.h#L14) | `GetSong()` resets `m_currentSongID`, lazily loads the song file, and returns nullptr on invalid |
| F25 | hand-rolled-library | **medium** | [Backend.cpp:87](Backend.cpp#L87) | No logging facade anywhere |
| F26 | observability | **medium** | [Show.cpp:7](Show.cpp#L7) | Constructor early-returns on unopenable/invalid JSON, null name, bad/empty song list, and empty-song path |

### F3 — AudioLoop calls ma_decoder_uninit on a never-initialized decoder

- **Lens**: `stability` · **Impact**: medium · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Backend.cpp:304](Backend.cpp#L304)
- **Claim**: `ma_decoder decoder;` (304) is never initialized anywhere in AudioLoop; the `ma_device_init` failure path calls `ma_decoder_uninit(&decoder)` (332) — undefined behavior on an uninitialized decoder. The decoder is otherwise unused.
- **Evidence (proven)**: Read Backend.cpp:304; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Drop the `ma_decoder_uninit` call (and the unused `ma_decoder decoder`) in AudioLoop.
- **Status**: `deferred` (REFUTE: kept)

### F4 — AudioLoop spins in while(true) with no exit condition

- **Lens**: `stability` · **Impact**: medium · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Backend.cpp:341](Backend.cpp#L341)
- **Claim**: `while (true) { idleFunc(this); }` (342-364) has no exit path; `ma_device_uninit(&device)` after the loop is unreachable. The commented-out keyboard quit block is dead. Process exit relies on the idle callback's blocking `getchar()`.
- **Evidence (proven)**: Read Backend.cpp:341; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Add an exit condition (signal/flag) and move `ma_device_uninit` after the loop.
- **Status**: `deferred` (REFUTE: kept)

### F6 — Unbounded printf in the audio callback hot path

- **Lens**: `observability` · **Impact**: medium · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Backend.cpp:273](Backend.cpp#L273) (also [Backend.cpp:106](Song.cpp#L106), [Backend.cpp:285](Backend.cpp#L285), [Backend.cpp:90](Track.cpp#L90))
- **Claim**: `printf("Gone\n")`, `printf("Invalid\n")`, `printf("Finished\n")`, `Song::Play`/`Pause`/`ReverseTracks` printf every call, `Song::GetVolumeForNextSample` prints `Volume: %f` per fade-done frame (Song.cpp:106), `Track::_Uninit` prints `Deleting\n` (15/11/14 printf sites in Track/Song/Backend). In the audio callback this fires at sample-rate cadence.
- **Evidence (proven)**: grep: Track.cpp 12 printf sites, Song.cpp 11, Backend.cpp 14 (14 std::cout/printf in Backend); Backend.cpp:273-285 printf per callback frame.
- **Proposal**: Route diagnostics through one leveled logger; emit at most once per state transition, never per frame.
- **REFUTE note**: printf sites exist (backend 273,278,284; Song.cpp:106 fires only on fade-done branch) but are NOT per-frame/unbounded in the callback - the hot-path/per-frame claim is inflated. RETAINED as logging-facade observation; folded into F25.
- **Status**: `dropped` (REFUTE: dropped)

### F9 — USB mount required before any playback; the precondition is undocumented and the dev-time show-loading path is commented out

- **Lens**: `scope` · **Impact**: medium · **Blast radius**: medium · **Test protection**: not-applicable
- **Location**: [Backend.cpp:308](Backend.cpp#L308)
- **Claim**: The AudioLoop show-creation block (Backend.cpp:309-312) is commented out; shows load only via USB auto-mount (`on_object_added`, ~L74-98). README's Run section never mentions the USB-insertion precondition. The commented-out block also embeds a hardcoded absolute path.
- **Evidence (proven)**: Read Backend.cpp:308; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Document the USB-mount requirement and the fallback behavior in README; source the dev path from a CLI argument instead of a hardcoded path.
- **Status**: `deferred` (REFUTE: kept)

### F21 — CMakeLists forces -O3 -mavx2 unconditionally for x86_64

- **Lens**: `performance` · **Impact**: medium · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [CMakeLists.txt:33](CMakeLists.txt#L33)
- **Claim**: `target_compile_options(BTP_Backend PRIVATE -O3 -mavx2)` (CMakeLists.txt:33-35) makes binaries SIGILL on machines without AVX2 (and -mcpu=cortex-a76 similarly pins the arm target).
- **Evidence (proven)**: Read CMakeLists.txt:33; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Guard with CHECK_CXX_COMPILER_FLAG / -march=native or a documented build option.
- **Status**: `deferred` (REFUTE: kept)

### F23 — Library: single-show scope, first valid show wins, errors swallowed

- **Lens**: `structure` · **Impact**: medium · **Blast radius**: medium · **Test protection**: unprotected
- **Location**: [Library.cpp:15](Library.cpp#L15)
- **Claim**: The constructor breaks on the first valid `.show.json`; non-existent/empty dir only prints, never propagates; `m_device`/`m_path` and the commented-out m_shows vector signal the single-show design. Registry of shows is by design (see TODO.md), but error reporting is absent.
- **Evidence (hypothesis)**: Library.cpp:19-30 — loop over entries, `break` on first valid show; catch prints and swallows; Library.h:28-32 single show.
- **Proposal**: Log the reason for skipping/ignoring each candidate and surface a structured failure when no valid show is found.
- **Status**: `deferred` (REFUTE: kept)

### F24 — Show::GetSong mutates and lazily loads inside a getter

- **Lens**: `structure` · **Impact**: medium · **Blast radius**: medium · **Test protection**: unprotected
- **Location**: [Show.h:14](Show.h#L14)
- **Claim**: `GetSong()` resets `m_currentSongID`, lazily loads the song file, and returns nullptr on invalid — while named as a getter and called from the audio callback path. Loading, song selection and playback control are tangled inside Show (with Song/Track carrying atomic state).
- **Evidence (hypothesis)**: Read Show.h:14; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Split loading/selection from the audio-thread getter, or take the lock ordering into Show's own mutex; document the laziness.
- **Status**: `deferred` (REFUTE: kept)

### F25 — No leveled logging library: 47+ ad-hoc printf/cout sites

- **Lens**: `hand-rolled-library` · **Impact**: medium · **Blast radius**: medium · **Test protection**: unprotected
- **Location**: [Backend.cpp:87](Backend.cpp#L87)
- **Claim**: No logging facade anywhere; Track.cpp (12), Song.cpp (11), Backend.cpp (14 std::cout/printf) plus lifecycle prints in main.cpp/Library.cpp — no levels, no context, prints from the audio thread, no way to quiet or filter.
- **Evidence (proven)**: Read Backend.cpp:87; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Adopt a lightweight leveled logger (fmt/spdlog) behind one facade; no JSON schema or entry point changes. Needs user approval to add a dependency.
- **Status**: `deferred` (REFUTE: kept)

### F26 — Silent failures: invalid Show config produces no diagnostic

- **Lens**: `observability` · **Impact**: medium · **Blast radius**: medium · **Test protection**: not-applicable
- **Location**: [Show.cpp:7](Show.cpp#L7)
- **Claim**: Constructor early-returns on unopenable/invalid JSON, null name, bad/empty song list, and empty-song path — with zero logging; the caller prints only "Found Show" or nothing. Backend::Play/Pause/Next/Previous/Playing/GetSongName also return silently when m_data/lib/show/song are null, so main.cpp prints "Stopping Song: " with an empty name indistinguishable from a real one.
- **Evidence (proven)**: Read Show.cpp:7; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Log a specific reason at each early return; return a status/expected-style result instead of silent no-op.
- **REFUTE note**: Show constructor silent-return cluster (Show.cpp:10,14,20-24,35-37) is real and worth logging; the Backend guards are poll-noop-by-design, logging each poll would be noise. Bundle split: keep the Show half, drop the Backend half.
- **Status**: `deferred` (REFUTE: downgraded)

## 3. Cosmetic / dead code — LOW

| ID | Lens | Severity | Location | One-line |
|:--:|------|:--------:|----------|----------|
| F8 | scope | **low** | [defines.h:5](defines.h#L5) | `INTERNAL_LIB_PATH` is hardcoded to `/home/spacedviking/Documents/BrassGazz/BackingTrackPlayer/BackingtrackPlayer_BG` (defines.h:5-10), loaded as... |
| F11 | dead-code | **low** | [Show.h:22](Show.h#L22) | `std::atomic&lt;int&gt; used{false}` (Show.h:22) and the nested `class ShowGuard` (Show.h:24-28) are never referenced anywhere (grep: definition only).... |
| F12 | dead-code | **low** | [utils.h:1](utils.h#L1) | utils.h is 0 bytes |
| F13 | dead-code | **low** | [Track.h:7](Track.h#L7) | `#define TEMP_BUFFER_SIZE 4096` (line 7), `ma_uint64 m_pos{0}` (line 23, never read/written), `GetPos()` (line 42) and `NeedsProcessing()` (line 47)... |
| F14 | dead-code | **low** | [Show.cpp:9](Show.cpp#L9) | `std::string p = m_dir + path |
| F15 | dead-code | **low** | [Backend.cpp:13](Backend.cpp#L13) | `ExitOnFail(ma_result)` (Backend.cpp:13-18) is defined but never called (grep: definition only) |
| F16 | dead-code | **low** | [Library.h:30](Library.h#L30) | Library.h:30 declares `ma_uint32 m_path |
| F17 | simplification | **low** | [Song.cpp:49](Song.cpp#L49) | The loop body never branches on i (runs exactly once) |
| F18 | optimisation | **low** | [Song.cpp:84](Song.cpp#L84) | `GetVolumeForNextSample()` checks `!m_shouldFade` twice back-to-back (lines 85-87 and 91-93) before the fade logic, and `MixTracksToOut` computes... |
| F19 | efficiency | **low** | [Track.cpp:130](Track.cpp#L130) | `ReadPCMFramesAndMixToOutput` calls `GetChannelCount()` (which reads the decoder) up to four times per frame (resize at 132, Map at 140, memset at... |
| F20 | optimisation | **low** | [Backend.cpp:244](Backend.cpp#L244) | `auto song = show->GetSong() |
| F22 | structure | **low** | [Backend.cpp:131](Backend.cpp#L131) | Play/Pause/Next/Previous/Playing/GetSongName each re-derive `m_data`, `m_data->data`, shared_lock, lib null check, show null check |
| F28 | over-engineering | **low** | [Song.h:19](Song.h#L19) | `std::vector&lt;std::shared_ptr&lt;Track&gt;> tracks |
| F29 | optimisation | **low** | [Library.cpp:27](Library.cpp#L27) | The constructor parses the full Show JSON for every candidate and `Show::GetSong()` constructs a `Song` (and `Track` decoder init) before later... |
| F30 | dead-code | **low** | [Backend.cpp:303](Backend.cpp#L303) | AudioLoop carries a commented-out show-loading block (lines 309-344, including a hardcoded absolute path), a commented-out getchar block and `int... |

### F8 — Hardcoded personal internal path used as fallback library root

- **Lens**: `scope` · **Impact**: low · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [defines.h:5](defines.h#L5)
- **Claim**: `INTERNAL_LIB_PATH` is hardcoded to `/home/spacedviking/Documents/BrassGazz/BackingTrackPlayer/BackingtrackPlayer_BG` (defines.h:5-10), loaded as fallback for non-removable volumes at Backend.cpp:87. Personal machine path that cannot exist elsewhere; README does not document it. The path used for removable volumes is the USB mount path; for non-removable volumes it silently assumes a personal default.
- **Evidence (proven)**: Read defines.h:5; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Make the fallback configurable (CLI arg / env / build-time option) or fail gracefully with a clear error.
- **Status**: `deferred` (REFUTE: kept)

### F11 — Show.h: unused `used` atomic and incomplete nested ShowGuard class

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Show.h:22](Show.h#L22)
- **Claim**: `std::atomic<int> used{false}` (Show.h:22) and the nested `class ShowGuard` (Show.h:24-28) are never referenced anywhere (grep: definition only). Unfinished refactor remnants.
- **Evidence (proven)**: Read Show.h:22; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete both.
- **Status**: `deferred` (REFUTE: kept)

### F12 — utils.h is an empty, never-included file

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [utils.h:1](utils.h#L1)
- **Claim**: utils.h is 0 bytes; no file includes it (grep of `#include "utils.h"` returns nothing). Dead module.
- **Evidence (proven)**: Read utils.h:1; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete it, or fill with the real shared helpers if intended for reuse.
- **Status**: `deferred` (REFUTE: kept)

### F13 — Track.h dead surface: m_pos, GetPos(), NeedsProcessing(), and #define TEMP_BUFFER_SIZE

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Track.h:7](Track.h#L7)
- **Claim**: `#define TEMP_BUFFER_SIZE 4096` (line 7), `ma_uint64 m_pos{0}` (line 23, never read/written), `GetPos()` (line 42) and `NeedsProcessing()` (line 47) have no callers (grep only finds their definitions). `GetPos()` body (Track.cpp:104-111) and `NeedsProcessing()` (Track.cpp:113) are also dead.
- **Evidence (proven)**: Read Track.h:7; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete the dead members/methods and the unused macro.
- **Status**: `deferred` (REFUTE: kept)

### F14 — Show.cpp: unused local `p` and commented-out code in the constructor

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Show.cpp:9](Show.cpp#L9)
- **Claim**: `std::string p = m_dir + path;` (line 9) is never read (the file is opened via `m_dir + path` directly); the commented-out `s->Play()` and sleep block (lines 46-48) are dead.
- **Evidence (proven)**: Read Show.cpp:9; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete dead local and commented-out code.
- **Status**: `deferred` (REFUTE: kept)

### F15 — ExitOnFail is a dead helper with an unguarded exit(-1)

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Backend.cpp:13](Backend.cpp#L13)
- **Claim**: `ExitOnFail(ma_result)` (Backend.cpp:13-18) is defined but never called (grep: definition only); if ever called it kills the whole process on any ma_result != SUCCESS.
- **Evidence (proven)**: Read Backend.cpp:13; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete it (or wire it into the real error paths with a structured failure return).
- **Status**: `deferred` (REFUTE: kept)

### F16 — Library.h: m_path is assigned but never read; multi-show vector commented out

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Library.h:30](Library.h#L30)
- **Claim**: Library.h:30 declares `ma_uint32 m_path;` which is never assigned or read (constructor uses the `path` parameter directly at Library.cpp:18); `m_shows` (Library.h:33) is commented out.
- **Evidence (hypothesis)**: Library.h:30 `ma_uint32 m_path;` (never assigned/read - constructor uses the path param directly at Library.cpp:18); Library.h:33 `// std::vector<Show> m_shows;` (commented, superseded by m_showsFound).
- **Proposal**: Delete m_path (dead field). Leave m_shows commented-out alone - it is a design note, not dead code.
- **Status**: `deferred` (REFUTE: kept)

### F17 — Song.cpp: dead `for (int i = 0; i < 1; i++)` wrapper around the track push/validate block

- **Lens**: `simplification` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Song.cpp:49](Song.cpp#L49)
- **Claim**: The loop body never branches on i (runs exactly once); it obscures the single-shot logic. Also `tracks.reserve(tracksJS.size()); // Testing` comment is stale.
- **Evidence (proven)**: Read Song.cpp:49; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Unwrap the single iteration into a plain block.
- **Status**: `deferred` (REFUTE: kept)

### F18 — Song.cpp: per-frame std::pow per output sample, and a duplicated !m_shouldFade guard

- **Lens**: `optimisation` · **Impact**: low · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Song.cpp:84](Song.cpp#L84) (also [Song.cpp:182](Song.cpp#L182))
- **Claim**: `GetVolumeForNextSample()` checks `!m_shouldFade` twice back-to-back (lines 85-87 and 91-93) before the fade logic, and `MixTracksToOut` computes `std::pow(GetVolumeForNextSample(), 2)` for every sample in the callback (line 182) — one pow per sample per frame.
- **Evidence (proven)**: Read Song.cpp:84; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Collapse the duplicate guard to one; precompute the frame-wide volume outside the per-sample loop (or cache it).
- **Status**: `deferred` (REFUTE: kept)

### F19 — Track.cpp hot path re-queries GetChannelCount() and resizes the buffer every frame

- **Lens**: `efficiency` · **Impact**: low · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Track.cpp:130](Track.cpp#L130)
- **Claim**: `ReadPCMFramesAndMixToOutput` calls `GetChannelCount()` (which reads the decoder) up to four times per frame (resize at 132, Map at 140, memset at 145-146) and resizes `m_tempBuffer` every callback even when already big enough.
- **Evidence (hypothesis)**: Read Track.cpp:130; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Cache channel count (from construction), resize only when needed.
- **REFUTE note**: Efficiency nit, not a proven hot-path win. GetChannelCount() is a trivial inlined getter (Track.cpp:92-96); resize is a no-op when buffer is big enough (guarded by std::max at :130-132). Real cost is ma_decoder_read_pcm_frames + Eigen row loop.
- **Status**: `deferred` (REFUTE: downgraded)

### F20 — Backend::GetSongName calls show->GetSong() twice

- **Lens**: `optimisation` · **Impact**: low · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Backend.cpp:244](Backend.cpp#L244)
- **Claim**: `auto song = show->GetSong();` (218) then `show->GetSong()->GetName()` (244) — the song is looked up twice, and `GetSong()` performs the full invalidation/lazy-load check on each call.
- **Evidence (hypothesis)**: Read Backend.cpp:244; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Reuse the `song` already fetched (e.g. `song->GetName()`).
- **Status**: `deferred` (REFUTE: kept)

### F22 — Backend.cpp: six methods repeat the identical guard+lock+GetShow boilerplate

- **Lens**: `structure` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Backend.cpp:131](Backend.cpp#L131) (also [Backend.cpp:149](Backend.cpp#L149), [Backend.cpp:167](Backend.cpp#L167), [Backend.cpp:185](Backend.cpp#L185), [Backend.cpp:202](Backend.cpp#L202), [Backend.cpp:224](Backend.cpp#L224))
- **Claim**: Play/Pause/Next/Previous/Playing/GetSongName each re-derive `m_data`, `m_data->data`, shared_lock, lib null check, show null check — ~60 lines of duplication. A new method copies the fragile guard; a lock-ordering change means editing N sites.
- **Evidence (proven)**: Read Backend.cpp:131; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: One private helper (e.g. `withShow(fn)`); methods become one-liners.
- **Status**: `deferred` (REFUTE: kept)

### F28 — Song exposes mutable public `tracks` and a public _FromJSON that reads as a mutator

- **Lens**: `over-engineering` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Song.h:19](Song.h#L19)
- **Claim**: `std::vector<std::shared_ptr<Track>> tracks;` is public and mutable (Song.h:19); `_FromJSON` is public and named like a mutator (Song.h:12). No second user signal; YAGNI keeps the class tight.
- **Evidence (hypothesis)**: Read Song.h:19; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Make tracks private (or at least document mutation); keep _FromJSON private.
- **Status**: `deferred` (REFUTE: kept)

### F29 — Library/Show eagerly parse and decode candidate files at startup

- **Lens**: `optimisation` · **Impact**: low · **Blast radius**: low · **Test protection**: not-applicable
- **Location**: [Library.cpp:27](Library.cpp#L27)
- **Claim**: The constructor parses the full Show JSON for every candidate and `Show::GetSong()` constructs a `Song` (and `Track` decoder init) before later candidates are considered; `Show` calls `GetSong()` inside the constructor (Show.cpp:44) and `m_songs.shrink_to_fit()` (Show.cpp:39) is a no-op hint.
- **Evidence (hypothesis)**: Read Library.cpp:27; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Defer Song/Track construction to first use (or on first play), so only the first valid show pays the decode cost.
- **Status**: `deferred` (REFUTE: kept)

### F30 — Backend.cpp AudioLoop: commented-out dev block, unused `int state`, unused decoder

- **Lens**: `dead-code` · **Impact**: low · **Blast radius**: low · **Test protection**: unprotected
- **Location**: [Backend.cpp:303](Backend.cpp#L303)
- **Claim**: AudioLoop carries a commented-out show-loading block (lines 309-344, including a hardcoded absolute path), a commented-out getchar block and `int state = 0` (line 341) that is unused. All dead.
- **Evidence (proven)**: Read Backend.cpp:303; confirmed by manual review (no analyzer coverage for C++).
- **Proposal**: Delete the commented-out blocks and unused locals; keep the idle/callback architecture.
- **Status**: `deferred` (REFUTE: kept)

---

## Decision ledger — what needs a call

1. **F6** — the claim that prints fire per-frame / unbounded was **refuted as framed**. The prints exist but are not per-frame hot-path noise. It is retained as a logging-facade observation folded into **F25**.
2. **F13** — `GetPos()`/`NeedsProcessing()` are dead code, **but** [openwiki/architecture/audio-pipeline.md:31](openwiki/architecture/audio-pipeline.md#L31) documents `GetPos()` as the seeking/position API. Decide: delete + update the wiki, or keep + mark unused.
3. **F16** — `m_path` is dead (never assigned; the constructor uses the parameter directly). The commented-out `m_shows` at [Library.h:33](Library.h#L33) is a design note, **not** dead code — do not clean it as part of F16.
4. **F23** — error-swallow is **partially** mitigated: the null-show path is handled by the caller at [Backend.cpp:103-106](Backend.cpp#L103-L106). Retain as robustness, not severity-high.
5. **F25** — prints on the real-time audio thread ([Backend.cpp:273](Backend.cpp#L273), [:278](Backend.cpp#L278), [:284](Backend.cpp#L284)). Lifecycle events, not pure debug noise — the strongest observability finding.
6. **F26** — downgraded: the Show-constructor silent returns are worth logging; the Backend guards are poll/no-op-by-design. Split the fix.
7. **F18** — `pow(GetVolumeForNextSample(), 2)` -> `x*x` is a micro-saving with no measurable benefit; not worth its own PR.
8. **F19** — efficiency nit downgraded: `GetChannelCount()` is a trivial inlined getter ([Track.cpp:92-96](Track.cpp#L92-L96)); the resize is a no-op when the buffer is already large enough.
9. **F1** — double free + `new/free` mismatch; `udata` is freed while object-added/removed handlers are still connected — use-after-free risk until `g_main_loop_quit`.

---

## Gaps — what this report does NOT show

- **SCAN coverage gap**: `challenge_scan` found no languages (C++20; the scanner only covers ts/python/go/rust). Dead-code/structure judgements rest on grep-level evidence + six grouped challenger agents, not analyzer output.
- **Library-scoring RESEARCH**: not applicable — C++20 using miniaudio/Eigen/nlohmann::json; no finding proposes a library swap. Recorded as a gap, not a finding.
- **No test suite** exists (`CMakeLists.txt` builds only `BTP_Backend`, no `ctest`, no CI test gate). Every finding is unprotected.
- **No benchmarks or profiler runs** in this deep pass; performance findings carry a hypothesis tier, not measured evidence.
- **F6** was refuted as framed and folded into F25; the F26 retains only the Show-constructor half.
- **No fix was applied.** All kept findings are `deferred` — the user decides from this document.

---

Every file reference is a `[file.cpp:NN](file.cpp#LNN)` link. Run artifacts: `.git/code-challenge/20261209-173611-backingtrackplayer/` (report.json, findings.json, decisions.jsonl).