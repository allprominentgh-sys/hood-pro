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
  Minus,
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
import { deleteHoodProject, initializeHoodLibrary, listHoodAssets, listHoodProjects, loadHoodProject, saveHoodAsset, saveHoodProject } from '../lib/hood-storage';

type Clip = {
  id: string;
  name: string;
  buffer: AudioBuffer;
  duration: number;
  start?: number;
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
  const [selectedClip, setSelectedClip] = useState('');
  const clipDrag = useRef<{ trackId: string; clipId: string; pointerX: number; start: number; laneWidth: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [position, setPosition] = useState(0);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [tempo, setTempo] = useState(120);
  const [master, setMaster] = useState(82);
  const [midiStatus, setMidiStatus] = useState('Not connected');
  const [micStatus, setMicStatus] = useState('Microphone ready');
  const [mode, setMode] = useState<'simple' | 'pro'>('pro');
  const [panel, setPanel] = useState<'mixer' | 'piano' | 'effects' | 'recorder' | 'drums'>('mixer');
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedInput, setSelectedInput] = useState('');
  const [inputChannels, setInputChannels] = useState(2);
  const [liveInputStatus, setLiveInputStatus] = useState('No mixer connected');
  const [drumVolume, setDrumVolume] = useState(75);
  const [activePad, setActivePad] = useState('');
  const liveRecorder = useRef<MediaRecorder | null>(null);
  const liveStream = useRef<MediaStream | null>(null);
  const [projectName, setProjectName] = useState('Untitled Session');
  const [notice, setNotice] = useState(
    'Welcome to your studio. Import audio or record a new track.'
  );
  const [loop, setLoop] = useState(false);
  const [masterMuted, setMasterMuted] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [savedProjects, setSavedProjects] = useState<any[]>([]);
  const [libraryAssets, setLibraryAssets] = useState<any[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState('');
  const [bottomPanelOpen, setBottomPanelOpen] = useState(true);

  const refreshLibrary = useCallback(async () => {
    try {
      const [projects, assets] = await Promise.all([listHoodProjects(), listHoodAssets()]);
      setSavedProjects(projects);
      setLibraryAssets(assets);
    } catch {
      setNotice('HOOD PRO library is unavailable. Check device storage permissions and available space.');
    }
  }, []);

  useEffect(() => {
    void initializeHoodLibrary().then(refreshLibrary).catch(() => {
      setNotice('Could not initialize the HOOD PRO library on this device.');
    });
  }, [refreshLibrary]);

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
    () => Math.max(30, ...tracks.flatMap(t => t.clips.map(c => (c.start || 0) + c.duration))),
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
        await saveHoodAsset({ id: uid(), folder: 'Audio Imports', name: file.name, blob: new Blob([data], { type: file.type || 'application/octet-stream' }), createdAt: Date.now(), projectName });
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
        void refreshLibrary();
        setNotice(
          `Imported ${file.name} · ${buffer.duration.toFixed(1)} seconds · copied into HOOD PRO / Audio Imports`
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
          const clipStart = Math.max(0, clip.start || 0);
          const clipEnd = clipStart + clip.duration;
          if (clipEnd <= start) return;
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
          const offsetIntoClip = Math.max(0, start - clipStart);
          const delayUntilClip = Math.max(0, clipStart - start);
          source.start(ctx.currentTime + delayUntilClip, offsetIntoClip);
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
          await saveHoodAsset({ id: uid(), folder: 'Recordings', name: `Vocal take ${new Date().toISOString().replace(/[:.]/g, '-')}.wav`, blob: encodeWav(buffer), createdAt: Date.now(), projectName });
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
          void refreshLibrary();
          setNotice('Vocal recording saved in HOOD PRO / Recordings and added to the arrangement.');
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

  const refreshAudioInputs = async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter(device => device.kind === 'audioinput');
      setInputDevices(inputs);
      if (!selectedInput && inputs[0]) setSelectedInput(inputs[0].deviceId);
      setLiveInputStatus(inputs.length ? `${inputs.length} audio input(s) found` : 'No audio input found');
    } catch {
      setLiveInputStatus('Unable to list audio inputs');
    }
  };

  const startMixerRecording = async () => {
    try {
      const constraints: MediaTrackConstraints = {
        channelCount: { ideal: inputChannels },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      if (selectedInput) constraints.deviceId = { exact: selectedInput };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      liveStream.current = stream;
      const trackSettings = stream.getAudioTracks()[0]?.getSettings();
      const actualChannels = Math.max(1, Math.min(inputChannels, trackSettings?.channelCount || 1));
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        try {
          const decoded = await getContext().decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
          const channelTotal = Math.max(1, Math.min(decoded.numberOfChannels, actualChannels));
          const created: Track[] = [];
          for (let channel = 0; channel < channelTotal; channel++) {
            const mono = getContext().createBuffer(1, decoded.length, decoded.sampleRate);
            mono.copyToChannel(decoded.getChannelData(channel), 0);
            const id = uid();
            const clip: Clip = { id: uid(), name: `Mixer input ${channel + 1}`, buffer: mono, duration: mono.duration, color: COLORS[(tracks.length + channel) % COLORS.length] };
            await saveHoodAsset({ id: uid(), folder: 'Live Recordings', name: `Mixer CH ${channel + 1} ${new Date().toISOString().replace(/[:.]/g, '-')}.wav`, blob: encodeWav(mono), createdAt: Date.now(), projectName });
            created.push({
              id, name: `Mixer CH ${channel + 1}`, type: 'audio', clips: [clip],
              volume: 90, pan: channelTotal > 1 ? (channel % 2 === 0 ? -35 : 35) : 0,
              muted: false, solo: false, armed: false, color: clip.color,
              effects: { reverb: 0, delay: 0, lowpass: 100 },
            });
          }
          setTracks(prev => [...prev, ...created]);
          if (created[0]) setSelected(created[0].id);
          void refreshLibrary();
          setNotice(`Mixer capture saved in HOOD PRO / Live Recordings and imported as ${created.length} separate channel track(s).`);
        } catch {
          setNotice('Mixer recording finished, but this browser could not decode the recording.');
        }
        stream.getTracks().forEach(track => track.stop());
        liveStream.current = null;
        setLiveInputStatus('Capture complete');
      };
      liveRecorder.current = recorder;
      recorder.start(250);
      setRecording(true);
      setLiveInputStatus(`Recording · ${actualChannels} channel(s) detected`);
      setNotice('Live mixer recording started. Stop capture to split channels into tracks.');
    } catch {
      setLiveInputStatus('Connection failed');
      setNotice('Could not access that mixer input. Check the USB/audio interface connection and browser microphone permission.');
    }
  };

  const stopMixerRecording = () => {
    if (liveRecorder.current?.state === 'recording') liveRecorder.current.stop();
    setRecording(false);
  };

  const playDrumPad = (pad: string) => {
    const ctx = getContext();
    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = drumVolume / 100;
    out.connect(masterRef.current || ctx.destination);
    setActivePad(pad);
    window.setTimeout(() => setActivePad(''), 120);
    if (pad === 'Kick') {
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(150, now); osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
      gain.gain.setValueAtTime(1, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain); gain.connect(out); osc.start(now); osc.stop(now + 0.3);
    } else if (pad === 'Snare' || pad === 'Clap') {
      const length = Math.floor(ctx.sampleRate * 0.2); const noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0); for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      const source = ctx.createBufferSource(); const filter = ctx.createBiquadFilter(); const gain = ctx.createGain();
      source.buffer = noise; filter.type = 'highpass'; filter.frequency.value = pad === 'Clap' ? 1200 : 900;
      gain.gain.setValueAtTime(0.8, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      source.connect(filter); filter.connect(gain); gain.connect(out); source.start(now); source.stop(now + 0.2);
    } else {
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = 'triangle'; osc.frequency.value = pad === 'Open Hat' ? 8500 : pad === 'Closed Hat' ? 10500 : pad === 'Tom' ? 125 : pad === 'Rim' ? 1800 : 420;
      gain.gain.setValueAtTime(pad.includes('Hat') ? 0.24 : 0.55, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (pad === 'Open Hat' ? 0.42 : 0.12));
      osc.connect(gain); gain.connect(out); osc.start(now); osc.stop(now + 0.45);
    }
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
      if (format === 'wav') {
        const wav = encodeWav(rendered);
        const filename = `${projectName.replace(/[^a-z0-9-_ ]/gi, '')}.wav`;
        await saveHoodAsset({ id: uid(), folder: 'Exports', name: filename, blob: wav, createdAt: Date.now(), projectName });
        downloadBlob(wav, filename);
      }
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
        const mp3 = new Blob(chunks, { type: 'audio/mpeg' });
        const filename = `${projectName.replace(/[^a-z0-9-_ ]/gi, '')}.mp3`;
        await saveHoodAsset({ id: uid(), folder: 'Exports', name: filename, blob: mp3, createdAt: Date.now(), projectName });
        downloadBlob(mp3, filename);
      }
      void refreshLibrary();
      setNotice(`Export complete: ${format.toUpperCase()} saved in HOOD PRO / Exports and downloaded.`);
    } catch {
      setNotice('Export failed. Try a shorter project or export WAV.');
    }
  };

  const saveProject = async () => {
    try {
      const id = currentProjectId || uid();
      const data = {
        id,
        name: projectName,
        tempo,
        notes,
        savedAt: Date.now(),
        tracks: await Promise.all(tracks.map(async track => ({
          ...track,
          clips: await Promise.all(track.clips.map(async clip => ({
            id: clip.id,
            name: clip.name,
            duration: clip.duration,
            start: clip.start || 0,
            color: clip.color,
            audio: encodeWav(clip.buffer),
          }))),
        }))),
      };
      await saveHoodProject(data);
      setCurrentProjectId(id);
      await refreshLibrary();
      setNotice('Project and all audio clips saved in HOOD PRO / Projects. You can reopen it after closing the app.');
    } catch {
      setNotice('Project could not be saved. Check available device storage.');
    }
  };

  const loadProject = async (projectId?: string) => {
    try {
      const targetId = projectId || currentProjectId;
      if (!targetId) {
        setLibraryOpen(true);
        await refreshLibrary();
        return;
      }
      const data = await loadHoodProject(targetId);
      if (!data) {
        setNotice('That saved project could not be found.');
        return;
      }
      const ctx = getContext();
      const restoredTracks = await Promise.all((data.tracks as any[]).map(async track => ({
        ...track,
        clips: await Promise.all((track.clips as any[]).map(async clip => ({
          ...clip,
          buffer: await ctx.decodeAudioData(await (clip.audio as Blob).arrayBuffer()),
        }))),
      })));
      setProjectName(data.name || 'Untitled Session');
      setCurrentProjectId(data.id);
      setTempo(data.tempo || 120);
      setNotes((data.notes || []) as MidiNote[]);
      setTracks(restoredTracks as Track[]);
      setSelected(restoredTracks[0]?.id || '');
      setLibraryOpen(false);
      setNotice('Project restored with its audio clips from HOOD PRO / Projects.');
    } catch {
      setNotice('Project could not be restored. The saved audio data may be damaged or storage may be unavailable.');
    }
  };

  const openLibrary = async () => {
    await refreshLibrary();
    setLibraryOpen(true);
  };

  const removeSavedProject = async (id: string) => {
    await deleteHoodProject(id);
    await refreshLibrary();
    setNotice('Saved project removed from HOOD PRO / Projects.');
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
          <div className="studio-menus" aria-label="Studio menus">
            <details className="studio-menu">
              <summary>File <span>▾</span></summary>
              <div className="studio-menu-panel">
                <button onClick={() => void openLibrary()}><FolderOpen size={15} /> Open project library</button>
                <button onClick={saveProject}><Save size={15} /> Save project</button>
                <button onClick={() => fileInput.current?.click()}><Upload size={15} /> Import audio</button>
                <div className="menu-divider" />
                <button onClick={() => void exportMix('wav')}><FileAudio size={15} /> Export WAV</button>
                <button onClick={() => void exportMix('mp3')}><Download size={15} /> Export MP3</button>
              </div>
            </details>
            <details className="studio-menu">
              <summary>Tracks <span>▾</span></summary>
              <div className="studio-menu-panel">
                <button onClick={() => addTrack('audio')}><Plus size={15} /> Add audio track</button>
                <button onClick={() => addTrack('midi')}><Music2 size={15} /> Add MIDI track</button>
                <button onClick={() => setPanel('drums')}><Disc3 size={15} /> Open drum pad</button>
              </div>
            </details>
            <details className="studio-menu">
              <summary>Audio & MIDI <span>▾</span></summary>
              <div className="studio-menu-panel">
                <button onClick={() => { setPanel('recorder'); void refreshAudioInputs(); }}><Mic size={15} /> Live recorder</button>
                <button onClick={connectMidi}><Radio size={15} /> Connect MIDI device</button>
              </div>
            </details>
            <details className="studio-menu">
              <summary>View <span>▾</span></summary>
              <div className="studio-menu-panel">
                <button onClick={() => setPanel('mixer')}><SlidersHorizontal size={15} /> Mixer</button>
                <button onClick={() => setPanel('piano')}><Music2 size={15} /> Piano roll</button>
                <button onClick={() => setPanel('effects')}><Zap size={15} /> Effects</button>
                <button onClick={() => { setPanel('recorder'); void refreshAudioInputs(); }}><Mic size={15} /> Live recorder</button>
                <button onClick={() => setPanel('drums')}><Disc3 size={15} /> Drum pad</button>
              </div>
            </details>
          </div>
          <button
            className="mode-switch"
            onClick={() => setMode(mode === 'pro' ? 'simple' : 'pro')}
          >
            <WandSparkles size={15} />
            {mode === 'pro' ? 'Pro view' : 'Simple view'}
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

        <section className="toolbar compact-toolbar">
          <div className="tool-group">
            <button onClick={() => fileInput.current?.click()}><Upload size={15} /> Import audio</button>
            <button onClick={() => addTrack('audio')}><Plus size={15} /> Add track</button>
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
          <span className="toolbar-hint">More tools are organized in the menus above.</span>
        </section>

        <section className="arrangement" style={{ "--timeline-width": `${960 * timelineZoom}px` } as React.CSSProperties}>
          <div className="arrangement-head">
            <div className="track-heading">
              <span className="track-heading-label">TRACKS <b>{tracks.length}</b></span>
              <div className="timeline-zoom" aria-label="Timeline zoom controls">
                <button type="button" aria-label="Zoom out" title="Zoom out" disabled={timelineZoom <= 0.75} onClick={() => setTimelineZoom(value => Math.max(0.75, Number((value - 0.25).toFixed(2))))}><Minus size={12} /></button>
                <span>{Math.round(timelineZoom * 100)}%</span>
                <button type="button" aria-label="Zoom in" title="Zoom in" disabled={timelineZoom >= 3} onClick={() => setTimelineZoom(value => Math.min(3, Number((value + 0.25).toFixed(2))))}><Plus size={12} /></button>
              </div>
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
                    <span className="track-color" style={{ background: track.color }} />
                    <b>{track.name}</b>
                    <span className="track-kind">{track.type.toUpperCase()}</span>
                  </div>
                  <details className="track-options">
                    <summary aria-label={track.name + ' track controls'}>Track controls <span>▾</span></summary>
                    <div className="track-options-panel">
                      <button className={track.muted ? 'mini-toggle on' : 'mini-toggle'} onClick={e => { e.stopPropagation(); updateTrack(track.id, { muted: !track.muted }); }}>M · Mute</button>
                      <button className={track.solo ? 'mini-toggle solo-on' : 'mini-toggle'} onClick={e => { e.stopPropagation(); updateTrack(track.id, { solo: !track.solo }); }}>S · Solo</button>
                      <button className={track.armed ? 'mini-toggle armed-on' : 'mini-toggle'} onClick={e => { e.stopPropagation(); updateTrack(track.id, { armed: !track.armed }); }}><Mic size={12} /> Arm</button>
                      <button className="remove-track-option" onClick={e => { e.stopPropagation(); removeTrack(track.id); }}><Trash2 size={12} /> Remove track</button>
                    </div>
                  </details>
                </div>
                <div className="track-lane" onClick={e => {
                  const bounds = e.currentTarget.getBoundingClientRect();
                  if (bounds.width > 0) {
                    stopPlayback();
                    setPosition(Math.max(0, Math.min(duration, ((e.clientX - bounds.left) / bounds.width) * duration)));
                  }
                }}>
                  {bars.map(bar => (
                    <div className="grid-line" key={bar} />
                  ))}
                  {track.clips.map(clip => (
                    <div
                      className={selectedClip === clip.id ? 'audio-clip selected-clip' : 'audio-clip'}
                      key={clip.id}
                      onClick={e => e.stopPropagation()}
                      onPointerDown={e => {
                        e.stopPropagation();
                        setSelected(track.id);
                        setSelectedClip(clip.id);
                        const lane = e.currentTarget.parentElement;
                        clipDrag.current = { trackId: track.id, clipId: clip.id, pointerX: e.clientX, start: clip.start || 0, laneWidth: lane?.getBoundingClientRect().width || 1 };
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                      onPointerUp={e => {
                        e.stopPropagation();
                        const drag = clipDrag.current;
                        if (!drag || drag.clipId !== clip.id) return;
                        const delta = ((e.clientX - drag.pointerX) / Math.max(1, drag.laneWidth)) * duration;
                        const nextStart = Math.max(0, drag.start + delta);
                        setTracks(prev => prev.map(item => item.id !== drag.trackId ? item : { ...item, clips: item.clips.map(existing => existing.id === drag.clipId ? { ...existing, start: nextStart } : existing) }));
                        clipDrag.current = null;
                      }}
                      onPointerCancel={() => { clipDrag.current = null; }}
                      style={{
                        left: `${((clip.start || 0) / duration) * 100}%`,
                        width: `${Math.max(8, (clip.duration / duration) * 100)}%`,
                        background: `${track.color}25`,
                        borderColor: track.color,
                        touchAction: 'none',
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
              left: `calc(190px + (100% - 190px) * ${Math.min(1, position / duration)})`,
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
            <div className="panel-tabs-scroll">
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
            <button className={panel === 'recorder' ? 'active' : ''} onClick={() => { setPanel('recorder'); void refreshAudioInputs(); }}>
              <Mic size={15} /> Live recorder
            </button>
            <button className={panel === 'drums' ? 'active' : ''} onClick={() => setPanel('drums')}>
              <Disc3 size={15} /> Drum pad
            </button>
            </div>
            <button className="panel-collapse" onClick={() => setBottomPanelOpen(value => !value)} aria-expanded={bottomPanelOpen}>{bottomPanelOpen ? 'Hide panel' : 'Show panel'} <span>{bottomPanelOpen ? '⌄' : '⌃'}</span></button>
          </div>
          {bottomPanelOpen && <>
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
                    <i style={{ height: `${track.muted ? 0 : track.volume}%`, background: track.color }} />
                  </div>
                  <div className="mixer-readout"><span>VOL {track.volume}%</span><span>PAN {track.pan > 0 ? 'R' : track.pan < 0 ? 'L' : 'C'} {Math.abs(track.pan)}</span></div>
                  <details className="mixer-adjust">
                    <summary>Adjust channel <span>▾</span></summary>
                    <div className="mixer-adjust-panel">
                      <label>Volume <input aria-label={track.name + ' volume'} type="range" min="0" max="100" value={track.volume} onChange={e => updateTrack(track.id, { volume: Number(e.target.value) })} /></label>
                      <label>Pan <input aria-label={track.name + ' pan'} type="range" min="-100" max="100" value={track.pan} onChange={e => updateTrack(track.id, { pan: Number(e.target.value) })} /></label>
                      <div className="mixer-quick-toggles">
                        <button className={track.muted ? 'mini-toggle on' : 'mini-toggle'} onClick={e => { e.stopPropagation(); updateTrack(track.id, { muted: !track.muted }); }}>M</button>
                        <button className={track.solo ? 'mini-toggle solo-on' : 'mini-toggle'} onClick={e => { e.stopPropagation(); updateTrack(track.id, { solo: !track.solo }); }}>S</button>
                      </div>
                    </div>
                  </details>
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
          {panel === 'recorder' && (
            <div className="live-recorder-area">
              <div className="live-recorder-head">
                <div><b>LIVE MULTI-CHANNEL RECORDER</b><small>Record the output of a USB mixer or audio interface directly into separate arrangement tracks.</small></div>
                <span className={recording ? 'live-state recording' : 'live-state'}>{recording ? '● RECORDING' : liveInputStatus}</span>
              </div>
              <div className="recorder-controls">
                <label>Audio mixer / interface
                  <select value={selectedInput} onChange={e => setSelectedInput(e.target.value)}>
                    {inputDevices.length === 0 && <option value="">No input devices found</option>}
                    {inputDevices.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || `Audio input ${index + 1}`}</option>)}
                  </select>
                </label>
                <label>Requested channels
                  <select value={inputChannels} onChange={e => setInputChannels(Number(e.target.value))}>
                    {[1,2,4,6,8,16].map(count => <option key={count} value={count}>{count} channel(s)</option>)}
                  </select>
                </label>
                <button onClick={() => void refreshAudioInputs()}>Refresh inputs</button>
                {!recording ? <button className="primary-btn" onClick={() => void startMixerRecording()}><span className="record-dot" /> Start capture</button> : <button className="stop-capture" onClick={stopMixerRecording}><Square size={14} /> Stop & split channels</button>}
              </div>
              <p className="hint">Connect the mixer to the computer/tablet by USB or through a compatible multichannel audio interface. Actual channel count depends on the interface, operating system and browser; some devices send only a stereo mix. Use the mixer’s USB multitrack mode where available.</p>
            </div>
          )}
          {panel === 'drums' && (
            <div className="drum-area">
              <div className="drum-toolbar"><div><b>DRUM MACHINE</b><small>Tap or click a pad to play a synthesized drum sound.</small></div><label>PAD LEVEL <input aria-label="Drum pad volume" type="range" min="0" max="100" value={drumVolume} onChange={e => setDrumVolume(Number(e.target.value))} /> {drumVolume}%</label></div>
              <div className="drum-grid">
                {['Kick','Snare','Closed Hat','Open Hat','Clap','Tom','Rim','Cowbell'].map((pad, index) => (
                  <button key={pad} className={activePad === pad ? 'drum-pad pad-active' : 'drum-pad'} onPointerDown={e => { e.preventDefault(); playDrumPad(pad); }}>
                    <span>{['●','▰','✦','✧','▤','◉','◆','◌'][index]}</span><b>{pad}</b><small>PAD {index + 1}</small>
                  </button>
                ))}
              </div>
              <p className="hint">These are built-in synthesized sounds. A pattern sequencer, sample loading and recording pad hits into the timeline can be added as the next drum-machine stage.</p>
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
          </>}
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
      {libraryOpen && (
        <div className="library-backdrop" role="dialog" aria-modal="true" aria-label="HOOD PRO project library">
          <section className="library-window">
            <header className="library-header">
              <div><b>HOOD PRO LIBRARY</b><small>Projects, recordings and audio files stored on this device</small></div>
              <button className="tiny-icon" onClick={() => setLibraryOpen(false)} aria-label="Close library"><X size={20} /></button>
            </header>
            <div className="library-folders">
              {['Projects','Recordings','Live Recordings','Audio Imports','Exports','MIDI','Drum Kits','Samples','Backups'].map(folder => (
                <div className="library-folder" key={folder}><FolderOpen size={17} /><span>{folder}</span><b>{folder === 'Projects' ? savedProjects.length : libraryAssets.filter(asset => asset.folder === folder).length}</b></div>
              ))}
            </div>
            <div className="library-content">
              <div className="library-section-title">SAVED PROJECTS</div>
              {savedProjects.length === 0 && <p className="library-empty">No saved projects yet. Use the Save button to store your first complete session.</p>}
              {savedProjects.map(project => (
                <div className="library-project" key={project.id}>
                  <div className="library-project-icon"><Disc3 size={18} /></div>
                  <div className="library-project-info"><b>{project.name}</b><small>{new Date(project.savedAt).toLocaleString()} · {project.tracks?.length || 0} tracks</small></div>
                  <button onClick={() => void loadProject(project.id)}>Open</button>
                  <button className="library-delete" onClick={() => void removeSavedProject(project.id)} aria-label={'Delete '+project.name}><Trash2 size={15} /></button>
                </div>
              ))}
              <div className="library-section-title">RECENT FILES</div>
              {libraryAssets.slice(0, 30).map(asset => (
                <div className="library-asset" key={asset.id}><FileAudio size={15} /><span>{asset.name}</span><small>{asset.folder}</small></div>
              ))}
              {libraryAssets.length === 0 && <p className="library-empty">Recordings, imports and exports will appear here automatically.</p>}
            </div>
            <footer className="library-footer"><span>Stored privately in this app on this device.</span><button onClick={() => void saveProject()}><Save size={14} /> Save current project</button></footer>
          </section>
        </div>
      )}
      <div className="toast">
        <span className="toast-dot" />
        {notice}
      </div>
    </div>
  );
}

export default App;
