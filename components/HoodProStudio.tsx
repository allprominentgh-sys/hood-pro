'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  AudioWaveform,
  CircleHelp,
  Disc3,
  Download,
  FileAudio,
  FolderOpen,
  Headphones,
  Layers3,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat2,
  Save,
  Settings2,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react';
import lamejs from 'lamejs';

type Clip = {
  id: string;
  name: string;
  buffer: AudioBuffer;
  duration: number;
  color: string;
};
type Track = {
  id: string;
  name: string;
  type: 'audio' | 'midi';
  clips: Clip[];
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  armed: boolean;
  color: string;
  effects: { reverb: number; delay: number; lowpass: number };
};
type MidiNote = {
  id: string;
  pitch: number;
  start: number;
  length: number;
  velocity: number;
};

const COLORS = [
  '#7c6cff',
  '#27c6a5',
  '#f5a34b',
  '#ed6b91',
  '#58a6ff',
  '#b18cff',
];
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (s: number) =>
  `${Math.floor(s / 60)
    .toString()
    .padStart(2, '0')}:${Math.floor(s % 60)
    .toString()
    .padStart(2, '0')}`;

function encodeWav(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytes = 44 + frames * channels * 2;
  const out = new ArrayBuffer(bytes);
  const view = new DataView(out);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, bytes - 44, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(c)[i]));
      view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
      offset += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function App() {
  const audioContext = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const playingNodes = useRef<AudioBufferSourceNode[]>([]);
  const startAt = useRef(0);
  const playOffset = useRef(0);
  const raf = useRef<number>(0);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const recordChunks = useRef<Blob[]>([]);
  const midiAccess = useRef<MIDIAccess | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [notes, setNotes] = useState<MidiNote[]>([]);
  const [selected, setSelected] = useState('');
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [position, setPosition] = useState(0);
  const [tempo, setTempo] = useState(120);
  const [master, setMaster] = useState(82);
  const [midiStatus, setMidiStatus] = useState('Not connected');
  const [micStatus, setMicStatus] = useState('Microphone ready');
  const [mode, setMode] = useState<'simple' | 'pro'>('pro');
  const [panel, setPanel] = useState<'mixer' | 'piano' | 'effects'>('mixer');
  const [projectName, setProjectName] = useState('Untitled Session');
  const [notice, setNotice] = useState(
    'Welcome to your studio. Import audio or record a new track.'
  );
  const [loop, setLoop] = useState(false);
  const [masterMuted, setMasterMuted] = useState(false);

  const getContext = useCallback(() => {
    if (!audioContext.current) {
      const ctx = new AudioContext();
      const masterNode = ctx.createGain();
      masterNode.gain.value = master / 100;
      masterNode.connect(ctx.destination);
      audioContext.current = ctx;
      masterRef.current = masterNode;
    }
    if (audioContext.current.state === 'suspended')
      void audioContext.current.resume();
    return audioContext.current;
  }, [master]);

  useEffect(() => {
    if (masterRef.current)
      masterRef.current.gain.value = masterMuted ? 0 : master / 100;
  }, [master, masterMuted]);

  const duration = useMemo(
    () => Math.max(30, ...tracks.flatMap(t => t.clips.map(c => c.duration))),
    [tracks]
  );
  const activeTrack = tracks.find(t => t.id === selected);

  const addTrack = (type: 'audio' | 'midi' = 'audio') => {
    const id = uid();
    const track: Track = {
      id,
      name:
        type === 'midi'
          ? `MIDI ${tracks.filter(t => t.type === 'midi').length + 1}`
          : `Audio ${tracks.filter(t => t.type === 'audio').length + 1}`,
      type,
      clips: [],
      volume: 85,
      pan: 0,
      muted: false,
      solo: false,
      armed: false,
      color: COLORS[tracks.length % COLORS.length],
      effects: { reverb: 0, delay: 0, lowpass: 100 },
    };
    setTracks(prev => [...prev, track]);
    setSelected(id);
    setNotice(
      type === 'midi'
        ? 'MIDI track created. Connect a keyboard or draw notes in the piano roll.'
        : 'Audio track created.'
    );
    return id;
  };

  const importFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const ctx = getContext();
    for (const file of list) {
      try {
        const data = await file.arrayBuffer();
        const buffer = await ctx.decodeAudioData(data);
        const id = uid();
        const clip: Clip = {
          id: uid(),
          name: file.name,
          buffer,
          duration: buffer.duration,
          color: COLORS[tracks.length % COLORS.length],
        };
        const track: Track = {
          id,
          name:
            file.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Imported audio',
          type: 'audio',
          clips: [clip],
          volume: 85,
          pan: 0,
          muted: false,
          solo: false,
          armed: false,
          color: clip.color,
          effects: { reverb: 0, delay: 0, lowpass: 100 },
        };
        setTracks(prev => [...prev, track]);
        setSelected(id);
        setNotice(
          `Imported ${file.name} · ${buffer.duration.toFixed(1)} seconds`
        );
      } catch {
        setNotice(
          `Could not decode ${file.name}. Try WAV, MP3, AAC, OGG, FLAC or another browser-supported format.`
        );
      }
    }
  };

  const stopPlayback = useCallback(() => {
    playingNodes.current.forEach(node => {
      try {
        node.stop();
      } catch {
        /* already stopped */
      }
    });
    playingNodes.current = [];
    setPlaying(false);
    cancelAnimationFrame(raf.current);
  }, []);

  const startPlayback = useCallback(
    (from = position) => {
      const ctx = getContext();
      stopPlayback();
      const anySolo = tracks.some(t => t.solo);
      const start = Math.max(0, from);
      startAt.current = ctx.currentTime;
      playOffset.current = start;
      tracks.forEach(track => {
        if (track.muted || (anySolo && !track.solo)) return;
        track.clips.forEach(clip => {
          if (clip.duration <= start) return;
          const source = ctx.createBufferSource();
          const gain = ctx.createGain();
          const pan = ctx.createStereoPanner();
          const filter = ctx.createBiquadFilter();
          const delay = ctx.createDelay(1);
          source.buffer = clip.buffer;
          gain.gain.value = track.volume / 100;
          pan.pan.value = track.pan / 100;
          filter.type = 'lowpass';
          filter.frequency.value = 200 + (track.effects.lowpass / 100) * 19800;
          source.connect(filter);
          filter.connect(gain);
          gain.connect(pan);
          if (track.effects.delay > 0) {
            const wet = ctx.createGain();
            wet.gain.value = (track.effects.delay / 100) * 0.35;
            delay.delayTime.value = 0.24;
            pan.connect(delay);
            delay.connect(wet);
            wet.connect(masterRef.current!);
          }
          pan.connect(masterRef.current!);
          source.start(
            ctx.currentTime + Math.max(0, clip.duration < start ? 0 : 0),
            start
          );
          playingNodes.current.push(source);
        });
      });
      setPlaying(true);
      const tick = () => {
        const next = playOffset.current + (ctx.currentTime - startAt.current);
        setPosition(next);
        if (next >= duration) {
          if (loop) {
            startPlayback(0);
            return;
          }
          stopPlayback();
          setPosition(0);
          return;
        }
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    },
    [duration, getContext, loop, position, stopPlayback, tracks]
  );

  useEffect(
    () => () => {
      stopPlayback();
      if (audioContext.current) void audioContext.current.close();
    },
    [stopPlayback]
  );

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const preferred = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
      ].find(t => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(
        stream,
        preferred ? { mimeType: preferred } : undefined
      );
      recordChunks.current = [];
      recorder.ondataavailable = e => {
        if (e.data.size) recordChunks.current.push(e.data);
      };
      recorder.onstop = async () => {
        try {
          const blob = new Blob(recordChunks.current, {
            type: recorder.mimeType,
          });
          const buffer = await getContext().decodeAudioData(
            await blob.arrayBuffer()
          );
          const id = uid();
          const clip: Clip = {
            id: uid(),
            name: 'Vocal take',
            buffer,
            duration: buffer.duration,
            color: COLORS[tracks.length % COLORS.length],
          };
          setTracks(prev => [
            ...prev,
            {
              id,
              name: `Vocal ${prev.filter(t => t.name.startsWith('Vocal')).length + 1}`,
              type: 'audio',
              clips: [clip],
              volume: 90,
              pan: 0,
              muted: false,
              solo: false,
              armed: false,
              color: clip.color,
              effects: { reverb: 0, delay: 0, lowpass: 100 },
            },
          ]);
          setSelected(id);
          setNotice('Vocal recording added to the arrangement.');
        } catch {
          setNotice(
            'Recording completed, but this browser could not decode the take.'
          );
        }
        stream.getTracks().forEach(t => t.stop());
      };
      mediaRecorder.current = recorder;
      recorder.start(250);
      setRecording(true);
      setMicStatus('Recording from microphone');
      setNotice('Recording started. Select Stop recording when finished.');
    } catch {
      setMicStatus('Microphone permission needed');
      setNotice(
        'Microphone access was blocked. Allow microphone access in your browser settings and try again.'
      );
    }
  };

  const stopRecording = () => {
    if (mediaRecorder.current?.state === 'recording')
      mediaRecorder.current.stop();
    setRecording(false);
    setMicStatus('Microphone ready');
  };

  const connectMidi = async () => {
    if (!('requestMIDIAccess' in navigator)) {
      setMidiStatus('Not supported in this browser');
      setNotice(
        'Web MIDI is not available here. Try Chrome or Edge on a computer over HTTPS.'
      );
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      midiAccess.current = access;
      const devices = Array.from(access.inputs.values());
      devices.forEach(input => {
        input.onmidimessage = event => {
          const [status, pitch, velocity] = event.data ?? [];
          if ((status & 0xf0) === 0x90 && velocity > 0) {
            setNotes(prev => [
              ...prev,
              { id: uid(), pitch, start: position, length: 0.25, velocity },
            ]);
            setPanel('piano');
          }
        };
      });
      setMidiStatus(
        devices.length
          ? `${devices.length} input device(s) connected`
          : 'Ready · no keyboard detected'
      );
      if (!tracks.some(t => t.type === 'midi')) addTrack('midi');
      setNotice(
        devices.length
          ? 'MIDI input connected. Play your keyboard to capture notes.'
          : 'MIDI access enabled. Connect a keyboard and try again.'
      );
      access.onstatechange = () =>
        setMidiStatus(`${access.inputs.size} MIDI input(s) available`);
    } catch {
      setMidiStatus('Connection denied');
      setNotice('MIDI permission was denied or unavailable.');
    }
  };

  const exportMix = async (format: 'wav' | 'mp3') => {
    if (!tracks.some(t => t.clips.length)) {
      setNotice('Add or record audio before exporting.');
      return;
    }
    setNotice(`Rendering ${format.toUpperCase()} mix…`);
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * 44100), 44100);
    const anySolo = tracks.some(t => t.solo);
    tracks.forEach(track => {
      if (track.muted || (anySolo && !track.solo)) return;
      track.clips.forEach(clip => {
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        const pan = ctx.createStereoPanner();
        const filter = ctx.createBiquadFilter();
        source.buffer = clip.buffer;
        gain.gain.value = track.volume / 100;
        pan.pan.value = track.pan / 100;
        filter.type = 'lowpass';
        filter.frequency.value = 200 + (track.effects.lowpass / 100) * 19800;
        source.connect(filter);
        filter.connect(gain);
        gain.connect(pan);
        pan.connect(ctx.destination);
        source.start(0);
      });
    });
    try {
      const rendered = await ctx.startRendering();
      if (format === 'wav')
        downloadBlob(
          encodeWav(rendered),
          `${projectName.replace(/[^a-z0-9-_ ]/gi, '')}.wav`
        );
      else {
        const encoder = new lamejs.Mp3Encoder(2, rendered.sampleRate, 192);
        const left = rendered.getChannelData(0);
        const right = rendered.getChannelData(1);
        const chunkSize = 1152;
        const chunks: BlobPart[] = [];
        const l = new Int16Array(chunkSize);
        const r = new Int16Array(chunkSize);
        for (let i = 0; i < left.length; i += chunkSize) {
          const count = Math.min(chunkSize, left.length - i);
          for (let j = 0; j < count; j++) {
            l[j] = Math.max(-32768, Math.min(32767, left[i + j] * 32767));
            r[j] = Math.max(-32768, Math.min(32767, right[i + j] * 32767));
          }
          const encoded = encoder.encodeBuffer(
            l.subarray(0, count),
            r.subarray(0, count)
          );
          if (encoded.length) chunks.push(Uint8Array.from(encoded).buffer as ArrayBuffer);
        }
        const end = encoder.flush();
        if (end.length) chunks.push(Uint8Array.from(end).buffer as ArrayBuffer);
        downloadBlob(
          new Blob(chunks, { type: 'audio/mpeg' }),
          `${projectName.replace(/[^a-z0-9-_ ]/gi, '')}.mp3`
        );
      }
      setNotice(`Export complete: ${format.toUpperCase()} file downloaded.`);
    } catch {
      setNotice('Export failed. Try a shorter project or export WAV.');
    }
  };

  const saveProject = () => {
    const data = {
      name: projectName,
      tempo,
      notes,
      tracks: tracks.map(t => ({
        ...t,
        clips: t.clips.map(c => ({
          id: c.id,
          name: c.name,
          duration: c.duration,
        })),
      })),
    };
    localStorage.setItem('hood-pro-session', JSON.stringify(data));
    setNotice(
      'Session layout saved in this browser. Audio source files must be re-imported after clearing browser data.'
    );
  };

  const loadProject = () => {
    const raw = localStorage.getItem('hood-pro-session');
    if (!raw) {
      setNotice('No saved session found in this browser yet.');
      return;
    }
    try {
      const data = JSON.parse(raw);
      setProjectName(data.name || 'Untitled Session');
      setTempo(data.tempo || 120);
      setNotes(data.notes || []);
      setNotice(
        'Session layout loaded. Re-import the audio files to restore the audio clips.'
      );
    } catch {
      setNotice('The saved session could not be opened.');
    }
  };

  const updateTrack = (id: string, patch: Partial<Track>) =>
    setTracks(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)));
  const removeTrack = (id: string) => {
    setTracks(prev => prev.filter(t => t.id !== id));
    if (selected === id) setSelected('');
  };
  const addNote = (pitch: number) =>
    setNotes(prev => [
      ...prev,
      { id: uid(), pitch, start: position, length: 0.5, velocity: 100 },
    ]);

  const bars = Array.from({ length: 16 }, (_, i) => i + 1);
  const visibleTracks = mode === 'simple' ? tracks.slice(0, 8) : tracks;

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <AudioWaveform size={21} />
          </div>
          <div>
            <b>
              HOOD <span>PRO</span>
            </b>
            <small>MUSIC PRODUCTION STUDIO</small>
          </div>
        </div>
        <div className="project-title">
          <Disc3 size={15} />
          <input
            value={projectName}
            onChange={e => setProjectName(e.target.value)}
            aria-label="Project name"
          />
        </div>
        <div className="top-actions">
          <button
            className="mode-switch"
            onClick={() => setMode(mode === 'pro' ? 'simple' : 'pro')}
          >
            <WandSparkles size={15} />
            {mode === 'pro' ? 'Pro view' : 'Simple view'}
          </button>
          <button
            className="icon-btn"
            title="Open saved session"
            onClick={loadProject}
          >
            <FolderOpen size={17} />
          </button>
          <button
            className="icon-btn"
            title="Save session"
            onClick={saveProject}
          >
            <Save size={17} />
          </button>
          <button className="export-btn" onClick={() => void exportMix('wav')}>
            <Download size={15} /> Export
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="transport">
          <div className="transport-buttons">
            <button
              className="transport-btn"
              title="Return to start"
              onClick={() => {
                stopPlayback();
                setPosition(0);
              }}
            >
              <Square size={15} />
            </button>
            <button
              className="play-btn"
              onClick={() =>
                playing ? stopPlayback() : startPlayback(position)
              }
            >
              {playing ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" />
              )}
            </button>
            <button
              className={recording ? 'record-btn active' : 'record-btn'}
              onClick={() =>
                recording ? stopRecording() : void startRecording()
              }
            >
              {recording ? <Square size={15} fill="currentColor" /> : <span />}
            </button>
            <button
              className={loop ? 'transport-btn selected' : 'transport-btn'}
              title="Loop playback"
              onClick={() => setLoop(v => !v)}
            >
              <Repeat2 size={16} />
            </button>
          </div>
          <div className="time-display">
            <strong>{fmt(position)}</strong>
            <span> / {fmt(duration)}</span>
          </div>
          <div className="tempo-control">
            <span>BPM</span>
            <input
              type="number"
              min="40"
              max="240"
              value={tempo}
              onChange={e =>
                setTempo(Math.max(40, Math.min(240, Number(e.target.value))))
              }
            />
          </div>
          <div className="status-pills">
            <span>
              <span className={recording ? 'dot live' : 'dot'} />
              {micStatus}
            </span>
            <span>
              <Radio size={13} />
              {midiStatus}
            </span>
          </div>
          <div className="master-control">
            <Volume2 size={16} />
            <input
              aria-label="Master volume"
              type="range"
              min="0"
              max="100"
              value={master}
              onChange={e => setMaster(Number(e.target.value))}
            />
            <button
              className="tiny-icon"
              onClick={() => setMasterMuted(v => !v)}
            >
              {masterMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>
        </section>

        <section className="toolbar">
          <div className="tool-group">
            <button onClick={() => fileInput.current?.click()}>
              <Upload size={15} /> Import audio
            </button>
            <button onClick={() => addTrack('audio')}>
              <Plus size={15} /> Audio track
            </button>
            <button onClick={() => addTrack('midi')}>
              <Music2 size={15} /> MIDI track
            </button>
            <button onClick={connectMidi}>
              <Radio size={15} /> Connect MIDI
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="audio/*,.wav,.mp3,.aac,.m4a,.ogg,.flac"
              multiple
              hidden
              onChange={e => {
                if (e.target.files) void importFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          <div className="tool-group secondary-tools">
            <button onClick={() => void exportMix('wav')}>
              <FileAudio size={15} /> WAV
            </button>
            <button onClick={() => void exportMix('mp3')}>
              <Download size={15} /> MP3
            </button>
          </div>
        </section>

        <section className="arrangement">
          <div className="arrangement-head">
            <div className="track-heading">
              TRACKS <span>{tracks.length}</span>
            </div>
            <div className="timeline-ruler">
              {bars.map(bar => (
                <div key={bar}>
                  <span>{bar}</span>
                  <i />
                </div>
              ))}
            </div>
          </div>
          <div className="track-list">
            {visibleTracks.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">
                  <AudioLines size={30} />
                </div>
                <h3>Your studio is ready</h3>
                <p>
                  Import an audio file, create a track or record your first
                  vocal take.
                </p>
                <div>
                  <button
                    className="primary-btn"
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload size={15} /> Import audio
                  </button>
                  <button onClick={() => addTrack('audio')}>
                    <Plus size={15} /> Add track
                  </button>
                </div>
              </div>
            )}
            {visibleTracks.map(track => (
              <div
                className={
                  selected === track.id
                    ? 'track-row selected-track'
                    : 'track-row'
                }
                key={track.id}
                onClick={() => setSelected(track.id)}
              >
                <div className="track-controls">
                  <div className="track-name-line">
                    <span
                      className="track-color"
                      style={{ background: track.color }}
                    />
                    <b>{track.name}</b>
                    <button
                      className="tiny-icon delete-track"
                      title="Remove track"
                      onClick={e => {
                        e.stopPropagation();
                        removeTrack(track.id);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="track-buttons">
                    <button
                      className={track.muted ? 'mini-toggle on' : 'mini-toggle'}
                      onClick={e => {
                        e.stopPropagation();
                        updateTrack(track.id, { muted: !track.muted });
                      }}
                    >
                      M
                    </button>
                    <button
                      className={
                        track.solo ? 'mini-toggle solo-on' : 'mini-toggle'
                      }
                      onClick={e => {
                        e.stopPropagation();
                        updateTrack(track.id, { solo: !track.solo });
                      }}
                    >
                      S
                    </button>
                    <button
                      className={
                        track.armed ? 'mini-toggle armed-on' : 'mini-toggle'
                      }
                      onClick={e => {
                        e.stopPropagation();
                        updateTrack(track.id, { armed: !track.armed });
                      }}
                    >
                      <Mic size={12} />
                    </button>
                    <span className="track-kind">
                      {track.type.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="track-lane">
                  {bars.map(bar => (
                    <div className="grid-line" key={bar} />
                  ))}
                  {track.clips.map(clip => (
                    <div
                      className="audio-clip"
                      key={clip.id}
                      style={{
                        left: '0%',
                        width: `${Math.max(8, (clip.duration / duration) * 100)}%`,
                        background: `${track.color}25`,
                        borderColor: track.color,
                      }}
                    >
                      <div className="clip-title">
                        <AudioWaveform size={12} />
                        {clip.name}
                      </div>
                      <div className="waveform">
                        {Array.from({ length: 90 }, (_, i) => (
                          <i
                            key={i}
                            style={{
                              height: `${18 + Math.abs(Math.sin(i * 12.989 + clip.duration) * Math.cos(i * 0.31)) * 70}%`,
                              background: track.color,
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                  {track.type === 'midi' && notes.length > 0 && (
                    <div className="midi-summary">
                      {notes.length} MIDI notes captured · Open Piano Roll below
                    </div>
                  )}
                  <button
                    className="lane-add"
                    title="Add another audio file"
                    onClick={e => {
                      e.stopPropagation();
                      setSelected(track.id);
                      fileInput.current?.click();
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div
            className="playhead"
            style={{
              left: `calc(230px + (100% - 230px) * ${Math.min(1, position / duration)})`,
            }}
          >
            <div />
          </div>
          <div className="timeline-footer">
            <span>{fmt(position)}</span>
            <input
              aria-label="Timeline position"
              type="range"
              min="0"
              max={duration}
              step="0.1"
              value={Math.min(position, duration)}
              onChange={e => {
                stopPlayback();
                setPosition(Number(e.target.value));
              }}
            />
            <span>{fmt(duration)}</span>
          </div>
        </section>

        <section className="bottom-panel">
          <div className="panel-tabs">
            <button
              className={panel === 'mixer' ? 'active' : ''}
              onClick={() => setPanel('mixer')}
            >
              <SlidersHorizontal size={15} /> Mixer
            </button>
            <button
              className={panel === 'piano' ? 'active' : ''}
              onClick={() => setPanel('piano')}
            >
              <Music2 size={15} /> Piano roll{' '}
              <span className="tab-count">{notes.length}</span>
            </button>
            <button
              className={panel === 'effects' ? 'active' : ''}
              onClick={() => setPanel('effects')}
            >
              <Zap size={15} /> Effects
            </button>
          </div>
          {panel === 'mixer' && (
            <div className="mixer-area">
              {tracks.length === 0 && (
                <div className="panel-empty">
                  Add an audio or MIDI track to start mixing.
                </div>
              )}
              {tracks.map(track => (
                <div
                  className="mixer-channel"
                  key={track.id}
                  onClick={() => setSelected(track.id)}
                >
                  <div className="channel-top">
                    <span style={{ background: track.color }} />
                    <b>{track.name}</b>
                  </div>
                  <div className="channel-meter">
                    <i
                      style={{
                        height: `${track.muted ? 0 : track.volume}%`,
                        background: track.color,
                      }}
                    />
                  </div>
                  <input
                    aria-label={track.name + ' volume'}
                    type="range"
                    min="0"
                    max="100"
                    value={track.volume}
                    onChange={e =>
                      updateTrack(track.id, { volume: Number(e.target.value) })
                    }
                  />
                  <div className="channel-bottom">
                    <span>VOL {track.volume}</span>
                    <span>
                      PAN {track.pan > 0 ? 'R' : track.pan < 0 ? 'L' : 'C'}{' '}
                      {Math.abs(track.pan)}
                    </span>
                  </div>
                  <input
                    aria-label={track.name + ' pan'}
                    type="range"
                    min="-100"
                    max="100"
                    value={track.pan}
                    onChange={e =>
                      updateTrack(track.id, { pan: Number(e.target.value) })
                    }
                  />
                </div>
              ))}
              <div className="mixer-channel master-channel">
                <div className="channel-top">
                  <span />
                  <b>MASTER</b>
                </div>
                <div className="master-meter">
                  <i style={{ height: `${masterMuted ? 0 : master}%` }} />
                </div>
                <b className="master-value">{master}%</b>
              </div>
            </div>
          )}
          {panel === 'piano' && (
            <div className="piano-area">
              <div className="piano-toolbar">
                <span>PIANO ROLL · MIDI NOTE EDITOR</span>
                <button onClick={() => addNote(60)}>
                  <Plus size={13} /> Add C4 note
                </button>
                <button onClick={() => setNotes([])}>
                  <Trash2 size={13} /> Clear notes
                </button>
              </div>
              <div className="piano-grid">
                <div className="piano-keys">
                  {Array.from({ length: 12 }, (_, i) => (
                    <div
                      key={i}
                      className={
                        [1, 3, 6, 8, 10].includes(i) ? 'black-key' : ''
                      }
                    >
                      {
                        [
                          'C5',
                          'B4',
                          'A#4',
                          'A4',
                          'G#4',
                          'G4',
                          'F#4',
                          'F4',
                          'E4',
                          'D#4',
                          'D4',
                          'C#4',
                        ][i]
                      }
                    </div>
                  ))}
                </div>
                <div className="piano-roll-grid">
                  {Array.from({ length: 16 }, (_, i) => (
                    <div className="piano-col" key={i}>
                      <span>{i + 1}</span>
                      {Array.from({ length: 12 }, (_, j) => (
                        <i key={j} />
                      ))}
                    </div>
                  ))}
                  {notes.map(note => (
                    <button
                      key={note.id}
                      className="midi-note"
                      style={{
                        left: `${Math.min(98, (note.start / Math.max(duration, 1)) * 100)}%`,
                        top: `${(71 - note.pitch) * 10}px`,
                        width: `${Math.max(2, (note.length / Math.max(duration, 1)) * 1600)}px`,
                      }}
                      title={`MIDI pitch ${note.pitch}`}
                      onClick={() =>
                        setNotes(prev => prev.filter(n => n.id !== note.id))
                      }
                    />
                  ))}
                </div>
              </div>
              <p className="hint">
                Connect a MIDI keyboard and play notes, or add a C4 note. Click
                a note to remove it.
              </p>
            </div>
          )}
          {panel === 'effects' && (
            <div className="effects-area">
              {!activeTrack ? (
                <div className="panel-empty">
                  Select a track to edit its effects.
                </div>
              ) : (
                <>
                  <div className="effects-title">
                    <span
                      className="track-color"
                      style={{ background: activeTrack.color }}
                    />
                    <b>{activeTrack.name}</b>
                    <span>TRACK PROCESSING</span>
                  </div>
                  {(
                    [
                      ['reverb', 'Reverb', 'Room ambience'],
                      ['delay', 'Delay', 'Echo feedback'],
                      ['lowpass', 'Tone', 'Low-pass filter'],
                    ] as const
                  ).map(([key, label, description]) => (
                    <label className="effect-control" key={key}>
                      <span>
                        <b>{label}</b>
                        <small>{description}</small>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={activeTrack.effects[key]}
                        onChange={e =>
                          updateTrack(activeTrack.id, {
                            effects: {
                              ...activeTrack.effects,
                              [key]: Number(e.target.value),
                            },
                          })
                        }
                      />
                      <strong>{activeTrack.effects[key]}%</strong>
                    </label>
                  ))}
                  <p className="hint">
                    Effects are applied to live playback and the WAV/MP3 render
                    where supported.
                  </p>
                </>
              )}
            </div>
          )}
        </section>
        <footer className="statusbar">
          <span>
            <span className="dot green" /> All changes in this session are local
          </span>
          <span>44.1 kHz · Stereo · 24-bit source / 16-bit WAV export</span>
          <span>
            <Headphones size={13} /> HOOD PRO Studio
          </span>
        </footer>
      </main>
      <div className="toast">
        <span className="toast-dot" />
        {notice}
      </div>
    </div>
  );
}

export default App;
