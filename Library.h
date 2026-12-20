#pragma once

#include "Show.h"
#include "utils.h"
#include <atomic>
#include <memory>
#include <string>
#include <udisks/udisks.h>
#include <vector>
/**
 * @brief this class holds all shows in its root dir
 *
 */
class Library {
public:
  // static factory; the construction logic lives here (ctor is private)
  static Result<std::shared_ptr<Library>> Create(const std::string &path,
                                                 std::string device);

  ~Library() {
    auto show = m_show.load();
    if (show) {
      show->_MakeInvalid();
    }
  };

  std::shared_ptr<Show> GetShow();

  std::string GetDevice();

private:
  Library(const std::string &, std::string); // logic moved to Create()

  std::string m_device;
  std::string m_path;
  std::atomic<std::shared_ptr<Show>> m_show;
  // must not be changed at runtime
  // std::vector<std::shared_ptr<Show>> m_shows;
};