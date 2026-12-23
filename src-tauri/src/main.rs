#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use cpal::traits::{DeviceTrait, HostTrait};
use serde::Serialize;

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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![get_native_audio_devices])
        .run(tauri::generate_context!())
        .expect("error while running HOOD PRO");
}
