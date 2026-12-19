
#include <cstdio>
#include <iostream>
#define MINIAUDIO_IMPLEMENTATION
#include "Backend.h"

int main() {
  Backend backend;
  backend.Run([](Backend *b) {
    getchar();
    if (b->Playing()) {
      b->Pause();
      std::cout << "Stopping Song: " << b->GetSongName(true) << "\n";
    } else {
      b->Play();
      std::cout << "Playing Song: " << b->GetSongName(true) << "\n";
    }
  });
  return 0;
}