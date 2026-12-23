# HOOD PRO

HOOD PRO is a digital audio workstation with a shared Next.js codebase for web, Windows desktop and Android tablet packaging.

## Targets
- **Web:** Next.js static export
- **Windows desktop:** Tauri 2
- **Android tablet:** Capacitor Android APK

## Current studio features
- Multitrack audio arrangement and playback
- Audio import using browser-supported codecs
- Microphone voice recording
- WAV and MP3 mix export
- Web MIDI input (browser/device support varies)
- Piano roll note capture
- Track mixer: volume, pan, mute and solo
- Track tone and delay controls
- Live mixer capture and synthesized drum pads
- Persistent project library with complete audio clip restore
- Automatic library folders for Projects, Recordings, Live Recordings, Audio Imports, Exports, MIDI, Drum Kits, Samples and Backups
- Native app-data folder mirroring on Windows desktop and Android tablet, with IndexedDB fallback in browsers

## Native Windows audio foundation
The Windows desktop build currently includes a Rust/CPAL device-discovery layer. It reports the active host, available input/output endpoints, channel capabilities and default devices through the Tauri bridge.

This is the first stage of the native audio architecture, not yet a complete low-latency audio engine. Native stream routing, playback/recording through CPAL, monitoring, device selection and buffer/sample-rate controls remain to be implemented and tested.

The target is to work with standard Windows audio devices without requiring users to install separate audio software. CPAL documents WASAPI as the default Windows backend; ASIO is optional compatibility for interfaces that need their manufacturer's ASIO driver. HOOD PRO will not bundle proprietary manufacturer drivers.

## Instrument engine direction
HOOD PRO will support both SF2 and SFZ instrument libraries:
- **SF2:** retain RustySynth as the existing SoundFont synthesis foundation.
- **SFZ:** evaluate the BSD-2-Clause sfizz library as the primary route for broad SFZ instrument compatibility. sfizz exposes a C/C++ library API and documents static CMake integration; it must be built and tested in the Windows CI pipeline before it is adopted.
- The Rust CPAL layer remains responsible for native audio device and stream integration. The sampler must render audio into the native output callback without file I/O, blocking locks or sample decoding on the real-time audio thread.

No SFZ engine is integrated yet. No factory instrument is currently bundled or advertised as playable. Integration is gated on a reproducible Windows build, a verified sample-loading test, MIDI note-on/note-off playback, and audio output through a standard Windows device.

## Requirements
- Node.js 20+
- Android builds: Android Studio + Android SDK + Java 17
- Windows desktop builds: Windows 10/11, Rust toolchain and Microsoft C++ Build Tools

## Run web studio
```bash
npm install
npm run dev
```

## Build static web app
```bash
npm run build
```
The static site is written to `out/`.

## Android tablet APK
```bash
npm run build
npx cap add android
npx cap sync android
npx cap open android
```
In Android Studio choose **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
Debug APK output: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Windows desktop
```bash
npm install
npm run tauri:build
```
Tauri installers are generated under `src-tauri/target/release/bundle/`.

## Project and file storage
- Browser builds use IndexedDB for project sessions and imported/recorded audio assets.
- Windows desktop builds create the HOOD PRO library folders inside the app's local application-data directory and mirror project metadata and WAV clips there.
- Android builds create the same library folders in the app's private data directory and mirror recordings, imports, exports and saved project audio there.
- Native app-data folders are private to HOOD PRO and are not the same as a user-visible Documents folder. A separate export/share workflow can copy files to a user-selected folder.
- Uninstalling the app may remove its private app-data files. Back up important projects before uninstalling or resetting app data.

## Platform notes
- Microphone capture requires user permission.
- MIDI input depends on Web MIDI support in the host browser/WebView. Android WebView MIDI support is not guaranteed; a native MIDI bridge is a planned enhancement.
- Advanced plugin hosting (VST/AU), full MIDI sequencing/export and cloud project sync are future milestones.

## Live web version
https://hood-pro-moxbaj.v2.appdeploy.ai/

Every pushed update is intended to run the Windows installer and Android tablet APK workflows.

## Factory Sound Library — first instrument selection

The first planned bundled instrument is **Upright Piano KW** by FreePats, a Kawai upright piano library.
- **Available source format:** SFZ definition with FLAC sample files. Do not treat this source as an SF2 file.
- **Licence:** CC0, as stated by the original FreePats project.
- **Original project/source:** https://github.com/freepats/upright-piano-KW
- The source asset must be downloaded from its original provider, verified, and packaged with its licence record before release.
- The instrument is selected for evaluation only. It is not yet downloaded into this repository, bundled, loaded by the app, or playable.

### SoundFont / SFZ integration status
- RustySynth dependency is present as the SF2 synthesis foundation.
- SFZ engine choice and Windows native integration are not yet complete.
- Sample download, integrity verification, native loading, MIDI note playback, and audio routing remain outstanding.
- Do not advertise the factory instrument as playable until it has passed an end-to-end Windows test.
