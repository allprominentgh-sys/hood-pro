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
- Local session-layout save/load

## Native Windows audio foundation
The Windows desktop build now includes a Rust/CPAL device-discovery layer. It reports the active host, available input/output endpoints, channel capabilities and default devices through the Tauri bridge.

This is the first stage of the native audio architecture, not yet a complete low-latency audio engine. Native stream routing, playback/recording through CPAL, monitoring, device selection and buffer/sample-rate controls remain to be implemented and tested.

The target is to work with standard Windows audio devices without requiring users to install separate audio software. ASIO remains optional compatibility for interfaces that need their manufacturer's ASIO driver; HOOD PRO will not bundle proprietary manufacturer drivers.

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

## Platform notes
- Microphone capture requires user permission.
- MIDI input depends on Web MIDI support in the host browser/WebView. Android WebView MIDI support is not guaranteed; a native MIDI bridge is a planned enhancement.
- Session layout is stored in browser-local storage. Imported audio buffers are not yet persisted, so source files may need re-importing after reload.
- Advanced plugin hosting (VST/AU), full MIDI sequencing/export and cloud project sync are future milestones.

## Live web version
https://hood-pro-moxbaj.v2.appdeploy.ai/
