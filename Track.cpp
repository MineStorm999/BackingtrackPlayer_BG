#include "Track.h"

#include "defines.h"
#include <chrono>
#include <cstdio>
#include <cstring>

Track::Track(const std::string &, nlohmann::json &) {
  // construction logic moved verbatim to Create()
}

Result<std::shared_ptr<Track>> Track::Create(const std::string &dir,
                                             nlohmann::json &data) {
  auto track = std::shared_ptr<Track>(new Track(dir, data));
  Track &self = *track;
  if (data.is_null()) {
    printf("ERROR data is null\n");
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::JsonParse, "data is null"});
  }

  if (!data["path"].is_string()) {
    printf("ERROR path is empty\n");
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::InvalidConfig, "path is empty"});
  }
  std::string path = dir + std::string(data["path"]); // retrieve json data

  if (!data["volume"].is_number()) {
    printf("ERROR volume is empty, defaulting to 1.0f\n");
    self.m_volume = 1.0f;
  } else {
    self.m_volume = data["volume"];
  }

  nlohmann::json routing = (data["routing"]); // reading -
  if (!routing.is_array()) { //  - and verifying routing matrix from json
    printf("ERROR routing matrix is in wrong syntax/missing\n");
    // std::cout << routing.dump(4);
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::InvalidConfig,
              "routing matrix is in wrong syntax/missing"});
  }

  auto conf = ma_decoder_config_init(ma_format_f32, 0,
                                     SAMPLE_RATE); // init internal decoder
  ma_result r = ma_decoder_init_file(path.c_str(), &conf, &self.m_decoder);
  if (r != MA_SUCCESS) {
    printf("ERROR internal decoder init failed\n");
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::DecoderInit, "internal decoder init failed"});
  }
  ma_decoder_get_length_in_pcm_frames(&self.m_decoder, &self.m_lengthInPCMFrames);
  ma_uint32 channelCount = self.m_decoder.outputChannels;
  if (routing.size() < channelCount) {
    printf("ERROR routing matrix is missing channels\n");
    // std::cout << routing.dump(4);
    ma_decoder_uninit(&self.m_decoder);
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::InvalidConfig, "routing matrix is missing channels"});
  }
  printf("Routed Channels: %u\n", (ma_uint32)routing.size());

  self.m_routingMatrix.resize(channelCount);

  for (int i = 0; i < channelCount; i++) {
    nlohmann::json &jDstChannels =
        routing[i]; // retrieving per channel route dsts from
                    // json and verifying it
    if (jDstChannels.is_null()) {
      printf("ERROR routing matrix is missing (channel %i)\n", i);
      // std::cout << jDstChannels.dump(4);
      ma_decoder_uninit(&self.m_decoder);
      return Result<std::shared_ptr<Track>>::Failure(
          Error{ErrorCode::InvalidConfig,
                "routing matrix is missing channel"});
    }

    self.m_routingMatrix[i].resize(jDstChannels.size());
    for (int j = 0; j < self.m_routingMatrix[i].size(); j++) {
      self.m_routingMatrix[i][j] = jDstChannels[j];

      if (jDstChannels[j] >= OUT_CHANNEL_COUNT ||
          jDstChannels[j] < 0) { // dst channel id out of range
        printf(
            "ERROR routing matrix is in wrong: st channel id out of range\n");
        ma_decoder_uninit(&self.m_decoder);
        return Result<std::shared_ptr<Track>>::Failure(
            Error{ErrorCode::InvalidConfig,
                  "routing matrix is in wrong: st channel id out of range"});
      }
    }
    self.m_routingMatrix[i].shrink_to_fit();
  }
  self.m_routingMatrix.shrink_to_fit();

  printf("Successfully created Decoder for %s\n", path.c_str());
  self.m_ready = true;
  self.m_playing = true;

  if (ma_pcm_rb_init(ma_format_f32, self.GetChannelCount(), SAMPLE_PREBUFFER,
                     nullptr, nullptr, &self._m_buffer) != MA_SUCCESS) {
    self.m_ready = false;
    ma_decoder_uninit(&self.m_decoder);
    return Result<std::shared_ptr<Track>>::Failure(
        Error{ErrorCode::DecoderInit, "pcm ring buffer init failed"});
  }
  self.m_tempBuffer.resize(FRAME_COUNT * self.GetChannelCount());
  self._BufferPCMFrames(SAMPLE_PREBUFFER);
  return Result<std::shared_ptr<Track>>::Success(std::move(track));
}
Track::~Track() { _Uninit(); }
void Track::_Uninit() {
  printf("Deleting\n");
  if (m_ready) {
    ma_decoder_uninit(&m_decoder);
    ma_pcm_rb_uninit(&_m_buffer);
  }
  m_ready = false;
  m_routingMatrix.clear();
}
ma_uint64 Track::ReadPCMFramesToTemp(ma_uint64 count) {
  ma_uint32 remaining = count;
  ma_uint32 read = 0;
  m_tempBuffer.resize(
      std::max((ma_uint64)m_tempBuffer.size(),
               count * GetChannelCount())); // resize read buffer to frame count

  while (remaining > 0) {
    ma_uint32 acquired = remaining;
    void *p = nullptr;
    if (ma_pcm_rb_acquire_read(&_m_buffer, &acquired, &p) != MA_SUCCESS)
      break;
    if (acquired == 0)
      break; // shouldn't happen while remaining > 0
    if (p == nullptr)
      break;
    memcpy(&m_tempBuffer[read * GetChannelCount()], p,
           acquired * GetChannelCount() * sizeof(float));

    if (ma_pcm_rb_commit_read(&_m_buffer, acquired) != MA_SUCCESS)
      break;
    remaining -= acquired;
    read += acquired;
    if (ma_pcm_rb_available_read(&_m_buffer) ==
        0) { // no remaining frames = should be at end of file
      break;
    }
  }

  if (remaining > 0) { // fill not read with empty data
    memset(&m_tempBuffer[read * GetChannelCount()], 0,
           GetChannelCount() * sizeof(float) * remaining);
  }
  return read;
}
ma_uint64 Track::_BufferPCMFrames(ma_uint64 count) {
  if (!Valid()) {
    return false;
  }

  requestedPCMFrames += count;
  ma_uint32 remaining = requestedPCMFrames.load();
  ma_uint32 written = 0;

  while (remaining > 0) {
    ma_uint32 acquired = remaining;
    ma_uint64 writtenNow = 0;
    void *p = nullptr;
    if (ma_pcm_rb_acquire_write(&_m_buffer, &acquired, &p) != MA_SUCCESS)
      break;
    if (acquired == 0)
      break; // shouldn't happen while remaining > 0
    if (p == nullptr)
      break;
    if (ma_decoder_read_pcm_frames(&m_decoder, p, acquired, &writtenNow) !=
        MA_SUCCESS) {
      break;
    }
    if (ma_pcm_rb_commit_write(&_m_buffer, writtenNow) != MA_SUCCESS)
      break;
    remaining -= writtenNow;
    written += writtenNow;
    if (ma_pcm_rb_available_write(&_m_buffer) ==
        0) { // no remaining frames = should be at end of file
      break;
    }
  }
  requestedPCMFrames -= written;
  return remaining;
}

