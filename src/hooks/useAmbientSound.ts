import { useCallback, useEffect, useRef, useState } from 'react';

interface SoundGraph {
  ctx: AudioContext;
  master: GainNode;
}

const CHIME_NOTES = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];

/**
 * A tiny generative soundscape built with the Web Audio API: soft winter
 * wind, a warm pad and occasional bell-like chimes. No audio files needed.
 * Audio is only created after a user gesture, so autoplay policies are happy.
 */
export function useAmbientSound() {
  const [soundOn, setSoundOn] = useState(false);
  const audioRef = useRef<SoundGraph | null>(null);
  const soundOnRef = useRef(false);
  const chimeTimerRef = useRef<number | null>(null);
  const suspendTimerRef = useRef<number | null>(null);

  const buildGraph = useCallback((): SoundGraph | null => {
    const AudioCtor =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;

    let ctx: AudioContext;
    try {
      ctx = new AudioCtor();
    } catch {
      return null;
    }

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    /* -------- Wind: filtered brown noise with slow gusts -------- */
    const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < noiseData.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      noiseData[i] = last * 3.2;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 360;
    windFilter.Q.value = 0.7;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.055;

    noise.connect(windFilter).connect(windGain).connect(master);
    noise.start();

    const filterLfo = ctx.createOscillator();
    filterLfo.frequency.value = 0.07;
    const filterLfoGain = ctx.createGain();
    filterLfoGain.gain.value = 140;
    filterLfo.connect(filterLfoGain).connect(windFilter.frequency);
    filterLfo.start();

    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.11;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 0.015;
    windLfo.connect(windLfoGain).connect(windGain.gain);
    windLfo.start();

    /* -------- Pad: a quiet, slowly breathing D major chord -------- */
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 640;
    const padGain = ctx.createGain();
    padGain.gain.value = 0.045;
    padFilter.connect(padGain).connect(master);

    const padNotes: Array<{ frequency: number; gain: number; type: OscillatorType }> = [
      { frequency: 73.42, gain: 0.062, type: 'sine' },
      { frequency: 110.0, gain: 0.042, type: 'sine' },
      { frequency: 146.83, gain: 0.034, type: 'triangle' },
      { frequency: 185.0, gain: 0.022, type: 'sine' },
      { frequency: 220.0, gain: 0.02, type: 'sine' },
      { frequency: 329.63, gain: 0.008, type: 'sine' },
    ];
    for (const note of padNotes) {
      const osc = ctx.createOscillator();
      osc.type = note.type;
      osc.frequency.value = note.frequency;
      osc.detune.value = (Math.random() - 0.5) * 6;
      const gain = ctx.createGain();
      gain.gain.value = note.gain;
      osc.connect(gain).connect(padFilter);
      osc.start();
    }

    const padLfo = ctx.createOscillator();
    padLfo.frequency.value = 0.05;
    const padLfoGain = ctx.createGain();
    padLfoGain.gain.value = 0.011;
    padLfo.connect(padLfoGain).connect(padGain.gain);
    padLfo.start();

    return { ctx, master };
  }, []);

  const playNote = useCallback(
    (graph: SoundGraph, frequency: number, start: number, pan: number, volume = 1) => {
      const { ctx, master } = graph;
      const noteGain = ctx.createGain();
      noteGain.gain.setValueAtTime(0.0001, start);
      noteGain.gain.exponentialRampToValueAtTime(0.085 * volume, start + 0.045);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, start + 3.9);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      osc.connect(noteGain);

      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.value = frequency * 2.003;
      const shimmerGain = ctx.createGain();
      shimmerGain.gain.value = 0.14;
      shimmer.connect(shimmerGain).connect(noteGain);

      let output: AudioNode = noteGain;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        noteGain.connect(panner);
        output = panner;
      }
      output.connect(master);

      osc.start(start);
      shimmer.start(start);
      osc.stop(start + 4.1);
      shimmer.stop(start + 4.1);
    },
    [],
  );

  const playChime = useCallback(
    (graph: SoundGraph, notes = 1) => {
      if (graph.ctx.state !== 'running') return;
      const now = graph.ctx.currentTime + 0.05;
      for (let i = 0; i < notes; i += 1) {
        const frequency = CHIME_NOTES[Math.floor(Math.random() * CHIME_NOTES.length)];
        const pan = Math.round((Math.random() * 2 - 1) * 80) / 100;
        playNote(graph, frequency, now + i * 0.34, pan, i === 0 ? 1 : 0.72);
      }
    },
    [playNote],
  );

  const scheduleChime = useCallback(() => {
    const delay = 2900 + Math.random() * 3300;
    chimeTimerRef.current = window.setTimeout(() => {
      chimeTimerRef.current = null;
      const graph = audioRef.current;
      if (!soundOnRef.current || !graph) return;
      playChime(graph, Math.random() < 0.3 ? 2 : 1);
      scheduleChime();
    }, delay);
  }, [playChime]);

  const toggleSound = useCallback(async () => {
    // ---- Turn off ----
    if (soundOnRef.current) {
      soundOnRef.current = false;
      setSoundOn(false);
      if (chimeTimerRef.current) {
        window.clearTimeout(chimeTimerRef.current);
        chimeTimerRef.current = null;
      }
      const graph = audioRef.current;
      if (graph) {
        const now = graph.ctx.currentTime;
        graph.master.gain.cancelScheduledValues(now);
        graph.master.gain.setValueAtTime(graph.master.gain.value, now);
        graph.master.gain.linearRampToValueAtTime(0, now + 0.35);
        suspendTimerRef.current = window.setTimeout(() => {
          suspendTimerRef.current = null;
          if (!soundOnRef.current && graph.ctx.state === 'running') {
            graph.ctx.suspend().catch(() => undefined);
          }
        }, 460);
      }
      return;
    }

    // ---- Turn on ----
    if (suspendTimerRef.current) {
      window.clearTimeout(suspendTimerRef.current);
      suspendTimerRef.current = null;
    }

    let graph = audioRef.current;
    if (!graph) {
      graph = buildGraph();
      if (!graph) return;
      audioRef.current = graph;
    }

    try {
      if (graph.ctx.state === 'suspended') await graph.ctx.resume();
    } catch {
      return;
    }

    const now = graph.ctx.currentTime;
    graph.master.gain.cancelScheduledValues(now);
    graph.master.gain.setValueAtTime(Math.max(0.0001, graph.master.gain.value), now);
    graph.master.gain.linearRampToValueAtTime(0.26, now + 1.8);

    soundOnRef.current = true;
    setSoundOn(true);
    playChime(graph, 1);
    scheduleChime();
  }, [buildGraph, playChime, scheduleChime]);

  useEffect(() => {
    return () => {
      soundOnRef.current = false;
      if (chimeTimerRef.current) window.clearTimeout(chimeTimerRef.current);
      if (suspendTimerRef.current) window.clearTimeout(suspendTimerRef.current);
      const graph = audioRef.current;
      audioRef.current = null;
      if (graph && graph.ctx.state !== 'closed') {
        graph.ctx.close().catch(() => undefined);
      }
    };
  }, []);

  return { soundOn, toggleSound };
}
