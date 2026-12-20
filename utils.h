#pragma once

#include <cstdio>
#include <optional>
#include <string>
#include <utility>

// Error codes for the Result-based error handling.
enum class ErrorCode {
  None,
  UDisks,
  DeviceInit,
  DeviceStart,
  JsonParse,
  InvalidConfig,
  DecoderInit,
  FileSystem,
};

// Human-readable name of an ErrorCode (used when printing errors).
inline const char *ErrorCodeToString(ErrorCode code) {
  if (code == ErrorCode::None)
    return "None";
  if (code == ErrorCode::UDisks)
    return "UDisks";
  if (code == ErrorCode::DeviceInit)
    return "DeviceInit";
  if (code == ErrorCode::DeviceStart)
    return "DeviceStart";
  if (code == ErrorCode::JsonParse)
    return "JsonParse";
  if (code == ErrorCode::InvalidConfig)
    return "InvalidConfig";
  if (code == ErrorCode::DecoderInit)
    return "DecoderInit";
  if (code == ErrorCode::FileSystem)
    return "FileSystem";
  return "Unknown";
}

// Carries an error code plus a human-readable message.
struct Error {
  ErrorCode code{ErrorCode::None};
  std::string message;
  void Print() const;
};

inline void Error::Print() const {
  std::printf("Error [%s]: %s\n", ErrorCodeToString(code), message.c_str());
}

// Optional-like result: holds a value on success, an Error on failure.
template <class T> class Result {
public:
  static Result Success(T value) {
    Result r;
    r.m_value = std::move(value);
    return r;
  }
  static Result Failure(Error error) {
    Result r;
    r.m_error = std::move(error);
    return r;
  }

  bool IsSuccess() const { return m_value.has_value(); }

  T &Value() { return *m_value; }
  const T &Value() const { return *m_value; }

  Error &ErrorValue() { return *m_error; }
  const Error &ErrorValue() const { return *m_error; }

  void Print() const {
    if (!IsSuccess()) {
      m_error->Print();
    }
  }

private:
  std::optional<T> m_value;
  std::optional<Error> m_error;
};

// Specialization for functions that return no value.
template <> class Result<void> {
public:
  static Result Success() { return Result(); }
  static Result Failure(Error error) {
    Result r;
    r.m_error = std::move(error);
    return r;
  }

  bool IsSuccess() const { return !m_error.has_value(); }

  Error &ErrorValue() { return *m_error; }
  const Error &ErrorValue() const { return *m_error; }

  void Print() const {
    if (!IsSuccess()) {
      m_error->Print();
    }
  }

private:
  std::optional<Error> m_error;
};