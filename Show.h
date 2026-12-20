#pragma once
#include "Song.h"
#include "Track.h"
#include "utils.h"
#include <atomic>
#include <memory>
#include <vector>

class Show {
public:
  // static factory; the construction logic lives here (ctor is private)
  static Result<std::shared_ptr<Show>> Create(const std::string &dir,
                                              nlohmann::json &json);

  // only use force, when using unique lock!!!
  const std::shared_ptr<Song> GetSong(bool force = true);
  void Next();
  void Prev();
  void Play();
  void Pause();
  // should be called before accessing
  bool Valid();

  const std::string &GetName();

  void _MakeInvalid() { m_ready = false; };

  std::atomic<int> used{false};

  class ShowGuard {
    ShowGuard(Show *show) { m_show = show; };

  private:
    Show *m_show;
  };

  void _BufferPCMFrames(ma_uint32 count);

  const std::vector<std::string> GetSongs();

private:
  Show(const std::string &, nlohmann::json &); // logic moved to Create()

  std::string m_dir{};
  std::atomic<std::shared_ptr<Song>> m_currentSong;
  std::atomic<bool> m_ready{false};
  std::string m_name{""};
  std::vector<std::string> m_songs;
  std::atomic<int> m_songID{0};
  std::atomic<int> m_currentSongID{0};
};
