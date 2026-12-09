# FIXME — BackingtrackPlayer_BG Code Challenge

> Interactive code-challenge run (deep). Findings are **deferred to this document — not applied**.
> Each item is a prompt for the user before any code change is made.

```
┌──────────────────────────────────────────────────────────────────┐
│  TARGET   whole repository (C++20, ~1300 lines, no tests)        │
│  RUN      20261209-163023-btp-backend                             │
│  DEPTH    deep   MODE  interactive                              │
│  STATUS   16 findings · 0 accepted · 16 deferred · 0 rejected    │
│  FROZEN   README JSON schema · relative paths · main.cpp          │
│           Enter-toggles-play/pause · USB detection + playback     │
└──────────────────────────────────────────────────────────────────┘
```

## Dashboard

| Status | Count | Items |
|:------:|:-----:|-------|
| [PROVEN] | 12 | F1 F2 F3 F6 F7 F8 F9 F10 F11 F13 F12 F14 |
| [HYPOTHESIS] | 3 | F4 F5 F13a F16 → see detail |
| **Total** | **16** | |

Legend: `[PROVEN]` = confirmed by reading, no build run · `[HYPOTHESIS]` = needs verification on hardware/profile

---

## 1. Core correctness + stability

| ID | Lens | Severity | Location | Proof | One-line |
|:--:|------|:--------:|----------|:-----:|----------|
| F1 | simplification | **high** | [Song.cpp:180-183](Song.cpp#L180-L183), [Backend.cpp:292-294](Backend.cpp#L292-L294) | proven | Volume applied twice per frame → ~vol^4 gain, double-speed fade |
| F2 | stability | **high** | [Backend.cpp:285](Backend.cpp#L285) | proven | `free(data)` on `new Data()` (UB); UData/client leaks |
| F3 | stability | **medium** | [Backend.cpp:92](Backend.cpp#L92) | proven | `mount_path` leaks on every USB insert/remove path |
| F4 | stability | **high** | [Backend.cpp:262](Backend.cpp#L262) | hypothesis | `Eigen::Map` assumes planar pOutput; miniaudio is interleaved |
| F5 | stability | **medium** | [Backend.cpp:270](Backend.cpp#L270) | hypothesis | JSON parse + decoder init inside the real-time audio callback |

### F1 — Volume applied twice per frame
`MixTracksToOut` multiplies each column by `pow(GetVolumeForNextSample(), 2)` and decrements the fade counter; `data_callback` then repeats the exact same loop with a second `GetVolumeForNextSample()` per frame. Gain becomes `vol^4` and fades run twice as fast.
> Fix: apply volume once per frame (keep it in one place), use `v*v`.

### F2 — `free(data)` on `new Data()`
`Data` holds a `std::shared_mutex` and `std::shared_ptr<Library>`; `free()` on it is UB. `udata` and the `UDisksClient` are never unref'd either.
> Fix: `delete data`; unref `udata` and the client.

### F3 — `mount_path` leak
The `g_strdup`'d `mount_path` is freed only when a library already exists; the normal new-library path and the internal-fallback path leak it every USB insert/remove.
> Fix: free or reuse on every path.

### F4 — planar-vs-interleaved output (unverified)
`Eigen::Map<Eigen::MatrixXf> dstMat((float *)pOutput, OUT_CHANNEL_COUNT, frameCount)` indexes `pOutput` as channel-major. miniaudio's `dataCallback` is interleaved frame-major; if true, all playback is mis-routed.
> Fix (after verification): interleaved indexing or planar output config. **NOT verified — no audio hardware run.**

### F5 — I/O inside the audio callback (unverified)
`data_callback` can reach `GetSong()` → `Song` ctor → JSON parse + `ma_decoder_init_file` on the audio thread.
> Fix (after verification): move loading out of the callback. **NOT verified — no audio run.**

---

## 2. Cleanups + structure

| ID | Lens | Severity | Location | Proof | One-line |
|:--:|------|:--------:|----------|:-----:|----------|
| F6 | dead-code | low | [Track.h:14](Track.h#L14), [Show.h:22-29](Show.h#L22-L29), [Song.h:53](Song.h#L53), [Track.h](Track.h), [utils.h](utils.h), [Backend.cpp:329](Backend.cpp#L329), [Backend.cpp:304](Backend.cpp#L304) | proven | Dead members, helpers, commented blocks, `ma_decoder_uninit` on bad path |
| F7 | simplification | low | [Song.cpp:49-55](Song.cpp#L49-L55), [Song.cpp:85-93](Song.cpp#L85-L93) | proven | Single-iteration `for`; duplicate `if (!m_shouldFade)` |
| F8 | structure | medium | [defines.h:10-11](defines.h#L10-L11) | proven | `#endifc` typo; stale hardcoded `INTERNAL_LIB_PATH` (Documents vs Dokumente) |
| F9 | observability | medium | [Backend.cpp:270](Backend.cpp#L270), [Song.cpp:107](Song.cpp#L107), [Song.cpp:134](Song.cpp#L134) | proven | `printf` on the audio thread; silent `Play/Pause/Next/Previous` paths |
| F14 | structure | low | [Backend.cpp](Backend.cpp) | proven | Backend mixes USB enumeration, miniaudio device loop, public API (~408 lines) |
| F11 | structure | low | [Backend.cpp:128](Backend.cpp#L128), [Show.cpp:11](Show.cpp#L11) | proven | Duplicated guard boilerplate + path-split logic |

### F6 — Dead code
`m_pos`, `Show::used`, `ShowGuard`, `m_sampleProgress`/`GetProgressInPCMFrames`, `NeedsProcessing`, empty `utils.h`, `ExitOnFail`, unused `AudioLoop` state int, commented blocks [Backend.cpp:304-318](Backend.cpp#L304-L318) / [Backend.cpp:340-355](Backend.cpp#L340-L355), `ma_decoder decoder` uninitialized on the failure path.

### F8 — [defines.h](defines.h)
```cpp
#endifc   // typo — should be #endif
INTERNAL_LIB_PATH = /home/spacedviking/Documents/...  // stale; actual path uses Dokumente/
```
The stale path silently controls the fallback device path in `on_object_added`.

---

## 3. Scope / docs / tests

| ID | Lens | Severity | Location | Proof | One-line |
|:--:|------|:--------:|----------|:-----:|----------|
| F10 | scope | **high** | [Show.cpp:22](Show.cpp#L22), [README.md](README.md) | proven | README documents songs as objects; code/fixture use strings |
| F11b | scope | low | [TODO.md](TODO.md) | proven | Checklist lists `usbstick detection` unchecked though it is implemented |
| F13 | tests | **high** | [Track.cpp:57](Track.cpp#L57), [Song.cpp:41](Song.cpp#L41) | proven | Zero tests; stubs labeled `Testing`; no CTest in CMakeLists |

### F10 — README vs code schema drift — **needs your decision**
[README.md](README.md) documents `songs` as an array of objects (`{"path": "..."}`); `Show::Show` only accepts plain strings (`if (!jSong.is_string()) continue;`), and `test.show.json` uses the string form.
> **Prompt: which JSON schema wins?** Align the README to the string form, or implement object form? — frozen surface, needs explicit user decision.

### F13 — No tests
`find test/` returns only the `test.show.json` fixture; [CMakeLists.txt](CMakeLists.txt) has no `enable_testing()` / `add_test()`. Every behaviour in the ~1300-line repo is unprotected.
> **Prompt: add a smoke-test target?** (config parse, show/song wrap-around, Track channel routing)

### F11b — Stale TODO
[TODO.md](TODO.md) + [README.md](README.md) still list `usbstick detection` unchecked although [Backend.cpp](Backend.cpp) already implements insert/remove handling. Update docs to reflect shipped behaviour.

---

## 4. Over-engineering / efficiency — deferred, needs measurement

| ID | Lens | Severity | Location | Proof | One-line |
|:--:|------|:--------:|----------|:-----:|----------|
| F13a | over-engineering | medium | [CMakeLists.txt:6-9](CMakeLists.txt#L6-L9) | hypothesis | Eigen for a trivial 8ch f32 mix; unpinned gitlab `FetchContent` (no checksum) |
| F16 | efficiency | low | [Track.cpp:124-126](Track.cpp#L124-L126) | hypothesis | Per-frame `resize`/`Map` + per-sample `pow()`; `v*v` + persistent buffer |

> Neither is patched without a profile. Static analysis alone is not evidence.

---

## 5. Frozen surfaces (do not touch without explicit decision)

- README-documented JSON config schema (`songs` array shape = F10 prompt)
- Relative paths in config
- Public entry [main.cpp](main.cpp) — Enter toggles play/pause
- USB detection + playback flow ([Backend.cpp](Backend.cpp) `on_object_added/removed`, audio callback)

## 6. Where this came from

- **INTAKE** — whole repo, deep, interactive; benchmarks allowed
- **CHALLENGE** — five lens groups (simplification/dead-code · scope · optimisation/performance/efficiency · stability/hand-rolled · structure/tests/observability); all scouts completed
- **RESEARCH/REFUTE** — inlined (no `workflow_run` tool); F4/F5 marked hypothesis
- **DECIDE** — user asked for fixes in `FIXME.md`, not applied
- **Gaps** — `challenge_scan` unusable for C++ (0 candidates, empty languages); beads epic/children NOT created (`bd` not installed); no build/test run
- **Report** — `report.json` + `decisions.jsonl` in `.git/code-challenge/20261209-163023-btp-backend/` (validated)
