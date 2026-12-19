# Code Challenge Report — Bug & Crash Hunt

**Run:** `20261218-232629-bug-crash-hunt`  
**Target:** BackingtrackPlayer_BG C++ backend (UI/ excluded)  
**Depth:** standard  |  **Mode:** interactive  |  **Created:** 2026-12-19T00:12:08Z

## Summary

- Found: **31** — Accepted: **31** — Deferred: 0 — Rejected: 0 — Dropped: 0
- By impact: **high 7**, medium 12, low 12

> **Delivery constraint (user):** report only — no source files were edited. All fixes below are proposals for the user to apply personally.

## High-impact findings

### F1 — Unguarded JSON parse on the show-load path crashes the process on malformed .song.json

- **Lens:** stability  |  **Impact:** high  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Show.cpp:66`
- **Claim:** Show::GetSong(force=true) runs nlohmann::json::parse(f) with no try/catch. A malformed .song.json throws json::parse_error, which propagates through GetSong into Backend::data_callback (the miniaudio audio thread). An exception escaping a C callback reaches std::terminate. Latent in the default build because JSON_SUPPORT is off (F16); live the moment JSON config is enabled.
- **Evidence:** Code read Show.cpp:66-70: 'auto s = nlohmann::json::parse(f);' with no surrounding try/catch; nlohmann parse throws parse_error on invalid input (library semantics). Callback path: Backend.cpp data_callback -> Show::GetSong(true).
- **Proposal:** Wrap parse (and the JSON_SUPPORT branch) in try/catch returning nullptr with a stderr diagnostic; add a malformed-file regression test when a test harness exists (F31).
- **Status:** accepted (decided_by: user)

### F2 — Track constructor indexes JSON without type guards; malformed routing throws uncaught type_error

- **Lens:** stability  |  **Impact:** high  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Track.cpp:15`, `Track.cpp:21`, `Track.cpp:28`, `Track.cpp:52`, `Track.cpp:63`, `Track.cpp:66`, `Track.cpp:69`  (recurs x7)
- **Claim:** Track::Track reads data["path"], data["volume"], data["routing"], routing[i], jDstChannels[j] and compares json values (>=, <) without full type guards. Missing keys, wrong types (string/array/null entries in the routing matrix) or non-numeric channel ids throw nlohmann type_error / out_of_range, uncaught, on the load path called from the audio callback. Same latent condition as F1 (JSON_SUPPORT off by default).
- **Evidence:** Code read Track.cpp:9-90: guards exist for is_null/is_string/is_number/is_array on the top-level fields, but the routing matrix elements (jDstChannels[j]) are indexed and compared (Track.cpp:66-73) with no per-element type check; nlohmann comparisons on non-numeric json throw type_error.
- **Proposal:** Guard every routing element (is_number) before indexing/comparing, or parse the routing matrix with explicit error results; return a not-ready Track instead of throwing.
- **Status:** accepted (decided_by: user)

### F3 — Audio callback does file I/O, heap allocation, printf and state mutation on the realtime thread

