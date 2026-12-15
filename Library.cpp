#include "Library.h"
#include <filesystem>
#include <iostream>
#include <memory>

Library::Library(const std::string &path, std::string device) {
  // non recursive traversal
  try {
    for (const auto &entry : std::filesystem::directory_iterator(path)) {
      if (entry.is_directory()) {
        continue;
      }
      auto name = entry.path().filename().string();

      if (name.ends_with(".show.json")) {
        std::cout << name << '\n';
        // non recursive!!!
        std::shared_ptr<Show> show = std::make_shared<Show>(path, name);
        if (show->Valid()) {
          m_show.store(show);
          std::cout << "Found Show" << show->GetName() << "\n";
          m_device = device;
          break;
        }
      }
    }
  } catch (const std::filesystem::filesystem_error &e) {
    printf("Filesystem error: %s\n", e.what());
  }
}

std::shared_ptr<Show> Library::GetShow() { return m_show.load(); }
std::string Library::GetDevice() { return m_device; };
