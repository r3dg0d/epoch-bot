#!/usr/bin/env python3
"""
EPOCH soundboard generator — fully reproducible, original audio for The Next Epoch.

  * 35 procedural sound effects (15 system sounds + 20 reactions): additive/FM synthesis, filtered noise,
    glides, envelopes and a small algorithmic reverb. Every random choice is seeded per sound.
  * 35 synthetic voice lines in a fictional EPOCH voice: Kokoro-82M (local, Apache-2.0 weights) with a
    blended voice embedding (no real person's voice is cloned), then a restrained "synthetic" chain.

Mastering (every clip): DC removal, silence trim, fades, ITU-R BS.1770-4 loudness normalisation to
TARGET_LUFS, true-peak-safe limiting (4× oversampled peak estimate), clipping check. Outputs:

  assets/soundboard/masters/<category>/<slug>.wav     48 kHz 24-bit stereo masters
  assets/soundboard/optimized/<slug>.mp3              Discord-ready (≤ 512 KB, ≤ 5.2 s)
  assets/soundboard/previews/<slug>.png              waveform previews (for the gallery)
  assets/soundboard/manifest.json

Usage (inside `nix develop .#expressions`):
  python scripts/generate-soundboard.py [--only slug,slug] [--no-voice]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zlib
import struct
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "soundboard"
SR = 48_000
TARGET_LUFS = -18.0          # consistent, comfortable playback level
TRUE_PEAK_DB = -1.5          # dBTP ceiling
MAX_SECONDS = 5.2            # Discord soundboard limit
MAX_BYTES = 512_000          # Discord soundboard limit ("512kb")
VOICE_BLEND = (("am_michael", 0.55), ("af_nova", 0.25), ("am_onyx", 0.20))  # fictional EPOCH voice
VOICE_SPEED = 0.94

# ── Synthesis primitives ─────────────────────────────────────────────────────────


def t_of(dur: float) -> np.ndarray:
    return np.arange(int(dur * SR)) / SR


def note(name: str) -> float:
    names = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
    p, o = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((names[p] + 12 * (o + 1) - 69) / 12)


def env_ad(n: int, attack: float, decay: float, curve: float = 4.0) -> np.ndarray:
    """Attack (linear, s) then exponential decay to silence over `decay` seconds."""
    a = max(1, int(attack * SR))
    e = np.ones(n)
    e[: min(a, n)] = np.linspace(0, 1, min(a, n))
    if n > a:
        tt = np.arange(n - a) / SR
        e[a:] = np.exp(-curve * tt / max(decay, 1e-3))
    return e


def env_asr(n: int, attack: float, release: float) -> np.ndarray:
    e = np.ones(n)
    a, r = int(attack * SR), int(release * SR)
    if a:
        e[:a] = np.linspace(0, 1, a) ** 2
    if r:
        e[-r:] *= np.linspace(1, 0, r) ** 2
    return e


def osc(freq, dur: float, shape: str = "sine", phase: float = 0.0) -> np.ndarray:
    """Oscillator; `freq` may be a scalar or a per-sample array (glides). Band-limited via additive partials."""
    n = int(dur * SR)
    f = np.full(n, freq, dtype=float) if np.isscalar(freq) else np.asarray(freq, dtype=float)[:n]
    ph = 2 * np.pi * np.cumsum(f) / SR + phase
    if shape == "sine":
        return np.sin(ph)
    out = np.zeros(n)
    k_max = 24
    for k in range(1, k_max + 1):
        if shape == "square" and k % 2 == 0:
            continue
        amp = 1 / k if shape in ("saw", "square") else (1 / k**2 if k % 2 else 0)
        if shape == "tri":
            amp *= (-1) ** ((k - 1) // 2)
        mask = (f * k) < SR * 0.45  # band-limit
        out += amp * np.sin(k * ph) * mask
    return out / (np.max(np.abs(out)) + 1e-9)


def bell(freq: float, dur: float, decay: float = 1.2, bright: float = 1.0) -> np.ndarray:
    """Additive glassy bell (slightly inharmonic partials, higher partials decay faster)."""
    n = int(dur * SR)
    out = np.zeros(n)
    for ratio, amp, dk in ((1, 1, 1), (2.0, 0.42 * bright, 0.7), (3.01, 0.22 * bright, 0.5), (4.16, 0.12 * bright, 0.35), (5.43, 0.06 * bright, 0.25)):
        if freq * ratio > SR * 0.45:
            continue
        out += amp * osc(freq * ratio, dur) * env_ad(n, 0.002, decay * dk)
    return out


def fm(carrier: float, ratio: float, index: float, dur: float, decay: float = 0.6, idx_decay: float = 0.3) -> np.ndarray:
    n = int(dur * SR)
    t = t_of(dur)
    ie = index * env_ad(n, 0.001, idx_decay)
    mod = np.sin(2 * np.pi * carrier * ratio * t) * ie
    return np.sin(2 * np.pi * carrier * t + mod) * env_ad(n, 0.003, decay)


def noise(dur: float, rng: np.random.Generator) -> np.ndarray:
    return rng.standard_normal(int(dur * SR))


def bandpass(x: np.ndarray, lo: float, hi: float, order: int = 4) -> np.ndarray:
    sos = signal.butter(order, [lo, min(hi, SR * 0.45)], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def lowpass(x: np.ndarray, fc: float, order: int = 4) -> np.ndarray:
    return signal.sosfilt(signal.butter(order, min(fc, SR * 0.45), btype="low", fs=SR, output="sos"), x)


def highpass(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    return signal.sosfilt(signal.butter(order, fc, btype="high", fs=SR, output="sos"), x)


def sweep_filter(x: np.ndarray, f0: float, f1: float, q: float = 2.0, kind: str = "lp") -> np.ndarray:
    """Time-varying state-variable filter (exponential cutoff sweep f0 → f1)."""
    n = len(x)
    fc = f0 * (f1 / f0) ** (np.arange(n) / max(1, n - 1))
    g = np.tan(np.pi * np.clip(fc, 20, SR * 0.45) / SR)
    k = 1 / q
    y = np.zeros(n)
    ic1 = ic2 = 0.0
    for i in range(n):
        gi = g[i]
        a1 = 1 / (1 + gi * (gi + k))
        v3 = x[i] - ic2
        v1 = a1 * ic1 + gi * a1 * v3
        v2 = ic2 + gi * v1
        ic1 = 2 * v1 - ic1
        ic2 = 2 * v2 - ic2
        y[i] = v2 if kind == "lp" else (v1 if kind == "bp" else x[i] - k * v1 - v2)
    return y


def at(buf: np.ndarray, x: np.ndarray, start: float, gain: float = 1.0) -> None:
    """Mix mono/stereo `x` into stereo `buf` at `start` seconds."""
    i = int(start * SR)
    if i >= len(buf):
        return
    x = x if x.ndim == 2 else np.stack([x, x], axis=1)
    m = min(len(x), len(buf) - i)
    buf[i : i + m] += gain * x[:m]


def pan(x: np.ndarray, p: float) -> np.ndarray:
    """Equal-power pan, p in [-1, 1]."""
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1)


def reverb(x: np.ndarray, mix: float = 0.25, size: float = 1.0, damp: float = 6000) -> np.ndarray:
    """Small stereo Schroeder/Freeverb-style reverb (parallel combs → series allpasses)."""
    st = x if x.ndim == 2 else np.stack([x, x], axis=1)
    tail = int(1.2 * size * SR)
    pad = np.vstack([st, np.zeros((tail, 2))])
    out = np.zeros_like(pad)
    combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
    for ch in range(2):
        mono = lowpass(pad[:, ch], damp, 2)
        acc = np.zeros(len(pad))
        for j, d in enumerate(combs):
            d = int((d + 23 * ch) * size * SR / 44_100)
            fb = 0.78 + 0.02 * (j % 3)
            a = np.zeros(d + 1)
            a[0], a[d] = 1, -fb
            acc += signal.lfilter([1], a, mono)
        for d in (556, 441, 341, 225):
            d = int((d + 17 * ch) * SR / 44_100)
            b = np.zeros(d + 1)
            b[0], b[d] = -0.5, 1
            a = np.zeros(d + 1)
            a[0], a[d] = 1, -0.5
            acc = signal.lfilter(b, a, acc)
        out[:, ch] = acc / len(combs)
    return (1 - mix) * pad + mix * out * 3.0


def stereo(dur: float) -> np.ndarray:
    return np.zeros((int(dur * SR), 2))


def formant_voice(f0, dur: float, vowels: list[tuple[float, float, float]], rng) -> np.ndarray:
    """Robotic 'vocal' tone: band-limited pulse train through two formant band-passes, morphing vowels."""
    src = osc(f0, dur, "saw") + 0.02 * noise(dur, rng)
    n = len(src)
    out = np.zeros(n)
    seg = n // len(vowels)
    for i, (f1, f2, amp) in enumerate(vowels):
        s = slice(i * seg, n if i == len(vowels) - 1 else (i + 1) * seg)
        part = src[s]
        y = bandpass(part, f1 * 0.8, f1 * 1.25, 2) + 0.6 * bandpass(part, f2 * 0.85, f2 * 1.2, 2)
        out[s] = amp * y
    return out / (np.max(np.abs(out)) + 1e-9)


# ── Sound designs ─────────────────────────────────────────────────────────────────

@dataclass
class Sound:
    slug: str
    name: str            # Discord name (2–32 chars)
    category: str        # system | reaction | voice
    description: str
    emoji: str | None    # EPOCH custom emoji name (resolved live at install time)
    unicode: str         # fallback standard emoji
    priority: int        # 1 = essential … 3 = complete
    text: str | None = None
    build: object = None
    seed: int = 0
    meta: dict = field(default_factory=dict)


SOUNDS: list[Sound] = []


def sound(slug, name, category, description, emoji, unicode, priority, seed=0):
    def deco(fn):
        SOUNDS.append(Sound(slug, name, category, description, emoji, unicode, priority, build=fn, seed=seed or (zlib.crc32(slug.encode()) & 0xFFFF)))
        return fn
    return deco


# System sounds -------------------------------------------------------------------

@sound("epoch-online", "Epoch Online", "system", "Elegant system start-up chime", "ein_online", "🟢", 1)
def _(rng):
    b = stereo(2.6)
    for i, nn in enumerate(["C5", "G5", "D6", "E6", "B6"]):
        at(b, pan(bell(note(nn), 2.0, 1.4, 0.8), -0.5 + i * 0.25), 0.08 * i, 0.32)
    sub = osc(note("C3"), 1.6) * env_asr(int(1.6 * SR), 0.5, 1.0)
    at(b, sub, 0.0, 0.25)
    at(b, highpass(noise(1.2, rng), 6000) * env_ad(int(1.2 * SR), 0.4, 0.5) * 0.04, 0.0)
    return reverb(b, 0.3, 1.1)


@sound("epoch-offline", "Epoch Offline", "system", "Soft descending shutdown tone", "ein_offline", "⚫", 2)
def _(rng):
    b = stereo(2.0)
    for i, nn in enumerate(["B5", "G5", "D5", "G4"]):
        at(b, pan(bell(note(nn), 1.5, 1.0, 0.6), 0.4 - i * 0.25), 0.12 * i, 0.3)
    drone = osc(np.linspace(note("G3"), note("G2"), int(1.4 * SR)), 1.4, "tri") * env_asr(int(1.4 * SR), 0.05, 1.0)
    at(b, lowpass(drone, 900), 0.1, 0.25)
    return reverb(b, 0.28, 1.0)


@sound("initialize", "Initialize", "system", "Futuristic initialization sequence", "epoch", "⚙️", 2)
def _(rng):
    b = stereo(2.8)
    scale = [note(x) for x in ("C6", "D6", "G6", "A6", "C7", "E6")]
    t, gap = 0.0, 0.11
    while t < 1.25:
        f = scale[rng.integers(len(scale))]
        at(b, pan(fm(f, 2.0, 1.5, 0.08, 0.04, 0.02), rng.uniform(-0.7, 0.7)), t, 0.18)
        t += gap
        gap = max(0.028, gap * 0.86)
    for i, nn in enumerate(["C4", "G4", "D5", "E5", "B5"]):
        at(b, bell(note(nn), 1.5, 1.1, 0.7), 1.3 + 0.025 * i, 0.22)
    at(b, osc(note("C2"), 1.2) * env_ad(int(1.2 * SR), 0.01, 0.6), 1.3, 0.3)
    return reverb(b, 0.25, 1.0)


@sound("verified", "Verified", "system", "Clean verification confirmation", "epoch_verified", "✅", 1)
def _(rng):
    b = stereo(1.4)
    at(b, pan(bell(note("E6"), 0.9, 0.7), -0.2), 0.0, 0.45)
    at(b, pan(bell(note("B6"), 1.2, 0.9), 0.2), 0.11, 0.45)
    return reverb(b, 0.22, 0.8)


@sound("access-granted", "Access Granted", "system", "Sophisticated authorization sound", "confirmed", "🔓", 2)
def _(rng):
    b = stereo(1.9)
    w = sweep_filter(noise(0.45, rng), 400, 6000, 1.5, "bp") * env_asr(int(0.45 * SR), 0.3, 0.15)
    at(b, w, 0.0, 0.09)
    for i, nn in enumerate(["G5", "C6", "E6"]):
        at(b, pan(fm(note(nn), 1.0, 0.8, 0.5, 0.35, 0.2), -0.3 + 0.3 * i), 0.3 + 0.08 * i, 0.3)
    for nn in ("C5", "E5", "G5", "C6"):
        at(b, bell(note(nn), 1.3, 1.0, 0.5), 0.56, 0.15)
    return reverb(b, 0.25, 0.9)


@sound("access-denied", "Access Denied", "system", "Restrained digital rejection sound", "si_disapprove", "🔒", 2)
def _(rng):
    b = stereo(1.1)
    for i, nn in enumerate(["D#4", "D4"]):
        n_ = int(0.22 * SR)
        tone = lowpass(osc(note(nn), 0.22, "square"), 2200) * env_asr(n_, 0.005, 0.06)
        at(b, tone, 0.18 * i, 0.32)
    return reverb(b, 0.12, 0.6)


@sound("processing", "Processing", "system", "Brief computational activity", "ein_processing", "⏳", 2)
def _(rng):
    b = stereo(1.8)
    pent = [note(x) for x in ("A5", "C6", "D6", "E6", "G6", "A6")]
    for i in range(22):
        t = i * 0.062 + rng.uniform(0, 0.015)
        at(b, pan(osc(pent[rng.integers(6)], 0.045) * env_ad(int(0.045 * SR), 0.002, 0.03), rng.uniform(-0.8, 0.8)), t, 0.16)
    hum = lowpass(osc(110, 1.5, "saw"), 400) * env_asr(int(1.5 * SR), 0.2, 0.4)
    at(b, hum, 0.0, 0.08)
    return reverb(b, 0.18, 0.7)


@sound("analysis-complete", "Analysis Complete", "system", "Positive analytical completion tone", "ein_analyzing", "📊", 2)
def _(rng):
    b = stereo(2.2)
    for i in range(9):
        at(b, pan(fm(note("E6") * (1 + 0.06 * (i % 3)), 3.0, 1.0, 0.06, 0.04, 0.02), rng.uniform(-0.6, 0.6)), i * 0.055, 0.14)
    for nn, p in (("A5", -0.3), ("E6", 0.3), ("A6", 0.0)):
        at(b, pan(bell(note(nn), 1.5, 1.2, 0.7), p), 0.55, 0.28)
    return reverb(b, 0.25, 0.9)


@sound("breakthrough", "Breakthrough", "system", "Short cinematic discovery notification", "breakthrough", "💡", 1)
def _(rng):
    b = stereo(3.6)
    riser = sweep_filter(noise(1.1, rng), 300, 9000, 3.0, "bp") * np.linspace(0, 1, int(1.1 * SR)) ** 2
    at(b, riser, 0.0, 0.12)
    rise_tone = osc(np.geomspace(note("C4"), note("C5"), int(1.1 * SR)), 1.1, "saw")
    at(b, lowpass(rise_tone, 3000) * np.linspace(0, 1, int(1.1 * SR)) ** 3, 0.0, 0.08)
    impact = osc(np.geomspace(90, 38, int(1.0 * SR)), 1.0) * env_ad(int(1.0 * SR), 0.003, 0.6)
    at(b, impact, 1.1, 0.55)
    for i, nn in enumerate(["C5", "G5", "C6", "D6", "G6"]):
        at(b, pan(bell(note(nn), 2.3, 1.8, 0.9), -0.6 + 0.3 * i), 1.1 + 0.015 * i, 0.2)
    return reverb(b, 0.32, 1.3)


@sound("intelligence-alert", "Intelligence Alert", "system", "Distinctive research alert", "breakthrough_alert", "📡", 2)
def _(rng):
    b = stereo(2.0)
    motif = ["G5", "D6", "A5", "E6"]
    for rep in range(2):
        for i, nn in enumerate(motif):
            at(b, pan(fm(note(nn), 2.0, 2.2, 0.2, 0.16, 0.08), -0.4 + 0.27 * i), rep * 0.62 + i * 0.12, 0.3 - 0.08 * rep)
    return reverb(b, 0.22, 0.9)


@sound("system-error", "System Error", "system", "Controlled digital malfunction", "ein_warning", "⚠️", 2)
def _(rng):
    b = stereo(1.3)
    base = lowpass(osc(note("A4"), 0.09, "square"), 3000) * env_asr(int(0.09 * SR), 0.002, 0.01)
    for i in range(5):
        crushed = np.round(base * (8 - i)) / (8 - i)
        at(b, pan(crushed, (-1) ** i * 0.3), i * 0.075, 0.18)
    drop = osc(np.geomspace(note("A4"), note("A2"), int(0.45 * SR)), 0.45, "tri") * env_ad(int(0.45 * SR), 0.005, 0.3)
    at(b, lowpass(drop, 1800), 0.42, 0.35)
    return reverb(b, 0.12, 0.6)


@sound("transmission", "Transmission", "system", "Futuristic communications signal", "ein_scanning", "📶", 3)
def _(rng):
    b = stereo(2.2)
    t = 0.0
    for i in range(14):
        f = 1200 if rng.random() < 0.5 else 1800
        d = 0.05
        at(b, pan(osc(f, d) * env_asr(int(d * SR), 0.004, 0.01), 0.3 * np.sin(i)), 0.25 + t, 0.1)
        t += d + 0.012
    carrier = osc(note("E5"), 2.0) * env_asr(int(2.0 * SR), 0.15, 0.4) * (0.6 + 0.4 * np.sin(2 * np.pi * 6 * t_of(2.0)))
    at(b, carrier, 0.0, 0.08)
    at(b, bell(note("B6"), 0.8, 0.6), 1.35, 0.25)
    return reverb(b, 0.2, 0.8)


@sound("neural-link", "Neural Link", "system", "Synthetic neural connection sound", "neural_network", "🧠", 2)
def _(rng):
    b = stereo(2.3)
    n_ = int(1.2 * SR)
    a = osc(np.geomspace(note("C5") * 0.8, note("C5"), n_), 1.2) * env_asr(n_, 0.2, 0.05)
    c = osc(np.geomspace(note("C5") * 1.25, note("C5") * 1.003, n_), 1.2) * env_asr(n_, 0.2, 0.05)
    at(b, pan(a, -0.6), 0, 0.22)
    at(b, pan(c, 0.6), 0, 0.22)
    for nn in ("C5", "G5", "C6"):
        at(b, bell(note(nn), 1.1, 1.0, 0.8), 1.2, 0.22)
    at(b, osc(note("C3"), 0.9) * env_ad(int(0.9 * SR), 0.01, 0.5), 1.2, 0.25)
    return reverb(b, 0.28, 1.0)


@sound("singularity", "Singularity", "system", "Rising tones converging into a deep impact", "singularity", "🌀", 1)
def _(rng):
    b = stereo(4.2)
    n_ = int(2.2 * SR)
    target = note("C5")
    for i, start in enumerate((note("C3"), note("G3"), note("E4"), note("C6"), note("G6"))):
        f = np.geomspace(start, target, n_)
        v = lowpass(osc(f, 2.2, "saw"), 2500) * np.linspace(0.2, 1, n_) ** 2
        at(b, pan(v, -0.8 + 0.4 * i), 0, 0.045)
    impact = osc(np.geomspace(70, 30, int(1.6 * SR)), 1.6) * env_ad(int(1.6 * SR), 0.004, 1.0)
    at(b, impact, 2.2, 0.6)
    at(b, lowpass(noise(0.6, rng), 500) * env_ad(int(0.6 * SR), 0.002, 0.3), 2.2, 0.12)
    at(b, bell(target, 1.8, 1.6, 0.6), 2.2, 0.25)
    return reverb(b, 0.3, 1.4)


@sound("ascension", "Ascension", "system", "Elegant ascending harmonic progression", "ascension", "🌅", 2)
def _(rng):
    b = stereo(3.6)
    f0 = note("C3")
    for k in range(1, 11):
        n_ = int(1.6 * SR)
        tone = osc(f0 * k, 1.6) * env_asr(n_, 0.25, 0.9)
        at(b, pan(tone, np.sin(k) * 0.6), 0.16 * (k - 1), 0.11 / (1 + 0.15 * k))
    return reverb(b, 0.4, 1.4)


# Reactions -----------------------------------------------------------------------

@sound("robot-laugh", "Robot Laugh", "reaction", "Synthetic laughter", "si_laugh", "😂", 1)
def _(rng):
    b = stereo(1.6)
    for i in range(5):
        d = 0.13
        f0 = 260 - i * 14
        syl = formant_voice(f0 * (1 + 0.05 * np.sin(np.linspace(0, 3, int(d * SR)))), d, [(750, 1200, 1.0)], rng)
        at(b, syl * env_asr(int(d * SR), 0.01, 0.05), 0.02 + i * 0.2, 0.45)
    return reverb(b, 0.15, 0.6)


@sound("robot-cry", "Robot Cry", "reaction", "Wavering synthetic sob", "si_sad", "😢", 2)
def _(rng):
    b = stereo(2.1)
    for i, (s, e) in enumerate(((440, 330), (392, 262))):
        d = 0.8
        f = np.geomspace(s, e, int(d * SR)) * (1 + 0.025 * np.sin(2 * np.pi * 7 * t_of(d)))
        v = formant_voice(f, d, [(600, 1000, 1.0), (450, 900, 0.9)], rng)
        at(b, v * env_asr(int(d * SR), 0.06, 0.25), i * 0.85, 0.4)
    return reverb(b, 0.25, 0.9)


@sound("robot-gasp", "Robot Gasp", "reaction", "Quick synthetic gasp", "si_shocked", "😮", 2)
def _(rng):
    b = stereo(0.9)
    g_ = sweep_filter(noise(0.28, rng), 700, 3500, 3, "bp") * env_asr(int(0.28 * SR), 0.12, 0.05)
    at(b, g_, 0.0, 0.5)
    at(b, fm(note("A6"), 1.5, 1.0, 0.25, 0.18, 0.08), 0.24, 0.22)
    return reverb(b, 0.15, 0.6)


@sound("robot-confusion", "Robot Confused", "reaction", "Puzzled synthetic bloops", "thinking_si", "❓", 2)
def _(rng):
    b = stereo(1.5)
    for i, (s, e) in enumerate(((400, 520), (520, 380), (380, 700))):
        d = 0.22 if i < 2 else 0.35
        tone = osc(np.geomspace(s, e, int(d * SR)) * (1 + 0.03 * np.sin(2 * np.pi * 11 * t_of(d))), d, "tri")
        at(b, pan(tone * env_asr(int(d * SR), 0.01, 0.06), -0.3 + 0.3 * i), i * 0.3, 0.3)
    return reverb(b, 0.15, 0.6)


@sound("robot-disappointment", "Robot Disappointed", "reaction", "Descending 'wah-wah' of mild regret", "skepticism", "😞", 2)
def _(rng):
    b = stereo(1.9)
    for i, (s, e) in enumerate(((330, 311), (294, 262))):
        d = 0.42 if i == 0 else 0.8
        f = np.geomspace(s, e, int(d * SR)) * (1 + (0.02 * np.sin(2 * np.pi * 5 * t_of(d)) if i else 0))
        v = formant_voice(f, d, [(400, 800, 0.8), (750, 1150, 1.0)], rng)
        at(b, v * env_asr(int(d * SR), 0.03, 0.2), i * 0.48, 0.4)
    return reverb(b, 0.2, 0.7)


@sound("robot-celebration", "Robot Celebration", "reaction", "Joyful arpeggio with digital confetti", "si_approve", "🎉", 1)
def _(rng):
    b = stereo(2.2)
    for i, nn in enumerate(["C5", "E5", "G5", "C6", "E6", "G6", "C7"]):
        at(b, pan(fm(note(nn), 2.0, 1.2, 0.3, 0.25, 0.1), -0.6 + 0.2 * i), i * 0.06, 0.24)
    for _ in range(40):
        f = rng.uniform(3000, 9000)
        at(b, pan(osc(f, 0.03) * env_ad(int(0.03 * SR), 0.001, 0.02), rng.uniform(-1, 1)), rng.uniform(0.35, 1.4), 0.06)
    for nn in ("C5", "G5", "E6"):
        at(b, bell(note(nn), 1.3, 1.1, 0.6), 0.45, 0.15)
    return reverb(b, 0.22, 0.9)


@sound("digital-facepalm", "Digital Facepalm", "reaction", "Soft thud and a descending bwoop", "si_facepalm", "🤦", 2)
def _(rng):
    b = stereo(1.2)
    thud = lowpass(noise(0.12, rng), 400) * env_ad(int(0.12 * SR), 0.002, 0.06)
    at(b, thud, 0.0, 0.8)
    at(b, osc(np.geomspace(140, 70, int(0.15 * SR)), 0.15) * env_ad(int(0.15 * SR), 0.002, 0.1), 0.0, 0.4)
    bw = osc(np.geomspace(700, 180, int(0.55 * SR)), 0.55, "tri") * env_asr(int(0.55 * SR), 0.02, 0.2)
    at(b, lowpass(bw, 2000), 0.25, 0.3)
    return reverb(b, 0.15, 0.6)


@sound("dramatic-discovery", "Dramatic Discovery", "reaction", "Three cinematic hits — dun, dun, DUN", "research", "🔬", 2)
def _(rng):
    b = stereo(3.0)
    for i, (nn, d, gn) in enumerate((("D3", 0.3, 0.45), ("F3", 0.3, 0.45), ("C#3", 1.6, 0.6))):
        n_ = int(d * SR)
        brass = lowpass(osc(note(nn), d, "saw") + 0.6 * osc(note(nn) * 2, d, "saw"), 1800) * env_asr(n_, 0.01, min(0.25, d * 0.6))
        at(b, brass, [0, 0.38, 0.82][i], gn * 0.4)
        at(b, osc(np.geomspace(80, 40, int(0.5 * SR)), 0.5) * env_ad(int(0.5 * SR), 0.003, 0.3), [0, 0.38, 0.82][i], gn * 0.5)
    return reverb(b, 0.3, 1.2)


@sound("futuristic-applause", "Futuristic Applause", "reaction", "Applause rendered as granular digital claps", "progress", "👏", 2)
def _(rng):
    b = stereo(2.8)
    for _ in range(260):
        t = rng.beta(2, 2.6) * 2.3
        grain = bandpass(noise(0.025, rng), 1500, 6500, 2) * env_ad(int(0.025 * SR), 0.0005, 0.012)
        at(b, pan(grain, rng.uniform(-0.9, 0.9)), t, 0.22)
    for i, nn in enumerate(["G5", "C6", "E6"]):
        at(b, bell(note(nn), 1.2, 1.0, 0.5), 0.6 + 0.4 * i, 0.08)
    return reverb(b, 0.3, 1.0)


@sound("computational-overload", "Computational Overload", "reaction", "Rising whine and frantic arpeggios that cut out", "neural_activity", "🤯", 2)
def _(rng):
    b = stereo(2.4)
    d = 1.7
    whine = osc(np.geomspace(400, 2400, int(d * SR)), d, "saw")
    at(b, lowpass(whine, 3500) * np.linspace(0.1, 1, int(d * SR)) ** 2, 0, 0.12)
    t, gap = 0.0, 0.12
    while t < d:
        at(b, pan(osc(note("C5") * 2 ** (rng.integers(0, 24) / 12), 0.04) * env_ad(int(0.04 * SR), 0.001, 0.03), rng.uniform(-1, 1)), t, 0.15)
        t += gap
        gap = max(0.02, gap * 0.9)
    at(b, osc(np.geomspace(300, 60, int(0.5 * SR)), 0.5, "tri") * env_ad(int(0.5 * SR), 0.002, 0.3), d + 0.05, 0.3)
    return reverb(b, 0.2, 0.8)


@sound("scientific-failure", "Scientific Failure", "reaction", "A sad four-note synthetic slide", "retracted", "📉", 2)
def _(rng):
    b = stereo(2.6)
    notes_ = [(note("G4"), 0.32), (note("F#4"), 0.32), (note("F4"), 0.32), (note("E4"), 1.1)]
    t = 0.0
    for i, (f, d) in enumerate(notes_):
        ff = np.full(int(d * SR), f)
        if i == 3:
            ff *= 1 + 0.03 * np.sin(2 * np.pi * 5 * t_of(d)) * np.linspace(0, 1, len(ff))
            ff *= np.geomspace(1, 0.94, len(ff))
        v = formant_voice(ff, d, [(500, 900, 1.0)], rng)
        at(b, v * env_asr(int(d * SR), 0.02, 0.12 if i < 3 else 0.4), t, 0.38)
        t += d + 0.04
    return reverb(b, 0.2, 0.8)


@sound("neural-brain-freeze", "Neural Brain Freeze", "reaction", "Crystalline tones frozen mid-thought", "big_brain", "🥶", 3)
def _(rng):
    b = stereo(2.0)
    for i in range(6):
        at(b, pan(bell(note("E7") * (1 + 0.02 * i), 0.9, 0.5, 1.2), rng.uniform(-0.8, 0.8)), i * 0.07, 0.15)
    frozen = bell(note("B6"), 0.08, 1.0)
    for i in range(7):
        at(b, frozen * env_asr(len(frozen), 0.001, 0.02), 0.5 + i * 0.08, 0.2)
    at(b, sweep_filter(noise(0.8, rng), 8000, 2000, 2, "bp") * env_asr(int(0.8 * SR), 0.01, 0.6), 1.0, 0.08)
    return reverb(b, 0.35, 1.0, 9000)


@sound("suspenseful-reveal", "Suspenseful Reveal", "reaction", "Swelling drone that resolves into a reveal", "ein_research", "🫣", 3)
def _(rng):
    b = stereo(3.6)
    d = 2.2
    tr = 0.6 + 0.4 * np.sin(2 * np.pi * np.linspace(3, 9, int(d * SR)) * t_of(d))
    drone = lowpass(osc(note("D2"), d, "saw") + osc(note("D#2") * 1.002, d, "saw"), 700) * np.linspace(0, 1, int(d * SR)) ** 2 * tr
    at(b, drone, 0, 0.18)
    for i, nn in enumerate(["D5", "A5", "D6", "F#6"]):
        at(b, pan(bell(note(nn), 1.4, 1.3, 0.7), -0.4 + 0.27 * i), d + 0.02 * i, 0.22)
    return reverb(b, 0.3, 1.2)


@sound("galactic-success", "Galactic Success", "reaction", "A wide cosmic chord bloom", "space", "🌌", 2)
def _(rng):
    b = stereo(3.4)
    for i, nn in enumerate(["C3", "G3", "D4", "E4", "B4", "D5", "G5"]):
        n_ = int(2.8 * SR)
        pad = (osc(note(nn), 2.8) + 0.3 * osc(note(nn) * 1.003, 2.8, "tri")) * env_asr(n_, 0.6, 1.5)
        at(b, pan(pad, -0.7 + 0.23 * i), 0.0, 0.08)
    for _ in range(30):
        at(b, pan(bell(rng.uniform(2500, 6000), 0.5, 0.4, 0.3), rng.uniform(-1, 1)), rng.uniform(0.3, 2.2), 0.03)
    return reverb(b, 0.4, 1.5)


@sound("tiny-robot-scream", "Tiny Robot Scream", "reaction", "A very small, very brief synthetic squeal", "si_shocked", "😱", 2)
def _(rng):
    b = stereo(0.9)
    d = 0.55
    f = np.geomspace(900, 1500, int(d * SR)) * (1 + 0.06 * np.sin(2 * np.pi * 18 * t_of(d)))
    v = formant_voice(f, d, [(1000, 2400, 1.0)], rng)
    at(b, v * env_asr(int(d * SR), 0.02, 0.15), 0.02, 0.22)
    return reverb(b, 0.12, 0.5)


@sound("digital-bonk", "Digital Bonk", "reaction", "Resonant digital bonk with a little boing", "si_peek", "🔨", 1)
def _(rng):
    b = stereo(0.9)
    knock = bandpass(noise(0.04, rng), 600, 1800, 2) * env_ad(int(0.04 * SR), 0.0005, 0.02)
    at(b, knock, 0.0, 0.9)
    body = sum(osc(f, 0.3) * env_ad(int(0.3 * SR), 0.001, d) for f, d in ((520, 0.12), (1340, 0.06), (2210, 0.04)))
    at(b, body, 0.0, 0.3)
    boing = osc(np.geomspace(300, 180, int(0.4 * SR)) * (1 + 0.08 * np.sin(2 * np.pi * 14 * t_of(0.4))), 0.4, "tri")
    at(b, boing * env_ad(int(0.4 * SR), 0.005, 0.25), 0.05, 0.25)
    return reverb(b, 0.1, 0.5)


@sound("hopium-activated", "Hopium Activated", "reaction", "Bubbly rising bloops into a bright major chord", "hopium", "🌈", 2)
def _(rng):
    b = stereo(2.0)
    for i in range(9):
        f0 = note("C5") * 2 ** (i / 9)
        d = 0.09
        at(b, pan(osc(np.geomspace(f0, f0 * 1.5, int(d * SR)), d) * env_ad(int(d * SR), 0.005, 0.06), rng.uniform(-0.6, 0.6)), i * 0.07, 0.22)
    for nn in ("C5", "E5", "G5", "C6"):
        at(b, bell(note(nn), 1.3, 1.2, 0.6), 0.68, 0.17)
    return reverb(b, 0.25, 0.9)


@sound("copium-activated", "Copium Activated", "reaction", "A wobbly, detuned inhale of reassurance", "copium", "😮‍💨", 2)
def _(rng):
    b = stereo(2.1)
    inh = sweep_filter(noise(0.6, rng), 500, 2500, 2.5, "bp") * env_asr(int(0.6 * SR), 0.4, 0.1)
    at(b, inh, 0.0, 0.25)
    d = 1.3
    for i, nn in enumerate(["A3", "C4", "E4"]):
        wob = 1 + 0.012 * np.sin(2 * np.pi * (3 + i) * t_of(d))
        tone = lowpass(osc(note(nn) * wob * np.geomspace(1, 0.97, int(d * SR)), d, "tri"), 1500)
        at(b, pan(tone * env_asr(int(d * SR), 0.1, 0.5), -0.5 + 0.5 * i), 0.55, 0.15)
    return reverb(b, 0.3, 1.0)


@sound("acceleration-boost", "Acceleration Boost", "reaction", "Rising engine sweep with a doppler whoosh", "accelerate", "🚀", 1)
def _(rng):
    b = stereo(2.2)
    d = 1.5
    f = np.geomspace(55, 220, int(d * SR))
    eng = lowpass(osc(f, d, "saw") + 0.5 * osc(f * 1.5, d, "saw"), 1600) * np.linspace(0.2, 1, int(d * SR))
    at(b, eng, 0, 0.18)
    w = sweep_filter(noise(1.0, rng), 300, 7000, 1.2, "bp") * env_asr(int(1.0 * SR), 0.7, 0.3)
    pn = np.linspace(-1, 1, len(w))
    at(b, np.stack([w * np.cos((pn + 1) * np.pi / 4), w * np.sin((pn + 1) * np.pi / 4)], axis=1), 0.8, 0.2)
    at(b, bell(note("G6"), 0.6, 0.5), 1.5, 0.15)
    return reverb(b, 0.2, 0.8)


@sound("mission-accomplished", "Mission Accomplished", "reaction", "A short synthetic fanfare", "epoch_gold", "🏆", 2)
def _(rng):
    b = stereo(2.8)
    seq = [("G4", 0.14), ("C5", 0.14), ("E5", 0.14), ("G5", 1.3)]
    t = 0.0
    for nn, d in seq:
        n_ = int(d * SR)
        brass = lowpass(osc(note(nn), d, "saw") + 0.5 * osc(note(nn) * 2.001, d, "saw"), 2600) * env_asr(n_, 0.015, min(0.4, d * 0.5))
        at(b, brass, t, 0.18)
        t += d + 0.02
    for nn in ("C4", "E4", "G4", "C5"):
        n_ = int(1.3 * SR)
        at(b, lowpass(osc(note(nn), 1.3, "saw"), 1800) * env_asr(n_, 0.02, 0.6), 0.48, 0.07)
    return reverb(b, 0.28, 1.1)


# Kairo (mascot) ------------------------------------------------------------------
# Kairo's "voice" is an original chirp language: a soft pulse tone through two vowel formants with
# pitch glides (warm, vowel-like syllables rather than whistles or beeps), plus its orbit-spark bells.

def kairo_syllable(f_start: float, f_end: float, dur: float, vowels, rng) -> np.ndarray:
    """One Kairo syllable: gliding pitch, morphing vowel, soft attack and release."""
    n = int(dur * SR)
    f0 = np.geomspace(f_start, f_end, n)
    v = formant_voice(f0, dur, vowels, rng)
    return lowpass(v, 5200) * env_asr(n, 0.02, min(0.08, dur * 0.4))


AH = (800, 1250, 1.0)
EE = (330, 2300, 0.9)
OO = (380, 900, 0.9)
EH = (560, 1800, 0.95)


@sound("kairo-hello", "Kairo Hello", "reaction", "Kairo chirping a cheerful hello", "kairo_wave", "👋", 1)
def _(rng):
    b = stereo(1.5)
    at(b, pan(kairo_syllable(330, 470, 0.16, [EH, AH], rng), -0.1), 0.02, 0.55)
    at(b, pan(kairo_syllable(420, 620, 0.24, [OO, EE], rng), 0.1), 0.22, 0.6)
    at(b, pan(bell(note("E6"), 0.9, 0.7, 0.8), 0.35), 0.48, 0.16)
    at(b, pan(bell(note("B6"), 1.0, 0.8, 0.8), 0.5), 0.56, 0.12)
    return reverb(b, 0.18, 0.7)


@sound("kairo-yay", "Kairo Yay", "reaction", "Kairo cheering with three bright chirps", "kairo_celebrate", "🎉", 1)
def _(rng):
    b = stereo(1.6)
    for i, (f0, f1) in enumerate([(392, 523), (440, 587), (523, 784)]):
        at(b, pan(kairo_syllable(f0, f1, 0.13 if i < 2 else 0.28, [EH, EE], rng), -0.3 + 0.3 * i), 0.02 + 0.15 * i, 0.55)
    for i, nn in enumerate(["G6", "C7", "E7"]):
        at(b, pan(bell(note(nn), 0.8, 0.6, 0.9), rng.uniform(-0.6, 0.6)), 0.55 + 0.06 * i, 0.1)
    return reverb(b, 0.2, 0.8)


@sound("kairo-hmm", "Kairo Hmm", "reaction", "Kairo thinking it over, with a curious uptick", "kairo_think", "🤔", 2)
def _(rng):
    b = stereo(1.9)
    hum = kairo_syllable(196, 185, 0.7, [OO, OO], rng)
    at(b, hum, 0.02, 0.45)
    at(b, pan(kairo_syllable(220, 330, 0.22, [EH, EE], rng), 0.15), 0.8, 0.5)
    for i in range(4):
        at(b, pan(fm(note("C6") * (1 + 0.12 * i), 2.0, 0.6, 0.06, 0.04, 0.02), rng.uniform(-0.5, 0.5)), 1.15 + 0.07 * i, 0.08)
    return reverb(b, 0.18, 0.8)


@sound("kairo-uh-oh", "Kairo Uh Oh", "reaction", "Kairo noticing something went wrong", "kairo_sweat", "😬", 2)
def _(rng):
    b = stereo(1.4)
    at(b, pan(kairo_syllable(440, 420, 0.16, [AH, AH], rng), -0.1), 0.02, 0.55)
    at(b, pan(kairo_syllable(330, 262, 0.3, [OO, OO], rng), 0.1), 0.22, 0.55)
    wob = osc(note("A4") * (1 + 0.03 * np.sin(2 * np.pi * 7 * t_of(0.35))), 0.35, "tri") * env_ad(int(0.35 * SR), 0.01, 0.25)
    at(b, lowpass(wob, 2000), 0.58, 0.12)
    return reverb(b, 0.16, 0.7)


@sound("kairo-spark", "Kairo Spark", "reaction", "Kairo's orbit spark powering up", "kairo_orbit", "✨", 2)
def _(rng):
    b = stereo(2.2)
    rise = sweep_filter(noise(0.9, rng), 300, 7000, 2.0, "bp") * env_asr(int(0.9 * SR), 0.6, 0.2)
    at(b, rise, 0.0, 0.07)
    for i, nn in enumerate(["C5", "E5", "G5", "B5", "D6", "G6"]):
        at(b, pan(bell(note(nn), 1.2, 0.9, 0.9), -0.6 + 0.24 * i), 0.1 + 0.09 * i, 0.2)
    at(b, pan(kairo_syllable(523, 880, 0.18, [EH, EE], rng), 0.0), 0.72, 0.45)
    return reverb(b, 0.26, 1.0)


# Voice lines ---------------------------------------------------------------------

VOICE_LINES = [
    ("v-epoch-online", "EPOCH online.", "ein_online", "🟢", 1),
    ("v-welcome", "Welcome to the next epoch.", "epoch", "👋", 1),
    ("v-initialization-complete", "Initialization complete.", "epoch", "⚙️", 2),
    ("v-verification-successful", "Verification successful.", "epoch_verified", "✅", 2),
    ("v-access-granted", "Access granted.", "confirmed", "🔓", 2),
    ("v-access-denied", "Access denied.", "si_disapprove", "🔒", 2),
    ("v-analyzing", "Analyzing.", "ein_analyzing", "🔍", 3),
    ("v-analysis-complete", "Analysis complete.", "ein_analyzing", "📊", 3),
    ("v-breakthrough-detected", "Breakthrough detected.", "breakthrough", "💡", 1),
    ("v-intelligence-updated", "Intelligence updated.", "epoch_intelligence", "🧠", 3),
    ("v-accelerate", "Accelerate.", "accelerate", "🚀", 1),
    ("v-beyond-biology", "Beyond biology.", "transhumanism", "🧬", 2),
    ("v-beyond-the-limits", "Beyond the limits of today.", "epoch", "♾️", 1),
    ("v-the-future-is-now", "The future is now.", "futurism", "🔮", 2),
    ("v-humanity-advance", "Humanity, advance.", "humanism", "🌍", 3),
    ("v-observe-analyze-advance", "Observe. Analyze. Advance.", "epoch_intelligence", "👁️", 2),
    ("v-singularity-approaching", "Singularity approaching.", "singularity", "🌀", 2),
    ("v-consciousness-uploaded", "Consciousness uploaded.", "mind_upload", "💾", 2),
    ("v-immortality-loading", "Immortality loading.", "digital_immortality", "♾️", 2),
    ("v-insufficient-compute", "Insufficient compute.", "compute", "🔋", 2),
    ("v-context-window-exceeded", "Context window exceeded.", "ein_warning", "📚", 2),
    ("v-hallucination-detected", "Hallucination detected.", "ein_correction", "🌀", 2),
    ("v-source-required", "Source required.", "source_please", "🔗", 2),
    ("v-citation-needed", "Citation needed.", "citation_needed", "📎", 1),
    ("v-extraordinary-claims", "Extraordinary claims require evidence.", "skepticism", "🧐", 2),
    ("v-humanity-wins", "Humanity wins.", "transhumanism", "🏆", 1),
    ("v-let-it-cook", "Let the intelligence cook.", "let_it_cook", "🧑‍🍳", 1),
    ("v-we-are-so-back", "We are so back.", "we_are_so_back", "📈", 1),
    ("v-its-over", "It's over.", "its_over", "📉", 1),
    ("v-based", "Based.", "based", "🗿", 1),
    ("v-fascinating", "Fascinating.", "thinking_si", "🤔", 2),
    ("v-interesting", "Interesting.", "thinking_si", "🧐", 2),
    ("v-touch-grass", "Touch grass.", "touch_grass", "🌱", 2),
    ("v-skill-issue", "Skill issue.", "si_facepalm", "🤷", 2),
    ("v-trust-but-verify", "Trust, but verify.", "trust_the_science", "🔍", 2),
]
for slug, text, emo, uni, pr in VOICE_LINES:
    nm = "EPOCH: " + text.rstrip(".").replace("EPOCH online", "Online")
    nm = nm if len(nm) <= 32 else nm[:31].rstrip() + "…"
    SOUNDS.append(Sound(slug, nm, "voice", f'EPOCH voice: "{text}"', emo, uni, pr, text=text, seed=zlib.crc32(slug.encode()) & 0xFFFF))


class VoiceEngine:
    """Kokoro-82M with a blended (fictional) voice embedding. Loaded lazily."""

    def __init__(self) -> None:
        from kokoro import KPipeline  # noqa: WPS433 (heavy import only when voices are generated)
        import torch

        self.torch = torch
        torch.manual_seed(0)
        self.pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
        self.voice = sum(w * self.pipe.load_voice(v) for v, w in VOICE_BLEND)

    # Brand pronunciation: "EP-ock" (/ˈɛpɑk/). Kokoro's default US reading (/ˈɛpək/) is heard as "epic".
    EPOCH_IPA = "/ˈɛpɑk/"

    def say(self, text: str) -> np.ndarray:
        import re

        text = re.sub(r"\bepoch\b", lambda m: f"[{m.group(0)}]({self.EPOCH_IPA})", text, flags=re.IGNORECASE)
        chunks = [a.numpy() for _, _, a in self.pipe(text, voice=self.voice, speed=VOICE_SPEED)]
        audio = np.concatenate(chunks).astype(np.float64)
        return signal.resample_poly(audio, SR, 24_000)  # Kokoro outputs 24 kHz


def synthetic_voice(dry: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Restrained 'synthetic' treatment: subtle chorus, faint ring-mod shimmer, presence lift, short space."""
    x = highpass(dry, 90)
    n = len(x)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    for ch, (base_ms, rate) in enumerate(((11.0, 0.31), (13.5, 0.27))):
        delay = (base_ms + 1.2 * np.sin(2 * np.pi * rate * t)) * SR / 1000
        idx = np.clip(np.arange(n) - delay, 0, n - 1)
        chorus = np.interp(idx, np.arange(n), x)
        out[:, ch] = 0.82 * x + 0.18 * chorus
    ring = x * np.sin(2 * np.pi * 42 * t)
    out += 0.06 * np.stack([ring, ring], axis=1)
    presence = signal.sosfilt(signal.butter(2, [2500, 6000], btype="band", fs=SR, output="sos"), out, axis=0)
    out += 0.25 * presence
    tail = np.zeros((int(0.35 * SR), 2))
    return reverb(np.vstack([out, tail]), 0.12, 0.5, 7000)


