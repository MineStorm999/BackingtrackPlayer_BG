# BackingtrackPlayer_BG — Crash Report

Code challenge run `20261219-233329-crash-hunt` · 2026-12-19/20 · depth `standard`, mode `interactive`, lens `stability`
Scope: whole repo except `UI/`, `build/`, `thirdparty/`. Nothing was fixed — report only, per instruction.

## Executive summary

10 findings: **1 high, 6 medium, 3 low**. One crash is proven by a running repro on the shipping compiler; the rest are
analyzer-confirmed or code-proven with argued triggers. All findings are **deferred** (user instruction: do not fix).

| # | ID | Severity | Evidence | Where | One-liner |
|---|----|----------|----------|-------|-----------|
| 1 | F1 | **high** | proven (repro, SIGABRT) | `Song.cpp:53-56` | `back()` on empty vector after `pop_back()` — aborts on the first invalid track |
| 2 | F4 | medium | proven (repro, latent) | `Track.cpp:14/27`, `Song.cpp:32/39` via `Show.cpp:103` | nlohmann `type_error` escapes `GetSong`'s try/catch → terminate (needs `JSON_SUPPORT`) |
| 3 | F2 | medium | proven (clang-analyzer) | `Backend.cpp:369/399/400` | `new`'d objects freed with `free()` — UB, and leaks the whole lib→Show→Song chain |
| 4 | F3 | medium | proven (code) | `Backend.cpp:399-404` | UAF window: data/udata freed before the D-Bus thread is quit and joined |
| 5 | F5 | medium | hypothesis | `Backend.cpp:115/146/153` | `udisks_block_get_device()` NULL → `std::string(nullptr)`/`std::cout` → SIGSEGV |
| 6 | F6 | medium | hypothesis | `Show.cpp:50-103` | check-then-create race: 4 threads build duplicate Songs concurrently |
| 7 | F7 | medium | proven (semantics) | `main.cpp:10` via `Backend.cpp:355` | `getchar()` at EOF spins the idle loop at 100% CPU, hammering the load path |
| 8 | F8 | low | proven | `Track.cpp:189` | ring-buffer/decoder return values ignored — silent wrong position, glitch not crash |
| 9 | F10 | low | hypothesis | `Backend.cpp:353-359` | unreachable cleanup: leaked loader thread, device never uninited, dangling-reference unwind window |
| 10 | F9 | low | proven (bounded) | 8 analyzer sites | narrowing conversions — adjudicated, no crash path, not actionable |

## Build and environment notes

- The shipping build is **clang++** (per `build/compile_commands.json`); the repro was built with clang++ to match.
- The x86_64 branch (`CMakeLists.txt:35`) compiles **without `-O` flags**, so `_GLIBCXX_ASSERTIONS` is on:
  `std::vector::back()` on an empty vector **aborts** (SIGABRT) instead of being silent UB.
- The aarch64 branch (`CMakeLists.txt:37`) compiles `-O3` (assertions off) — there the same bug is UB reading a wild
  pointer. The crash therefore **manifests differently per platform**.
- No test harness exists in the repo (no test target, no test files) — every finding is `test_protection:
  not-applicable`; any future fix lands without a safety net.

---

## F1 — Empty-vector `back()` after `pop_back()` (HIGH, proven)

**Where:** `Song.cpp:53-56` (`Song::_FromJSON`).

**Claim:** the loader pops invalid tracks (`m_tracks.pop_back()`, line 53) and then unconditionally dereferences
`m_tracks.back()->GetLenght()` at line 56. If the first (or any leading) track is invalid the vector is empty and
`back()` is called on it: SIGABRT on the x86_64 build (assertion, `stl_vector.h:1360`), UB wild-pointer read on the
aarch64 build.

**Trigger is realistic, not exotic:** any corrupt/unsupported wav, or **any wav with more than 8 channels** — the
synthetic routing maps channel 8 to output 8, which is `>= OUT_CHANNEL_COUNT` (8), so the Track is invalid. Song
construction runs from the audio callback (`Backend.cpp:253`, `GetSong` default `force=true`), the loader thread
(`Backend.cpp:334` → `Show::_BufferPCMFrames` → `GetSong`) and the main thread (`GetSongName`), so the crash lands on
whatever thread loads the song first.

**Evidence:** reproduced twice — `/tmp/btp-crash-repro/repro` and `repro-clang` (shipping clang++, links the repo's
real `Song.cpp`/`Track.cpp`), case A → SIGABRT exit 134; case B (9-channel wav + synthetic routing) reaches the
invalid-track path.

**Fix proposal:** after `pop_back()`, `continue` instead of touching `m_tracks.back()`; compute `m_lenghtInPCMFrames`
only from valid tracks.

