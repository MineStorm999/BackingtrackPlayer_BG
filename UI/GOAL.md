# Show/Song Creator
## Core
- Song Creator
    - name
    - Route N N channel audio files to 8 output channels
    - each channel volume
- Show Creator
    - save and arrange Songs in one show
## Export/Saving
- user provided path
    - all shows are at the root of that path
    - all songs are saved to root/Song_Name/
        - all tracks are saved to root/Song_Name/Tracks
    - fileformat: ../README.md
- load all shows and songs from user provided path
    - via server prob.
## Tech
- webserver

## Visual
- for routing use a N channel x OUTCHANNEL Matrix
- layered waveform rendering with legend
    - routed channels get rendered on top
    - async & cashed
    - left inputs
    - right outputs
- volume in dB and -inf - +10
- design: 
    - ![alt text](image.png)
    - ![alt text](image-1.png)

## Bulk Editing
- selection of tracks
- bulk routing matrix
- bulk volume