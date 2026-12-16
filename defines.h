#pragma once

#ifndef SAMPLE_RATE
#define SAMPLE_RATE 48000
#endif
#ifndef SAMPLE_PREBUFFER
#define SAMPLE_PREBUFFER SAMPLE_RATE * 10
#endif

#ifndef JSON_SUPPORT
// #define JSON_SUPPORT 1
#endif

#ifndef FRAME_COUNT
#define FRAME_COUNT SAMPLE_RATE / 10
#endif

#ifndef INTERNAL_LIB_PATH
#define INTERNAL_LIB_PATH                                                      \
  "/home/spacedviking/Documents/BrassGazz/BackingTrackPlayer/"                 \
  "BackingtrackPlayer_BG"
#endif

#ifndef OUT_CHANNEL_COUNT
#define OUT_CHANNEL_COUNT 8
#endif