**Refute:** KEEP — critic independently reproduced SIGABRT (cases A/B) and verified code, build flags and the
end-to-end trigger.

---

## F4 — nlohmann `type_error` escapes `Show::GetSong` (MEDIUM, proven but latent)

**Where:** `Track.cpp:14` (`data['path']`), `Track.cpp:27` (`data['routing']`), `Song.cpp:32` (`config['name']`),
`Song.cpp:39` (`config['tracks']`), thrown out through `Show.cpp:103`.

**Claim:** `Show::GetSong` wraps `nlohmann::json::parse` in try/catch (`Show.cpp:71-88`) but constructs the Song
**outside** it at `Show.cpp:103` (`make_shared<Song>`). The constructors do `operator[]` on values that may not be
objects (e.g. a `tracks` entry that is a string, or a top-level array) → nlohmann `type_error.305`, which nothing
catches on this path. From the audio callback (a C function) an escaping exception reaches `std::terminate`; from
`idleFunc` it unwinds `AudioLoop` (see F10).

**Latent in the default build:** `JSON_SUPPORT` is commented out (`defines.h:11`), both synthetic JSON producers are
well-formed (`Show.cpp:88-100`, `Library.cpp:46-59`) and the D-Bus-thread Show construction IS caught
(`Library.cpp:68-76`). **Live the moment JSON support is enabled or a malformed show file is fed to it.**

