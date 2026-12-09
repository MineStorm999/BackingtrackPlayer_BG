#include "Eigen/Core"
#include "Track.h"
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <gio/gio.h>
#include <memory>
#include <mutex>
#include <ostream>
#include <shared_mutex>
#include <thread>
#include <unistd.h>
#define MINIAUDIO_IMPLEMENTATION
#include "Library.h"
#include "defines.h"
#include "miniaudio.h"
#include <Eigen/Dense>
#include <iostream>
#include <udisks/udisks.h>

void ExitOnFail(ma_result result) {
  if (result != MA_SUCCESS) {
    printf("Error: %u", (uint)result);
    exit(-1);
  }
}

// Source - https://stackoverflow.com/a/28827188
// Posted by Bernardo Ramos, modified by community. See post 'Timeline' for
// change history Retrieved 2026-11-07, License - CC BY-SA 4.0

#ifdef WIN32
#include <windows.h>
#elif _POSIX_C_SOURCE >= 199309L
#include <time.h> // for nanosleep
#else
#include <unistd.h> // for usleep
#endif

void sleep_ms(int milliseconds) { // cross-platform sleep function
#ifdef WIN32
  Sleep(milliseconds);
#elif _POSIX_C_SOURCE >= 199309L
  struct timespec ts;
  ts.tv_sec = milliseconds / 1000;
  ts.tv_nsec = (milliseconds % 1000) * 1000000;
  nanosleep(&ts, NULL);
#else
  if (milliseconds >= 1000)
    sleep(milliseconds / 1000);
  usleep((milliseconds % 1000) * 1000);
#endif
}

struct Data {
  std::shared_mutex lock{};
  std::shared_ptr<Library> lib{nullptr};
};

void data_callback(ma_device *pDevice, void *pOutput, const void *pInput,
                   ma_uint32 frameCount) {
  if (!pDevice->pUserData) {
    return;
  }
  Data *data = (Data *)pDevice->pUserData;
  if (!data) {
    return;
  }
  std::shared_lock<std::shared_mutex> lock(data->lock);
  {
    std::shared_ptr<Library> lib = ((Data *)pDevice->pUserData)->lib;
    if (!lib) {
      return;
    }
    std::shared_ptr<Show> show =
        lib->GetShow(); // load atomic shared ptr now it cant get deleted

    if (!show) {
      return;
    }
    if (!show->Valid()) {
      return;
    }
    std::shared_ptr<Song> song = show->GetSong();
    if (!song) {
      printf("Gone\n");
      show->Prev();
      return;
    }
    if (!song->Valid()) {
      printf("Invalid\n");
      show->Prev();
      return;
    }
    if (!song->Playing()) {
      if (song->Finished()) {
        printf("Finished\n");
        show->Next();
      }
      return;
    }

    Eigen::Map<Eigen::MatrixXf> dstMat((float *)pOutput, OUT_CHANNEL_COUNT,
                                       frameCount);

    song->MixTracksToOut(dstMat, frameCount);

    for (int i = 0; i < frameCount; i++) {
      dstMat.col(i) *= std::pow(song->GetVolumeForNextSample(), 2);
    }
  }
}

bool is_removable_device(UDisksClient *client, UDisksBlock *block) {
  if (!client || !block) {
    return false;
  }

  // 1. Physisches Laufwerk (UDisksDrive) zum Blockgerät abrufen
  // Hinweis: _get_drive_for_block erhöht den Referenzzähler!
  UDisksDrive *drive = udisks_client_get_drive_for_block(client, block);
  if (!drive) {
    // Virtuelle Geräte (z. B. Loop-Devices oder RAM-Disks) haben kein
    // UDisksDrive
    return false;
  }

  // 2. Prüfen, ob das Laufwerk wechselbar ist
  gboolean is_removable = udisks_drive_get_removable(drive);

  // Optional: Zusätzlich prüfen, ob es über USB angeschlossen ist
  // const gchar *connection_bus = udisks_drive_get_connection_bus(drive);
  // bool is_usb = (g_strcmp0(connection_bus, "usb") == 0);

  // 3. Referenz auf UDisksDrive wieder freigeben
  g_object_unref(drive);

  return is_removable == TRUE;
}

