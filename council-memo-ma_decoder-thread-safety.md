# Council Memo: Is `ma_decoder_read_pcm_frames()` thread safe?

Date: 2026-10-31 · Mode: supervisor-mediated council (fallback roster) · Pass cap: 2

## Question and scope

Is `ma_decoder_read_pcm_frames()` in the vendored miniaudio v0.11.26 (2026-10-31,
`thirdparty/miniaudio.h`) thread safe — (a) concurrent calls on one `ma_decoder`
instance, and (b) for this repo's playback chain
`Backend::data_callback` → `Song::MixTracksToOut` → `Track::ReadPCMFramesAndMixToOutput`?

Non-goals: performance tuning, refactoring, audio-architecture changes, FIXME.md F3.

## Recommendation

**No — `ma_decoder_read_pcm_frames()` is NOT thread safe without your own
synchronization.** Both advisors independently reached this from the vendored header:

- Doc at the decoding-API overview: "Decoding APIs can be called freely inside the
  device's data callback, but they are not thread safe unless you do your own
  synchronization." (`thirdparty/miniaudio.h:9953-9954`)
- Doc at the declaration itself: "Reads PCM frames from the given decoder. This is
  not thread safe without your own synchronization." (`miniaudio.h:10062-10069`)
- The implementation (`miniaudio.h:67590-67756`) mutates per-decoder state —
  `readPointerInPCMFrames`, input-cache fields, resampler/converter state — with no
  mutex or atomics; `struct ma_decoder` (`10013-10046`) contains no lock member and
  the header exposes no decoder lock API. Section 7.2 "Thread Safety and Locking"
  (`~2417`) covers the node graph / `ma_sound` design, not `ma_decoder`.

### Repo verdict (adjudicated by supervisor from direct source traces)

1. **Reads run on miniaudio's device thread** — `data_callback` is registered as
   `dataConfig.dataCallback` (`Backend.cpp:337`) and the device is started
   (`Backend.cpp:345`). A decoder used exclusively from that one thread is safe per
   the library contract.
2. **Seek does not cross threads today — the risk is latent, not live.**
   `Track::Seek` (`Track.cpp:99-104`) is reached only from `Song::ReverseTracks`
   (`Song.cpp:130`, invoked at `Song.cpp:151-153` inside `MixTracksToOut`, i.e. the
   device thread) and `Track::Play(true)` (`Track.cpp:118`) — but `Track::Play`
   defaults to `fromBeginning=false` (`Track.h:56`) and no caller passes `true`;
   `Song::Play` (`Song.cpp:68-73`) never calls `Track::Play`. Any future caller that
   seeks or plays-from-beginning from the app thread immediately violates the
   decoder contract (corruption or crash inside `ma_data_converter_reset`).
3. **A real cross-thread race exists around, but not inside, the decoder:**
   app-thread `Backend::Play/Pause/Next/Previous` take only a *shared* lock
   (`Backend.cpp:148-210`) while `data_callback` also holds a *shared* lock
   (`Backend.cpp:266`) and calls `show->Next()/Prev()`. Shared holders do not exclude
   each other, so `Show::m_songID` (plain int) and the lazy `m_currentSong`
   construction in `Show::GetSong()` (`Show.cpp:50-83`) are data-raced between the
   app thread and the audio thread, with possible double `Song` construction.
4. **Secondary races:** `Track::m_playing`/`m_ready` are plain `ma_bool32` written by
   control paths and read in the device-callback loop (`Track.cpp:113-124`) — UB
   regardless of miniaudio. Track destruction (`ma_decoder_uninit`, `Track.cpp:84-91`)
   can run on either thread via the `GetSong` reset paths; the callback's
   `shared_ptr` pinning helps, but the unique/shared lock asymmetry
   (`Backend::GetSongName` uses `unique_lock`, `Backend.cpp:239`) leaves a hole.

### Fix direction (lowest-risk shape)

- Enforce single ownership of each `ma_decoder`: keep all `ma_decoder_*` calls for a
  Track on the audio thread. Prefer posting control ops (seek, play-from-beginning,
  uninit) as commands consumed inside `data_callback`; a per-Track mutex is simpler
  but adds lock latency/jitter inside the audio callback.