- **Lens:** stability  |  **Impact:** high  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Backend.cpp:280`, `Show.cpp:62`, `Backend.cpp:304`, `Backend.cpp:312`, `Backend.cpp:327`  (recurs x4)
- **Claim:** data_callback (miniaudio RT thread, 100 ms period) lazily loads the current song via show->GetSong(true): path substrings, ifstream, json build/parse, make_shared<Song>, ma_decoder_init_file, ma_pcm_rb_init, temp-buffer resize. It also printf()s ('Gone'/'Invalid'/'Finished'), mutates show state (show->Prev()/Next()) and notifies the loader every callback. Any of this stalling overruns the period: audible dropout; on some backends an exception here terminates.
- **Evidence:** Code read Backend.cpp:280-330 (data_callback body) and Show.cpp:46-107 (GetSong lazy-load chain with make_shared + decoder init under force=true). printf sites at Backend.cpp:304,308,313; Prev/Next at 307,312; requests+=frameCount+notify_all at 327.
- **Proposal:** Pre-load/warm the current song off the callback (loader thread or at show load); move Prev/Next scheduling to the loader thread; remove printf from the callback. The three sub-fixes (preload, no printf, no state mutation) can be decided separately.
- **Status:** accepted (decided_by: user)

### F4 — Loader thread bypasses the mutex; audio callback takes a unique_lock every period; decoder/ringbuffer unsynchronised

- **Lens:** stability  |  **Impact:** high  |  **Blast radius:** high  |  **Evidence:** proven
- **Where:** `Song.cpp:148`, `Track.h:14`, `Song.cpp:201`, `Track.cpp:138`, `TODO.md:1`  (recurs x5)
- **Claim:** Song::MixTracksToOut takes std::unique_lock(m_mutex) (write lock) on every audio callback (Song.cpp:148). The loader thread path Backend::_BufferPCMFrames -> Song::_BufferPCMFrames (Song.cpp:201, no lock) -> Track::_BufferPCMFrames (Track.cpp:138, no lock) touches m_decoder and _m_buffer with NO synchronisation, and Track has no mutex at all. The mutex therefore protects only against Seek, not against the loader: concurrent ma_decoder_read_pcm_frames (loader) vs ring read + ma_decoder_get_cursor_in_pcm_frames (audio, via Track.cpp:225 GetPos in the >25ms printf) is a data race on miniaudio objects that are not thread-safe. TODO.md:1-2 admits 'reinit buffer thread and decoder pos (thread safe)' is unfinished. The unique_lock on the RT thread is itself an RT violation and can block behind the loader.
- **Evidence:** Code read: Track.h has no mutex member; Track.cpp contains no lock statements (lead verified full file); Song.cpp:129/148 are the only locks (Seek, MixTracksToOut); Song.cpp:201-214 and Backend.cpp:462-479 loader chains take no lock. Exact race interleaving is argued, not reproduced (hypothesis component).
- **Proposal:** Give all decoder/ringbuffer access a single owner thread or a Track-level lock that BOTH paths take; replace the callback unique_lock with a lock-free handoff (the ringbuffer itself is the synchronisation point once the decoder is single-owner); document the locking contract instead of commented-out locks.
- **Status:** accepted (decided_by: user)

### F8 — ReadPCMFramesToTemp writes at frame-count offsets instead of sample offsets - corrupted audio on partial ring reads

- **Lens:** stability  |  **Impact:** high  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Track.cpp:118`, `Track.cpp:133`  (recurs x2)
- **Claim:** In Track::ReadPCMFramesToTemp, 'read' counts FRAMES but is used as a SAMPLE offset: memcpy(&m_tempBuffer[read], ...) (Track.cpp:118) and memset(&m_tempBuffer[read], ...) (:133) should use read * GetChannelCount(). The sibling function ReadPCMFramesAndMixToOutput does it correctly (memset at :230 uses read * GetChannelCount()), proving intent. On any partial ring read - track start, seek, pause/resume, end of song, or loader lag - the second chunk is written over the wrong region: valid audio is overwritten/zeroed and stale samples leak into the mix. No out-of-bounds (buffer is resized to >= count*channels), but the mixed output is corrupted. This is the core audio path of the product.
- **Evidence:** Code read Track.cpp:102-137 (ReadPCMFramesToTemp) vs Track.cpp:228-232 (correct offset in ReadPCMFramesAndMixToOutput). Offset arithmetic checked for OOB: max end index <= count*channels <= buffer size, so corruption-only, not memory-unsafe.
- **Proposal:** Use &m_tempBuffer[read * GetChannelCount()] at both sites (or restructure to acquire once and avoid multi-chunk staging, see F10).
- **Status:** accepted (decided_by: user)

### F16 — Documented JSON show/song config is inert by default: JSON_SUPPORT is commented out

