#include "Backend.h"
#include "Library.h"
#include "Show.h"
#include "defines.h"
#include "miniaudio.h"
#include <chrono>
#include <cstddef>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <thread>
#include <udisks/udisks.h>

void ExitOnFail(ma_result result) {
  if (result != MA_SUCCESS) {
    printf("Error: %u", (uint)result);
    exit(-1);
  }
}

static bool is_removable_device(UDisksClient *client, UDisksBlock *block) {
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
    if (!is_removable_device(
            client, block)) { // TODO VOLUMES COULD BE ROOT, so maybe disable
      return;
    }
    if (label) {
      if (std::string(label).find("BG-SHOW") == std::string::npos) {
        // return;
      }
    }
    // Auto-Mount, falls noch nicht eingehängt
    gchar *mount_path = nullptr;
    const gchar *const *existing = udisks_filesystem_get_mount_points(fs);
    if (existing && existing[0]) {
      mount_path = g_strdup(existing[0]);
    } else {
      GError *error = nullptr;
      // Mount options as a{sv}: key "options" (type 's') carries the raw
      // mount(8) options string -> "ro" for read-only.
      GVariantBuilder opt_builder;
      g_variant_builder_init(&opt_builder, G_VARIANT_TYPE("a{sv}"));
      g_variant_builder_add(&opt_builder, "{sv}", "options",
                            g_variant_new_string("ro"));
      GVariant *options = g_variant_builder_end(&opt_builder);

      if (udisks_filesystem_call_mount_sync(fs, options, &mount_path, nullptr,
                                            &error) &&
          mount_path) {
        std::cout << "[MOUNTED ro] " << mount_path << "\n";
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
    if (!is_removable_device(
            client, block)) { // TODO VOLUMES COULD BE ROOT, so maybe disable
      path = INTERNAL_LIB_PATH;
      g_free(mount_path);
      return;
    }
    if (!path.ends_with("/")) {
      path.append("/");
    }

    std::cout << "[ANGESCHLOSSEN] Gerät: " << device
              << " | Label: " << (label && *label ? label : "Unbenannt")
              << " | Mmake_sharedount: " << path << "\n";

    std::cout << "Try creating lib" << std::endl;
    // std::unique_lock<std::shared_mutex> lock(data->data->lock);
    std::shared_ptr<Library> lib = data->data->lib.load();
    /*if (lib) { // returns early, if lib present, dropped because could
    potentially get stuck and stick reinsertion wouldnt do much
      g_free(mount_path);
      return;
    }*/
    auto new_lib = std::make_shared<Library>(path, device);
    if (new_lib->GetShow() && new_lib->GetShow()->Valid()) {
      data->data->lib = new_lib;
      std::cout << "creating lib successfully" << std::endl;
    }
    g_free(mount_path);
  }
}

// Callback: Wird aufgerufen, wenn ein Gerät entfernt wird
static void on_object_removed(GDBusObjectManager *manager, GDBusObject *object,
                              gpointer user_data) {
  UData *data = (UData *)user_data;
  UDisksObject *udisks_obj = UDISKS_OBJECT(object);
  UDisksBlock *block = udisks_object_peek_block(udisks_obj);

  if (!block) {
    return;
  }
  std::cout << "[ENTFERNT] Gerät: " << udisks_block_get_device(block) << "\n";
  const gchar *device = udisks_block_get_device(block);
  // std::unique_lock<std::shared_mutex> lock(data->data->lock);
  std::shared_ptr<Library> lib = data->data->lib.load();
  if (!lib) {
    return;
  }
  if (lib->GetDevice() == std::string(device)) {
    data->data->lib = nullptr;
  }
}

void Backend::Play() {
  if (!m_data) {
    return;
  }
  if (!m_data->data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return;
  }
  auto show = lib->GetShow();
  if (!show) {
    return;
  }
  show->Play();
}

void Backend::Pause() {
  if (!m_data) {
    return;
  }
  if (!m_data->data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return;
  }
  auto show = lib->GetShow();
  if (!show) {
    return;
  }
  show->Pause();
}

void Backend::Next() {
  if (!m_data) {
    return;
  }
  if (!m_data->data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return;
  }
  auto show = lib->GetShow();
  if (!show) {
    return;
  }
  show->Next();
}

void Backend::Previous() {
  if (!m_data) {
    return;
  }
  if (!m_data->data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return;
  }
  auto show = lib->GetShow();
  if (!show) {
    return;
  }
  show->Prev();
}
bool Backend::Playing() {
  if (!m_data) {
    return false;
  }
  if (!m_data->data) {
    return false;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return false;
  }

  auto show = lib->GetShow();
  if (!show) {
    return false;
  }
  auto song = show->GetSong();
  if (!song) {
    return false;
  }
  return song->Playing();
}
std::string Backend::GetSongName(bool withShow) {
  if (!m_data) {
    return "";
  }
  if (!m_data->data) {
    return "";
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return "";
  }

  auto show = lib->GetShow();
  if (!show) {
    return "";
  }
  auto song = show->GetSong();
  if (!song) {
    return "";
  }
  return (withShow ? show->GetName() + "/" : "") + song->GetName();
}

void Backend::data_callback(ma_device *pDevice, void *pOutput,
                            const void *pInput, ma_uint32 frameCount) {
  if (!pDevice->pUserData) {
    return;
  }
  Data *data = (Data *)pDevice->pUserData;
  if (!data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(data->lock);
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

    auto read = song->MixTracksToOut(dstMat, frameCount);
    data->requests += read;
    data->requests.notify_all();
    /*
        for (int i = 0; i < frameCount; i++) {
          dstMat.col(i) *= std::pow(song->GetVolumeForNextSample(), 2);
        }*/
  }
}

void Backend::AudioLoop(Data *data, IdleFunc idleFunc) {

  ma_result result;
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
  deviceConfig.periodSizeInFrames = SAMPLE_RATE / 10;
  deviceConfig.dataCallback =
      &Backend::data_callback; // could be completely wrong
  deviceConfig.pUserData = data;
  if (ma_device_init(NULL, &deviceConfig, &device) != MA_SUCCESS) {
    printf("Failed to open playback device.\n");
    return;
  }

  if (ma_device_start(&device) != MA_SUCCESS) {
    printf("Failed to start playback device.\n");
    ma_device_uninit(&device);
    return;
  }
  int state = 0;

  auto b = this;
  std::atomic<bool> can_run(true);
  loader = new std::thread([&data, &b, &can_run]() {
    while (can_run) {
      ma_uint32 req = data->requests.load();
      if (req == 0) {
        data->requests.wait(0); // wait until request arrive
        req = data->requests.load();
      }
      b->_BufferPCMFrames(req);
      data->requests -= req;
    }
  });
  while (true) {
    /*printf("Press Enter to quit...\n");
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
    }*/
    idleFunc(this);
  }
  can_run = false;
  loader->join();
  ma_device_uninit(&device);
}

void Backend::DiscLoop(IdleFunc idleFunc) {
  Data *data = new Data();
  GError *error = nullptr;
  UDisksClient *client = udisks_client_new_sync(nullptr, &error);
  if (!client && error) {
    std::cerr << "UDisks2 Fehler: " << error->message << "\n";
    g_error_free(error);
    free(data);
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
  m_data = udata;
  AudioLoop(data, idleFunc);
  free(data);
  free(udata);

  // Sauberes Beenden der Loop und Aufräumen
  g_main_loop_quit(loop);
  dbus_thread.join();

  g_main_loop_unref(loop);
  g_object_unref(client);
}

void Backend::Run(IdleFunc idleFunc) { DiscLoop(idleFunc); }
void Backend::_BufferPCMFrames(ma_uint32 count) {
  if (!m_data) {
    return;
  }
  if (!m_data->data) {
    return;
  }
  // std::shared_lock<std::shared_mutex> lock(m_data->data->lock);
  std::shared_ptr<Library> lib = m_data->data->lib.load();
  if (!lib) {
    return;
  }
  auto show = lib->GetShow();
  if (!show) {
    return;
  }
  show->_BufferPCMFrames(count);
}