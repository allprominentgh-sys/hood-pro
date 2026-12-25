'use client';

import { useCallback, useEffect, useState } from 'react';

type AudioDevice = {
  name: string;
  input_channels: number;
  output_channels: number;
  is_default_input: boolean;
  is_default_output: boolean;
};

type SoundFontPreset = { name: string; bank_number: number; patch_number: number };
type SoundFontInspection = { preset_count:number; instrument_count:number; sample_count:number; bank_name:string; author:string; presets:SoundFontPreset[] };

type RecordingStatus = { active: boolean; paused: boolean; duration_seconds: number; peak: number; rms: number; sample_rate: number; channels: number; dropped_chunks: number };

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
  const [selectedInput, setSelectedInput] = useState('');
  const [soundFontStatus, setSoundFontStatus] = useState('No SoundFont inspected yet.');
  const [soundFontBusy, setSoundFontBusy] = useState(false);
  const [soundFontBytes, setSoundFontBytes] = useState<number[] | null>(null);
  const [soundFontPresets, setSoundFontPresets] = useState<SoundFontPreset[]>([]);
  const [selectedPreset, setSelectedPreset] = useState('');
  const [instrumentBusy, setInstrumentBusy] = useState(false);
  const [testNote, setTestNote] = useState(60);
  const [testVelocity, setTestVelocity] = useState(100);
  const [activeNotes, setActiveNotes] = useState<number[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState<RecordingStatus | null>(null);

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
      const inputs = result.devices.filter(device => device.input_channels > 0);
      setSelectedInput(current => current && inputs.some(device => device.name === current)
        ? current
        : inputs.find(device => device.is_default_input)?.name ?? '');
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


  const startRecording = async () => {
    if (!desktop || recordingBusy || recording || toneRunning) return;
    setRecordingBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = await invoke<string>('start_native_recording', { deviceName: selectedInput || null });
      setRecording(true); setRecordingPaused(false); setStatus(message);
    } catch (error) { setStatus(String(error)); }
    finally { setRecordingBusy(false); }
  };
  const pauseRecording = async () => {
    if (!recording || recordingBusy) return;
    setRecordingBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const next = !recordingPaused;
      const message = await invoke<string>('pause_native_recording', { paused: next });
      setRecordingPaused(next); setStatus(message);
    } catch (error) { setStatus(String(error)); }
    finally { setRecordingBusy(false); }
  };
  const stopRecording = async () => {
    if (!recording || recordingBusy) return;
    setRecordingBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = await invoke<string>('stop_native_recording');
      setRecording(false); setRecordingPaused(false); setStatus(message);
    } catch (error) { setStatus(String(error)); }
    finally { setRecordingBusy(false); }
  };

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!desktop || !recording) return;
    let alive = true;
    const poll = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const result = await invoke<RecordingStatus>('get_native_recording_status');
        if (alive) setRecordingStatus(result);
      } catch { /* Keep the last known meter reading if a poll is briefly unavailable. */ }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 250);
    return () => { alive = false; window.clearInterval(timer); };
  }, [desktop, recording]);
  useEffect(() => () => {
    if (toneRunning) {
      void import('@tauri-apps/api/core').then(({ invoke }) => invoke('stop_native_audio_test')).catch(() => undefined);
    }
  }, [toneRunning]);

  const outputs = snapshot?.devices.filter(device => device.output_channels > 0) ?? [];
  const inputs = snapshot?.devices.filter(device => device.input_channels > 0) ?? [];

  const inspectSoundFont = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.sf2')) {
      setSoundFontStatus('Please select a .sf2 SoundFont file.');
      return;
    }
    if (file.size > 256 * 1024 * 1024) {
      setSoundFontStatus('This file is larger than the 256 MB import limit.');
      return;
    }
    if (!desktop) {
      setSoundFontStatus('SoundFont inspection is currently available in the Windows desktop build.');
      return;
    }
    setSoundFontBusy(true);
    setSoundFontStatus('Reading and validating SoundFont…');
    try {
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<SoundFontInspection>('inspect_soundfont', { bytes });
      setSoundFontBytes(bytes);
      setSoundFontPresets(result.presets);
      setSelectedPreset(result.presets.length ? `${result.presets[0].bank_number}:${result.presets[0].patch_number}` : '');
      setSoundFontStatus(`${file.name}: valid SoundFont · ${result.preset_count} presets · ${result.instrument_count} instruments · ${result.sample_count} samples · Bank: ${result.bank_name || 'Unnamed'} · Author: ${result.author || 'Not specified'}. Ready for a test note.`);
    } catch (error) {
      setSoundFontStatus(`SoundFont validation failed: ${String(error)}`);
    } finally {
      setSoundFontBusy(false);
    }
  };


  const toggleKeyboardNote = async (note: number) => {
    if (!desktop || !toneRunning || instrumentBusy) return;
    const isActive = activeNotes.includes(note);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = isActive
        ? await invoke<string>('stop_soundfont_note', { note })
        : await invoke<string>('play_soundfont_note', { note, velocity: testVelocity });
      setActiveNotes(current => isActive ? current.filter(value => value !== note) : [...current, note]);
      setStatus(message);
    } catch (error) {
      setStatus(String(error));
    }
  };

  const releaseInstrumentNote = async () => {
    if (!desktop || !toneRunning) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = await invoke<string>('stop_soundfont_note', { note: testNote });
      setActiveNotes(current => current.filter(value => value !== testNote));
      setStatus(message);
    } catch (error) {
      setStatus(String(error));
    }
  };

  const changeInstrumentPreset = async (value: string) => {
    setSelectedPreset(value);
    if (!toneRunning || !value) return;
    const [bank, patch] = value.split(':').map(Number);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = await invoke<string>('select_soundfont_preset', { bankNumber: bank, patchNumber: patch });
      setStatus(message);
    } catch (error) {
      setStatus(String(error));
    }
  };

  const playInstrumentNote = async () => {
    if (!desktop || !soundFontBytes || instrumentBusy || toneRunning) return;
    setInstrumentBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const message = await invoke<string>('start_soundfont_note', {
        bytes: soundFontBytes,
        note: testNote,
        velocity: testVelocity,
        deviceName: selectedOutput || null,
      });
      setToneRunning(true);
      setActiveNotes([testNote]);
      setStatus(message);
    } catch (error) {
      setStatus(String(error));
      setToneRunning(false);
    } finally {
      setInstrumentBusy(false);
    }
  };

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
            <select value={selectedOutput} disabled={toneRunning || recording || outputs.length === 0} onChange={event => setSelectedOutput(event.target.value)} style={{ display: 'block', width: '100%', maxWidth: 520, marginTop: 5, padding: '9px 10px', borderRadius: 7, border: '1px solid #ffffff24', background: '#20212e', color: '#f3f0ff', fontSize: 11 }}>
              <option value="">Use Windows default output</option>
              {outputs.map((device, index) => <option key={`${device.name}-${index}`} value={device.name}>{device.name}{device.is_default_output ? ' · Default' : ''}</option>)}
            </select>
          </label>
          <label style={{ display: 'block', marginTop: 12, color: '#b9b5d2', fontSize: 10 }}>
            Audio input device · recording source
            <select value={selectedInput} onChange={event => setSelectedInput(event.target.value)} disabled={inputs.length === 0 || recording} style={{ display: 'block', width: '100%', maxWidth: 520, marginTop: 5, padding: '9px 10px', borderRadius: 7, border: '1px solid #ffffff24', background: '#20212e', color: '#f3f0ff', fontSize: 11 }}>
              <option value="">Use system default input</option>
              {inputs.map((device, index) => <option key={`${device.name}-input-${index}`} value={device.name}>{device.name}{device.is_default_input ? ' · Default' : ''} · {device.input_channels} channel(s)</option>)}
            </select>
            <span style={{ display: 'block', marginTop: 4, color: '#77788c', fontSize: 9 }}>Select an input source, then press Record. Pause skips captured audio until resumed.</span>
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

      <div style={{ marginTop: 14, padding: 12, border: '1px solid #7668e866', borderRadius: 9, background: '#20212e' }}>
        <strong style={{ fontSize: 12 }}>Native recording · WAV</strong>
        <div style={{ marginTop: 5, color: '#a6a3b8', fontSize: 10 }}>Capture the selected microphone or mixer input into the HOOD PRO app data folder under Recordings. WAV uses 16-bit PCM at the device's default sample rate and channel count.</div>
        {recording && recordingStatus && (() => {
          const seconds = Math.max(0, Math.floor(recordingStatus.duration_seconds));
          const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
          const peak = Math.max(0, Math.min(1, recordingStatus.peak));
          const rms = Math.max(0, Math.min(1, recordingStatus.rms));
          return <div style={{ marginTop: 12, padding: 10, borderRadius: 7, background: '#171824', border: '1px solid #ffffff18' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#d9d5f2', fontSize: 11 }}>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{time}</strong>
              <span>{recordingStatus.sample_rate.toLocaleString()} Hz · {recordingStatus.channels} ch</span>
              <span>Peak {Math.round(peak * 100)}% · RMS {Math.round(rms * 100)}%</span>
            </div>
            <div style={{ height: 9, marginTop: 8, background: '#343444', borderRadius: 8, overflow: 'hidden' }}>
              <div style={{ width: `${Math.round(peak * 100)}%`, height: '100%', background: peak > 0.92 ? '#ef6b6b' : '#6bd49b', transition: 'width 120ms linear' }} />
            </div>
            <div style={{ marginTop: 4, color: '#85869b', fontSize: 9 }}>Live input peak meter · duration counts audio accepted by the recording buffer</div>
            {recordingStatus.dropped_chunks > 0 && <div role="alert" style={{ marginTop: 7, color: '#ffb36b', fontSize: 10 }}>Warning: {recordingStatus.dropped_chunks} audio buffer chunk(s) could not be queued. The WAV may contain gaps. Reduce input load or close other audio-heavy applications.</div>}
          </div>;
        })()}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button type="button" onClick={() => void startRecording()} disabled={!desktop || recording || recordingBusy || toneRunning || inputs.length === 0} style={{ border: '1px solid #3caa79', borderRadius: 7, padding: '8px 12px', background: '#246b50', color: '#fff', fontSize: 11 }}>● Record</button>
          <button type="button" onClick={() => void pauseRecording()} disabled={!recording || recordingBusy} style={{ border: '1px solid #b18c45', borderRadius: 7, padding: '8px 12px', background: '#66502a', color: '#fff', fontSize: 11 }}>{recordingPaused ? 'Resume' : 'Pause'}</button>
          <button type="button" onClick={() => void stopRecording()} disabled={!recording || recordingBusy} style={{ border: '1px solid #b76a7a', borderRadius: 7, padding: '8px 12px', background: '#542b3b', color: '#fff', fontSize: 11 }}>Stop & save WAV</button>
          <span style={{ alignSelf: 'center', color: recording ? '#ff8a9a' : '#8f90a4', fontSize: 10 }}>{recording ? (recordingPaused ? 'Recording paused' : 'Recording active') : 'Ready to record'}</span>
        </div>
      </div>
      <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #ffffff18' }}>
        <strong style={{ fontSize: 12 }}>Instrument bank · SoundFont 2</strong>
        <div style={{ marginTop: 5, color: '#a6a3b8', fontSize: 10 }}>Choose an SF2 file to check its structure and available instruments. The file is inspected in memory and is not uploaded.</div>
        <input type="file" accept=".sf2,application/octet-stream" disabled={!desktop || soundFontBusy} onChange={event => { void inspectSoundFont(event.target.files?.[0]); event.currentTarget.value = ''; }} style={{ display: 'block', marginTop: 9, color: '#ddd9f3', fontSize: 10 }} />
        <div aria-live="polite" style={{ marginTop: 7, color: '#b9b2e8', fontSize: 10 }}>{soundFontBusy ? 'Inspecting…' : soundFontStatus}</div>
        {soundFontPresets.length > 0 && (
          <label style={{ display: 'block', marginTop: 10, color: '#b9b5d2', fontSize: 10 }}>
            Instrument preset ({soundFontPresets.length} available)
            <select value={selectedPreset} disabled={instrumentBusy} onChange={event => void changeInstrumentPreset(event.target.value)} style={{ display: 'block', width: '100%', maxWidth: 520, marginTop: 5, padding: '9px 10px', borderRadius: 7, border: '1px solid #ffffff24', background: '#20212e', color: '#f3f0ff', fontSize: 11 }}>
              {soundFontPresets.map((preset, index) => <option key={`${preset.bank_number}:${preset.patch_number}:${index}`} value={`${preset.bank_number}:${preset.patch_number}`}>{preset.name || `Preset ${preset.patch_number}`} · Bank {preset.bank_number} · Program {preset.patch_number}</option>)}
            </select>
          </label>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12, marginTop: 10 }}>
          <label style={{ color: '#b9b5d2', fontSize: 10 }}>Test note
            <select value={testNote} disabled={toneRunning || instrumentBusy} onChange={event => setTestNote(Number(event.target.value))} style={{ display: 'block', marginTop: 5, padding: '8px 10px', borderRadius: 7, background: '#20212e', color: '#f3f0ff', border: '1px solid #ffffff24' }}>
              {Array.from({ length: 25 }, (_, index) => 48 + index).map(note => <option key={note} value={note}>{['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][note % 12]}{Math.floor(note / 12) - 1}</option>)}
            </select>
          </label>
          <label style={{ color: '#b9b5d2', fontSize: 10 }}>Velocity: {testVelocity}
            <input type="range" min="1" max="127" value={testVelocity} disabled={toneRunning || instrumentBusy} onChange={event => setTestVelocity(Number(event.target.value))} style={{ display: 'block', width: 150, marginTop: 8 }} />
          </label>
          <button type="button" onClick={() => void playInstrumentNote()} disabled={!desktop || !soundFontBytes || soundFontBusy || instrumentBusy || toneRunning} style={{ border: '1px solid #7668e8', borderRadius: 7, padding: '8px 12px', background: '#7668e8', color: '#fff', cursor: soundFontBytes ? 'pointer' : 'not-allowed', fontSize: 11 }}>
            {instrumentBusy ? 'Starting instrument…' : 'Play selected instrument'}
          </button>
          <button type="button" onClick={() => void releaseInstrumentNote()} disabled={!desktop || !toneRunning || instrumentBusy} style={{ border: '1px solid #b76a7a', borderRadius: 7, padding: '8px 12px', background: '#542b3b', color: '#fff', cursor: toneRunning ? 'pointer' : 'not-allowed', fontSize: 11 }}>
            Release selected note
          </button>
        </div>
        <div style={{ marginTop: 12 }}>
          <div style={{ color: '#b9b5d2', fontSize: 10, marginBottom: 7 }}>MIDI keyboard · click notes to layer or release them</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12,minmax(0,1fr))', gap: 3 }}>
            {Array.from({ length: 12 }, (_, index) => 60 + index).map(note => {
              const active = activeNotes.includes(note);
              const label = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][note % 12];
              return <button key={note} type="button" onClick={() => void toggleKeyboardNote(note)} disabled={!toneRunning || instrumentBusy} aria-pressed={active} style={{ minWidth: 0, height: 58, borderRadius: 5, border: active ? '1px solid #b6aaff' : '1px solid #ffffff28', background: active ? '#6653b9' : (label.includes('♯') ? '#252536' : '#e6e3f0'), color: label.includes('♯') || active ? '#fff' : '#242333', fontSize: 9, fontWeight: 700, cursor: toneRunning ? 'pointer' : 'not-allowed' }}>{label}</button>;
            })}
          </div>
        </div>
      </div>
      <div style={{ marginTop: 9, color: '#77788c', fontSize: 9 }}>
        Choose a preset from the imported SF2 bank, then play notes on the virtual keyboard. Preset changes are sent to the native synthesizer while it is running. Use Release selected note to send MIDI note-off and Stop output test to close the audio stream. Arrangement integration is still being developed.
      </div>
    </section>
  );
}
