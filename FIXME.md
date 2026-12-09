# Code-challenge fixes — BackingtrackPlayer_BG

Status: report + beads only; NOT applied yet. Interactive mode: each item is a prompt for the user.
Frozen surfaces: README-documented JSON config schema, relative paths, public entry main.cpp, Enter-toggles-play/pause, USB detection + playback — untouched by this document.

## Core correctness + stability (highest priority)

**F1 — Volume applied twice per frame (double fade, wrong gain).** Song.cpp:180-183 + Backend.cpp:292-294. MixTracksToOut multiplies each column by pow(GetVolumeForNextSample(), 2) and decrements fade frames; data_callback repeats the identical loop with a second GetVolumeForNextSample() per frame. Gain is applied ~vol^4 and fades run twice as fast. Fix: apply volume once per frame (keep it in MixTracksToOut or the callback), use v*v. (proven by reading; no tests)
**F2 — free(data) on a new Data(); UData/UDisksClient leaks.** Backend.cpp:285. free() on std::shared_mutex/shared_ptr payload is UB; udata and client never unref'd. Fix: delete data; unref udata + UDisksClient. (proven)
**F3 — mount_path leak per USB insert/remove.** Backend.cpp:~92 (and internal-fallback path). Fix: free/reuse mount_path on every path. (proven)
**F4 — Eigen::Map assumes planar pOutput; miniaudio is interleaved frame-major (hypothesis).** Backend.cpp:262. Verify against miniaudio docs/hardware; if wrong, interleaved indexing or planar config. (hypothesis — NOT verified, no audio run)
**F5 — File I/O / JSON parse / decoder init inside the real-time audio callback (hypothesis).** Backend.cpp:270 (GetSong -> Song ctor + ma_decoder_init_file -> JSON parse). Move loading out of the callback. (hypothesis)

## Cleanups / structure

**F6 — Dead code.** Track.h:14 m_pos never read; Show.h:22 used; Show.h:24 ShowGuard; Song.h:53 m_sampleProgress + Song.cpp:65 GetProgressInPCMFrames; Track.h NeedsProcessing; utils.h empty; Backend.cpp:329 ma_decoder decoder uninit on bad-init path; ExitOnFail unused; AudioLoop unused state int; commented blocks Backend.cpp:304-318, 340-355.
**F7 — Single-iteration loop + duplicate fade guard.** Song.cpp:49-55 (for i<1), Song.cpp:85-93 (duplicate `if (!m_shouldFade)`).
**F8 — defines.h typo (#endifc -> #endif) and stale INTERNAL_LIB_PATH (Documents vs Dokumente).** defines.h:10-11.
**F11 — duplicated guard boilerplate (Backend.cpp Play/Pause/Next/Previous/Playing/GetSongName; Show.cpp path split).** Low priority; needs tests first.
**F14 — defines.h INTERNAL_LIB_PATH silently controls fallback device path.** Use actual directory.
**F9 — printf in the real-time audio thread (Gone/Invalid/Finished, volume print) and silent Play/Pause/Next/Previous paths.** Drop hot-path prints; surface errors with file/field context from the main thread.
**F12 — Backend.cpp mixes USB enumeration, miniaudio device loop and public Backend API.** Restructure touches frozen USB/playback surfaces; needs care + tests.

## Scope / docs / tests

**F10 — README Show Config documents songs as array of objects; Show.cpp only accepts strings; test.show.json uses string form.** PROMPT FOR USER: which JSON schema wins? (align README to string form, or implement object form) — frozen surface, needs explicit decision.
**F11b — TODO.md lists usbstick detection unchecked though it is implemented.** Update TODO/README.
**F13 — zero tests anywhere (Track.cpp:57 / Song.cpp:41 are 'Testing' stubs).** PROMPT: add a smoke test target (config parse, wrap-around, channel routing)?

## Over-engineering / efficiency (deferred, needs measurement)

**F13a — Eigen for trivial 8ch f32 mix; unpinned gitlab FetchContent without checksum.** Likely replace by plain buffer; otherwise pin+checksum. No profile run.
**F16 — per-frame resize/Map construction and pow() per sample.** v*v, persistent buffer. No profile.