- Serialize app-thread control ops (`Next/Prev/Play/Pause`) exclusively or via the
  same command queue; make `m_songID`/`m_currentSong` access safe.
- Make `Track::m_playing`/`m_ready` `std::atomic`.
- Define Track lifetime: destroy Tracks only when the device is stopped, or use a
  deferred-release queue.

## Accepted and rejected feedback

**Accepted (oracle + reviewer, Pass 1):** not-thread-safe verdict with verbatim header
quotes; unsynchronized implementation state; device-thread attribution of reads;
`m_playing` data race; uninit-vs-read hazard; single-owner rule; the latent-vs-live
Seek analysis; the shared-lock asymmetry race on `Show` state; double-`Song`
construction hazard.

**Rejected (oracle, Pass 1):** "live race today: `Backend::Pause/Play` from the main
thread reaches `ma_decoder_seek_to_pcm_frame`." Supervisor trace shows no active path
from the main thread to `Track::Seek`/`Track::Play(true)`; `Song::Play` only touches
fade state. Downgraded to latent contract violation.

**Supervisor-verified:** all line citations above were re-checked directly in
`Backend.cpp`, `Show.cpp`, `Song.cpp`, `Track.cpp/.h`, `main.cpp`.

## Owner decisions

1. Fix shape: command queue into `data_callback` vs per-Track mutex around
   `ma_decoder_*` calls.
2. Whether `Show` control ops (`Next/Prev/Play/Pause`) become exclusive-lock or
   queue-based.
3. Track-destruction policy while the device runs (stop-device-first vs
   deferred-release queue).
4. Whether to make `Track::m_playing`/`m_ready` atomic as part of the same fix.

## Evidence and run ids

- Pass 1: workflow `20183329-8f69-460b-9187-44d4eed48a78`;
  oracle run `2dd6b7e8-75ec-494e-b113-7ea631628e1e`;
  reviewer run `604a5235-e71b-4e43-96a2-8a6b64e76625`.
- Pass 2: resume path rejected by the workflow runtime
  (run `e2709cca-25b9-45b6-8acd-e9153e571eac`); fresh-context fallback
  (run `025317bd-1bcc-4d54-bc0d-e1688b7ad9e6`, children `94d2ae86`, `b911b5a1`)
  failed on infrastructure: local model `qwen4-35b-a3b-iq3r-v4` OOM at startup.
  Remaining disputes were settled by direct supervisor source verification instead
  of a third advisor round.
- Key sources: `thirdparty/miniaudio.h:9953-9954, 10062-10069, 67590-67756,
  10013-10046, 2417+`; `Backend.cpp:148-210, 234-240, 257-305, 337-345`;
  `Song.cpp:68-73, 124-135, 141-175`; `Track.cpp:84-91, 99-124, 127-172`;
  `Track.h:20, 56`; `Show.cpp:50-103`; `main.cpp:9-19`.

## Confidence and what would change the decision

**High** on the library answer (verbatim vendor docs + lock-free implementation).
**High** on the repo verdict after direct tracing. One item remains unverified:
whether the build defines `MA_NO_THREADS` or a callback-pumping mode that would move
the data callback onto the caller thread (none found in inspected sources).

Would change the decision: a build flag placing the callback on the same thread as
control callers (collapses the `Show`-state race); a vendored patch adding internal
decoder locking (changes the same-instance answer); any new app-thread caller of
`Track::Seek`/`Track::Play(true)` (promotes the latent violation to live).

## Roster, passes, fallbacks

- Fallback roster (no `council-*` profiles installed): **oracle** (fallback, launched
  with `context: "fork"`, parent-chat context-aware) and **reviewer** (fallback,
  normal profile context — runtime default, not independently confirmed).
- Passes run: 1 (complete, 2/2 structured reports, full agreement on the core
  question). Pass 2 attempted twice: resume rejected by runtime, then fresh-context
  fallback failed on model OOM. Pass 2 dispositions were adjudicated by the
  supervisor from direct source evidence; no advisor saw peer transcripts.