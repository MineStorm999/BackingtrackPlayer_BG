# Browser verification — BrassGazz Show/Song Creator

Screenshots in `screenshots/` were captured in headless Firefox (playwright-core,
viewport 1440×900, the app's real root `/home/spacedviking/Dokumente/BrassGazz/BackingtrackPlayer_BG`).
The `song-view.png` screenshot is the acceptance artifact: the 50/50 split with the
left inputs column (layered per-input-channel waveform + legend chips + routing matrix)
and the right outputs column (8 summed output waveforms, full panel height).

## Views (dark mode, consistent with `UI/image.png`)

| Screenshot | What it shows |
| --- | --- |
| `screenshots/song-view.png` | Avicii loaded (4 ch · 3:26), inputs/outputs 50/50 split, routing matrix, legend, bulk bar with Select all, dark header/tabs/sidebar. |
| `screenshots/settings-view.png` | Root path card, gradient Save button, library stats (3 songs, 2 shows). |
| `screenshots/shows-list.png` | Shows list, empty editor state (dark). |
| `screenshots/shows-editor.png` | BrassGazz show from disk: picker (Avicii + Shake It Rap checked), show order (Shake It Rap → Avicii), gradient Save show. |

## Save-back flow (temp fixture, settings restored afterwards)

The acceptance flow was verified against a temporary root containing a throwaway song
(`Braam Save (test)`, `SampleMedia/Braam 004 (D).wav`) and a throwaway show. The real root was
never modified; `data/settings.json` was restored to `/home/spacedviking/Dokumente/BrassGazz/BackingtrackPlayer_BG`
afterwards (see `git status` — clean).

**Song — load → toggle routing IN 2 → OUT 8 → bulk volume -10 dB → Save song:**

Before:
```json
{"name": "Braam Save (test)", "tracks": [{"path": "Tracks/Braam 004 (D).wav", "volume": 0.5, "routing": [[0,1,2],[3,4]]}]}
```

After (verified on disk after save):
```json
{"name": "Braam Save (test)", "tracks": [{"path": "Tracks/Braam 004 (D).wav", "volume": 0.31622776601683794, "routing": [[0,1,2],[3,4,7]]}]}
```

- IN 2 → OUT 8 persisted (routing `[3,4,7]` = Outs 4, 5, 8).
- Bulk -10 dB persisted as linear volume `10^(-10/20) ≈ 0.31622776601683794` (muted/-inf → 0).

**Show — load → rename → Save show:**

Before: `{"name": "Show Test", "songs": ["BraamSave/BraamSave.song.json"]}`

After (verified on disk after save):
`{"name": "Show Test Renamed", "songs": ["BraamSave/BraamSave.song.json"]}`

## Auto-refresh (verified in the browser)

- After audio decode (spinner removed → canvas painted → `outputs-empty` hidden → outputs canvas visible).
- Routing toggle (legend chips + matrix cells + outputs re-render instantly).
- Volume slider input + Apply (track slider/readout and outputs re-render).
- Mute/unmute (outputs re-render; mute flattens output gain via the 0 linear-gain path).
- Tab enter: `Settings`/`Songs`/`Shows` navigation re-fetches the songs/shows lists.

## Commands used to reproduce

```sh
cd UI && npm start   # serves :4173 (static UI + JSON API)
```

Screenshots/verification: headless Firefox via playwright-core (viewport 1440×900), clicking
the song list entry, toggling a routing cell, applying the bulk volume, saving, and reading
the file back from the temp root. No playwright artifacts are committed to the repo.
