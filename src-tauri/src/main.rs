#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, Stream};
use serde::Serialize;
use tauri::Manager;
use std::io::Cursor;
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;

#[derive(Serialize)]
struct NativeAudioDevice {
    name: String,
    input_channels: u16,
    output_channels: u16,
    is_default_input: bool,
    is_default_output: bool,
}

#[derive(Serialize)]
struct NativeAudioDevices {
    host: String,
    devices: Vec<NativeAudioDevice>,
}

static TEST_TONE_STOP: OnceLock<Mutex<Option<mpsc::Sender<()>>>> = OnceLock::new();
#[derive(Clone, Copy)]
enum SoundFontEvent {
    NoteOn { note: u8, velocity: u8 },
    NoteOff { note: u8 },
    ProgramChange { bank_number: u16, patch_number: u8 },
}

static SOUND_FONT_EVENTS: OnceLock<Mutex<Option<mpsc::Sender<SoundFontEvent>>>> = OnceLock::new();

fn soundfont_event_slot() -> &'static Mutex<Option<mpsc::Sender<SoundFontEvent>>> {
    SOUND_FONT_EVENTS.get_or_init(|| Mutex::new(None))
}

fn stop_slot() -> &'static Mutex<Option<mpsc::Sender<()>>> {
    TEST_TONE_STOP.get_or_init(|| Mutex::new(None))
}

#[derive(Serialize)]
struct SoundFontCheck {
    preset_count: usize,
    instrument_count: usize,
    sample_count: usize,
    bank_name: String,
    author: String,
    presets: Vec<SoundFontPreset>,
}

#[derive(Serialize)]
struct SoundFontPreset {
    name: String,
    bank_number: u16,
    patch_number: u8,
}

#[tauri::command]
fn inspect_soundfont(bytes: Vec<u8>) -> Result<SoundFontCheck, String> {
    if bytes.len() < 12 {
        return Err("This file is too small to be a valid SoundFont 2 file.".to_string());
    }
    if bytes.len() > 256 * 1024 * 1024 {
        return Err("SoundFont files larger than 256 MB are not supported by this importer.".to_string());
    }
    let mut cursor = Cursor::new(bytes);
    let sound_font = rustysynth::SoundFont::new(&mut cursor)
        .map_err(|error| format!("Could not read this SoundFont: {error}"))?;
    let info = sound_font.get_info();
    Ok(SoundFontCheck {
        preset_count: sound_font.get_presets().len(),
        instrument_count: sound_font.get_instruments().len(),
        sample_count: sound_font.get_sample_headers().len(),
        bank_name: info.get_bank_name().to_string(),
        author: info.get_author().to_string(),
        presets: sound_font.get_presets().iter().map(|preset| SoundFontPreset {
            name: preset.get_name().to_string(),
            bank_number: preset.get_bank_number().clamp(0, 16383) as u16,
            patch_number: preset.get_patch_number().clamp(0, 127) as u8,
        }).collect(),
    })
}


fn build_soundfont_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut synthesizer: rustysynth::Synthesizer,
    event_rx: mpsc::Receiver<SoundFontEvent>,
) -> Result<Stream, String>
where
    T: Sample + FromSample<f32> + cpal::SizedSample,
{
    let channels = config.channels as usize;
    let frames_per_buffer = 512usize;
    let mut left = vec![0.0_f32; frames_per_buffer];
    let mut right = vec![0.0_f32; frames_per_buffer];
    let error_callback = |error| eprintln!("HOOD PRO SoundFont stream error: {error}");

    device.build_output_stream(
        config,
        move |output: &mut [T], _| {
            let frame_count = output.len() / channels;
            let mut rendered = 0usize;
            while rendered < frame_count {
                while let Ok(event) = event_rx.try_recv() {
                    match event {
                        SoundFontEvent::NoteOn { note, velocity } => synthesizer.note_on(0, note as i32, velocity as i32),
                        SoundFontEvent::NoteOff { note } => synthesizer.note_off(0, note as i32),
                        SoundFontEvent::ProgramChange { bank_number, patch_number } => {
                            let bank_msb = ((bank_number >> 7) & 0x7f) as i32;
                            let bank_lsb = (bank_number & 0x7f) as i32;
                            synthesizer.process_midi_message(0, 0xB0, 0, bank_msb);
                            synthesizer.process_midi_message(0, 0xB0, 32, bank_lsb);
                            synthesizer.process_midi_message(0, 0xC0, patch_number as i32, 0);
                        }
                    }
                }
                let count = (frame_count - rendered).min(frames_per_buffer);
                synthesizer.render(&mut left[..count], &mut right[..count]);
                for frame in 0..count {
                    let mono = (left[frame] + right[frame]) * 0.5;
                    let value = T::from_sample(mono);
                    let start = (rendered + frame) * channels;
                    for channel in 0..channels {
                        output[start + channel] = value;
                    }
                }
                rendered += count;
            }
            for sample in output.iter_mut().skip(frame_count * channels) {
                *sample = T::from_sample(0.0);
            }
        },
        error_callback,
        None,
    ).map_err(|error| format!("Could not create SoundFont output stream: {error}"))
}