# ── Mastering & analysis ────────────────────────────────────────────────────────────

def k_weight(x: np.ndarray) -> np.ndarray:
    """ITU-R BS.1770-4 K-weighting at 48 kHz."""
    b1, a1 = [1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585]
    b2, a2 = [1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621]
    return signal.lfilter(b2, a2, signal.lfilter(b1, a1, x, axis=0), axis=0)


def lufs(x: np.ndarray) -> float:
    """Integrated loudness (BS.1770-4 gating; whole-clip measure for clips shorter than one block)."""
    y = k_weight(x)
    block, hop = int(0.4 * SR), int(0.1 * SR)
    if len(y) < block:
        ms = np.mean(y**2, axis=0).sum()
        return -0.691 + 10 * np.log10(ms + 1e-12)
    pw = np.array([np.mean(y[i : i + block] ** 2, axis=0).sum() for i in range(0, len(y) - block + 1, hop)])
    ld = -0.691 + 10 * np.log10(pw + 1e-12)
    pw = pw[ld > -70]
    if not len(pw):
        return -70.0
    rel = -0.691 + 10 * np.log10(pw.mean()) - 10
    ld = -0.691 + 10 * np.log10(pw + 1e-12)
    keep = pw[ld > rel]
    return float(-0.691 + 10 * np.log10(keep.mean() + 1e-12))