bool Track::Valid() { return m_ready; }

ma_uint32 Track::GetChannelCount() {
  if (!m_ready) {
    return 0;
  }
  return m_decoder.outputChannels;
}
ma_uint64 Track::GetLength() { return Valid() ? m_lengthInPCMFrames : 0; };

void Track::Seek(ma_uint64 pos) {
  if (!m_ready) {
    return;
  }
  ma_decoder_seek_to_pcm_frame(&m_decoder, pos);
  ma_uint32 acquired = SAMPLE_PREBUFFER;
  void *p = nullptr;
  ma_pcm_rb_acquire_read(&_m_buffer, &acquired, &p);
  ma_pcm_rb_commit_read(&_m_buffer, acquired);
  _BufferPCMFrames(SAMPLE_PREBUFFER);
}

ma_uint64 Track::GetPos() {
  if (!m_ready) {
    return 0;
  }
  ma_uint64 ret = 0;
  ma_decoder_get_cursor_in_pcm_frames(&m_decoder, &ret);
  return ret;
}
bool Track::Playing() { return m_playing; }
bool Track::NeedsProcessing() { return m_playing && m_ready; }
void Track::Pause() { m_playing = false; }
void Track::Play(bool fromBeginning) {
  if (fromBeginning) {
    Seek(0);
  }
  m_playing = true;
}
ma_uint64
Track::ReadPCMFramesAndMixToOutput(Eigen::Map<Eigen::MatrixXf> &outMat,
                                   ma_uint64 count) {
  if (!m_playing ||
      !m_ready) { // return early, if paused (or not initialized right)
                  // TODO Consider removing redundant check
    return 0;
  }

  /*m_tempBuffer.resize(
      std::max((ma_uint64)m_tempBuffer.size(),
               count * GetChannelCount())); // resize read buffer to frame
     count*/
  ma_result result; // init vars

  // auto &t = dstMat;s
  ma_uint64 read = 0;

  const auto readStart = std::chrono::steady_clock::now();
  read = ReadPCMFramesToTemp(count);
  const auto readDuration =
      std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::steady_clock::now() - readStart);
  if (readDuration > std::chrono::milliseconds(25)) {
    printf("read took too long: %lld ms, at %lld\n",
           (long long)readDuration.count(), (long long)GetPos());
  }

  Eigen::Map<Eigen::MatrixXf> inMat(m_tempBuffer.data(), GetChannelCount(),
                                    count); // create matrix
  /*if (read != count) {
    // printf("Not Equal!!!");

    memset(m_tempBuffer.data() + (read * GetChannelCount()), 0,
           ((count - read) * GetChannelCount()) * sizeof(float));
  }*/
  inMat *= m_volume;
  for (int in = 0; in < m_routingMatrix.size(); in++) {

    for (ma_uint32 out : m_routingMatrix[in]) {
      outMat.row(out) += inMat.row(in);
    }
  }

  if (read < count) { // auto pause if requesting
                      // over range
    m_playing = false;
  }
  return read; // return total frames read
};
