- [x] audio backend
    - mabybe add more optimisation

- [x] controls
    - [x] start
    - [x] stop
    - [x] revert
    - [x] fade out to prevent clipping

- [x] show structure
    - [x] show
    - [x] songs
    - [x] tracks

- [] usbstick detection
    - [] handle removal 
        - [] fade out
        - [] remove shows
        - [] remove songs
    - [] handle insert
```
    // only one show at time
        - [] add shows
        - [] async sync to internal storage
            - [] auto sync
            - [] parallel playpack
    - [] lock free & thread safe song list
        - [] for now just thread safe
```
    