"""score_kuota.py — Banda sonora original sintetizada en Python/NumPy para Sci-Fi Sitcom Toon (Kuota).

Lee events.json (exportado de stage.js) y genera music/score.wav (48 kHz estéreo):
  - surf_sting: golpe de guitarra surf (hook segundo 0)
  - theme: tema principal (theremin con portamento/vibrato + bajo analógico + arpegio + batería retro)
  - polka: acordeón de polka cómico (flashback mundo 1)
  - toypiano: piano de juguete (flashback mundo 2)
  - montage: ráfaga cuatro-en-el-piso con stingers progresivamente más cortos
  - tremolo: cuerdas en trémolo de pánico (¡34 grados!)
  - calculator: synth-funk retro (Mundo Calculadora)
  - bossa: bossa de ascensor (Karplus-Strong nylon)
  - finale: regreso triunfal del tema + cierre con doble golpe en el cartel de título
  - silence: corta en seco TODA la música y colas de reverb (silencio real!)

Uso:
  .venv/Scripts/python.exe engine/audio/score_kuota.py episodes/<slug>
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

SR = 48000
BEAT = 0.5  # 120 BPM
NOTE = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5,
        "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}


def mf(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def M(s: str) -> int:
    n, o = (s[:2], s[2:]) if len(s) > 2 and s[1] in "#b" else (s[:1], s[1:])
    return 12 * (int(o) + 1) + NOTE[n]


def lp(x, f, o=2):
    return sosfilt(butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos"), x)


def hp(x, f, o=2):
    return sosfilt(butter(o, max(f, 15.0), "high", fs=SR, output="sos"), x)


def bp(x, a, b, o=2):
    return sosfilt(butter(o, [max(a, 20.0), min(b, SR * 0.45)], "band", fs=SR, output="sos"), x)


def adsr(n, a=0.005, d=0.1, s=0.6, r=0.1, hold=None):
    A, D, R = max(1, int(a * SR)), max(1, int(d * SR)), max(1, int(r * SR))
    H = max(1, (n - R) if hold is None else int(hold * SR))
    i = np.arange(n)
    e = np.where(i < A, i / A, np.where(i < A + D, 1.0 - (1.0 - s) * (i - A) / D, s))
    rel = np.clip(1.0 - (i - H) / R, 0.0, 1.0)
    return np.where(i >= H, e[min(H, n - 1)] * rel, e)


def saw(ph):
    return 2.0 * (ph % 1.0) - 1.0


def sq(ph, w=0.5):
    return np.where((ph % 1.0) < w, 1.0, -1.0)


class Bus:
    def __init__(self, N: int):
        self.N = N
        self.b = np.zeros((N, 2), dtype=np.float64)

    def add(self, x, at, g=1.0, pan=0.0):
        st = int(round(at * SR))
        if x.ndim == 1:
            l = np.cos((pan + 1.0) * np.pi / 4.0) * 1.414
            r = np.sin((pan + 1.0) * np.pi / 4.0) * 1.414
            x = np.stack([x * l, x * r], axis=1)
        if st < 0:
            x = x[-st:]
            st = 0
        e = min(self.N, st + len(x))
        if e > st:
            self.b[st:e] += x[: e - st] * g

    def cut(self, t0, t1, fade=0.01):
        a, b = max(0, int(t0 * SR)), min(self.N, int(t1 * SR))
        f = int(fade * SR)
        if b > a:
            self.b[a:b] = 0.0
        if a - f > 0 and a <= self.N:
            self.b[a - f : a] *= np.linspace(1.0, 0.0, f)[:, None]


def build_score(ep_dir: Path):
    ev_data = json.loads((ep_dir / "events.json").read_text(encoding="utf-8"))
    DUR = float(ev_data["dur"])
    N = int(round(DUR * SR))
    cues = [e for e in ev_data["ev"] if e["type"] == "cue"]
    rng = np.random.default_rng(42)

    BUS = {k: Bus(N) for k in ("drums", "bass", "lead", "harm", "fx")}
    D, B, L, H, F = BUS["drums"], BUS["bass"], BUS["lead"], BUS["harm"], BUS["fx"]

    # —— Instrumentos sintetizados ——
    def theremin(notes, glide=0.07, vib=0.30, rate=5.7, bright=0.14, v=1.0):
        t0 = notes[0][0]
        t1 = max(t + d for t, d, _ in notes) + 0.25
        n = max(64, int((t1 - t0) * SR))
        target = np.full(n, float(notes[0][2]))
        amp = np.zeros(n)
        vib_env = np.zeros(n)
        for t, d, m in notes:
            a, b = max(0, int((t - t0) * SR)), min(n, int((t + d - t0) * SR))
            target[a:] = m
            env = adsr(max(16, b - a + int(0.12 * SR)), 0.035, 0.08, 0.85, 0.12, hold=max(0.02, d))
            ln = min(len(env), n - a)
            if ln > 0:
                amp[a : a + ln] = np.maximum(amp[a : a + ln], env[:ln])
                w = np.clip((np.arange(ln) / SR - 0.15) / 0.22, 0.0, 1.0)
                vib_env[a : a + ln] = np.maximum(vib_env[a : a + ln], w)
        k = 1.0 - np.exp(-1.0 / (glide * SR))
        mid = lfilter([k], [1.0, -(1.0 - k)], target, zi=[target[0] * (1.0 - k)])[0]
        ph_v = np.arange(n) / SR * rate * 2.0 * np.pi
        f = mf(mid + vib * vib_env * np.sin(ph_v))
        ph = np.cumsum(f) / SR
        x = np.sin(2 * np.pi * ph) + bright * np.sin(4 * np.pi * ph) + 0.05 * np.sin(6 * np.pi * ph)
        return t0, lp(x * amp, 5000) * v

    def bass_note(d, m, v=1.0, cut=1000):
        n = max(32, int((d + 0.06) * SR))
        ph = np.cumsum(np.full(n, mf(m))) / SR
        # 2do y 3er armónico para que se escuche en parlantes de celular (TikTok!)
        x = 0.65 * saw(ph) + 0.55 * np.sin(2 * np.pi * ph) + 0.25 * np.sin(4 * np.pi * ph)
        return lp(x, cut) * adsr(n, 0.004, 0.14, 0.55, 0.05, hold=d) * v

    def pluck(d, m, v=1.0, w=0.3, cut=3200):
        n = max(32, int((d + 0.14) * SR))
        ph = np.cumsum(np.full(n, mf(m))) / SR
        return lp(sq(ph, w) * adsr(n, 0.002, 0.09, 0.25, 0.09, hold=d), cut) * v

    def pad(d, ms, v=1.0, cut=1800, att=0.12):
        n = max(64, int((d + 0.4) * SR))
        x = np.zeros(n)
        for m in ms:
            for dt in (-0.08, 0.0, 0.09):
                ph = np.cumsum(np.full(n, mf(m + dt))) / SR + rng.random()
                x += saw(ph)
        return lp(x / len(ms) / 3.0, cut, 2) * adsr(n, att, 0.25, 0.75, 0.35, hold=d) * v

    def ks(m, d=0.9, v=1.0, bright=0.6):
        n = max(64, int(d * SR))
        L_ = max(4, int(SR / mf(m)))
        buf = lp(rng.standard_normal(L_), 1800 + 4500 * bright)
        out = np.zeros(n)
        for i in range(n):
            out[i] = buf[i % L_]
            buf[i % L_] = 0.5 * (buf[i % L_] + buf[(i + 1) % L_]) * 0.994
        return out * v

    def accordion(d, ms, v=1.0):
        n = max(64, int((d + 0.08) * SR))
        x = np.zeros(n)
        for m in ms:
            for dt in (-0.14, 0.0, 0.14):  # musette detune cómico!
                ph = np.cumsum(np.full(n, mf(m + dt))) / SR
                x += 0.6 * saw(ph) + 0.4 * sq(ph, 0.35)
        return bp(x / len(ms), 220, 3400) * adsr(n, 0.015, 0.08, 0.8, 0.06, hold=d) * v

    def toypiano_note(m, v=1.0):
        n = int(0.55 * SR)
        tn = np.arange(n) / SR
        f = mf(m)
        x = np.sin(2 * np.pi * f * tn) * np.exp(-tn / 0.22) + 0.45 * np.sin(2 * np.pi * f * 2.76 * tn) * np.exp(-tn / 0.08) + 0.25 * np.sin(2 * np.pi * f * 5.4 * tn) * np.exp(-tn / 0.03)
        return hp(x, 400) * v

    def brass(d, ms, v=1.0):
        n = max(64, int((d + 0.15) * SR))
        x = np.zeros(n)
        for m in ms:
            for dt in (-0.1, 0.1):
                ph = np.cumsum(np.full(n, mf(m + dt))) / SR + rng.random()
                x += saw(ph)
        return lp(x / len(ms), 2600) * adsr(n, 0.01, 0.12, 0.55, 0.12, hold=d) * v

    def strings_trem(d, ms, v=1.0, rise=3.5):
        n = max(64, int(d * SR))
        tn = np.arange(n) / SR
        x = np.zeros(n)
        for m in ms:
            for dt in (-0.12, 0.0, 0.12):
                ph = np.cumsum(mf(m + dt + rise * tn / max(d, 0.1))) / SR + rng.random()
                x += saw(ph)
        return lp(x / len(ms), 2800) * (0.55 + 0.45 * np.sin(2 * np.pi * 14 * tn)) * adsr(n, 0.06, 0.1, 1.0, 0.02, hold=max(0.05, d - 0.02)) * v

    def kick(v=1.0):
        n = int(0.35 * SR)
        tn = np.arange(n) / SR
        f = 48 + 92 * np.exp(-tn / 0.04)
        return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tn / 0.16) + 0.3 * hp(rng.standard_normal(n), 2000) * np.exp(-tn / 0.003)) * v

    def snare(v=1.0):
        n = int(0.25 * SR)
        tn = np.arange(n) / SR
        return (bp(rng.standard_normal(n), 1200, 7000) * np.exp(-tn / 0.065) * 0.8 + np.sin(2 * np.pi * 195 * tn) * np.exp(-tn / 0.038) * 0.6) * v

    def hat(v=1.0, open_=False):
        n = int((0.22 if open_ else 0.055) * SR)
        tn = np.arange(n) / SR
        return lp(hp(rng.standard_normal(n), 6500), 12000) * np.exp(-tn / (0.075 if open_ else 0.012)) * v

    def crash(v=1.0, d=1.8):
        n = int(d * SR)
        tn = np.arange(n) / SR
        x = lp(hp(rng.standard_normal(n), 3500), 11000) * np.exp(-tn / 0.6)
        return hp(x, 2500) * v

    def xylo(m, v=1.0):
        n = int(0.45 * SR)
        tn = np.arange(n) / SR
        f = mf(m)
        return (np.sin(2 * np.pi * f * tn) * np.exp(-tn / 0.15) + 0.35 * np.sin(2 * np.pi * f * 3.93 * tn) * np.exp(-tn / 0.04)) * v

    # —— Generadores de cada tipo de cue ——
    silence_windows = []

    for c in cues:
        kind = c.get("kind") or c.get("name", "theme")
        t0, t1 = float(c["t0"]), float(c["t1"])
        d = max(0.1, t1 - t0)
        gain = float(c.get("gain", 1.0))

        if kind == "silence":
            silence_windows.append((t0, t1))
            continue

        if kind == "surf_sting":
            # Sting de guitarra surf con tremolo picking + reverb!
            for idx, m in enumerate(["E3", "G3", "A3", "Bb3", "B3", "E4"]):
                L.add(ks(M(m), 0.7, 1.0, 0.85), t0 + idx * 0.085, 0.55 * gain, pan=-0.15 + idx * 0.06)
            B.add(bass_note(0.8, M("E2"), 0.9, 900), t0, 0.55 * gain)
            D.add(snare(1.0), t0 + 0.42, 0.5 * gain)
            D.add(crash(0.7, 1.0), t0 + 0.42, 0.35 * gain)

        elif kind in ("theme", "calculator", "finale"):
            # Tema principal Sci-Fi Sitcom (theremin + bajo analógico + arpegio + batería)
            chords = [
                ([M("D3"), M("F3"), M("A3")], M("D2")),
                ([M("Bb2"), M("D3"), M("F3")], M("Bb2")),
                ([M("G2"), M("Bb2"), M("D3")], M("G2")),
                ([M("A2"), M("C#3"), M("E3")], M("A2")),
            ] if kind != "calculator" else [
                ([M("C3"), M("E3"), M("G3")], M("C2")),
                ([M("G2"), M("B2"), M("D3")], M("G2")),
                ([M("A2"), M("C3"), M("E3")], M("A2")),
                ([M("F2"), M("A2"), M("C3")], M("F2")),
            ]
            bars = max(1, int(np.ceil(d / (4 * BEAT))))
            for bi in range(bars):
                ch, root = chords[bi % len(chords)]
                tb = t0 + bi * 4 * BEAT
                if tb >= t1:
                    break
                H.add(pad(min(4 * BEAT, t1 - tb), [m + 12 for m in ch], 0.45, 1900, 0.04), tb, 0.45 * gain)
                for k in range(8):
                    tk = tb + k * BEAT / 2
                    if tk >= t1:
                        break
                    m = [root, root, root + 7, root + 12, root, root, root + 7, root + 10][k]
                    B.add(bass_note(0.20, m, 0.85, 1100), tk, 0.48 * gain)
                for k in range(16):
                    tk = tb + k * BEAT / 4
                    if tk >= t1:
                        break
                    m = (ch + [ch[0] + 12])[k % 4] + 24
                    H.add(pluck(0.08, m, 0.8, 0.28, 3000), tk, 0.14 * gain, pan=0.3 * (1 if k % 2 else -1))
                for k in range(4):
                    tk = tb + k * BEAT
                    if tk >= t1:
                        break
                    if k in (0, 2):
                        D.add(kick(0.95), tk, 0.72 * gain)
                    else:
                        D.add(snare(0.9), tk, 0.42 * gain)
                    D.add(hat(0.75), tk, 0.16 * gain, pan=0.25)
                    if tk + BEAT / 2 < t1:
                        D.add(hat(0.9), tk + BEAT / 2, 0.22 * gain, pan=0.25)
            mel = [(0, 0.8, "D5"), (1, 0.5, "A4"), (1.5, 0.5, "Bb4"), (2, 0.9, "A4"), (3, 0.9, "F4"),
                   (4, 0.5, "G4"), (4.5, 0.5, "F4"), (5, 0.8, "E4"), (6, 1.4, "D4")]
            if kind == "calculator":
                mel = [(0, 0.5, "C5"), (0.5, 0.5, "E5"), (1, 0.5, "G5"), (1.5, 0.5, "A5"),
                       (2, 0.8, "G5"), (3, 0.8, "E5"), (4, 0.5, "F5"), (4.5, 0.5, "G5"), (5, 1.2, "C5")]
            ns = [(t0 + b * BEAT, min(dd * BEAT, max(0.1, t1 - (t0 + b * BEAT))), M(nm))
                  for b, dd, nm in mel if t0 + b * BEAT < t1 - 0.1]
            if ns:
                st_, th = theremin(ns, glide=0.06, vib=0.34, v=0.9)
                L.add(th, st_, 0.44 * gain, pan=-0.08)
            if kind == "finale":
                hit = float(c.get("hit", t1 - 4.0))
                if hit < t1:
                    D.add(crash(1.1, 2.2), hit, 0.55 * gain)
                    D.add(kick(1.2), hit, 0.85 * gain)
                    H.add(brass(1.2, [M("D4"), M("F4"), M("A4"), M("D5")], 1.0), hit, 0.45 * gain)
                    # Doble golpe final en el cierre
                    D.add(kick(1.1), hit + 0.38, 0.75 * gain)
                    H.add(brass(0.6, [M("D4"), M("A4"), M("D5")], 1.0), hit + 0.38, 0.42 * gain)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.15), 0.04)

        elif kind == "polka":
            # Acordeón de polka cómico (Oom-pah!)
            nb = int(d / BEAT) + 1
            for k in range(nb):
                tk = t0 + k * BEAT
                if tk >= t1:
                    break
                root = M("G2") if (k // 4) % 2 == 0 else M("D2")
                if k % 2 == 0:
                    B.add(bass_note(0.28, root, 0.9, 650), tk, 0.65 * gain)
                else:
                    ch = [M("G3"), M("B3"), M("D4")] if (k // 4) % 2 == 0 else [M("F#3"), M("A3"), M("D4")]
                    H.add(accordion(0.24, ch, 0.75), tk, 0.38 * gain, pan=0.15)
                    D.add(snare(0.6), tk, 0.25 * gain)
            mel = [(0, 0.5, "B4"), (0.5, 0.5, "D5"), (1, 0.5, "G5"), (1.5, 0.5, "E5"),
                   (2, 0.5, "D5"), (2.5, 0.5, "B4"), (3, 1.0, "A4"), (4, 0.5, "A4"), (4.5, 0.5, "C5"), (5, 1.0, "B4")]
            for b, dd, nm in mel:
                tk = t0 + b * BEAT
                if tk < t1 - 0.05:
                    L.add(accordion(dd * BEAT, [M(nm)], 0.8), tk, 0.34 * gain, pan=-0.12)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.12), 0.03)

        elif kind == "toypiano":
            # Piano de juguete (50 casacas en verano!)
            notes = [(0, "C5"), (0.45, "E5"), (0.9, "G5"), (1.35, "E5"), (1.8, "A5"), (2.25, "G5"), (2.7, "F5"), (3.15, "E5"), (3.6, "D5"), (4.05, "C5")]
            for b, nm in notes:
                tk = t0 + b * 0.55
                if tk < t1:
                    L.add(toypiano_note(M(nm), 0.9), tk, 0.48 * gain, pan=0.1)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.12), 0.03)

        elif kind == "montage":
            # Ametralladora de compras: pulso rápido + stinger único por cada micro-mundo!
            hits = c.get("hits") or [t0 + i * 0.7 for i in range(5)]
            for idx, ht in enumerate(hits):
                if ht >= t1:
                    break
                D.add(kick(1.0), ht, 0.8 * gain)
                D.add(snare(0.8), ht + 0.25, 0.35 * gain)
                if idx % 3 == 0:
                    H.add(brass(0.32, [M("D4") + idx, M("F#4") + idx, M("A4") + idx], 1.1), ht, 0.48 * gain)
                elif idx % 3 == 1:
                    for j, nm in enumerate(["G5", "B5", "D6", "G6"]):
                        L.add(xylo(M(nm), 0.9), ht + j * 0.05, 0.34 * gain, pan=-0.3 + j * 0.2)
                else:
                    H.add(accordion(0.28, [M("E4"), M("G#4"), M("B4")], 1.0), ht, 0.42 * gain)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.1), 0.02)

        elif kind == "tremolo":
            # Pánico: cuerdas en trémolo subiendo de tono!
            H.add(strings_trem(d, [M("E4"), M("F4"), M("Bb4"), M("B4")], 0.9, rise=3.5), t0, 0.38 * gain)
            for k in range(int(d / 0.25)):
                D.add(kick(0.75), t0 + k * 0.25, (0.35 + 0.25 * (k / max(1, d / 0.25))) * gain)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.2), 0.008)

        elif kind == "bossa":
            nb = max(1, int(d / 2.0) + 1)
            for bi in range(nb):
                tb = t0 + bi * 2.0
                if tb >= t1:
                    break
                for bt, m in [(0, M("F3")), (1.5, M("C4")), (2.0, M("F3")), (3.5, M("C4"))]:
                    if tb + bt * BEAT < t1:
                        B.add(ks(m, 0.55, 0.8, 0.25), tb + bt * BEAT, 0.42 * gain)
                for bt in (0.5, 1.5, 2.5, 3.5):
                    if tb + bt * BEAT < t1:
                        for i, m in enumerate([M("F4"), M("A4"), M("C5"), M("E5")]):
                            H.add(ks(m, 0.45, 0.7, 0.45), tb + bt * BEAT + i * 0.007, 0.09 * gain, pan=0.2)
            for bus in BUS.values():
                bus.cut(t1, min(DUR, t1 + 0.1), 0.03)

    # —— Reverb de sala + Spring reverb para theremin ——
    def room_ir(d=1.6, decay=0.38):
        n = int(d * SR)
        tn = np.arange(n) / SR
        x = np.stack([lp(rng.standard_normal(n), 4800) * np.exp(-tn / decay),
                      lp(rng.standard_normal(n), 4800) * np.exp(-tn / decay)], axis=1)
        x[: int(0.015 * SR)] = 0
        return x / (np.sqrt((x ** 2).sum(axis=0)) + 1e-9)

    def spring_ir(d=1.0):
        n = int(d * SR)
        tn = np.arange(n) / SR
        ch = np.sin(2 * np.pi * (1700 * tn - 650 * tn ** 2)) * np.exp(-tn / 0.05) * 0.28
        x = np.stack([rng.standard_normal(n), rng.standard_normal(n)], axis=1) * np.exp(-tn / 0.32)[:, None]
        x[:, 0] += ch
        x[:, 1] += np.roll(ch, 260)
        x = np.stack([bp(x[:, 0], 300, 4400), bp(x[:, 1], 300, 4400)], axis=1)
        x[: int(0.018 * SR)] = 0
        return x / (np.sqrt((x ** 2).sum(axis=0)) + 1e-9)

    def conv(x, h):
        return np.stack([fftconvolve(x[:, c], h[:, c])[:N] for c in range(2)], axis=1)

    room, spr = room_ir(), spring_ir()
    dry = sum(b.b for b in BUS.values())
    wet = conv(BUS["drums"].b * 0.08 + BUS["harm"].b * 0.20 + BUS["fx"].b * 0.18, room) * 0.85 + conv(BUS["lead"].b * 0.26, spr) * 1.0
    out = dry + wet

    # CORTAR COLAS DE REVERB EN CADA SILENCIO (regla sagrada de Sci-Fi Sitcom Toon!)
    for s0, s1 in silence_windows:
        a, b = max(0, int(s0 * SR)), min(N, int(s1 * SR))
        f = int(0.01 * SR)
        out[a:b] = 0.0
        if a - f > 0:
            out[a - f : a] *= np.linspace(1.0, 0.0, f)[:, None]

    out = np.stack([hp(out[:, c], 35.0) for c in range(2)], axis=1)
    pk = float(np.abs(out).max()) + 1e-9
    out = (out / pk * 0.88).astype(np.float32)

    music_dir = ep_dir / "music"
    music_dir.mkdir(parents=True, exist_ok=True)
    sf.write(music_dir / "score.wav", out, SR)
    print(f"OK score.wav ({DUR:.2f}s, {len(cues)} cues, {len(silence_windows)} hard silences)")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Uso: python score_kuota.py episodes/<slug>")
    build_score(Path(sys.argv[1]))
