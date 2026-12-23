'use client';

import { useCallback, useEffect, useState } from 'react';

type AudioDevice = {
  name: string;
  input_channels: number;
  output_channels: number;
  is_default_input: boolean;
  is_default_output: boolean;
};

type AudioSnapshot = {
  host: string;
  devices: AudioDevice[];
};

export default function NativeAudioDevices() {
  const [desktop, setDesktop] = useState(false);
  const [snapshot, setSnapshot] = useState<AudioSnapshot | null>(null);
  const [status, setStatus] = useState('Checking audio engine…');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    const isDesktop = typeof window !== 'undefined' &&
      Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
    setDesktop(isDesktop);

    if (!isDesktop) {
      setStatus('Native device detection is available in the Windows desktop app.');
      return;
    }

    setLoading(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<AudioSnapshot>('get_native_audio_devices');
      setSnapshot(result);
      setStatus(result.devices.length
        ? `${result.devices.length} audio device(s) detected`
        : 'No audio devices were returned by Windows.');
    } catch {
      setStatus('Could not query Windows audio devices. Check Windows sound settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <section style={{ margin: '12px auto', maxWidth: 1180, padding: '14px 18px', border: '1px solid #ffffff1c', borderRadius: 12, background: '#171824', color: '#e9e7f5', fontFamily: 'Arial, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: 13 }}>HOOD PRO · Native Audio Devices</strong>
          <div style={{ marginTop: 5, color: '#9b9bad', fontSize: 11 }}>{status}</div>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || !desktop} style={{ border: '1px solid #7668e8', borderRadius: 7, padding: '8px 12px', background: desktop ? '#7668e8' : '#30303c', color: '#fff', cursor: desktop ? 'pointer' : 'not-allowed', fontSize: 11 }}>
          {loading ? 'Scanning…' : 'Refresh devices'}
        </button>
      </div>
      {snapshot && (
        <>
          <div style={{ marginTop: 10, color: '#a99aff', fontSize: 10 }}>Windows audio host: {snapshot.host}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 8, marginTop: 10 }}>
            {snapshot.devices.map((device, index) => (
              <div key={`${device.name}-${index}`} style={{ padding: 10, borderRadius: 8, background: '#20212e', border: '1px solid #ffffff12' }}>
                <div style={{ fontSize: 11, fontWeight: 600 }}>{device.name}</div>
                <div style={{ marginTop: 6, color: '#9293a8', fontSize: 10 }}>
                  Inputs: {device.input_channels} ch · Outputs: {device.output_channels} ch
                </div>
                {(device.is_default_input || device.is_default_output) && (
                  <div style={{ marginTop: 5, color: '#9d91ff', fontSize: 9 }}>
                    {device.is_default_input ? 'Default input ' : ''}{device.is_default_output ? 'Default output' : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <div style={{ marginTop: 9, color: '#77788c', fontSize: 9 }}>
        Device discovery only: this first native layer lists Windows audio endpoints. Native low-latency streaming, routing and ASIO compatibility are separate development steps.
      </div>
    </section>
  );
}
