#pragma once
#include "Library.h"
#include "miniaudio.h"
#include <shared_mutex>
#include <udisks/udisks.h>

struct Data {
  std::shared_mutex lock{};
  std::shared_ptr<Library> lib{nullptr};
};

struct UData {
  Data *data;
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
  void Previus();

  static void data_callback(ma_device *pDevice, void *pOutput,
                            const void *pInput, ma_uint32 frameCount);

  void Run();

private:
  void AudioLoop(Data *data);

  void DiscLoop();
};