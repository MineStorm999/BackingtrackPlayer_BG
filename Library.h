#pragma once

#include "Show.h"
#include <atomic>
#include <memory>
#include <string>
#include <vector>

/**
 * @brief this class holds all shows in its root dir
 *
 */
class Library {
public:
  Library(const std::string &path);

  ~Library() {
    auto show = m_show.load();
    if (show) {
      show->_MakeInvalid();
    }
  };

  std::shared_ptr<Show> GetShow();

private:
  std::string m_path;
  std::atomic<std::shared_ptr<Show>> m_show;
  // must not be changed at runtime
  // std::vector<std::shared_ptr<Show>> m_shows;
};