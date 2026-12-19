# Crash Hunt Report — stability challenge (deep)

Run: `20261216-234726-stability-crashes` · Mode: interactive · Lens: stability · Target: whole repo, focus "everything that could crash the program"
Run data: `.git/code-challenge/20261216-234726-stability-crashes/` (intake, scan, findings, verdicts, decisions, report.json — all schema-validated)

**8 findings (8 parts): 2 high, 4 medium-proven crash/leak paths, 2 latent. REFUTE: 7 KEEP / 1 DOWNGRADE / 0 DROP.**
No tests exist, so every finding is unprotected. No analyzer covered the C++ (challenge_scan gap); F5.1 is the only compiler-reproduced item. All statuses: deferred — you chose report-only delivery, no beads.

---

## F1 — SIGSEGV on unlabeled USB stick (high, proven) — Backend.cpp:69

**Trigger:** inserting any removable device whose filesystem has no ID_LABEL (the BG-SHOW filter's `return` is commented out at :70, so every removable device reaches :69).
`udisks_block_get_id_label` returns NULL when the property is absent; `std::string(label)` at :69 calls `strlen(nullptr)` → SIGSEGV on the D-Bus/GLib main-loop thread — the process dies exactly when media is inserted, and unlabeled sticks are ordinary hardware. The same function guards the identical pointer with `label && *label` at :114, proving the author already treats NULL as possible.

**Fix:** null-safe label expression before constructing the string (or restore the intended filter and skip nulls). Blast radius: Backend.cpp only, no contract change.

## F2 — Symlink escape: lexical-only path containment (high, proven) — UI/lib/paths.js:57

Also at: UI/server.js:224, 262, 279, 282 (recurs = 5).
**Trigger:** a symlink planted on the USB stick — the root is untrusted media by design — e.g. `Show/Tracks/x -> /home/user/.ssh`; then any UI action touching that path via localhost:4173.
Containment is `path.resolve` + `startsWith(root + path.sep)` only; grep for `realpath|lstat|isSymbolicLink` across UI/lib and server.js = 0. A symlinked entry passes, so delete (`unlinkSync`), upload (`renameSync`), audio serving (`sendFile`) and song/show writes read/write/delete **outside the root** as the node user.

**Fix:** resolve root and target with `fs.realpathSync` before comparing; critic refinement: realpathSync fails on not-yet-existing targets (delete/404 paths), so realpath the deepest existing ancestor and lstat each component. Caveat: severity scales with the server's deployment privileges, which are unverified. Blast radius: paths.js + server.js audio route, no contract change.

## F3.1 — Track leaks the decoder on ring-buffer init failure (medium, proven) — Track.cpp:84

**Trigger:** `ma_pcm_rb_init` failure (memory pressure), then Track destruction.
On failure the ctor sets `m_ready=false` and returns; `_Uninit` gates `ma_decoder_uninit` on `m_ready`, so decoder + file handle leak on every failed init. The two earlier failure paths in the same ctor (Track.cpp:60, :72) *do* uninit the decoder — this is the exception, not a convention.

**Fix:** decoder-init flag independent of `m_ready`; uninit whenever the decoder was initialized. Blast radius: Track.cpp/.h.

## F3.2 — Ring buffer never freed: OOM over a long gig (medium, proven) — Track.cpp:84

**Trigger:** every Track destruction — each song switch (Show.cpp:56/:91, Next/Prev) and each stick unplug.
The ring buffer allocated at :84 (SAMPLE_PREBUFFER=480000 frames × ch × 4 B ≈ **3.84 MB stereo**, more for multichannel) is never freed: `ma_rb_uninit` exists in miniaudio.h but has **zero call sites** outside thirdparty. Every switch/unplug leaks one buffer per track → unbounded growth during a gig → OOM.

**Fix:** call `ma_rb_uninit(&_m_buffer)` in `_Uninit` when init succeeded (needs its own flag — the rb struct carries no initialized state). Blast radius: Track.cpp/.h.

## F4 — Song self-deadlock via Seek under held lock (latent, hypothesis) — Song.cpp:144 → :153 → :129

`MixTracksToOut` holds `unique_lock(m_mutex)` (:144), then `MustReverse()` → `ReverseTracks()` → `Seek()` re-acquires the same non-recursive `std::shared_mutex` (:129) on the same audio thread → UB under the standard, hang under libstdc++.

The scout called it unreachable; **the critic showed that argument does not hold:** `m_playing` is never initialized (Song.cpp:23 commented out; Song.h:49 leaves the atomic indeterminate), and a stale `m_mustReverse` survives `Play()` (:68-70) — so a narrow path (uninitialized read, or the race between :68 and :70) may reach the deadlock. Live the moment any stop/restart button calls `Pause(true)` while playing.

**Fix (critic's preference):** private unlocked `Seek` helper called by both paths — `Track::Seek` locks nothing itself, so it is mechanically safe; dropping the lock mid-mix would change the mix's concurrency guarantee. Blast radius: Song.cpp.

## F5.1 — JSON show-ingestion path does not compile (medium, measured) — DOWNGRADE — Library.cpp:20, :26

Reproduced: `clang++ -std=c++20 -fsyntax-only -DJSON_SUPPORT Library.cpp` → `m_dir` undeclared (:20 — not a member; Library.h has only m_device/m_path/m_show, and the fix is `entry.path()`), `ifstream` undefined (no `<fstream>`), missing `;` (:26).
Critic repositioning: JSON_SUPPORT is off in every shipped build, so under the shipped config this is **not a runtime stability risk** — it is a compile blocker on the macro-gated `.show.json` ingestion path, which is nonetheless the intended production format. Worth fixing because it is cheap and unblocks that path.

## F5.2 — Malformed stick JSON would std::terminate (medium, hypothesis) — Library.cpp:66

Once F5.1 is fixed and JSON_SUPPORT on: the constructor's catch covers only `filesystem_error`; an nlohmann `parse_error` on malformed stick JSON escapes to `std::terminate` on the GMainLoop thread at every insert. **Same root cause recurs at Show.cpp:73** — the fix should cover both.

## F6 — getchar() EOF spin: 100% CPU, no exit (medium, proven, changes_contract) — main.cpp:10

**Trigger:** running BTP_Backend without a controlling terminal (systemd unit, kiosk, stdin=/dev/null).
`getchar()` at EOF returns -1 immediately every iteration → the idle lambda spins at 100% CPU toggling Pause/Play as fast as the audio thread reacts, flooding stdout, with no exit. Live loop: Backend.cpp:387-405 (exit machinery commented out).
Critic refuted the scout's dangling-capture caveat: the loader thread is joined at :407 *before* the captured locals die, and the device is uninited only after the join — so breaking the loop falls through to `can_run=false` and the join, safely.

**Fix:** detect `getchar() == EOF` and break. Note: `changes_contract: true` — it adds an exit path to an entry point that today only a signal can terminate (frozen surface).

---

## Gaps

- No analyzer evidence: challenge_scan has no C++ support; TS stability analyzers not run (allowCode was not granted).
- No tests exist; every finding is unprotected.
- No runtime reproduction (no USB/udisks device, no systemd run); tiers rest on code reading except F5.1 (compiler-reproduced).
- UI server deployment privileges and whether its root points at stick media are unverified premises.
- Not read: UI/public frontend JS, openwiki/, README, SampleMedia; thirdparty spot-checked only at call sites.