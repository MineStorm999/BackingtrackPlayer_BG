#pragma once
#include "Eigen/Core"
#include "json.hpp"
#include "miniaudio.h"
#include "utils.h"
#include <atomic>
#include <memory>
#include <string>
#include <vector>

#define TEMP_BUFFER_SIZE 4096

/**
 * @brief This class is a wrapper around ma_decoder for safer use
 *
 */
class Track {
public:
  // static factory; the construction logic lives here (ctor is private)
  static Result<std::shared_ptr<Track>> Create(const std::string &dir,
                                               nlohmann::json &data);

  ~Track();

private:
  Track(const std::string &, nlohmann::json &); // logic moved to Create()
  ma_decoder m_decoder;
  ma_bool32 m_playing{false};
  ma_bool32 m_ready{false};
  ma_uint64 m_pos{0}; // in samples

  float m_volume{1.0f};
  std::vector<std::vector<ma_uint32>>
      m_routingMatrix; // in channel / outchannel [in][out]

  std::vector<float> m_tempBuffer; // to store read data

  void _Uninit();

  ma_pcm_rb _m_buffer;

  // returns actually read frames
  ma_uint64 ReadPCMFramesToTemp(ma_uint64 count);

  // requested pcm frames to buffer
  std::atomic<int> requestedPCMFrames;

  ma_uint64 m_lengthInPCMFrames;

public:
  bool Valid();

  ma_uint32 GetChannelCount();
  // length in pcm frames
  ma_uint64 GetLength();

  // seeking
  void Seek(ma_uint64 pos);

  // get progress in pcm frames
  ma_uint64 GetPos(); // TODO

  // is playing?
  bool Playing();

  bool NeedsProcessing();

  // returns the remaining frames
  ma_uint64 _BufferPCMFrames(ma_uint64 count);

  // pause playback
  void Pause();
  // start playback
  void Play(bool fromBeginning = false);

  /**
   * @brief Read the requested pcm frames and mix them to the output buffer
   * @in: dst = outputbuffer, count output count in frames
   */
  ma_uint64 ReadPCMFramesAndMixToOutput(Eigen::Map<Eigen::MatrixXf> &outMat,
                                        ma_uint64 count);
};