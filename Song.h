#pragma once
#include "Track.h"
#include "miniaudio.h"
#include "utils.h"
#include <atomic>
#include <memory>
#include <shared_mutex>
#include <string>

class Song {
public:
  // static factory; the construction logic lives here (ctor is private)
  static Result<std::shared_ptr<Song>> Create(const std::string &dir,
                                              nlohmann::json &json);

  Result<void> _FromJSON(nlohmann::json &config);

  ma_uint64 GetProgressInPCMFrames();

  void Play();
  void Pause(bool stop = false);

  void StartFade(float target, ma_uint64 fadeSamples, bool shouldStop,
                 bool shouldReverse);

  // TODO mabybe optimize
  float GetVolumeForNextSample();

  bool Playing();
  bool MustReverse();

  ma_uint64 GetPos();

  void ReverseTracks();

  void Seek(ma_uint64 posInPCM);

  bool Valid();
  void _Invalidate();

  ma_uint64 MixTracksToOut(Eigen::Map<Eigen::MatrixXf> &outMat,
                           ma_uint64 count);

  bool Finished();

  std::string GetName();

  void _BufferPCMFrames(ma_uint32 count);

  // length in pcm frames
  ma_uint64 GetLength();

private:
  Song(const std::string &, nlohmann::json &); // logic moved to Create()

  std::vector<std::shared_ptr<Track>> m_tracks;
  std::atomic<bool> m_ready{false};
  std::string m_dir{};
  std::atomic<ma_uint64> m_sampleProgress; // in pcm frames
  std::atomic<bool> m_playing;
  std::atomic<int> m_fadeFramesRemaining;
  std::atomic<float> m_fadeAmount;
  std::atomic<bool> m_shouldFade;

  std::shared_mutex m_mutex;

  std::atomic<bool> m_finished{false};

  std::atomic<bool> m_shouldStop;
  std::atomic<bool> m_shouldReverse;
  std::atomic<bool>
      m_mustReverse; // used by audio thread, to know if to reverse

  std::atomic<float> m_volume;
  std::string m_name{};

  ma_uint64 m_lengthInPCMFrames{};
};