fn create_soundfont_note_stream(
    bytes: Vec<u8>,
    note: u8,
    velocity: u8,
    requested_device: Option<String>,
) -> Result<(Stream, String, mpsc::Sender<SoundFontEvent>), String> {
    let mut cursor = Cursor::new(bytes);
    let sound_font = std::sync::Arc::new(
        rustysynth::SoundFont::new(&mut cursor)
            .map_err(|error| format!("Could not load SoundFont: {error}"))?
    );
    let host = cpal::default_host();
    let device = if let Some(requested_name) = requested_device {
        host.devices().map_err(|error| format!("Could not enumerate audio outputs: {error}"))?
            .find(|device| device.name().map(|name| name == requested_name).unwrap_or(false))
            .ok_or_else(|| format!("The selected audio device '{requested_name}' is no longer available."))?
    } else {
        host.default_output_device().ok_or_else(|| "No default audio output device is available.".to_string())?
    };
    let device_name = device.name().unwrap_or_else(|_| "Selected output".to_string());
    let supported = device.default_output_config()
        .map_err(|error| format!("Could not read output format: {error}"))?;
    let sample_format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let mut settings = rustysynth::SynthesizerSettings::new(config.sample_rate.0 as i32);
    settings.enable_reverb_and_chorus = true;
    settings.maximum_polyphony = 128;
    let mut synthesizer = rustysynth::Synthesizer::new(&sound_font, &settings)
        .map_err(|error| format!("Could not initialize instrument synthesizer: {error}"))?;
    synthesizer.note_on(0, note as i32, velocity.clamp(1, 127) as i32);
    let (event_tx, event_rx) = mpsc::channel::<SoundFontEvent>();

    let stream = match sample_format {
        SampleFormat::F32 => build_soundfont_stream::<f32>(&device, &config, synthesizer, event_rx)?,
        SampleFormat::I16 => build_soundfont_stream::<i16>(&device, &config, synthesizer, event_rx)?,
        SampleFormat::U16 => build_soundfont_stream::<u16>(&device, &config, synthesizer, event_rx)?,
        other => return Err(format!("Unsupported output sample format: {other:?}")),
    };
    stream.play().map_err(|error| format!("Could not start instrument output: {error}"))?;
    Ok((stream, format!("Playing MIDI note {note} from SoundFont through {device_name}."), event_tx))
}

