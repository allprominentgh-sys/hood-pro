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
  const [toneRunning, setToneRunning] = useState(false);
  const [toneBusy, setToneBusy] = useState(false);
  const [selectedOutput, setSelectedOutput] = useState('');

  const refresh = useCallback(async () => {
    const isDesktop = typeof window !== 'undefined' &&
      Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
    setDesktop(isDesktop);

    if (!isDesktop) {
      setStatus('Native device detection and output testing are available in the Windows desktop app.');
      return;
    }

    setLoading(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<AudioSnapshot>('get_native_audio_devices');
      setSnapshot(result);
      const outputs = result.devices.filter(device => device.output_channels > 0);
      setSelectedOutput(current => current && outputs.some(device => device.name === current)
        ? current
        : outputs.find(device => device.is_default_output)?.name ?? '');
      setStatus(result.devices.length
        ? `${result.devices.length} audio device(s) detected`
        : 'No audio devices were returned by Windows.');
    } catch {
      setStatus('Could not query Windows audio devices. Check Windows sound settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  const testOutput = async () => {
    if (!desktop || toneBusy) return;
    setToneBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (toneRunning) {
        const message = await invoke<string>('stop_native_audio_test');
        setToneRunning(false);
        setStatus(message);
      } else {
        const message = await invoke<string>('start_native_audio_test', {
          frequency: 440,
          deviceName: selectedOutput || null,
        });
        setToneRunning(true);
        setStatus(message);
      }
    } catch (error) {
      setStatus(String(error));
      setToneRunning(false);
    } finally {
      setToneBusy(false);
    }
  };

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => () => {
    if (toneRunning) {
      void import('@tauri-apps/api/core').then(({ invoke }) => invoke('stop_native_audio_test')).catch(() => undefined);
    }
  }, [toneRunning]);

  const outputs = snapshot?.devices.filter(device => device.output_channels > 0) ?? [];

  return (
    <section style={{ margin: '12px auto', maxWidth: 1180, padding: '14px 18px', border: '1px solid #ffffff1c', borderRadius: 12, background: '#171824', color: '#e9e7f5', fontFamily: 'Arial, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: 13 }}>HOOD PRO · Native Audio Devices</strong>
          <div style={{ marginTop: 5, color: '#9b9bad', fontSize: 11 }}>{status}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => void testOutput()} disabled={!desktop || toneBusy} style={{ border: '1px solid #7668e8', borderRadius: 7, padding: '8px 12px', background: toneRunning ? '#522b3b' : '#7668e8', color: '#fff', cursor: desktop ? 'pointer' : 'not-allowed', fontSize: 11 }}>
            {toneBusy ? 'Please wait…' : toneRunning ? 'Stop output test' : 'Test selected output'}
          </button>
          <button type="button" onClick={() => void refresh()} disabled={loading || !desktop || toneRunning} style={{ border: '1px solid #ffffff24', borderRadius: 7, padding: '8px 12px', background: '#30303c', color: '#fff', cursor: desktop ? 'pointer' : 'not-allowed', fontSize: 11 }}>
            {loading ? 'Scanning…' : 'Refresh devices'}
          </button>
        </div>
      </div>
      {snapshot && (
        <>
          <div style={{ marginTop: 10, color: '#a99aff', fontSize: 10 }}>Windows audio host: {snapshot.host}</div>
          <label style={{ display: 'block', marginTop: 12, color: '#b9b5d2', fontSize: 10 }}>
            Audio output device
            <select value={selectedOutput} disabled={toneRunning || outputs.length === 0} onChange={event => setSelectedOutput(event.target.value)} style={{ display: 'block', width: '100%', maxWidth: 520, marginTop: 5, padding: '9px 10px', borderRadius: 7, border: '1px solid #ffffff24', background: '#20212e', color: '#f3f0ff', fontSize: 11 }}>
              <option value="">Use Windows default output</option>
              {outputs.map((device, index) => <option key={`${device.name}-${index}`} value={device.name}>{device.name}{device.is_default_output ? ' · Default' : ''}</option>)}
            </select>
          </label>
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
        Output test plays a quiet 440 Hz tone through the selected Windows endpoint. Device selection is now native; multitrack playback, recording and ASIO routing remain separate engine work.
      </div>
    </section>
  );
}
