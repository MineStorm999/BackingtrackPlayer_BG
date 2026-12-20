#include "Song.h"
#include "Track.h"
#include <algorithm>
#include <cstdio>
#include <mutex>
#include <shared_mutex>

Song::Song(const std::string &, nlohmann::json &) {
  // construction logic moved verbatim to Create()
}

Result<std::shared_ptr<Song>> Song::Create(const std::string &dir,
                                           nlohmann::json &json) {
  auto song = std::shared_ptr<Song>(new Song(dir, json));
  Song &self = *song;
  self.m_dir = dir;

  if (json.is_null()) {
    return Result<std::shared_ptr<Song>>::Failure(
        Error{ErrorCode::JsonParse, "json is null"});
  }

  auto res = self._FromJSON(json); // load from json
  if (!res.IsSuccess()) {
    return Result<std::shared_ptr<Song>>::Failure(res.ErrorValue());
  }

  /*for (auto &t : m_tracks) {
    t->_BufferPCMFrames(SAMPLE_PREBUFFER);
  }*/
  self.m_ready = true;
  // m_playing = true;
  return Result<std::shared_ptr<Song>>::Success(std::move(song));
}

Result<void> Song::_FromJSON(nlohmann::json &config) {
  if (config.is_null()) { // config missing
    Error err{ErrorCode::JsonParse, "config missing"};
    err.Print();
    return Result<void>::Failure(std::move(err));
  }
  nlohmann::json &nameJS = config["name"];
  if (!nameJS.is_string()) { // files missing
    Error err{ErrorCode::InvalidConfig, "name missing"};
    err.Print();
    return Result<void>::Failure(std::move(err));
  }
  m_name = nameJS;

  nlohmann::json &tracksJS = config["tracks"];
  if (!tracksJS.is_array()) { // files missing
    Error err{ErrorCode::InvalidConfig, "files missing"};
    err.Print();
    return Result<void>::Failure(std::move(err));
  }

  m_tracks.clear();
  m_tracks.reserve(tracksJS.size()); // Testing
  // int i = 0;
  m_lengthInPCMFrames = 0;
  for (nlohmann::json &f : tracksJS) {
    auto trackRes = Track::Create(m_dir, f);
    if (trackRes.IsSuccess()) {
      m_tracks.push_back(trackRes.Value());

      m_lengthInPCMFrames =
          std::max(m_tracks.back()->GetLength(), m_lengthInPCMFrames);
    } else {
      printf("Warning file setup failed/not routed, removing\n");
    }
  }
  m_tracks.shrink_to_fit();
  if (m_tracks.empty()) {
    Error err{ErrorCode::InvalidConfig, "Song hasn't got any m_tracks"};
    err.Print();
    return Result<void>::Failure(std::move(err));
  }

  return Result<void>::Success();
}

ma_uint64 Song::GetLength() { return Valid() ? m_lengthInPCMFrames : 0; };

ma_uint64 Song::GetProgressInPCMFrames() { return m_sampleProgress; }

void Song::Play() {
  m_playing = true;
  m_finished = false;
  StartFade(1.0, 4800, false, false);
  printf("Play\n");
}
void Song::Pause(bool stop) { StartFade(0.0, 4800, true, stop); }

void Song::StartFade(float target, ma_uint64 fadeSamples, bool shouldStop,
                     bool shouldReverse) {
  m_fadeAmount = (float)(target - m_volume) / (float)fadeSamples;
  m_shouldFade = true;
  m_fadeFramesRemaining = fadeSamples;
  m_shouldStop = shouldStop;
  m_shouldReverse = shouldReverse;
  printf("Stop\n");
}
float Song::GetVolumeForNextSample() {
  if (!m_shouldFade) {
    return m_volume;
  }
  if (!m_playing) {
    return m_volume;
  }
  if (!m_shouldFade) {
    return m_volume;
  }
  m_fadeFramesRemaining--;
  if (m_fadeFramesRemaining < 0) { // fade done

    m_shouldFade = false;
    if (m_shouldStop) {
      m_playing = false;
    }
    if (m_shouldReverse) {
      m_mustReverse = true;
    }

    float vol = m_volume;
    printf("Volume: %f\n", vol);
    return m_volume;
  }
  m_volume = std::clamp(m_volume + m_fadeAmount, 0.0f, 1.0f);
  float vol = m_volume;
  // printf("Volume: %f\n", vol);
  return m_volume;
}
bool Song::Playing() { return m_playing; }

bool Song::MustReverse() {
  if (m_mustReverse) {
    m_mustReverse = false;
    return true;
  }
  return false;
}
ma_uint64 Song::GetPos() { return m_sampleProgress; }
void Song::ReverseTracks() {
  Seek(0);
  printf("Reverse");
}
void Song::Seek(ma_uint64 posInPCM) {
  std::unique_lock<std::shared_mutex> lock(m_mutex);
  for (std::shared_ptr<Track> &track : m_tracks) {
    if (!track) {
      continue;
    }
    track->Seek(posInPCM);
  }
  m_sampleProgress = posInPCM;
}

bool Song::Valid() { return m_ready; }
void Song::_Invalidate() { m_ready = false; };

ma_uint64 Song::MixTracksToOut(Eigen::Map<Eigen::MatrixXf> &outMat,
                               ma_uint64 count) {

  if (MustReverse()) {
    ReverseTracks();
  }
  std::shared_lock<std::shared_mutex> lock(m_mutex);
  if (!Valid()) {
    return 0;
  }

  if (!Playing()) {
    return 0;
  }

  bool tracksValid = false;  // remains false, if all m_tracks are invalid
  bool tracksStopped = true; // remains true when all m_tracks are stopped

  int i = 0;
  ma_uint64 maxRead = 0;
  for (const std::shared_ptr<Track> &t : m_tracks) {
    if (!t->Valid()) { // track not ready
      continue;
    }
    tracksValid = true;

    if (!t->Playing()) { // track not playing
      continue;
    }
    i++;
    tracksStopped = false;
    maxRead = std::max(maxRead, t->ReadPCMFramesAndMixToOutput(
                                    outMat, count)); // mix track to out
  }
  m_sampleProgress += count;
  if (!tracksValid) {
    _Invalidate();
  }
  if (tracksStopped) {
    m_playing = false;
    m_finished = true;
  }

  if (!m_shouldFade) {
    return maxRead;
  }
  for (int i = 0; i < count; i++) {
    // volumeVec[i] = song->GetVolumeForNextSample();
    outMat.col(i) *= std::pow(GetVolumeForNextSample(), 2);
  }
  return maxRead;
}

bool Song::Finished() { return m_finished; }
std::string Song::GetName() { return m_name; }

void Song::_BufferPCMFrames(ma_uint32 count) {

  std::shared_lock<std::shared_mutex> lock(m_mutex);
  for (std::shared_ptr<Track> &t : m_tracks) {
    if (!t->Valid()) { // track not ready
      continue;
    }
    /*
        if (!t->Playing()) { // track not playing
          continue;
        }*/

    t->_BufferPCMFrames(count);
  }
};
