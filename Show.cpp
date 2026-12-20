#include "Show.h"
#include "Track.h"
#include "defines.h"
#include "json.hpp"
#include <fstream>
#include <memory>

Show::Show(const std::string &, nlohmann::json &) {
  // construction logic moved verbatim to Create()
}

Result<std::shared_ptr<Show>> Show::Create(const std::string &dir,
                                           nlohmann::json &json) {
  auto show = std::shared_ptr<Show>(new Show(dir, json));
  Show &self = *show;
  self.m_dir = dir;
  if (json.is_null()) {
    return Result<std::shared_ptr<Show>>::Failure(
        Error{ErrorCode::JsonParse, "json is null"});
  }

  nlohmann::json &jName = json["name"]; // validate name (and setting it)
  if (!jName.is_string()) {
    return Result<std::shared_ptr<Show>>::Failure(
        Error{ErrorCode::InvalidConfig, "name missing"});
  }
  self.m_name = jName;

  nlohmann::json &jSongs = json["songs"]; // get the song list
  if (!jSongs.is_array()) {
    return Result<std::shared_ptr<Show>>::Failure(
        Error{ErrorCode::InvalidConfig, "songs missing"});
  }

  self.m_songs.reserve(jSongs.size());

  for (nlohmann::json &jSong : jSongs) { // copy the file paths
    if (!jSong.is_string()) {
      continue;
    }
    self.m_songs.push_back((jSong));
  }
  self.m_songs.shrink_to_fit();
  if (self.m_songs.empty()) {
    return Result<std::shared_ptr<Show>>::Failure(
        Error{ErrorCode::InvalidConfig, "no songs"});
  }
  self.m_ready = true;
  auto s = self.GetSong();
  if (!s) {
    // m_ready is already set above: the show stays valid even without a
    // first song (Valid() semantics unchanged) - same early return as before,
    // but the factory reports success.
    return Result<std::shared_ptr<Show>>::Success(std::move(show));
  }
  // s->Play();
  return Result<std::shared_ptr<Show>>::Success(std::move(show));
}

// get current song returns nullptr if not valid
const std::shared_ptr<Song> Show::GetSong(bool force) {
  if (!Valid()) { // invalid
    return nullptr;
  }
  std::shared_ptr<Song> song = m_currentSong;

  if (m_currentSongID != m_songID && force) { // song changed
    int songID = m_songID;
    if (songID < m_songs.size() && songID >= 0) { // new song id valid
      m_currentSongID = songID;
      m_currentSong = nullptr;
      song = nullptr;
    } else {
      m_songID.store(m_currentSongID);
    }
  }

  if (!song && force) {
    std::string path =
        (m_dir +
         m_songs[m_currentSongID]); // determine name and dir for the song
    std::string dir = path.substr(0, path.find_last_of("/") + 1);
    std::string name = path.substr(path.find_last_of("/") + 1);

    nlohmann::json s;

    try {
#ifdef JSON_SUPPORT
      std::ifstream f(path); // validate file
      if (!f.is_open()) {
        return nullptr;
      }
      s = nlohmann::json::parse(f);

#else
      s["name"] = name;

      nlohmann::json tracks;
      nlohmann::json track;
      track["path"] = name;
      track["volume"] = 1.0f;
      for (int i = 0; i < 32; i++) {
        nlohmann::json r;
        r.push_back(i);
        track["routing"].push_back(r);
      }
      tracks.push_back(track);
      s["tracks"] = tracks;

#endif
      auto songRes = Song::Create(dir, s);
      if (songRes.IsSuccess()) {
        m_currentSong = songRes.Value();
      }
    } catch (const std::filesystem::filesystem_error &e) {
      printf("Filesystem error: %s\n", e.what());
    } catch (const nlohmann::detail::parse_error &e) {
      printf("JSON parse error: %s\n", e.what());
    } catch (const nlohmann::detail::type_error &e) {
      printf("JSON type error: %s\n", e.what());
    } catch (const nlohmann::detail::other_error &e) {
      printf("JSON other error: %s\n", e.what());
    }
    song = m_currentSong;
    // std::this_thread::sleep_for(
    //    std::chrono::milliseconds(1000));
    if (song) {
      song->Pause(true);
    }
  }
  if (!song) {
    return nullptr;
  }
  if (!song->Valid()) {
    return nullptr;
  }
  return song;
}

// move to next song
void Show::Next() {
  m_songID++;
  if (m_songID >= m_songs.size()) {
    m_songID = 0;
  }
}

// move to previous song
void Show::Prev() {
  m_songID--;
  if (m_songID < 0) {
    m_songID = m_songs.size() - 1;
  }
}
void Show::Play() {
  std::shared_ptr<Song> song = m_currentSong;
  if (song) {
    song->Play();
  }
};

// check if show is valid
void Show::Pause() {
  std::shared_ptr<Song> song = m_currentSong;
  if (song) {
    song->Pause();
  };
}
bool Show::Valid() { return m_ready; }

// get the name
const std::string &Show::GetName() { return m_name; }

void Show::_BufferPCMFrames(ma_uint32 count) {
  auto s = GetSong();
  if (!s) {
    return;
  }
  s->_BufferPCMFrames(count);
}
const std::vector<std::string> Show::GetSongs() { return m_songs; };
