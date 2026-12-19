#include "Library.h"
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>

#include "defines.h"
#include "json.hpp"
Library::Library(const std::string &path, std::string device) {
  // non recursive traversal
  try {
#ifdef JSON_SUPPORT
    for (const auto &entry : std::filesystem::directory_iterator(path)) {
      if (entry.is_directory()) {
        continue;
      }
      auto name = entry.path().filename().string();

      if (name.ends_with(".show.json")) {
        std::ifstream f(entry.path()); // validate file
        if (!f.is_open()) {
          continue;
        }
        std::cout << name << '\n';
        // non recursive!!!
        auto s = nlohmann::json::parse(f);
        std::shared_ptr<Show> show = std::make_shared<Show>(path, s);
        if (show->Valid()) {
          m_show.store(show);
          std::cout << "Found Show" << show->GetName() << "\n";
          m_device = device;
          break;
        }
      }
    }
#else
    std::vector<std::filesystem::directory_entry> entries;
    for (const auto &e : std::filesystem::directory_iterator(path))
      entries.push_back(e);

    std::sort(entries.begin(), entries.end(), [](const auto &a, const auto &b) {
      return a.path() < b.path(); // lexicographic by path string
    });
    // std::remove_if(entries.begin(), entries.back(), [](){return })
    nlohmann::json fake_show;
    fake_show["name"] = "FAKE_SHOW";
    nlohmann::json showArray;
    for (auto &e : entries) {
      if (!e.path().filename().string().ends_with(".wav") ||
          e.path().filename().string().starts_with(".") || e.is_directory()) {
        continue;
      }
      showArray.push_back(e.path().filename());
    }
    if (!showArray.is_array() || showArray.size() <= 0) {
      return;
    }
    fake_show["songs"] = showArray;

    std::shared_ptr<Show> show = std::make_shared<Show>(path, fake_show);
    if (show->Valid()) {
      m_show.store(show);
      std::cout << "Found Show" << show->GetName() << "\n";
      m_device = device;
    }
#endif
  } catch (const std::filesystem::filesystem_error &e) {
    printf("Filesystem error: %s\n", e.what());
  } catch (const nlohmann::detail::parse_error &e) {
    printf("JSON parse error: %s\n", e.what());
  } catch (const nlohmann::detail::type_error &e) {
    printf("JSON type error: %s\n", e.what());
  } catch (const nlohmann::detail::other_error &e) {
    printf("JSON other error: %s\n", e.what());
  }
}

std::shared_ptr<Show> Library::GetShow() { return m_show.load(); }
std::string Library::GetDevice() { return m_device; };