#[tauri::command]
fn start_soundfont_note(
    bytes: Vec<u8>,
    note: u8,
    velocity: u8,
    device_name: Option<String>,
) -> Result<String, String> {
    let mut slot = stop_slot().lock().map_err(|_| "Native audio state is unavailable".to_string())?;
    if slot.is_some() {
        return Err("Stop the current native audio test before playing an instrument.".to_string());
    }
    if bytes.len() < 12 || bytes.len() > 256 * 1024 * 1024 {
        return Err("SoundFont file size is invalid or exceeds 256 MB.".to_string());
    }
    if note > 127 || velocity > 127 {
        return Err("MIDI note and velocity must be between 0 and 127.".to_string());
    }
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(String, mpsc::Sender<SoundFontEvent>), String>>(1);
    thread::Builder::new()
        .name("hood-pro-soundfont".to_string())
        .spawn(move || {
            match create_soundfont_note_stream(bytes, note, velocity, device_name) {
                Ok((stream, message, event_tx)) => {
                    let _ = ready_tx.send(Ok((message, event_tx)));
                    let _ = stop_rx.recv();
                    drop(stream);
                }
                Err(error) => { let _ = ready_tx.send(Err(error)); }
            }
        })
        .map_err(|error| format!("Could not start instrument worker: {error}"))?;
    match ready_rx.recv().map_err(|error| format!("Instrument worker stopped unexpectedly: {error}"))? {
        Ok((message, event_tx)) => {
            *slot = Some(stop_tx);
            *soundfont_event_slot().lock().map_err(|_| "SoundFont event state is unavailable".to_string())? = Some(event_tx);
            Ok(message)
        }
        Err(error) => Err(error),
    }
}


#[tauri::command]
fn stop_soundfont_note(note: u8) -> Result<String, String> {
    if note > 127 {
        return Err("MIDI note must be between 0 and 127.".to_string());
    }
    let slot = soundfont_event_slot().lock().map_err(|_| "SoundFont note state is unavailable".to_string())?;
    if let Some(sender) = slot.as_ref() {
        sender.send(SoundFontEvent::NoteOff { note }).map_err(|_| "The SoundFont audio stream is no longer active.".to_string())?;
        Ok(format!("MIDI note {note} released."))
    } else {
        Err("No SoundFont instrument note is currently playing.".to_string())
    }
}


#[tauri::command]
fn select_soundfont_preset(bank_number: u16, patch_number: u8) -> Result<String, String> {
    if bank_number > 16383 || patch_number > 127 {
        return Err("SoundFont bank or preset number is outside the supported MIDI range.".to_string());
    }
    let slot = soundfont_event_slot().lock().map_err(|_| "SoundFont event state is unavailable".to_string())?;
    if let Some(sender) = slot.as_ref() {
        sender.send(SoundFontEvent::ProgramChange { bank_number, patch_number })
            .map_err(|_| "The SoundFont audio stream is no longer active.".to_string())?;
        Ok(format!("Selected SoundFont bank {bank_number}, preset {patch_number}."))
    } else {
        Err("Start the SoundFont instrument before changing its preset.".to_string())
    }
}

#[tauri::command]
fn play_soundfont_note(note: u8, velocity: u8) -> Result<String, String> {
    if note > 127 || velocity == 0 || velocity > 127 {
        return Err("MIDI note and velocity must be between 1 and 127.".to_string());
    }
    let slot = soundfont_event_slot().lock().map_err(|_| "SoundFont event state is unavailable".to_string())?;
    if let Some(sender) = slot.as_ref() {
        sender.send(SoundFontEvent::NoteOn { note, velocity })
            .map_err(|_| "The SoundFont audio stream is no longer active.".to_string())?;
        Ok(format!("MIDI note {note} started."))
    } else {
        Err("Load a SoundFont and start the instrument before playing notes.".to_string())
    }
}

#[tauri::command]
fn get_native_audio_devices() -> Result<NativeAudioDevices, String> {
    let host = cpal::default_host();
    let host_name = host.id().name().to_string();
    let default_input_name = host.default_input_device().and_then(|d| d.name().ok());
    let default_output_name = host.default_output_device().and_then(|d| d.name().ok());

    let devices = host.devices().map_err(|e| e.to_string())?
        .map(|device| {
            let name = device.name().unwrap_or_else(|_| "Unnamed audio device".to_string());
            let input_channels = device.supported_input_configs()
                .map(|configs| configs.map(|config| config.channels()).max().unwrap_or(0))
                .unwrap_or(0);
            let output_channels = device.supported_output_configs()
                .map(|configs| configs.map(|config| config.channels()).max().unwrap_or(0))
                .unwrap_or(0);

            NativeAudioDevice {
                is_default_input: default_input_name.as_deref() == Some(name.as_str()),
                is_default_output: default_output_name.as_deref() == Some(name.as_str()),
                name,
                input_channels,
                output_channels,
            }
        })
        .collect();

    Ok(NativeAudioDevices { host: host_name, devices })
}

