#include "Library.h"
#include <filesystem>
#include <iostream>
#include <memory>

Library::Library(const std::string &path) {
  try {
    for (const auto &entry : std::filesystem::directory_iterator(path)) {
      std::cout << entry.path().filename().string() << '\n';
    }
  } catch (const std::filesystem::filesystem_error &e) {
    printf("Filesystem error: %s\n", e.what());
  }
}

std::shared_ptr<Show> Library::GetShow() { return m_show.load(); }
