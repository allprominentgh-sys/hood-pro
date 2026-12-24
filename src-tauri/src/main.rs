#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, Stream};
use serde::Serialize;
use std::sync::{Mutex, OnceLock};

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

static TEST_TONE_STREAM: OnceLock<Mutex<Option<Stream>>> = OnceLock::new();

fn stream_slot() -> &'static Mutex<Option<Stream>> {
    TEST_TONE_STREAM.get_or_init(|| Mutex::new(None))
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

#[tauri::command]
fn start_native_audio_test(frequency: Option<f32>) -> Result<String, String> {
    let mut slot = stream_slot().lock().map_err(|_| "Native audio state is unavailable".to_string())?;
    if slot.is_some() {
        return Err("The native audio test is already running.".to_string());
    }

    let host = cpal::default_host();
    let device = host.default_output_device().ok_or_else(|| "Windows has no default output device. Connect speakers or headphones and select a default output in Windows Sound settings.".to_string())?;
    let supported = device.default_output_config().map_err(|error| format!("Could not read the default output format: {error}"))?;
    let sample_format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let hz = frequency.unwrap_or(440.0);

    let stream = match sample_format {
        SampleFormat::F32 => build_test_tone::<f32>(&device, &config, hz)?,
        SampleFormat::I16 => build_test_tone::<i16>(&device, &config, hz)?,
        SampleFormat::U16 => build_test_tone::<u16>(&device, &config, hz)?,
        other => return Err(format!("The default output uses an unsupported sample format: {other:?}")),
    };
    stream.play().map_err(|error| format!("Could not start native audio output: {error}"))?;
    *slot = Some(stream);
    Ok(format!("Native output test playing at {:.0} Hz · {} Hz sample rate · {} channel(s)", hz, config.sample_rate.0, config.channels))
}

#[tauri::command]
fn stop_native_audio_test() -> Result<String, String> {
    let mut slot = stream_slot().lock().map_err(|_| "Native audio state is unavailable".to_string())?;
    if slot.take().is_some() {
        Ok("Native audio test stopped.".to_string())
    } else {
        Ok("Native audio test was not running.".to_string())
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            get_native_audio_devices,
            start_native_audio_test,
            stop_native_audio_test
        ])
        .run(tauri::generate_context!())
        .expect("error while running HOOD PRO");
}
