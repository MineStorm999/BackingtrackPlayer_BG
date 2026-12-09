#pragma once
#include "Library.h"
#include "miniaudio.h"
#include <shared_mutex>
#include <string>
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
  void Previous();

  // void Back();  // TODO multiple shows

  // thread safe
  std::string GetSongName(bool withShow); // TODO multiple shows

  static void data_callback(ma_device *pDevice, void *pOutput,
                            const void *pInput, ma_uint32 frameCount);

  void Run();

private:
  void AudioLoop(Data *data);

  void DiscLoop();

  UData *m_data{nullptr};
};