- **Lens:** scope  |  **Impact:** high  |  **Blast radius:** high  |  **Evidence:** proven
- **Where:** `defines.h:11`, `Show.cpp:66`, `README.md:28`  (recurs x3)
- **Changes documented behaviour:** yes
- **Claim:** README documents the JSON config ('### JSON Config', song/show .json files, 'All paths must be relative'), and Show.cpp:66-70 implements it under #ifdef JSON_SUPPORT - but defines.h:11-13 keeps JSON_SUPPORT commented out, so the default build runs the synthetic branch (Show.cpp:69-90: fabricated single-track JSON with 32-entry routing). The entire documented configuration feature - and the JSON parsing code around it (F1, F2) - is dead in the shipped configuration. Whether to enable it or remove it is a design decision (scope lens: this is the user's call).
- **Evidence:** Code read defines.h:11-13 ('// #define JSON_SUPPORT 1' commented), Show.cpp:63-90 (#ifdef/#else branches), README.md JSON Config section. No build flag defines JSON_SUPPORT (CMakeLists.txt has no such definition).
- **Proposal:** Decide: (a) enable JSON_SUPPORT, fix F1/F2 first, and test with real show files; or (b) delete the JSON scaffolding and the README section, making the synthetic path the documented behaviour. Either way the documented behaviour changes, hence changes_contract.
- **Status:** accepted (decided_by: user)

### F23 — Audio device init/start failure is printf-only and the run continues as if healthy

- **Lens:** observability  |  **Impact:** high  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Backend.cpp:365`
- **Claim:** AudioLoop: ma_device_init failure prints 'Failed to open playback device.' and returns; ma_device_start failure prints and returns (Backend.cpp:365-372). The result is discarded, nothing reaches stderr, the exit code stays 0, and DiscLoop/main continue. On a field machine with no soundcard the operator sees a healthy-looking process that plays nothing.
- **Evidence:** Code read Backend.cpp:363-373 (both failure branches: printf + return, no propagation); main.cpp returns 0 unconditionally.
- **Proposal:** Log failures to stderr with the miniaudio result code, propagate the failure up (DiscLoop -> main), and exit non-zero so systemd/service supervision sees it.
- **Status:** accepted (decided_by: user)

## Medium-impact findings

### F5 — new/free mismatch, loader thread never joined, cleanup tail unreachable

- **Lens:** stability  |  **Impact:** medium  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Backend.cpp:416`, `Backend.cpp:423`, `Backend.cpp:461`, `Backend.cpp:388`, `Backend.cpp:404`  (recurs x5)
- **Claim:** DiscLoop does 'Data *data = new Data()' (Backend.cpp:416) but releases with free() at :423 (reachable when udisks_client_new_sync fails) and at :461-462 (unreachable: AudioLoop's while(true) never returns). Data holds std::atomic<std::shared_ptr<Library>>; free() skips the destructor - undefined behaviour plus refcount leak. UData (holds UDisksClient*) is freed the same way. 'loader = new std::thread' (:388) is never joined (:404 join is dead); dbus_thread is never joined. On the reachable failure path (:423) this is real UB on a non-trivial type.
- **Evidence:** Code read Backend.cpp:415-477 (DiscLoop) and :388-405 (loader thread + dead join); Backend.h Data/UData members. clang-tidy MismatchedDeallocator hits at Backend.cpp:420,450 (scan) corroborate.
- **Proposal:** Own Data/UData with unique_ptr (or make them members), join the loader and dbus_thread on a real shutdown path, and make the cleanup tail reachable (see F26 exit handling).
- **Status:** accepted (decided_by: user)

### F6 — Unbounded signed accumulator overflows while paused (~12.4 h) - undefined behaviour

- **Lens:** stability  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Track.h:35`, `Track.cpp:141`, `Track.cpp:142`, `Backend.cpp:327`  (recurs x4)
- **Claim:** requestedPCMFrames is std::atomic<int> (Track.h:35). data_callback adds frameCount every period (Backend.cpp:327) and the loader adds count in Track::_BufferPCMFrames (Track.cpp:141). While a show is paused, MixTracksToOut returns early, the ring fills, written stays 0, so requestedPCMFrames -= written never subtracts: the accumulator grows ~48000/s and wraps (signed overflow, UB) after ~2^31/48000 s ~= 12.4 h of continuous pause. The wrapped value is then read as ma_uint32 (Track.cpp:142) - a huge 'remaining' - driving acquire_write churn and a corrupted buffer state.
- **Evidence:** Code read Track.h:35 (atomic<int>), Track.cpp:141-142 (+= count; ma_uint32 remaining = load()), Backend.cpp:327 (requests += frameCount per callback), Song.cpp:154-156 (early return while !Playing). Overflow arithmetic is deterministic; the 12.4 h trigger is time-dependent, not reproduced.
- **Proposal:** Make the accumulator atomic<ma_uint64> (or cap it at ring capacity: requestedPCMFrames = min(requested + count, SAMPLE_PREBUFFER)); also fix the int->ma_uint32 narrowing at Track.cpp:142.
- **Status:** accepted (decided_by: user)

### F7 — UDisks error path dereferences GError without a null check

- **Lens:** stability  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Backend.cpp:418`
- **Claim:** DiscLoop: 'UDisksClient *client = udisks_client_new_sync(nullptr, &error); if (!client) { std::cerr << "UDisks2 Fehler: " << error->message; ... }'. The GError out-param may remain NULL on some failure modes (GDBus convention permits it); dereferencing error->message then crashes exactly on the path that should produce a diagnostic. No null check exists.
- **Evidence:** Code read Backend.cpp:415-425 (lead verified). Missing null check is a code fact (proven); whether udisks_client_new_sync can leave error NULL on this system is argued from GDBus conventions (hypothesis trigger).
- **Proposal:** Null-check error before dereferencing and print a fallback message; keep g_error_free conditional.
- **Status:** accepted (decided_by: user)

### F9 — Transient ringbuffer underrun is conflated with end-of-file: track pauses permanently mid-song

- **Lens:** stability  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Track.cpp:249`
- **Claim:** ReadPCMFramesAndMixToOutput ends with 'if (read < count) { m_playing = false; }' (Track.cpp:249-251, comment: 'auto pause if requesting over range'). read < count happens both at end-of-file AND on a transient underrun (loader thread lagging, ring momentarily short). On a transient underrun the track is paused mid-song; data_callback only advances the show when song->Finished(), so playback stalls into silence until user interaction. No diagnostic distinguishes the two cases.
- **Evidence:** Code read Track.cpp:249-252 and Backend.cpp data_callback Playing()/Finished() handling (:310-316). Mechanism is a code fact; frequency of transient underruns depends on loader scheduling (hypothesis trigger).
- **Proposal:** Distinguish EOF (decoder cursor at end / decoder returned short at cursor) from underrun: on underrun, leave the track playing (or retry next callback) and log; only pause at true EOF.
- **Status:** accepted (decided_by: user)

### F15 — x86_64 build ships with no optimization flags while aarch64 gets -O3

- **Lens:** performance  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** hypothesis
- **Where:** `CMakeLists.txt:31`
- **Claim:** CMakeLists.txt:31-32: on x86_64/AMD64, target_compile_options(BTP_Backend PRIVATE) is EMPTY (comment '# -O3 -march=native)'); aarch64 gets '-O3 -mcpu=cortex-a76' (:34). The Eigen-heavy mix and the RT callback therefore run unoptimized on x86_64 field hardware - a plausible glitch source on low-power machines. (Prior-run finding of -mavx2 SIGILL is obsolete: the flag is commented out in the current tree.)
- **Evidence:** Build fact proven by reading CMakeLists.txt:31-35; runtime effect (glitches) is argued, not measured - no benchmark run, so hypothesis tier per the evidence rule.
- **Proposal:** Enable -O3 for x86_64 (avoid -march=native for reproducible field binaries; consider -mtune), then measure callback load before/after.
- **Status:** accepted (decided_by: user)

### F17 — Documented relative-path rule is not enforced anywhere

- **Lens:** scope  |  **Impact:** medium  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `README.md:29`, `Show.cpp:63`, `Track.cpp:19`  (recurs x3)
- **Changes documented behaviour:** yes
- **Claim:** README states 'All paths must be relative', but nothing enforces it: Show::GetSong builds m_dir + m_songs[id] by raw concatenation (Show.cpp:63-67) and Track does dir + data["path"] (Track.cpp:19). An absolute path or '..' entries in a show/song file escape the library directory (and a path without '/' yields dir="" via find_last_of npos+1). On auto-loaded USB sticks this is a robustness hole against malformed/hostile files.
- **Evidence:** Code read Show.cpp:63-67, Track.cpp:19 (raw concat, no validation); README.md relative-path rule. Enforcement absence is a code fact; hostile-input trigger is argued.
- **Proposal:** Normalise and reject paths that are absolute or escape the library root (std::filesystem::weakly_canonical + prefix check, see F27), or drop the rule from the docs if absolute paths are acceptable.
- **Status:** accepted (decided_by: user)

### F21 — Same guard cascade repeated across ~7 methods; locking contract lives only in comments

- **Lens:** structure  |  **Impact:** medium  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Track.cpp:139`, `Track.cpp:103`, `Track.cpp:172`, `Track.cpp:181`, `Song.cpp:149`, `Show.cpp:47`, `Backend.cpp:463`  (recurs x7)
- **Claim:** Track/Song/Show/Backend methods repeat the same 'if (!Valid()/!m_ready) return;' early-return cascade, and the thread-safety contract is expressed only through commented-out locks (Backend.cpp:287, :469; Song.cpp MixTracksToOut). Knowledge that changes together (validity gating, locking rules) is duplicated in ~7 places with no seam; F4's race is the cost of that missing seam.
- **Evidence:** Code read across Track.cpp/Song.cpp/Show.cpp/Backend.cpp: repeated guard chains at the cited lines; commented-out locks at Backend.cpp:287,469. Scout-reported count of 7 methods; lead verified the pattern at 6 cited sites.
- **Proposal:** Introduce a small guard helper (e.g. a scoped guard object whose bool conversion performs the Valid() check) and one documented locking rule for decoder/ringbuffer access; apply where the cascade repeats.
- **Status:** accepted (decided_by: user)

### F24 — Component constructors swallow errors: printf only, no propagation, half-built objects kept

- **Lens:** observability  |  **Impact:** medium  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Track.cpp:11`, `Track.cpp:37`, `Song.cpp:50`, `Library.cpp:10`  (recurs x4)
- **Claim:** Track::Track prints 'ERROR ...' via printf and returns early on null data, bad path, decoder-init failure or rb-init failure, leaving a half-constructed object whose only signal is Valid()==false; Song removes invalid tracks with a generic stdout warning (Song.cpp:50-52); Library rejects a show without an else-log. A bad USB stick yields an empty show and stdout-only diagnostics - no error codes, no stderr, no aggregate report of what failed and why.
- **Evidence:** Code read Track.cpp:9-90 (printf+return paths), Song.cpp:47-53 (removal with warning), Library.cpp constructor (scout-read; lead verified Track/Song sites).
- **Proposal:** Return error status (or std::expected-style result) from constructors/factories, aggregate load failures into one stderr report per show load, and keep printf for dev only.
- **Status:** accepted (decided_by: user)

### F26 — Idle loop has no exit path; getchar() at EOF busy-spins at 100% CPU toggling play/pause forever

- **Lens:** observability  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Backend.cpp:389`, `main.cpp:10`  (recurs x2)
- **Claim:** AudioLoop runs 'while (true) { idleFunc(this); }' with no exit condition (Backend.cpp:389-403); the cleanup tail (can_run=false, loader->join, ma_device_uninit) is unreachable (F5). The idleFunc in main.cpp:10 calls getchar() then toggles Play/Pause. On a machine without stdin (systemd service, field box) getchar() returns EOF immediately, so the loop spins at 100% CPU calling Playing()/Pause()/Play() and printing forever; there is no shutdown path at all.
- **Evidence:** Code read Backend.cpp:388-405 and main.cpp:8-20 (lead verified). getchar()-at-EOF-returns-immediately is standard C semantics; the spin is argued from the loop structure (mechanism proven, load not measured).
- **Proposal:** Handle getchar() EOF (exit cleanly or block/sleep instead of spinning), and add a real exit path (signal or state-driven) that runs the cleanup: stop device, join loader, join dbus thread.
- **Status:** accepted (decided_by: user)

### F27 — Hand-rolled string path manipulation where std::filesystem covers every edge case

- **Lens:** hand-rolled-stdlib  |  **Impact:** medium  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Show.cpp:63`, `Track.cpp:19`, `Backend.cpp:104`  (recurs x3)
- **Claim:** Path handling is done with raw concatenation and find_last_of/substr: Show.cpp:63-67 splits dir/name with path.find_last_of("/") + substr (a path with no '/' yields dir="" via npos+1==0), Track.cpp:19 concatenates dir+path blindly, and the mount path handling hand-fixes trailing slashes. The project is C++20 (CMakeLists.txt:5), so std::filesystem::path covers parent_path(), filename(), concatenation with proper separators, and canonicalisation (also enabling F17's rule enforcement) with no extra dependency.
- **Evidence:** Code read Show.cpp:63-67, Track.cpp:19, Backend.cpp mount-path block; CMakeLists.txt:5 (CXX_STANDARD 20). RESEARCH scoring in research.json (challenge_lib_facts has no C++ ecosystem - logged as gap; stdlib facts cited from cppreference).
- **Proposal:** Migrate the three path sites to std::filesystem::path; keep the hand-rolled code only where profiling shows filesystem overhead matters (unlikely at these call rates - hotplug and load paths, not the audio callback).
- **Status:** accepted (decided_by: user)

### F30 — Synthetic routing matrix hardcodes 32 channels against OUT_CHANNEL_COUNT 8: >8ch tracks never play

- **Lens:** hand-rolled-library  |  **Impact:** medium  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Show.cpp:82`
- **Claim:** The default-build synthetic show builder fabricates a routing matrix with 32 entries ('for (int i = 0; i < 32; i++) { r.push_back(i); }', Show.cpp:82-86), but Track validates every destination against OUT_CHANNEL_COUNT==8 (Track.cpp:69-73, defines.h:27) and rejects the track otherwise. In the shipped configuration any track with more than 8 channels is removed from the song (Song.cpp:50-52, stdout warning) - it silently never plays. The constant should derive from OUT_CHANNEL_COUNT (or the matrix should be clamped/validated per output config).
- **Evidence:** Code read Show.cpp:82-86 (32-entry loop, lead verified), Track.cpp:66-73 (bounds check vs OUT_CHANNEL_COUNT), defines.h:27 (OUT_CHANNEL_COUNT 8), Song.cpp:50-52 (removal with warning).
- **Proposal:** Build the synthetic routing from OUT_CHANNEL_COUNT (loop i < OUT_CHANNEL_COUNT) or clamp entries to valid range; add a load-time check that routing width matches the output config.
- **Status:** accepted (decided_by: user)

### F31 — No test suite: nothing protects any of the above when fixed

- **Lens:** tests  |  **Impact:** medium  |  **Blast radius:** high  |  **Evidence:** proven
- **Where:** `CMakeLists.txt:20`
- **Claim:** CMakeLists.txt defines one executable and no test target (no enable_testing, no CTest, no catch2/doctest); find shows no test files outside build cache. Every finding above is unprotected: the routing validation, JSON loading, ringbuffer mixing, fade math and path handling have zero regression protection, which raises the cost and risk of every fix this run proposes.
- **Evidence:** CMakeLists.txt read in full (lead verified: single add_executable, no test wiring); find -iname '*test*' returns only build/.cache and eigen-subbuild artifacts.
- **Proposal:** Add a lightweight test harness (doctest or Catch2 via FetchContent, matching the Eigen pattern) with first tests for: Track routing validation (F2/F30 bounds), JSON load paths (F1/F2), the ReadPCMFramesToTemp offset arithmetic (F8), and fade volume progression (F11).
- **Status:** accepted (decided_by: user)

## Low-impact findings

### F10 — Every mixed frame is copied twice: ringbuffer -> m_tempBuffer -> Eigen map

- **Lens:** efficiency  |  **Impact:** low  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Track.cpp:118`
- **Claim:** ReadPCMFramesToTemp memcpy's ringbuffer data into m_tempBuffer (:118), then ReadPCMFramesAndMixToOutput maps Eigen over m_tempBuffer.data() (:228) and scales/mixes from it. For an 8ch track at 48 kHz that is ~2 x 150 KB per callback of pure copying on the RT thread. The staging exists to coalesce multi-chunk ring reads; when one acquire covers the whole request it is unnecessary.
- **Evidence:** Code read Track.cpp:102-137 + 220-243: copy path confirmed. Speed benefit NOT measured (hypothesis component per evidence rule).
- **Proposal:** When a single acquire_read covers count, mix directly from the ringbuffer pointer; keep staging only for the multi-chunk case (which also removes the F8 offset bug's second chunk path).
- **Status:** accepted (decided_by: user)

### F11 — Per-frame fade work: std::pow(x,2), a duplicated guard and atomic RMWs in the mix loop

- **Lens:** efficiency  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Song.cpp:188`, `Song.cpp:85`, `Song.cpp:91`, `Song.cpp:94`  (recurs x4)
- **Claim:** The fade loop runs per frame during fades: outMat.col(i) *= std::pow(GetVolumeForNextSample(), 2) (Song.cpp:188). GetVolumeForNextSample (Song.cpp:84-113) checks !m_shouldFade twice (:85 and :91 - the second is dead, nothing changes it between the two on one thread), decrements atomic<int> m_fadeFramesRemaining per frame (:94), clamps, and returns. std::pow(x,2) is a library call where x*x suffices. Bounded (~4800 iterations per fade) but on the RT path; benefit unmeasured.
- **Evidence:** Code read Song.cpp:84-113 and :183-189: duplicate guard, pow call and per-frame atomic RMW are code facts. Performance benefit is hypothesis (no benchmark run).
- **Proposal:** Replace pow(x,2) with x*x, delete the duplicate guard, and consider precomputing the fade ramp per callback instead of per frame.
- **Status:** accepted (decided_by: user)

### F12 — Heavy types copied by value on cold and loader paths

- **Lens:** efficiency  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Song.cpp:202`, `Show.cpp:196`, `Backend.cpp:336`, `Library.cpp:10`  (recurs x4)
- **Claim:** Song::_BufferPCMFrames iterates 'for (std::shared_ptr<Track> t : m_tracks)' copying each shared_ptr (atomic refcount churn per track per 100 ms) where MixTracksToOut correctly uses const-ref (Song.cpp:162). Show.cpp:196 range-for copies shared_ptrs (scout-reported). Backend::AudioLoop takes IdleFunc (std::function) by value (Backend.cpp:336); Library's constructor takes std::string device by value (Library.cpp:10).
- **Evidence:** Code read Song.cpp:202 (by-value loop), Backend.cpp:336 (IdleFunc by value), Library.cpp:10 (string by value). Show.cpp:196 is scout-reported, not re-verified by the lead.
- **Proposal:** const-ref in range-for loops; pass IdleFunc and the device string by const reference.
- **Status:** accepted (decided_by: user)

### F13 — Strided row accumulation in the mix loop may defeat Eigen vectorisation

- **Lens:** efficiency  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** hypothesis
- **Where:** `Track.cpp:235`
- **Claim:** The routing mix does outMat.row(out) += inMat.row(in) over a column-major Eigen::MatrixXf (Track.cpp:235-241): row ops on a column-major matrix are strided vector operations. An accumulation layout (column-major scatter or transposed mapping) might vectorise better. Purely argued - no benchmark run, so hypothesis tier per the evidence rule.
- **Evidence:** Code read Track.cpp:233-242; Eigen column-major layout known. No measurement performed (no benchmark authorized/run for this claim).
- **Proposal:** Only after a benchmark (F15 build first): try accumulating into a column-major staging matrix or restructuring the routing scatter; keep current code otherwise.
- **Status:** accepted (decided_by: user)

### F14 — SAMPLE_PREBUFFER of 10 seconds costs ~15 MB per 8ch track and 10 s of pre-read

- **Lens:** efficiency  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `defines.h:7`
- **Claim:** SAMPLE_PREBUFFER = SAMPLE_RATE * 10 = 480000 frames (defines.h:7-8). Each track's ringbuffer plus m_tempBuffer at 8ch f32 is ~15.4 MB, and up to 10 s of each track is pre-read from the (possibly slow USB) stick at load. This is plausibly a deliberate trade-off for USB latency hiding, but it is a large fixed cost per track and interacts with F6 (paused shows keep requesting).
- **Evidence:** Code read defines.h:7-8 and Track.cpp:89 (resize) + Track.cpp:83 (ma_pcm_rb_init with SAMPLE_PREBUFFER). Constant is a code fact; 'too large' is a design judgement, not measured.
- **Proposal:** Reconsider the constant (e.g. 1-2 s) or make it a runtime/config value; measure stick-latency hiding need before changing.
- **Status:** accepted (decided_by: user)

### F18 — 'revert' is advertised as a feature but does not exist in the code

- **Lens:** scope  |  **Impact:** low  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `README.md:4`
- **Changes documented behaviour:** yes
- **Claim:** README.md:4 lists 'Start/stop, revert' under Features. grep for revert/undo across all .cpp/.h finds no implementation (only README hits). Either the feature was never built or was removed; the docs promise behaviour the binary does not have.
- **Evidence:** grep -rn -i 'revert|undo' --include=*.cpp --include=*.h returns no code hits (lead ran it); README.md:4 is the only mention.
- **Proposal:** Implement revert (track/song reverse is the nearest existing primitive: Song::ReverseTracks, m_shouldReverse) or remove 'revert' from the feature list. Both options change documented behaviour.
- **Status:** accepted (decided_by: user)

### F19 — Docs drift: TODO.md lists finished work and omits the real gap; README omits system dependencies

- **Lens:** scope  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `TODO.md:3`, `README.md:24`  (recurs x2)
- **Claim:** TODO.md:3 'Get Frame Pos' is implemented (Track.cpp:190 GetPos, Song.cpp GetPos); TODO.md:1-2 'Seek To Frame - reinit buffer thread and decoder pos (thread safe)' describes the real outstanding race (F4) but reads as a wishlist item. README 'Libraries used' lists only vendored libs (miniaudio, nlohmann, Eigen) and omits the REQUIRED system dependencies: udisks2 via pkg-config (CMakeLists.txt:16-17, REQUIRED), GLib/GDBus, and an ALSA/Pulse backend for miniaudio - a fresh clone fails at pkg_check_modules with no documented remedy.
- **Evidence:** Code read TODO.md (3 lines), README.md:19-27, CMakeLists.txt:16-17 (pkg_check_modules(UDISKS2 REQUIRED)), Track.cpp:190 (GetPos exists).
- **Proposal:** Update TODO.md to the real open items (thread-safe seek/buffer, see F4); add a system-dependency list (udisks2, GLib, ALSA/Pulse, CMake >= 3.20, C++20 compiler) to README.
- **Status:** accepted (decided_by: user)

### F20 — Dead scaffolding and commented-out code across Backend/Song/Show/utils (~12 sites)

- **Lens:** dead-code  |  **Impact:** low  |  **Blast radius:** medium  |  **Evidence:** proven
- **Where:** `Backend.cpp:17`, `Show.h:24`, `Show.h:26`, `Backend.cpp:69`, `Backend.cpp:104`, `defines.h:19`, `Backend.cpp:287`, `Backend.cpp:390`, `Song.cpp:48`, `Song.cpp:110`, `utils.h:1`  (recurs x12)
- **Claim:** Leftover dead code from earlier design iterations: (1) ExitOnFail defined, never called (Backend.cpp:17); (2) Show::used atomic never read and class ShowGuard unreachable (Show.h:24,26); (3) dead label-filter block in on_object_added - the return is commented out, so the std::string(label).find("BG-SHOW") work per hotplug event does nothing (Backend.cpp:69-73; if the filter is ever restored, std::string::find beats the strstr-on-temporary alternative); (4) redundant second is_removable_device check (Backend.cpp:104) - the first check already returned for non-removable devices, so the INTERNAL_LIB_PATH branch is dead and it returns before using the path; INTERNAL_LIB_PATH (defines.h:19-22) is a hardcoded personal path that does not even match this machine's tree; (5) ~6 commented-out blocks (data_callback shared_lock :287, AudioLoop getchar/state block :390-403, ReadPCMFramesAndMixToOutput resize :222-226, GetSong sleep :95-96, data_callback pow loop :317-320, Song Playing check :203-205); (6) Song.cpp single-iteration loop 'for (int i = 0; i < 1; i++)' (:48) and dead store 'float vol = m_volume' (:110); (7) utils.h is 0 bytes.
- **Evidence:** Each site code-read by lead this turn: grep ExitOnFail (definition only), Show.h read, Backend.cpp:60-130 + 280-410 read, Song.cpp:44-52/108-112 read, wc -c utils.h = 0.
- **Proposal:** Delete the dead scaffolding (git history is the archive); if the BG-SHOW label filter or the INTERNAL_LIB_PATH fallback are wanted, restore them deliberately with correct logic instead of leaving commented husks.
- **Status:** accepted (decided_by: user)

### F22 — Library(path, device) takes two interchangeable string parameters

- **Lens:** structure  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Library.cpp:10`
- **Claim:** Library::Library(const std::string &path, std::string device) (Library.cpp:10, Library.h:15): two same-type parameters with no type distinction - swapping them at a call site compiles fine and fails at runtime (device path used as library root or vice versa). on_object_removed compares lib->GetDevice() == device, so the confusion is live in the hotplug path. clang-tidy bugprone-easily-swappable-parameters territory.
- **Evidence:** Code read Library.cpp:10 / Library.h:15 (signature). The swap failure mode is argued from the signature (hypothesis trigger); no call site observed swapping them.
- **Proposal:** Document the parameter order at minimum; preferably introduce distinct types (e.g. a DeviceId struct or std::filesystem::path for the library root) so a swap stops compiling.
- **Status:** accepted (decided_by: user)

### F25 — Misleading log text: StartFade always prints 'Stop', and a corrupted 'Mmake_sharedount' label

- **Lens:** observability  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Song.cpp:82`, `Backend.cpp:113`  (recurs x2)
- **Claim:** Song::StartFade ends with an unconditional printf("Stop\n") (Song.cpp:82) - it prints 'Stop' even on fade-IN (Song::Play calls StartFade(1.0, 4800, false, false)). Backend.cpp:113 prints a corrupted label 'Mmake_sharedount' (a botched find/replace of 'Mount'), misleading anyone reading hotplug logs.
- **Evidence:** Code read Song.cpp:75-83 (unconditional printf) and Backend.cpp:113 (corrupted string literal, lead verified).
- **Proposal:** Make StartFade's log reflect the actual transition (or drop it), and fix the 'Mmake_sharedount' literal.
- **Status:** accepted (decided_by: user)

### F28 — Manual load/wait/decrement work queue where std::condition_variable is the standard tool

- **Lens:** hand-rolled-stdlib  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Backend.cpp:388`
- **Claim:** The loader thread hand-rolls a work queue: 'req = data->requests.load(); if (req==0) data->requests.wait(0); req = load(); _BufferPCMFrames(req); requests -= req;' inside a while(can_run) (Backend.cpp:388-399), with notify_all per audio callback. The load/wait/reload/decrement sequence has a stale-request window and no bounded-queue semantics. std::condition_variable with a simple counter/queue is the idiomatic C++20 primitive and removes the manual accounting.
- **Evidence:** Code read Backend.cpp:388-399 (lead verified). The stale-window argument is from the code structure; no interleaving reproduced. RESEARCH scoring in research.json.
- **Proposal:** Replace the manual queue with std::condition_variable + mutex-protected counter (or a bounded blocking queue); keep the atomic fast path only if profiling justifies it.
- **Status:** accepted (decided_by: user)

### F29 — Hand-rolled JSON field defaults where nlohmann accessors exist

- **Lens:** hand-rolled-library  |  **Impact:** low  |  **Blast radius:** low  |  **Evidence:** proven
- **Where:** `Track.cpp:21`
- **Claim:** Track::Track hand-rolls defaulting: 'if (!data["volume"].is_number()) { printf(...); m_volume = 1.0f; } else { m_volume = data["volume"]; }' (Track.cpp:21-28) and is_array()+return for routing (:29-33). nlohmann offers data.value("volume", 1.0f) and contains()/at() for the same intent with less code. Caveat: value() throws type_error on a wrong-typed key (vs the current silent default), so a straight swap changes error behaviour - guard with contains() if silent defaults are wanted.
- **Evidence:** Code read Track.cpp:21-33; nlohmann json accessor semantics (value/contains/at) from the vendored library's API. RESEARCH scoring in research.json (nlohmann is already vendored - no new dependency).
- **Proposal:** Use contains()+value() (or at() with try/catch once F1/F2 guards exist) for volume and routing; keep silent defaults only where intended.
- **Status:** accepted (decided_by: user)

## Corrected / refuted scout claims

Claims from the challenger scouts that the lead refuted or corrected during the merge (all re-verified against source):

- **stability S9: options GVariant leaked on mount-success path (Backend.cpp:100-104)**
  - Refutation: Lead read Backend.cpp on_object_added: g_variant_unref(options) executes on BOTH paths (failure branch unrefs+returns; success branch falls through to the unref after the if/else). No leak. The library-swap-during-playback part of S9 stands (F4-adjacent, tracked under F3/F16 context).
- **stability: 'all five Track methods take a shared_lock on the Song mutex (Track.cpp:94,108,140,152,173)'**
  - Refutation: Lead read Track.cpp in full: Track has NO mutex member (Track.h) and NO lock statements anywhere in Track.cpp. The only locks are Song.cpp:129 (Seek) and Song.cpp:148 (MixTracksToOut, unique_lock). The race is worse than claimed: the loader path bypasses the mutex entirely (F4).
- **obs O7: hardcoded INTERNAL_LIB_PATH throws directory_iterator on a field device**
  - Refutation: The branch that reads INTERNAL_LIB_PATH (Backend.cpp ~104-108) is only reached after the FIRST is_removable_device check already returned for non-removable devices, so the second '!is_removable_device' test is false and the branch is effectively dead; it also returns before using the path. Field-device impact collapses; kept as dead-code finding F20.
- **obs O8: 'StartFade prints Stop on fade-in'**
  - Refutation: Confirmed with corrected locator: Song::StartFade (Song.cpp:75-83) has an unconditional printf("Stop\n") at Song.cpp:82, including when shouldStop=false (Song::Play calls StartFade(1.0,4800,false,false)). Tracked as F25.
- **perf: x86_64 has '-O3 -mavx2' commented out (prior-run F21 SIGILL risk)**
  - Refutation: Current tree: CMakeLists.txt:31-32 shows target_compile_options(BTP_Backend PRIVATE) empty with comment '# -O3 -march=native)' (not -mavx2). The prior run's -mavx2 SIGILL finding is obsolete; current risk is the inverse (no optimization at all) -> F15.
- **hand-rolled H4: 'tracks with >8 channels are silently dropped'**
  - Refutation: Not silent: Song.cpp:50-52 removes the invalid track with printf("Warning file setup failed/not routed, removing"). Still a real drop of >8ch tracks in the default build (F30), just logged to stdout.

## Library research (RESEARCH phase)

`challenge_lib_facts` has no C++ ecosystem, so library candidates were scored by judgment against standard-library documentation knowledge; fit components are backed by call-site reads. Default adoption rule: margin >= 10 and fit >= 0.7.

| Finding | Need | Verdict |
|---|---|---|
| F27 | path splitting/joining | **adopt std::filesystem** (margin 15.8, fit 0.95) |
| F28 | loader work queue | **adopt std::condition_variable** (margin 11.0, borderline) |
| F29 | JSON field defaults | below margin (6.8) — optional cleanup, decide with F1/F2 |
| F30 | routing width | not a library question (constant bug) |
| reverse: nlohmann | JSON | keep — no stdlib JSON |
| reverse: Eigen | mix loop | keep — margin 4.3 < 10, no benchmarks |

## Gaps

- challenge_scan has no C++ analyzer (covers ts/python/go/rust only); clang-tidy was run separately as a user-approved build-needing tool; lizard/jscpd not run (package downloads required, allowCode=false).
- challenge_lib_facts has no C++ ecosystem; RESEARCH library scoring is judgment-based against standard-library documentation knowledge (research.json); fit components backed by call-site reads.
- No benchmarks run; optimisation/performance claims (F13, F15) remain hypothesis tier.
- No test suite (F31); test_protection is not-applicable or unprotected for most findings, raising the cost and risk of every proposed fix.
