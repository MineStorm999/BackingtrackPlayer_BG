#pragma once
#include "Library.h"
#include "miniaudio.h"
#include <chrono>
#include <functional>
#include <memory>
#include <shared_mutex>
#include <string>
#include <thread>
#include <udisks/udisks.h>

struct Data {
  // std::shared_mutex lock{}; // using atomics, locking only important for
  // seekframe, stop and in the future multiple sticks // TODO Implement
  std::atomic<std::shared_ptr<Library>> lib{nullptr};
  std::atomic<int> requests;
};

struct UData {
  std::unique_ptr<Data> data;
  UDisksClient *client;
};

class Backend {
public:
  // thread safe
  void Play();
  // thread safe
  void Pause();
  // thread safe
  void Next();
  // thread safe
  void Previous();
  // void Back();  // TODO multiple shows

  void Seek(ma_uint64 pos);

  // Getter

  // thread safe
  bool Playing();
  // thread safe
  std::string GetSongName(bool withShow); // TODO multiple shows
  const std::vector<std::string> GetSongs();
  ma_uint64 GetLength();
  ma_uint64 GetPos();
  // void Back();  // TODO multiple shows

  static void data_callback(ma_device *pDevice, void *pOutput,
                            const void *pInput, ma_uint32 frameCount);

  using IdleFunc = const std::function<void(Backend *)> &;
  void Run(IdleFunc idleFunc);

  void _BufferPCMFrames(ma_uint32 count);

private:
  void AudioLoop(Data *data, IdleFunc idleFunc);

  void DiscLoop(IdleFunc idleFunc);

  std::unique_ptr<UData> m_data;

  std::thread loader;

  std::shared_ptr<Song> GetSong();
  std::shared_ptr<Show> GetShow();
};