def true_peak_db(x: np.ndarray) -> float:
    up = signal.resample_poly(x, 4, 1, axis=0)
    return float(20 * np.log10(np.max(np.abs(up)) + 1e-12))


def limiter(x: np.ndarray, ceiling_db: float) -> np.ndarray:
    """Look-ahead peak limiter: gain from a 4x-oversampled peak envelope, held over a 3 ms look-ahead
    window (so gain drops before the peak arrives) and released smoothly over ~80 ms."""
    from scipy.ndimage import minimum_filter1d

    ceil = 10 ** (ceiling_db / 20)
    up = np.max(np.abs(signal.resample_poly(x, 4, 1, axis=0)), axis=1)
    peak = up[: 4 * len(x)].reshape(-1, 4).max(axis=1)[: len(x)]
    need = np.minimum(1.0, ceil / np.maximum(peak, 1e-9))
    look = max(1, int(0.003 * SR))
    held = minimum_filter1d(need, size=2 * look + 1, mode="nearest")
    rel = np.exp(-1 / (0.08 * SR))
    sm = np.empty_like(held)
    cur = 1.0
    for i, v in enumerate(held):
        cur = v if v < cur else rel * cur + (1 - rel) * v
        sm[i] = cur
    return x * sm[:, None]


def master(x: np.ndarray) -> tuple[np.ndarray, dict]:
    x = x if x.ndim == 2 else np.stack([x, x], axis=1)
    x = x - x.mean(axis=0)                                   # DC offset removal
    x = signal.sosfilt(signal.butter(1, 20, btype="high", fs=SR, output="sos"), x, axis=0)
    env = np.max(np.abs(x), axis=1)
    thr = 10 ** (-60 / 20) * (env.max() + 1e-12)
    idx = np.nonzero(env > thr)[0]
    x = x[max(0, idx[0] - int(0.005 * SR)) : idx[-1] + int(0.05 * SR)] if len(idx) else x  # silence trim
    fi, fo = int(0.004 * SR), min(int(0.06 * SR), len(x) // 4)
    x[:fi] *= np.linspace(0, 1, fi)[:, None]
    x[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 2
    if len(x) / SR > MAX_SECONDS - 0.05:                    # hard duration guard
        n = int((MAX_SECONDS - 0.05) * SR)
        x = x[:n]
        x[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 2
    for _ in range(3):                                       # loudness normalisation + limiting
        x = x * 10 ** ((TARGET_LUFS - lufs(x)) / 20)
        x = limiter(x, TRUE_PEAK_DB - 0.3)
    stats = {
        "lufs": round(lufs(x), 2),
        "truePeakDb": round(true_peak_db(x), 2),
        "samplePeakDb": round(float(20 * np.log10(np.max(np.abs(x)) + 1e-12)), 2),
        "duration": round(len(x) / SR, 3),
        "clipped": int(np.sum(np.abs(x) >= 0.999)),
        "dc": round(float(np.abs(x.mean(axis=0)).max()), 6),
    }
    return x, stats


def encode_mp3(wav: Path, mp3: Path) -> None:
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "libmp3lame", "-b:a", "160k",
         "-ar", "48000", "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "1", str(mp3)],
        check=True,
    )


def ebur128(path: Path) -> float | None:
    """Independent loudness check with FFmpeg's EBU R128 meter."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-filter_complex", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True)
    vals = [ln for ln in r.stderr.splitlines() if ln.strip().startswith("I:")]
    try:
        return float(vals[-1].split()[1])
    except (IndexError, ValueError):
        return None


# ── Waveform preview (dependency-free PNG) ────────────────────────────────────────────

def png(path: Path, rgba: np.ndarray) -> None:
    h, w, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def waveform(path: Path, x: np.ndarray, w: int = 480, h: int = 96) -> None:
    mono = np.max(np.abs(x), axis=1)
    cols = np.array_split(mono, w)
    peak = np.array([c.max() if len(c) else 0 for c in cols])
    rms = np.array([np.sqrt(np.mean(c**2)) if len(c) else 0 for c in cols])
    img = np.zeros((h, w, 4), np.uint8)
    mid = h // 2
    ivory, gold = (240, 238, 230), (201, 164, 92)
    for i in range(w):
        p = int(peak[i] * (mid - 2))
        r = int(min(1, rms[i] * 2.2) * (mid - 2))
        img[mid - p : mid + p + 1, i, :3] = gold
        img[mid - p : mid + p + 1, i, 3] = 150
        img[mid - r : mid + r + 1, i, :3] = ivory
        img[mid - r : mid + r + 1, i, 3] = 255
    png(path, img)


# ── Main ─────────────────────────────────────────────────────────────────────────────

def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--no-voice", action="store_true")
    args = ap.parse_args()
    only = {s for s in args.only.split(",") if s}
    if not shutil.which("ffmpeg"):
        print("ffmpeg is required (use `nix develop .#expressions`)", file=sys.stderr)
        return 1
    for d in ("masters/system", "masters/reaction", "masters/voice", "optimized", "previews", "source"):
        (OUT / d).mkdir(parents=True, exist_ok=True)
    manifest_path = OUT / "manifest.json"
    previous = {s["slug"]: s for s in json.loads(manifest_path.read_text())["sounds"]} if manifest_path.exists() else {}
    names = [s.name for s in SOUNDS]
    assert len(set(names)) == len(names), "duplicate sound names"
    voice: VoiceEngine | None = None
    entries, problems = [], []
    for s in SOUNDS:
        if only and s.slug not in only:
            if s.slug in previous:
                entries.append(previous[s.slug])
            continue
        if s.category == "voice" and args.no_voice:
            if s.slug in previous:
                entries.append(previous[s.slug])
            continue
        rng = np.random.default_rng(s.seed)
        if s.category == "voice":
            voice = voice or VoiceEngine()
            raw = synthetic_voice(voice.say(s.text or ""), rng)
        else:
            raw = s.build(rng)  # type: ignore[operator]
        x, stats = master(np.asarray(raw, dtype=np.float64))
        wav = OUT / "masters" / s.category / f"{s.slug}.wav"
        sf.write(wav, x, SR, subtype="PCM_24")
        mp3 = OUT / "optimized" / f"{s.slug}.mp3"
        encode_mp3(wav, mp3)
        waveform(OUT / "previews" / f"{s.slug}.png", x)
        size = mp3.stat().st_size
        measured = ebur128(mp3)
        entry = {
            "slug": s.slug,
            "name": s.name,
            "category": s.category,
            "description": s.description,
            "text": s.text,
            "emoji": s.emoji,
            "unicode": s.unicode,
            "priority": s.priority,
            "master": f"masters/{s.category}/{s.slug}.wav",
            "file": f"optimized/{s.slug}.mp3",
            "preview": f"previews/{s.slug}.png",
            "format": "mp3",
            "bytes": size,
            "sha256": sha(mp3),
            "generator": "kokoro-82m+synthetic-chain" if s.category == "voice" else "procedural",
            **stats,
            "measuredLufs": measured,
        }
        if not (2 <= len(s.name) <= 32):
            problems.append(f"{s.slug}: name length {len(s.name)}")
        if stats["duration"] > MAX_SECONDS or size > MAX_BYTES:
            problems.append(f"{s.slug}: exceeds Discord limits ({stats['duration']} s, {size} B)")
        if stats["truePeakDb"] > TRUE_PEAK_DB + 0.3 or stats["clipped"]:
            problems.append(f"{s.slug}: peak {stats['truePeakDb']} dBTP, clipped {stats['clipped']}")
        if abs(stats["lufs"] - TARGET_LUFS) > 1.5:
            problems.append(f"{s.slug}: loudness {stats['lufs']} LUFS")
        entries.append(entry)
        print(f"{s.slug:32s} {stats['duration']:5.2f}s {stats['lufs']:6.1f} LUFS (ffmpeg {measured}) {stats['truePeakDb']:5.1f} dBTP {size/1024:6.1f} KiB")
    order = {s.slug: i for i, s in enumerate(SOUNDS)}
    entries.sort(key=lambda e: order.get(e["slug"], 1e9))
    manifest = {
        "version": 1,
        "sampleRate": SR,
        "targetLufs": TARGET_LUFS,
        "truePeakCeilingDb": TRUE_PEAK_DB,
        "limits": {"maxSeconds": MAX_SECONDS, "maxBytes": MAX_BYTES, "formats": ["mp3", "ogg"]},
        "voice": {"engine": "Kokoro-82M (hexgrad/Kokoro-82M, Apache-2.0)", "blend": VOICE_BLEND, "speed": VOICE_SPEED,
                   "note": "Fictional blended voice; no real person's voice is cloned."},
        "sounds": entries,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    if problems:
        print("\nQUALITY PROBLEMS:\n  " + "\n  ".join(problems), file=sys.stderr)
        return 2
    print(f"\n{len(entries)} sounds OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