void TestUDEV() {
  GError *error = nullptr;

  // 1. Synchronen Client initialisieren
  UDisksClient *client = udisks_client_new_sync(nullptr, &error);
  if (!client) {
    std::cerr << "Fehler beim Verbinden mit UDisks2: " << error->message
              << "\n";
    g_error_free(error);
    return;
  }

  // 2. Alle verwalteten D-Bus-Objekte abrufen
  GDBusObjectManager *manager = udisks_client_get_object_manager(client);
  GList *objects = g_dbus_object_manager_get_objects(manager);

  for (GList *l = objects; l != nullptr; l = l->next) {
    UDisksObject *object = UDISKS_OBJECT(l->data);

    // Prüfen, ob das Objekt ein Blockgerät ist
    UDisksBlock *block = udisks_object_peek_block(object);
    if (block) {
      if (!is_removable_device(client, block)) {
        continue;
      }
      const gchar *device = udisks_block_get_device(block);
      guint64 size = udisks_block_get_size(block);
      std::cout << "Gerät: " << device << " (" << (size / (1024 * 1024))
                << " MB)";

      // Prüfen, ob das Blockgerät ein Dateisystem besitzt
      UDisksFilesystem *fs = udisks_object_peek_filesystem(object);

      if (fs) {
        const gchar *const *mount_points =
            udisks_filesystem_get_mount_points(fs);

        if (mount_points && mount_points[0]) {
          std::cout << " -> Eingehängt unter: " << mount_points[0];
        } else {
          std::cout << " -> Nicht eingehängt";
        }
      }
      std::cout << "\n";
    }
  }

  // 3. Speicher freigeben
  g_list_free_full(objects, g_object_unref);
  g_object_unref(client);
}

struct UData {
  Data *data;
  UDisksClient *client;
};

static void on_object_added(GDBusObjectManager *manager, GDBusObject *object,
                            gpointer user_data) {
  UData *data = (UData *)user_data;
  UDisksClient *client = UDISKS_CLIENT(data->client);
  UDisksObject *udisks_obj = UDISKS_OBJECT(object);

  UDisksBlock *block = udisks_object_peek_block(udisks_obj);
  UDisksFilesystem *fs = udisks_object_peek_filesystem(udisks_obj);
  // Nur reagieren, wenn es ein Blockgerät mit Dateisystem und ein Wechselmedium
  // ist
  if (block && fs) {
    const gchar *device = udisks_block_get_device(block);
    const gchar *label = udisks_block_get_id_label(block);

    // Auto-Mount, falls noch nicht eingehängt
    gchar *mount_path = nullptr;
    const gchar *const *existing = udisks_filesystem_get_mount_points(fs);
    if (existing && existing[0]) {
      mount_path = g_strdup(existing[0]);
    } else {
      GError *error = nullptr;
      GVariant *options = g_variant_new("a{sv}", nullptr);
      if (udisks_filesystem_call_mount_sync(fs, options, &mount_path, nullptr,
                                            &error) &&
          mount_path) {
        std::cout << "[MOUNTED] " << mount_path << "\n";
      } else {
        std::cerr << "Mount-Fehler: " << (error ? error->message : "unbekannt")
                  << "\n";
        if (error)
          g_error_free(error);
        g_variant_unref(options);
        return;
      }
      g_variant_unref(options);
    }

    auto path = std::string(mount_path);
    if (!is_removable_device(client, block)) { // DEBUG ONLY: ONLYFOR LAPTOP
      path = INTERNAL_LIB_PATH;
    }
    if (!path.ends_with("/")) {
      path.append("/");
    }

    std::cout << "[ANGESCHLOSSEN] Gerät: " << device
              << " | Label: " << (label && *label ? label : "Unbenannt")
              << " | Mmake_sharedount: " << path << "\n";

    std::cout << "Try creating lib" << std::endl;
    std::unique_lock<std::shared_mutex> lock(data->data->lock);
    if (data->data->lib) {
      g_free(mount_path);
      return;
    }
    auto new_lib = std::make_shared<Library>(path);
    if (new_lib->GetShow() && new_lib->GetShow()->Valid()) {
      data->data->lib = new_lib;
      std::cout << "creating lib successfully" << std::endl;
    }
  }
}

