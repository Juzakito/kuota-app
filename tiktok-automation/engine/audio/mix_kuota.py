"""mix_kuota.py — Mezcla maestra: Foley procedural peruano/cartoon + Voces + Música con ducking + Ambientes → mix.wav.

Uso:
  .venv/Scripts/python.exe engine/audio/mix_kuota.py episodes/<slug>
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48000


def t_(d):
    return np.arange(max(1, int(round(d * SR)))) / SR


def env_exp(d, tau):
    return np.exp(-t_(d) / max(tau, 1e-4))


def lp(x, f, o=2):
    return sosfilt(butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos"), x)


def hp(x, f, o=2):
    return sosfilt(butter(o, max(f, 15.0), "high", fs=SR, output="sos"), x)


def bp(x, a, b, o=2):
    return sosfilt(butter(o, [max(a, 20.0), min(b, SR * 0.45)], "band", fs=SR, output="sos"), x)


def norm(x):
    return x / (float(np.abs(x).max()) + 1e-9)


def fade(x, a=0.005, r=0.02):
    n = len(x)
    x = x.copy()
    A, R = min(n, int(a * SR)), min(n, int(r * SR))
    if A > 0:
        x[:A] *= np.linspace(0.0, 1.0, A)
    if R > 0:
        x[n - R :] *= np.linspace(1.0, 0.0, R)
    return x


def compress(x, thresh=0.28, ratio=3.2):
    env = uniform_filter1d(np.abs(x), max(1, int(0.02 * SR)))
    g = np.where(env > thresh, (thresh + (env - thresh) / ratio) / (env + 1e-9), 1.0)
    return x * g


def limit(x, ceil=0.94):
    return np.tanh(x / ceil) * ceil


def add(buf, sound, at, gain=1.0, pan=0.0):
    st = int(round(at * SR))
    if sound.ndim == 1:
        l = np.cos((pan + 1.0) * np.pi / 4.0) * 1.414
        r = np.sin((pan + 1.0) * np.pi / 4.0) * 1.414
        sound = np.stack([sound * l, sound * r], axis=1)
    if st < 0:
        sound = sound[-st:]
        st = 0
    e = min(len(buf), st + len(sound))
    if e > st:
        buf[st:e] += sound[: e - st] * gain


def build_mix(ep_dir: Path):
    ev_data = json.loads((ep_dir / "events.json").read_text(encoding="utf-8"))
    lines = {l["id"]: l for l in json.loads((ep_dir / "lines.json").read_text(encoding="utf-8"))}
    DUR = float(ev_data["dur"])
    N = int(round(DUR * SR))
    rng = np.random.default_rng(7)

    def nz(d):
        return rng.standard_normal(max(1, int(round(d * SR))))

    def brown(d):
        w = np.cumsum(nz(d))
        w -= np.linspace(w[0], w[-1], len(w))
        return norm(hp(w, 25))

    def sweep(f0, f1, d, curve=1.0):
        tt = t_(d)
        f = f0 * ((f1 / f0) ** ((tt / max(d, 1e-4)) ** curve))
        return np.sin(2 * np.pi * np.cumsum(f) / SR)

    def bpsweep(x, f0, f1, q=0.35):
        out = np.zeros_like(x)
        n = len(x)
        for i in range(0, n, 480):
            f = f0 * ((f1 / f0) ** (i / max(n, 1)))
            s = bp(x[max(0, i - 2400) : i + 480], f * (1 - q), min(f * (1 + q), 19000))
            out[i : i + 480] = s[-len(out[i : i + 480]) :]
        return out

    # —— Biblioteca de SFX procedurales para Kuota Sci-Fi Sitcom Toon ——
    def pos_error():
        d = 0.42
        tt = t_(d)
        b1 = (np.sin(2 * np.pi * 240 * tt) + 0.5 * np.sin(2 * np.pi * 480 * tt)) * ((tt < 0.14).astype(float))
        b2 = (np.sin(2 * np.pi * 175 * tt) + 0.5 * np.sin(2 * np.pi * 350 * tt)) * (((tt >= 0.18) & (tt < 0.38)).astype(float))
        return norm(lp(b1 + b2, 2200))

    def ding(gold=False):
        d = 0.75 if gold else 0.45
        tt = t_(d)
        if gold:
            x = (np.sin(2 * np.pi * 1046.5 * tt) * np.exp(-tt / 0.30)
                 + 0.7 * np.sin(2 * np.pi * 1318.5 * tt) * np.exp(-tt / 0.28)
                 + 0.6 * np.sin(2 * np.pi * 1568.0 * tt) * np.exp(-tt / 0.35)
                 + 0.4 * np.sin(2 * np.pi * 2093.0 * tt) * np.exp(-tt / 0.25))
        else:
            x = np.sin(2 * np.pi * 1480 * tt) * np.exp(-tt / 0.16) + 0.4 * np.sin(2 * np.pi * 2960 * tt) * np.exp(-tt / 0.08)
        return norm(x)

    def chain():
        d = 0.28
        out = np.zeros(int(d * SR))
        for k, f in enumerate((3800, 5100, 6400, 4600)):
            s = int(k * 0.035 * SR)
            c = np.sin(2 * np.pi * f * t_(0.08)) * env_exp(0.08, 0.018)
            out[s : s + len(c)] += c[: len(out) - s]
        return norm(hp(out, 2200))

    def blip():
        d = 0.06
        return norm(sweep(950, 2100, d) * np.sin(np.pi * t_(d) / d))

    def trip_roll():
        d = 1.1
        out = np.zeros(int(d * SR))
        # Tropiezo
        th = sweep(160, 55, 0.16) * env_exp(0.16, 0.04)
        out[: len(th)] += th
        # Paca rodando
        r = lp(nz(0.85), 600) * (0.5 + 0.5 * np.sin(2 * np.pi * 7.5 * t_(0.85))) * np.linspace(0.9, 0.1, int(0.85 * SR))
        out[int(0.18 * SR) : int(0.18 * SR) + len(r)] += r[: len(out) - int(0.18 * SR)]
        return norm(out)

    def crickets():
        d = 1.35
        tt = t_(d)
        pulse = (np.sin(2 * np.pi * 4.5 * tt) > 0.35).astype(float) * (np.sin(2 * np.pi * 42 * tt) > 0).astype(float)
        x = np.sin(2 * np.pi * 4350 * tt) * pulse
        return fade(norm(bp(x, 3600, 5200)), 0.05, 0.15)

    def kraa():
        # Firma sonora de Rocki (Gallito de las Rocas!): graznido agudo rasposo con vibrato dramático!
        d = 0.52
        tt = t_(d)
        f = 780 + 520 * np.sin(np.pi * np.minimum(tt / 0.38, 1.0)) - 220 * (tt > 0.32)
        carrier = np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.65 * np.sin(4 * np.pi * np.cumsum(f) / SR) + 0.45 * np.sin(6 * np.pi * np.cumsum(f) / SR)
        rasp = 0.65 + 0.35 * np.sin(2 * np.pi * 55 * tt)
        env = np.sin(np.pi * np.minimum(tt / d, 1.0)) ** 0.55
        return norm(bp(carrier * rasp + nz(d) * 0.25, 650, 4200) * env)

    def clothes_boom():
        d = 0.65
        tt = t_(d)
        boom = np.sin(2 * np.pi * np.cumsum(42 + 120 * np.exp(-tt / 0.06)) / SR) * env_exp(d, 0.22)
        rustle = bp(nz(d), 900, 4500) * env_exp(d, 0.18) * 0.75
        return norm(boom + rustle)

    def portal_open():
        d = 1.2
        tt = t_(d)
        boom = np.sin(2 * np.pi * np.cumsum(42 + 70 * np.exp(-tt / 0.10)) / SR) * env_exp(d, 0.38)
        down = bpsweep(nz(d), 5500, 320, 0.4) * env_exp(d, 0.42)
        swirl = np.sin(2 * np.pi * np.cumsum(280 + 540 * (tt / d) + 110 * np.sin(2 * np.pi * 8 * tt)) / SR) * np.sin(np.pi * tt / d) * 0.35
        return norm(boom + down * 0.7 + swirl)

    def portal_whoosh():
        d = 0.38
        tt = t_(d)
        x = bpsweep(nz(d), 420, 3800, 0.32) * (np.sin(np.pi * tt / d) ** 2)
        return norm(x + sweep(240, 880, d) * np.sin(np.pi * tt / d) * 0.3)

    def whoosh():
        d = 0.35
        tt = t_(d)
        return norm(bpsweep(nz(d), 300, 2800, 0.35) * (np.sin(np.pi * tt / d) ** 2))

    def sad_trombone():
        # Wah-wah-wah-waaaah!
        notes = [(0.0, 0.28, 311.1), (0.30, 0.28, 293.7), (0.60, 0.28, 277.2), (0.90, 0.85, 261.6)]
        out = np.zeros(int(1.85 * SR))
        for st_t, dur, f0 in notes:
            tt = t_(dur)
            f = f0 * (1.0 - 0.08 * (tt / dur) + 0.025 * np.sin(2 * np.pi * 5.5 * tt) if dur > 0.5 else np.full_like(tt, 1.0))
            ph = np.cumsum(f) / SR
            x = (2 * (ph % 1) - 1) * 0.7 + np.sin(2 * np.pi * ph) * 0.5
            x = lp(x, 1200) * np.sin(np.pi * tt / dur) ** 0.5
            s = int(st_t * SR)
            out[s : s + len(x)] += x[: len(out) - s]
        return norm(out)

    def drop():
        d = 0.14
        return norm(sweep(750, 2200, d, 1.5) * env_exp(d, 0.03))

    def calc_keys():
        d = 0.55
        out = np.zeros(int(d * SR))
        for k in range(5):
            s = int(k * 0.095 * SR)
            ck = bp(nz(0.025), 1800, 6500) * env_exp(0.025, 0.004) + np.sin(2 * np.pi * (1400 + k * 140) * t_(0.025)) * env_exp(0.025, 0.008) * 0.4
            out[s : s + len(ck)] += ck[: len(out) - s]
        return norm(out)

    def punch():
        d = 0.26
        tt = t_(d)
        th = np.sin(2 * np.pi * np.cumsum(55 + 140 * np.exp(-tt / 0.03)) / SR) * env_exp(d, 0.09)
        cr = bp(nz(d), 900, 5000) * env_exp(d, 0.025) * 0.7
        return norm(th + cr)

    def lock_click():
        d = 0.16
        a = bp(nz(0.03), 1500, 6000) * env_exp(0.03, 0.006)
        b = np.sin(2 * np.pi * 1950 * t_(0.07)) * env_exp(0.07, 0.02)
        out = np.zeros(int(d * SR))
        out[: len(a)] += a
        out[int(0.05 * SR) : int(0.05 * SR) + len(b)] += b
        return norm(out)

    def cash_register():
        d = 0.85
        out = np.zeros(int(d * SR))
        # Cha (drawer) + Ching (bell)
        drawer = bp(nz(0.14), 1200, 5000) * env_exp(0.14, 0.04) * 0.6
        out[: len(drawer)] += drawer
        bell = ding(gold=True)
        s = int(0.12 * SR)
        out[s : s + len(bell)] += bell[: len(out) - s]
        return norm(out)

    def scratch():
        d = 0.36
        tt = t_(d)
        f = 400 + 1800 * np.abs(np.sin(2 * np.pi * 5.2 * tt))
        x = (2 * ((np.cumsum(f) / SR) % 1) - 1) * np.sin(np.pi * tt / d)
        return norm(bp(x + nz(d) * 0.2, 600, 4800))

    def motor():
        d = 2.6
        tt = t_(d)
        f = 58 + 42 * (tt / d) + 3 * np.sin(2 * np.pi * 18 * tt)
        ph = np.cumsum(f) / SR
        x = lp(0.6 * (2 * (ph % 1) - 1) + 0.5 * np.sin(2 * np.pi * ph) + nz(d) * 0.08, 420)
        return fade(norm(x), 0.1, 0.4)

    def slam():
        d = 0.7
        tt = t_(d)
        boom = np.sin(2 * np.pi * np.cumsum(42 + 110 * np.exp(-tt / 0.05)) / SR) * env_exp(d, 0.25)
        crack = bp(nz(d), 1000, 7000) * env_exp(d, 0.04) * 0.65
        return norm(boom + crack)

    FX = {
        "posError": (pos_error, 0.55),
        "ding": (lambda: ding(False), 0.50),
        "dingGold": (lambda: ding(True), 0.55),
        "chain": (chain, 0.30),
        "blip": (blip, 0.38),
        "trip": (trip_roll, 0.45),
        "crickets": (crickets, 0.32),
        "kraa": (kraa, 0.58),
        "clothesBoom": (clothes_boom, 0.62),
        "portalOpen": (portal_open, 0.62),
        "portalWhoosh": (portal_whoosh, 0.42),
        "whoosh": (whoosh, 0.42),
        "sadTrombone": (sad_trombone, 0.50),
        "drop": (drop, 0.48),
        "calcKeys": (calc_keys, 0.42),
        "punch": (punch, 0.58),
        "lock": (lock_click, 0.50),
        "cashRegister": (cash_register, 0.52),
        "scratch": (scratch, 0.52),
        "motor": (motor, 0.32),
        "slam": (slam, 0.65),
    }

    sfxb = np.zeros((N, 2), dtype=np.float64)
    vob = np.zeros((N, 2), dtype=np.float64)
    amb = np.zeros((N, 2), dtype=np.float64)

    for e in ev_data["ev"]:
        ty = e["type"]
        if ty in FX:
            fn, gdb = FX[ty]
            v = float(e.get("v", 1.0))
            add(sfxb, fn() * v, float(e["t"]), gdb, float(rng.uniform(-0.18, 0.18)))

    # —— Ambientes por mundo ——
    def amb_market(d):
        tt = t_(d)
        x = np.zeros_like(tt)
        for k in range(5):
            am = uniform_filter1d((rng.random(len(tt)) > 0.9994).astype(float), max(1, int(0.25 * SR))) * 55
            x += bp(nz(d), 320 + k * 95, 900 + k * 140) * np.clip(am, 0, 1)
        return norm(x) * 0.028 + lp(brown(d), 380) * 0.018

    def amb_hum(d):
        # Zumbido puro de tubo fluorescente (para el silencio incómodo!)
        tt = t_(d)
        hum = (np.sin(2 * np.pi * 120 * tt) + 0.45 * np.sin(2 * np.pi * 240 * tt) + 0.2 * np.sin(2 * np.pi * 360 * tt)) * 0.022
        return hum + lp(brown(d), 260) * 0.016

    def amb_calc(d):
        tt = t_(d)
        return np.sin(2 * np.pi * 90 * tt) * 0.012 + lp(brown(d), 500) * 0.02

    for e in ev_data["ev"]:
        if e["type"] != "amb":
            continue
        t0, d, w = float(e["t"]), max(0.05, float(e["d"])), e["w"]
        if w == "silence":
            add(amb, fade(amb_hum(d), 0.02, 0.02), t0, 1.0)
        elif w in ("importadora", "importadora_warm", "bodega"):
            add(amb, fade(amb_market(d), 0.04, 0.04), t0, 0.9)
        elif w == "calculadora":
            add(amb, fade(amb_calc(d), 0.03, 0.03), t0, 0.85)
        elif w == "calle":
            add(amb, fade(lp(brown(d), 650) * 0.038 + amb_market(d) * 0.6, 0.05, 0.05), t0, 0.9)
        else:
            add(amb, fade(lp(brown(d), 600) * 0.024, 0.02, 0.02), t0, 0.75)

    # —— Diálogo balanceado por RMS + reflexiones tempranas de habitación ——
    pan_map = {"PEPE": -0.08, "CARLA": 0.10, "ROCKI": 0.06, "CAJERA": 0.14, "PROVEEDOR": 0.14}
    gain_map = {"PEPE": 1.0, "CARLA": 0.96, "ROCKI": 1.04, "CAJERA": 0.92, "PROVEEDOR": 0.95}
    for e in ev_data["ev"]:
        if e["type"] != "vo":
            continue
        lid = e["id"]
        wav_path = ep_dir / "voices" / f"{lid}.wav"
        if not wav_path.exists():
            continue
        y, _ = sf.read(wav_path, dtype="float32")
        if y.ndim > 1:
            y = y.mean(axis=1)
        y = compress(y / (float(np.abs(y).max()) + 1e-9), 0.28, 3.2)
        y = y / (float(np.sqrt((y ** 2).mean())) + 1e-9) * 0.13
        who = lines.get(lid, {}).get("who", "PEPE").upper()
        add(vob, y, float(e["t"]), gain_map.get(who, 0.95), pan_map.get(who, 0.0))

    er = np.zeros(int(0.085 * SR))
    er[0] = 1.0
    for dly, gdb in [(0.011, 0.22), (0.019, 0.16), (0.031, 0.10), (0.047, 0.06)]:
        er[int(dly * SR)] += gdb
    vob = np.stack([fftconvolve(vob[:, c], er)[:N] for c in range(2)], axis=1)

    # —— Música con ducking automático bajo las voces (~ -7 dB) ——
    score_path = ep_dir / "music" / "score.wav"
    if score_path.exists():
        mus, _ = sf.read(score_path, dtype="float64")
        if mus.ndim == 1:
            mus = np.stack([mus, mus], axis=1)
        mus = mus[:N] if len(mus) >= N else np.pad(mus, ((0, N - len(mus)), (0, 0)))
    else:
        mus = np.zeros((N, 2), dtype=np.float64)

    act = (np.abs(vob).max(axis=1) > 0.012).astype(float)
    duck = 1.0 - 0.58 * np.clip(uniform_filter1d(maximum_filter1d(act, int(0.32 * SR)), int(0.15 * SR)), 0.0, 1.0)

    mix = mus * 0.50 * duck[:, None] + sfxb * 0.80 + vob * 1.05 + amb * 0.85
    for c in range(2):
        mix[:, c] = limit(mix[:, c], 0.94)

    out_path = ep_dir / "mix.wav"
    sf.write(out_path, mix.astype(np.float32), SR)

    def rms_db(x):
        return 20.0 * np.log10(float(np.sqrt((x ** 2).mean())) + 1e-9)

    print(
        f"OK mix.wav | peak={np.abs(mix).max():.3f} rms={rms_db(mix):.1f} dB "
        f"| voice={rms_db(vob):.1f} music={rms_db(mus * 0.36 * duck[:, None]):.1f} sfx={rms_db(sfxb * 0.78):.1f} amb={rms_db(amb):.1f}"
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Uso: python mix_kuota.py episodes/<slug>")
    build_mix(Path(sys.argv[1]))
