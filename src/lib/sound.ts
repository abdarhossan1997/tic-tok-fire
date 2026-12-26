"use client";

const STORAGE_KEY = "ttt-sound-enabled";

let ctx: AudioContext | null = null;
let enabled = true;

export function isSoundEnabled() {
  if (typeof window === "undefined") return true;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  enabled = stored === null ? true : stored === "1";
  return enabled;
}

export function setSoundEnabled(value: boolean) {
  enabled = value;
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, value ? "1" : "0");
  }
}

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

interface ToneOptions {
  freq: number;
  freqEnd?: number;
  duration?: number;
  type?: OscillatorType;
  volume?: number;
  delay?: number;
}

function tone({
  freq,
  freqEnd,
  duration = 0.12,
  type = "sine",
  volume = 0.08,
  delay = 0,
}: ToneOptions) {
  if (!enabled) return;
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + duration);
  }
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(volume, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

export const sounds = {
  move() {
    tone({ freq: 520, freqEnd: 660, duration: 0.09, type: "triangle", volume: 0.06 });
  },
  opponentMove() {
    tone({ freq: 440, freqEnd: 520, duration: 0.08, type: "sine", volume: 0.045 });
  },
  yourTurn() {
    tone({ freq: 620, duration: 0.07, type: "sine", volume: 0.05 });
    tone({ freq: 830, duration: 0.09, type: "sine", volume: 0.045, delay: 0.07 });
  },
  win() {
    [523, 659, 784, 1047].forEach((f, i) =>
      tone({ freq: f, duration: 0.22, type: "triangle", volume: 0.07, delay: i * 0.09 }),
    );
  },
  lose() {
    [392, 330, 262].forEach((f, i) =>
      tone({ freq: f, duration: 0.25, type: "sine", volume: 0.06, delay: i * 0.12 }),
    );
  },
  draw() {
    tone({ freq: 440, duration: 0.15, type: "sine", volume: 0.05 });
    tone({ freq: 440, duration: 0.15, type: "sine", volume: 0.05, delay: 0.18 });
  },
  join() {
    tone({ freq: 587, freqEnd: 880, duration: 0.15, type: "triangle", volume: 0.06 });
  },
  click() {
    tone({ freq: 700, duration: 0.05, type: "sine", volume: 0.035 });
  },
};