fn build_test_tone<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    frequency: f32,
) -> Result<Stream, String>
where
    T: Sample + FromSample<f32> + cpal::SizedSample,
{
    let sample_rate = config.sample_rate.0 as f32;
    let channels = config.channels as usize;
    let mut phase = 0.0_f32;
    let phase_step = frequency.clamp(20.0, 20_000.0) / sample_rate;
    let error_callback = |error| eprintln!("HOOD PRO native audio stream error: {error}");

    device.build_output_stream(
        config,
        move |output: &mut [T], _| {
            for frame in output.chunks_mut(channels) {
                let sample = (phase * std::f32::consts::TAU).sin() * 0.08;
                phase = (phase + phase_step) % 1.0;
                let value = T::from_sample(sample);
                for channel in frame {
                    *channel = value;
                }
            }
        },
        error_callback,
        None,
    ).map_err(|error| format!("Could not create native output stream: {error}"))
}

fn create_and_play_test_stream(frequency: f32, requested_device: Option<String>) -> Result<(Stream, String), String> {
    let host = cpal::default_host();
    let device = if let Some(requested_name) = requested_device {
        host.devices().map_err(|error| format!("Could not enumerate audio outputs: {error}"))?
            .find(|device| device.name().map(|name| name == requested_name).unwrap_or(false))
            .ok_or_else(|| format!("The selected audio device '{requested_name}' is no longer available. Refresh the device list."))?
    } else {
        host.default_output_device().ok_or_else(|| "Windows has no default output device. Connect speakers or headphones and select a default output in Windows Sound settings.".to_string())?
    };
    let device_name = device.name().unwrap_or_else(|_| "Selected output".to_string());
    let supported = device.default_output_config().map_err(|error| format!("Could not read the selected output format: {error}"))?;
    let sample_format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();

    let stream = match sample_format {
        SampleFormat::F32 => build_test_tone::<f32>(&device, &config, frequency)?,
        SampleFormat::I16 => build_test_tone::<i16>(&device, &config, frequency)?,
        SampleFormat::U16 => build_test_tone::<u16>(&device, &config, frequency)?,
        other => return Err(format!("The selected output uses an unsupported sample format: {other:?}")),
    };
    stream.play().map_err(|error| format!("Could not start native audio output: {error}"))?;
    let message = format!("Testing {device_name} · {:.0} Hz tone · {} Hz sample rate · {} channel(s)", frequency, config.sample_rate.0, config.channels);
    Ok((stream, message))
}

#[tauri::command]
fn start_native_audio_test(frequency: Option<f32>, device_name: Option<String>) -> Result<String, String> {
    let mut slot = stop_slot().lock().map_err(|_| "Native audio state is unavailable".to_string())?;
    if slot.is_some() {
        return Err("The native audio test is already running.".to_string());
    }

    let hz = frequency.unwrap_or(440.0).clamp(20.0, 20_000.0);
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<String, String>>(1);

    thread::Builder::new()
        .name("hood-pro-audio-test".to_string())
        .spawn(move || {
            match create_and_play_test_stream(hz, device_name) {
                Ok((stream, message)) => {
                    let _ = ready_tx.send(Ok(message));
                    let _ = stop_rx.recv();
                    drop(stream);
                }
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                }
            }
        })
        .map_err(|error| format!("Could not start audio worker: {error}"))?;

    match ready_rx.recv().map_err(|error| format!("Audio worker stopped unexpectedly: {error}"))? {
        Ok(message) => {
            *slot = Some(stop_tx);
            Ok(message)
        }
        Err(error) => Err(error),
    }
}

#[tauri::command]
fn stop_native_audio_test() -> Result<String, String> {
    let mut slot = stop_slot().lock().map_err(|_| "Native audio state is unavailable".to_string())?;
    if let Some(sender) = slot.take() {
        *soundfont_event_slot().lock().map_err(|_| "SoundFont note state is unavailable".to_string())? = None;
        let _ = sender.send(());
        Ok("Native audio test stopped.".to_string())
    } else {
        Ok("Native audio test was not running.".to_string())
    }
}