// Callback: Wird aufgerufen, wenn ein Gerät entfernt wird
static void on_object_removed(GDBusObjectManager *manager, GDBusObject *object,
                              gpointer user_data) {
  UDisksObject *udisks_obj = UDISKS_OBJECT(object);
  UDisksBlock *block = udisks_object_peek_block(udisks_obj);

  if (block) {
    std::cout << "[ENTFERNT] Gerät: " << udisks_block_get_device(block) << "\n";
  }
}

void TestAudio(Data *data) {

  ma_result result;
  ma_decoder decoder;
  ma_device_config deviceConfig;
  ma_device device;
  /*
    std::shared_ptr<Show> show = std::make_shared<Show>(
        "/home/spacedviking/Dokumente/BrassGazz/BackingtrackPlayer_BG/",
        "test.show.json");*/
  /*if (!show->Valid()) {
    return;
  }*/

  // show->Next();

  // printf("Loaded Show %s\n", show->GetName().c_str());

  // std::atomic<std::shared_ptr<Data>> data = std::make_shared<Data>();
  // data.load()->show.store(show);

  deviceConfig = ma_device_config_init(ma_device_type_playback);
  deviceConfig.playback.format = ma_format_f32;
  deviceConfig.playback.channels = OUT_CHANNEL_COUNT;
  deviceConfig.sampleRate = SAMPLE_RATE;
  deviceConfig.dataCallback = data_callback;
  deviceConfig.pUserData = data;

  if (ma_device_init(NULL, &deviceConfig, &device) != MA_SUCCESS) {
    printf("Failed to open playback device.\n");
    ma_decoder_uninit(&decoder);
    return;
  }

  if (ma_device_start(&device) != MA_SUCCESS) {
    printf("Failed to start playback device.\n");
    ma_device_uninit(&device);
    return;
  }
  int state = 0;
  while (true) {

    printf("Press Enter to quit...\n");
    getchar();
    std::shared_lock<std::shared_mutex> lock(data->lock);
    if (!data->lib) {
      continue;
    }
    if (!data->lib->GetShow()) {
      continue;
    }
    if (state == 0) {
      data->lib->GetShow()->Pause();
      state++;
    } else if (state == 1) {
      data->lib->GetShow()->Play();
      state = 0;
    }
  }
  ma_device_uninit(&device);
}

void TestDisksLoop() {

  Data *data = new Data();
  GError *error = nullptr;
  UDisksClient *client = udisks_client_new_sync(nullptr, &error);
  if (!client) {
    std::cerr << "UDisks2 Fehler: " << error->message << "\n";
    g_error_free(error);
    return;
  }

  UData *udata = new UData();
  udata->client = client;
  udata->data = data;
  GDBusObjectManager *manager = udisks_client_get_object_manager(client);

  // iterate already connected devices
  GList *objects = g_dbus_object_manager_get_objects(manager);

  for (GList *l = objects; l != nullptr; l = l->next) {
    GDBusObject *object = G_DBUS_OBJECT(l->data);
    on_object_added(manager, object, udata);
  }
  g_list_free_full(objects, g_object_unref);

  // Signale mit unseren Callback-Funktionen verknüpfen
  g_signal_connect(manager, "object-added", G_CALLBACK(on_object_added), udata);
  g_signal_connect(manager, "object-removed", G_CALLBACK(on_object_removed),
                   udata);

  // GMainLoop erstellen und in einem Hintergrund-Thread starten
  GMainLoop *loop = g_main_loop_new(nullptr, FALSE);
  std::thread dbus_thread([loop]() { g_main_loop_run(loop); });

  std::cout << "Überwache USB-Geräte... Drücken Sie Enter zum Beenden.\n";

  TestAudio(data);
  std::cin.get();

  // Sauberes Beenden der Loop und Aufräumen
  g_main_loop_quit(loop);
  dbus_thread.join();

  g_main_loop_unref(loop);
  g_object_unref(client);
  free(data);
}

int main() {
  // TestUDEV();
  TestDisksLoop();

  return 0;
}