**Evidence:** repro `repro-clang C` builds a Song with a non-object track entry; `type_error.305` ("cannot use
operator[] with a string argument with string") escapes the constructor exactly as the `Show.cpp:103` call site would.

**Fix proposal:** type-check before `operator[]` (extend the existing `is_object()`/`is_string()`/`is_array()` guards),
or wrap the Song construction at `Show.cpp:103` in the same try/catch that wraps the parse.

**Refute:** DOWNGRADE high→medium — mechanism real and reproduced, but unreachable in the shipping build.

---

## F2 — `new`'d Data/UData freed with `free()` (MEDIUM, analyzer-proven)

**Where:** `Backend.cpp:369` (client-init failure path), `Backend.cpp:399-400` (normal teardown).

**Claim:** `Backend::DiscLoop` allocates `Data` with `new` (`Backend.cpp:363`) and `UData` with `new`
(`Backend.cpp:373`) but releases them with `free()` at 369/399/400. Mismatched new/free is UB: it skips destructors
and ASan/non-glibc allocators abort on it.

**Stronger than a latent UB:** `Data` holds `std::atomic<std::shared_ptr<Library>>` (`Backend.h:14`), which is **not
trivially destructible** on this toolchain, so `free(data)` at 399 skips the shared_ptr destructor and **leaks the
lib→Show→Song→ring-buffer chain** whenever `lib` is non-null — the normal stick-inserted state (set at
`Backend.cpp:129`). `UData` is trivial (`Backend.h:19-22`).

**Evidence:** clang-analyzer-unix.MismatchedDeallocator at `Backend.cpp:369/399` (scan/clang-tidy.log:313/374),
confirmed by direct code reading; critic verified the non-trivial-dtor fact via static_assert and that `lib` is set at
`Backend.cpp:129` in normal operation. The leak is established statically, not demonstrated under ASan/valgrind.

**Fix proposal:** use `delete data` / `delete udata` (or unique_ptr ownership) at `Backend.cpp:369/399/400`.

**Refute:** KEEP — analyzer hit confirmed by code reading; critic strengthened it (real leak of the lib chain on the
normal path).

---

## F3 — UAF window: frees before `g_main_loop_quit`/join (MEDIUM, code-proven)

**Where:** `Backend.cpp:399-404`.

**Claim:** `AudioLoop` returns on device failure, then `free(data)`/`free(udata)` run at 399-400 **before**
`g_main_loop_quit(loop)` and `dbus_thread.join()` at 403-404. The D-Bus thread runs `g_main_loop_run(loop)` until
quit, and the connected callbacks (`on_object_added`/`on_object_removed`, `Backend.cpp:388-390`) dereference `udata`
(`udata->data->lib` etc.) on every D-Bus event. Between the frees and the quit/join, a concurrent USB event makes a
callback read freed memory — a use-after-free window on the device-failure path (`AudioLoop` early returns at
`Backend.cpp:315/321`).

**Evidence:** ordering quotable from `Backend.cpp:398-404`; callbacks' use of udata at `Backend.cpp:53-54/:121/:139/
:149`; signal connects at `:388-390` while the D-Bus thread runs `g_main_loop_run` at `:394`. Crash requires the rare
device-failure path plus a D-Bus event inside the microsecond window — argued, not exercised.

**Fix proposal:** quit the main loop and join the D-Bus thread **before** freeing data/udata (reorder
`Backend.cpp:399-404`).

**Refute:** KEEP — ordering and callbacks' udata use verified; the reorder fix is correct under any dispatch model.

---

## F5 — NULL `udisks_block_get_device()` dereferenced (MEDIUM, hypothesis)

**Where:** `Backend.cpp:115`, `Backend.cpp:146`, `Backend.cpp:153`.

**Claim:** `udisks_block_get_device()` can return NULL (UDisks2 block object without a Device property, e.g. during a
removal race or an unusual block type). Line 115 streams it into `std::cout`, line 146 streams the result of a fresh
call, and line 153 constructs `std::string(device)` from it; both `std::cout << (const char*)nullptr` and
`std::string(nullptr)` are UB (libstdc++ runs `strlen` on the null pointer → SIGSEGV on the D-Bus thread →
terminate). No NULL check exists at any of the three sites — while the **label on the same line IS NULL-checked**
(`Backend.cpp:116`), an asymmetry that supports oversight.

**Evidence:** argued from reading; NULL case not exercised (needs crafted UDisks2 state), so hypothesis.

**Fix proposal:** NULL-check the device pointer (or use a fallback label) before streaming or constructing
`std::string` from it at `Backend.cpp:115/146/153`.

**Refute:** KEEP — no NULL check at any site, label/device asymmetry confirmed; NULL reachability unproven, check
remains cheap defense.

---

## F6 — `Show::GetSong` check-then-create race (MEDIUM, hypothesis)

**Where:** `Show.cpp:50` (load), `Show.cpp:63` (test), `Show.cpp:103` (create).

**Claim:** `Show::GetSong(force=true default, Show.h:13)` is called concurrently from **four** threads: the audio
callback (`Backend.cpp:253`), the loader thread (`Backend.cpp:334` → `Show::_BufferPCMFrames` → `GetSong`), the main
thread (`GetSongName`, `Backend.cpp:201`) and the D-Bus thread (`Library.cpp:28/61` → `Show.cpp:38`). The members
`m_currentSong`/`m_songID`/`m_currentSongID` are atomics, but the check-then-create sequence (load → test `!song &&
force` → create → store) is not atomic as a whole: two threads can both see no song and both construct one.
`Show.h:12` documents the contract *"only use force, when using unique lock!!!"* — the callers violate it (locks
commented out at `Backend.cpp:238/416/436`, Show has no mutex member).

**Impact:** each Song loads and decodes wav files and allocates ring buffers (~1.9 MB per channel, `Track.cpp:88`);
the losing Song is destructed on an arbitrary thread and progress/finished state desyncs. No memory corruption
(`atomic<shared_ptr>` stores keep objects alive), but heavy wasted work on the audio thread, and it widens every
other audio-thread finding (F1/F4/F7 fire at maximum rate while the race window is open).

**Fix proposal:** guard the create path with a mutex (or `std::call_once` per song id) so only one thread builds a
Song; keep the atomic loads for the read path.

**Refute:** KEEP — structural race, documented contract and fourth caller verified; frequency unmeasured.

---

## F7 — `getchar()` at EOF spins the idle loop (MEDIUM, proven)

**Where:** `main.cpp:10` (the `idleFunc` lambda), called unconditionally in a tight `while (true)` from
`Backend.cpp:355`.

**Claim:** `getchar()` returns EOF immediately every time when stdin is at EOF (closed, redirected from /dev/null, or
run detached): the loop spins at 100% CPU, toggles Play/Pause on every iteration, and calls `GetSongName(true)` each
pass — which drives `Show::GetSong` (force=true) and therefore the F6 create race and the F1/F4 crash paths at
maximum rate. The process has no exit path in ANY state — only signals kill it.

**Evidence:** EOF-immediately semantics are standard C; code read `main.cpp:9-18` and `Backend.cpp:338/353-356`.
Critic nuance: the spin alone does not re-enter Song construction after the first pass (`m_currentSong` holds until
songID changes; the audio callback's `Prev()` at `Backend.cpp:256` can drive recreation), but the first construction
already crashes on a >8-channel stick (F1), so the practical consequence stands. Spin not exercised against the full
app.

**Fix proposal:** check `getchar()`'s return (EOF → break out of the idle loop / quit) or use a blocking wait that
does not depend on stdin (e.g. condition_variable on the quit signal).

**Refute:** KEEP — semantics and structure verified; locator `main.cpp:10` confirmed (critic's own `:56` was stale).

---

## F8 — Ring-buffer/decoder return values ignored (LOW, proven)

**Where:** `Track.cpp:185-194` (`Track::Seek`).

**Claim:** `ma_decoder_seek_to_pcm_frame`, `ma_pcm_rb_acquire_read` and `ma_pcm_rb_commit_read` are called without
checking any return value. **Verified memory-safe:** `ma_rb_acquire_read` clamps the request to available bytes and
returns `MA_SUCCESS` (`thirdparty/miniaudio.h:58415-58450`), `ma_rb_commit_read` rejects only capacity overflow
(`:58458-58475`), and Seek/`_BufferPCMFrames` are serialized by `Song::m_mutex` (`Song.cpp:133` unique_lock vs
`:204` shared_lock) — so no overrun crash and no pre-seek frames deterministically survive the drain. The real
residual defect: an unchecked `ma_decoder_seek_to_pcm_frame` failure (out-of-range position) leaves the decoder
silently at the old position, and the ignored rb results hide any future failure — glitch-level audio wrongness, no
crash.

**Fix proposal:** check the `ma_result` of seek/acquire/commit; on failure log and skip the buffer drain.

**Refute:** DOWNGRADE — defect real but the earlier stale-frames mechanism was wrong (drain closes the gap; mutex
serializes). Impact stays low.

---

## F10 — Unreachable cleanup / leaked loader / dangling-reference unwind window (LOW, hypothesis)

**Where:** `Backend.cpp:353-359` (`AudioLoop`).

**Claim:** the `while (true) { idleFunc(this); }` loop (353-356) has no exit condition, so the cleanup that follows —
`can_run=false`, `loader->join()`, `ma_device_uninit()` (357-359) — is **unreachable in normal operation**: the
loader thread (new'd at `Backend.cpp:327`, never deleted) leaks and the playback device is never uninited on any
normal exit. Additionally, if `idleFunc` (the `main.cpp:9-18` lambda, which calls `GetSongName(true)` →
`Show::GetSong`) ever throws (F4 type_error with `JSON_SUPPORT`, or bad_alloc), the exception unwinds `AudioLoop`
past the cleanup: the loader keeps running against `AudioLoop`'s stack locals (`&can_run`, `&b`) that die with the
frame, the device stays live, and the D-Bus thread is never quit. The process then reaches `std::terminate` at main
regardless (nothing catches on the Run/DiscLoop/AudioLoop path), so the residual harm is the unwind window plus the
leaks, not a freed-data UAF (data is leaked, not freed, on that path).

**Fix proposal:** wrap the AudioLoop body (or the loader/device) in RAII so cleanup runs on any exit; delete the
loader thread; make the loader capture values or hold ownership instead of dangling references.

**Refute:** DOWNGRADE medium→low — defect cluster real, but the freed-data UAF mechanism was wrong (throw unwinds
past the frees; terminate at main anyway).

---

## F9 — Narrowing conversions, adjudicated (LOW, not actionable)

clang-tidy `bugprone-narrowing-conversions` fires at eight user-code sites (`Track.cpp:143/170/242`,
`Song.cpp:83/194`, `Backend.cpp:276/335`, `Show.cpp:132`). Each was read and bounded: the converted values are frame
counts (<= FRAME_COUNT = 4800 per period), channel indices (< 32), song/track counts and positions derived from them,
so none can overflow at realistic run sizes. **No crash path found** — reported so the scan hits are adjudicated
rather than silently dropped. Dropped from the findings list (no crash path, no action).

---

## Tooling gaps

- `challenge_scan` does not support C++ (ts/python/go/rust only); clang-tidy + a manual ASan/UBSan repro harness were
  used instead.
- cppcheck not installed on the host; not run.
- No test harness in the repo — any fix lands without a safety net.
- aarch64 `-O3` branch read from `CMakeLists.txt:37` but not built; its UB manifestation is argued, not run.
- F3/F5: which GMainContext dispatches the udisks signals is unverified glib semantics (affects exploitability, not
  the ordering defect).
- F5: NULL reachability of `udisks_block_get_device()` unproven (local header undocumented; needs crafted UDisks2
  state).
- F7: EOF spin not exercised against the full app (needs detached stdin + udisks2 + audio device).
- F2: lib-chain leak at `Backend.cpp:399` established statically (non-trivial dtor), not demonstrated under
  ASan/valgrind.
- RESEARCH phase skipped: no library-lens findings (stability-only scope).
- No code-challenger scout agents spawned: the lead ran the challenge inline with a proven repro harness.
- beads skipped: `bd` not installed and the instruction was markdown report only, no beads, no PR comment.

## Decisions

All findings **deferred** (`decided_by: user`) per the instruction *"do not fix anything yourself"* — this run is
report-only. F9 dropped by REFUTE (no crash path). Full decision log:
`.git/code-challenge/20261219-233329-crash-hunt/decisions.jsonl`.