use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static RECORDING_STOP: OnceLock<Mutex<Option<mpsc::Sender<()>>>> = OnceLock::new();
static RECORDING_FINALIZED: OnceLock<Mutex<Option<mpsc::Receiver<Result<(), String>>>>> = OnceLock::new();
static RECORDING_PAUSED: OnceLock<Arc<AtomicBool>> = OnceLock::new();
static RECORDING_FRAMES: AtomicU64 = AtomicU64::new(0);
static RECORDING_RATE: AtomicU32 = AtomicU32::new(0);
static RECORDING_CHANNELS: AtomicU32 = AtomicU32::new(0);
static RECORDING_PEAK: AtomicU32 = AtomicU32::new(0);
static RECORDING_RMS: AtomicU32 = AtomicU32::new(0);
static RECORDING_DROPPED_CHUNKS: AtomicU64 = AtomicU64::new(0);
static RECORDING_LAST_PATH: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn recording_slot() -> &'static Mutex<Option<mpsc::Sender<()>>> {
    RECORDING_STOP.get_or_init(|| Mutex::new(None))
}

fn paused_flag() -> Arc<AtomicBool> {
    RECORDING_PAUSED.get_or_init(|| Arc::new(AtomicBool::new(false))).clone()
}

fn build_input_recorder<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    sample_tx: mpsc::SyncSender<Vec<i16>>,
    paused: Arc<AtomicBool>,
    channels: u16,
) -> Result<Stream, String>
where
    T: Sample + cpal::SizedSample,
    f32: FromSample<T>,
{
    let error_callback = |error| eprintln!("HOOD PRO recording input error: {error}");
    device.build_input_stream(
        config,
        move |input: &[T], _| {
            if paused.load(Ordering::Relaxed) || input.is_empty() { return; }
            let mut peak = 0.0_f32;
            let mut sum = 0.0_f64;
            let samples: Vec<i16> = input.iter().map(|sample| {
                let value = f32::from_sample(*sample).clamp(-1.0, 1.0);
                peak = peak.max(value.abs());
                sum += (value as f64) * (value as f64);
                (value * i16::MAX as f32) as i16
            }).collect();
            let count = input.len().max(1) as f64;
            RECORDING_PEAK.store(peak.to_bits(), Ordering::Relaxed);
            RECORDING_RMS.store(((sum / count).sqrt() as f32).to_bits(), Ordering::Relaxed);
            if sample_tx.try_send(samples).is_ok() {
                RECORDING_FRAMES.fetch_add((input.len() / channels.max(1) as usize) as u64, Ordering::Relaxed);
            } else {
                RECORDING_DROPPED_CHUNKS.fetch_add(1, Ordering::Relaxed);
            }
        },
        error_callback,
        None,
    ).map_err(|error| format!("Could not create recording input stream: {error}"))
}

#[tauri::command]
fn start_native_recording(
    app: tauri::AppHandle,
    device_name: Option<String>,
) -> Result<String, String> {
    let mut slot = recording_slot().lock().map_err(|_| "Recording state is unavailable".to_string())?;
    if slot.is_some() { return Err("A recording is already active.".to_string()); }

    let mut folder = app.path().app_data_dir().map_err(|e| format!("Could not locate app data folder: {e}"))?;
    folder.push("Recordings");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Could not create Recordings folder: {e}"))?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let mut path = folder;
    path.push(format!("HOOD-PRO-{stamp}.wav"));
    let path_string = path.to_string_lossy().to_string();
    let saved_path = path_string.clone();

    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (finalize_tx, finalize_rx) = mpsc::channel::<Result<(), String>>();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<String, String>>(1);
    let paused = paused_flag();
    paused.store(false, Ordering::Relaxed);

    thread::Builder::new().name("hood-pro-audio-capture".into()).spawn(move || {
        let host = cpal::default_host();
        let device = if let Some(requested) = device_name.filter(|name| !name.is_empty()) {
            match host.input_devices() {
                Ok(devices) => match devices.into_iter().find(|d| d.name().map(|n| n == requested).unwrap_or(false)) {
                    Some(device) => device,
                    None => { let _ = ready_tx.send(Err(format!("Input device '{requested}' is unavailable."))); return; }
                },
                Err(error) => { let _ = ready_tx.send(Err(format!("Could not enumerate inputs: {error}"))); return; }
            }
        } else {
            match host.default_input_device() {
                Some(device) => device,
                None => { let _ = ready_tx.send(Err("No default audio input is available.".to_string())); return; }
            }
        };
        let name = device.name().unwrap_or_else(|_| "Audio input".to_string());
        let supported = match device.default_input_config() {
            Ok(config) => config,
            Err(error) => { let _ = ready_tx.send(Err(format!("Could not read input format: {error}"))); return; }
        };
        let format = supported.sample_format();
        let config: cpal::StreamConfig = supported.into();
        let channels = config.channels;
        let sample_rate = config.sample_rate.0;
        let (sample_tx, sample_rx) = mpsc::sync_channel::<Vec<i16>>(64);
        let stream_result = match format {
            SampleFormat::F32 => build_input_recorder::<f32>(&device, &config, sample_tx, paused.clone(), channels),
            SampleFormat::I16 => build_input_recorder::<i16>(&device, &config, sample_tx, paused.clone(), channels),
            SampleFormat::U16 => build_input_recorder::<u16>(&device, &config, sample_tx, paused.clone(), channels),
            other => Err(format!("Unsupported recording input format: {other:?}")),
        };
        let stream = match stream_result {
            Ok(stream) => stream,
            Err(error) => { let _ = ready_tx.send(Err(error)); return; }
        };
        let spec = hound::WavSpec { channels, sample_rate, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut writer = match hound::WavWriter::create(&path, spec) {
            Ok(writer) => writer,
            Err(error) => { let _ = ready_tx.send(Err(format!("Could not create WAV recording: {error}"))); return; }
        };
        if let Err(error) = stream.play() {
            let _ = ready_tx.send(Err(format!("Could not start recording input: {error}")));
            return;
        }
        RECORDING_FRAMES.store(0, Ordering::Relaxed);
        RECORDING_RATE.store(sample_rate, Ordering::Relaxed);
        RECORDING_CHANNELS.store(channels as u32, Ordering::Relaxed);
        RECORDING_PEAK.store(0, Ordering::Relaxed);
        RECORDING_RMS.store(0, Ordering::Relaxed);
        RECORDING_DROPPED_CHUNKS.store(0, Ordering::Relaxed);
        let _ = ready_tx.send(Ok(format!("Recording from {name} · {sample_rate} Hz · {channels} channel(s). File: {path_string}")));
        let mut write_failure: Option<String> = None;
        loop {
            let stop_requested = matches!(stop_rx.try_recv(), Ok(()) | Err(mpsc::TryRecvError::Disconnected));
            let next_chunk = if stop_requested {
                sample_rx.try_recv().ok()
            } else {
                match sample_rx.recv_timeout(Duration::from_millis(50)) {
                    Ok(samples) => Some(samples),
                    Err(mpsc::RecvTimeoutError::Timeout) => None,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            };
            if let Some(samples) = next_chunk {
                for sample in samples {
                    if let Err(error) = writer.write_sample(sample) {
                        write_failure = Some(format!("WAV write failed: {error}"));
                        break;
                    }
                }
                if write_failure.is_some() { break; }
            } else if stop_requested {
                break;
            }
        }
        drop(stream);
        let finalize_result = writer.finalize().map_err(|error| format!("Could not finalize WAV file: {error}"));
        let result = match (write_failure, finalize_result) {
            (Some(write_error), Ok(())) => Err(write_error),
            (Some(write_error), Err(finalize_error)) => Err(format!("{write_error}; {finalize_error}")),
            (None, result) => result,
        };
        let _ = finalize_tx.send(result);
    }).map_err(|e| format!("Could not start audio capture worker: {e}"))?;

    match ready_rx.recv().map_err(|e| format!("Audio capture did not initialize: {e}"))? {
        Ok(message) => {
            *slot = Some(stop_tx);
            *RECORDING_FINALIZED.get_or_init(|| Mutex::new(None)).lock().map_err(|_| "Recording finalization state is unavailable".to_string())? = Some(finalize_rx);
            *RECORDING_LAST_PATH.get_or_init(|| Mutex::new(None)).lock().map_err(|_| "Recording path state is unavailable".to_string())? = Some(saved_path);
            Ok(message)
        }
        Err(error) => Err(error),
    }
}

#[derive(Serialize)]
struct NativeRecordingStatus {
    active: bool,
    paused: bool,
    duration_seconds: f64,
    peak: f32,
    rms: f32,
    sample_rate: u32,
    channels: u32,
    dropped_chunks: u64,
}

#[tauri::command]
fn get_native_recording_status() -> NativeRecordingStatus {
    let active = recording_slot().lock().map(|slot| slot.is_some()).unwrap_or(false);
    let rate = RECORDING_RATE.load(Ordering::Relaxed);
    let frames = RECORDING_FRAMES.load(Ordering::Relaxed);
    NativeRecordingStatus {
        active,
        paused: paused_flag().load(Ordering::Relaxed),
        duration_seconds: if rate > 0 { frames as f64 / rate as f64 } else { 0.0 },
        peak: f32::from_bits(RECORDING_PEAK.load(Ordering::Relaxed)),
        rms: f32::from_bits(RECORDING_RMS.load(Ordering::Relaxed)),
        sample_rate: rate,
        channels: RECORDING_CHANNELS.load(Ordering::Relaxed),
        dropped_chunks: RECORDING_DROPPED_CHUNKS.load(Ordering::Relaxed),
    }
}

#[tauri::command]
fn pause_native_recording(paused: bool) -> Result<String, String> {
    let slot = recording_slot().lock().map_err(|_| "Recording state is unavailable".to_string())?;
    if slot.is_none() { return Err("No recording is active.".to_string()); }
    paused_flag().store(paused, Ordering::Relaxed);
    Ok(if paused { "Recording paused.".to_string() } else { "Recording resumed.".to_string() })
}

#[tauri::command]
fn stop_native_recording() -> Result<String, String> {
    let sender = recording_slot().lock().map_err(|_| "Recording state is unavailable".to_string())?.take();
    let Some(sender) = sender else { return Err("No recording is active.".to_string()); };
    paused_flag().store(false, Ordering::Relaxed);
    sender.send(()).map_err(|_| "The recording worker stopped unexpectedly.".to_string())?;
    let receiver = RECORDING_FINALIZED.get_or_init(|| Mutex::new(None)).lock()
        .map_err(|_| "Recording finalization state is unavailable".to_string())?.take();
    match receiver.ok_or_else(|| "Recording finalization acknowledgement is unavailable.".to_string())?.recv_timeout(Duration::from_secs(8)) {
        Ok(Ok(())) => {
            let path = RECORDING_LAST_PATH.get_or_init(|| Mutex::new(None)).lock()
                .map_err(|_| "Recording path state is unavailable".to_string())?.take()
                .unwrap_or_else(|| "HOOD PRO Recordings folder".to_string());
            Ok(format!("Recording stopped and WAV file finalized: {path}"))
        },
        Ok(Err(error)) => {
            let path = RECORDING_LAST_PATH.get_or_init(|| Mutex::new(None)).lock()
                .ok().and_then(|mut value| value.take());
            Err(match path {
                Some(path) => format!("{error}. The incomplete recording may remain at: {path}"),
                None => error,
            })
        },
        Err(mpsc::RecvTimeoutError::Timeout) => Err("Recording stop was requested, but WAV finalization is still taking longer than expected. Check the Recordings folder before retrying.".to_string()),
        Err(mpsc::RecvTimeoutError::Disconnected) => Err("The recording worker ended before confirming WAV finalization.".to_string()),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            inspect_soundfont,
            start_soundfont_note,
            stop_soundfont_note,
            play_soundfont_note,
            select_soundfont_preset,
            get_native_audio_devices,
            start_native_audio_test,
            stop_native_audio_test,
            start_native_recording,
            pause_native_recording,
            stop_native_recording,
            get_native_recording_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running HOOD PRO");
}
