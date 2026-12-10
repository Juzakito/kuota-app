"""tts_es.py — Generación de voces en español peruano/LatAm (edge-tts) + procesamiento por personaje + lip-sync 24 Hz.

Uso:
  .venv/Scripts/python.exe engine/audio/tts_es.py episodes/<slug>/lines.json episodes/<slug>/voices

Salidas:
  voices/<id>.wav      (48 kHz mono float32 procesado por personaje)
  voices/dur.json      (duraciones exactas en segundos)
  voices/lips.json     (envolventes 24 Hz: apertura 'o' y brillo espectral 'b')
"""
import argparse
import asyncio
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import lfilter, stft

SR = 48000

# Casting oficial del elenco Kuota (voces neurales de Microsoft Edge TTS en español — ritmo ágil para TikTok!)
CAST_VOICES = {
    "PEPE":      {"voice": "es-PE-AlexNeural",   "rate": "+6%",  "pitch": "-10Hz"},
    "CARLA":     {"voice": "es-PE-CamilaNeural", "rate": "+14%", "pitch": "-2Hz"},
    "ROCKI":     {"voice": "es-MX-JorgeNeural",  "rate": "+22%", "pitch": "+14Hz"},
    "CAJERA":    {"voice": "es-CO-SalomeNeural", "rate": "+12%", "pitch": "+0Hz"},
    "PROVEEDOR": {"voice": "es-CO-GonzaloNeural","rate": "+14%", "pitch": "-4Hz"},
    "EXTRA":     {"voice": "es-CL-LorenzoNeural","rate": "+10%", "pitch": "+0Hz"},
}


def find_ffmpeg() -> str:
    env_ff = os.environ.get("FFMPEG_PATH")
    if env_ff and Path(env_ff).exists():
        return env_ff
    found = shutil.which("ffmpeg")
    if found:
        return found
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    links = local / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe"
    if links.exists():
        return str(links)
    pkgs = local / "Microsoft" / "WinGet" / "Packages"
    if pkgs.exists():
        for exe in pkgs.rglob("ffmpeg.exe"):
            return str(exe)
    sys.exit("tts_es.py: No se encontró ffmpeg. Instálalo con winget install Gyan.FFmpeg")


def peq(x: np.ndarray, freq: float, gain_db: float, q: float = 1.0) -> np.ndarray:
    """Peaking EQ (RBJ biquad) a 48 kHz."""
    A = 10 ** (gain_db / 40.0)
    w = 2.0 * np.pi * freq / SR
    al = np.sin(w) / (2.0 * q)
    b = np.array([1 + al * A, -2 * np.cos(w), 1 - al * A], dtype=np.float64)
    a = np.array([1 + al / A, -2 * np.cos(w), 1 - al / A], dtype=np.float64)
    return lfilter(b / a[0], a / a[0], x).astype(np.float32)


async def synth_mp3(text: str, voice: str, rate: str, pitch: str, dest: Path) -> None:
    import edge_tts

    part = dest.with_suffix(".mp3.part")
    last_err = None
    try:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, voice, rate=rate, pitch=pitch).save(str(part))
                if part.stat().st_size < 200:
                    raise OSError("edge-tts devolvió un archivo vacío")
                os.replace(part, dest)
                return
            except Exception as e:
                last_err = e
                if type(e).__name__ == "NoAudioReceived":
                    break
                await asyncio.sleep(1.5 * (attempt + 1))
        raise last_err
    finally:
        if part.exists():
            part.unlink()


def decode_mp3(ffmpeg_bin: str, mp3: Path) -> np.ndarray | None:
    try:
        r = subprocess.run(
            [ffmpeg_bin, "-y", "-loglevel", "error", "-i", str(mp3), "-ar", str(SR), "-ac", "1", "-f", "wav", "-"],
            capture_output=True,
            check=True,
        )
        y, _ = sf.read(io.BytesIO(r.stdout), dtype="float32")
        if len(y) < int(0.10 * SR) or float(np.abs(y).max()) < 1e-4:
            return None
        return y
    except Exception:
        return None


def trim_silence(y: np.ndarray) -> np.ndarray:
    pk = float(np.abs(y).max()) if len(y) else 0.0
    if pk < 1e-5:
        return y
    nz = np.where(np.abs(y) > pk * 0.02)[0]
    if not len(nz):
        return y
    a = max(0, int(nz[0]) - int(0.025 * SR))
    b = min(len(y), int(nz[-1]) + int(0.08 * SR))
    return y[a:b]


def process_character(y: np.ndarray, who: str, cut: float | None = None) -> np.ndarray:
    if cut is not None and cut > 0:
        n = min(len(y), int(cut * SR))
        y = y[:n].copy()
        f = min(len(y), int(0.04 * SR))
        if f > 0:
            y[-f:] *= np.linspace(1.0, 0.0, f, dtype=np.float32)

    y = y / (float(np.abs(y).max()) + 1e-9) * 0.90

    if who == "PEPE":
        # Deadpan grave y seco: saturación ligera + cuerpo en 180 Hz
        sat = np.tanh(y * 2.3) / np.tanh(2.3)
        y = 0.72 * y + 0.28 * sat
        y = peq(y, 180.0, 2.5, 0.85)
        y = peq(y, 2800.0, -1.2, 1.0)
    elif who == "CARLA":
        # Segura y cristalina
        y = peq(y, 3000.0, 1.8, 0.9)
    elif who == "ROCKI":
        # Intenso, brillante y con pegada teatral
        sat = np.tanh(y * 1.9) / np.tanh(1.9)
        y = 0.80 * y + 0.20 * sat
        y = peq(y, 3200.0, 2.6, 0.85)
        y = peq(y, 900.0, 1.2, 1.0)
    else:
        y = peq(y, 2400.0, 1.0, 1.0)

    y = y / (float(np.abs(y).max()) + 1e-9) * 0.90
    return y.astype(np.float32)


def extract_lipsync(y: np.ndarray) -> dict:
    """Calcula apertura de boca 'o' (RMS) y brillo 'b' (centroide espectral) a 24 Hz."""
    hop = SR // 24  # 2000 muestras = 1/24 s
    nperseg = 2400  # 50 ms
    freqs, _, Z = stft(y, fs=SR, nperseg=nperseg, noverlap=nperseg - hop, nfft=4096, boundary="zeros")
    mag = np.abs(Z)
    rms = np.sqrt((mag ** 2).mean(axis=0))
    p95 = float(np.percentile(rms, 95)) + 1e-9
    cen = (mag * freqs[:, None]).sum(axis=0) / (mag.sum(axis=0) + 1e-9)
    o = [round(float(np.clip((r / p95 - 0.08) / 0.78, 0.0, 1.0)), 2) for r in rms]
    b = [round(float(np.clip((c - 900.0) / 2600.0, 0.0, 1.0)), 2) for c in cen]
    return {"o": o, "b": b}


def main():
    ap = argparse.ArgumentParser(description="Spanish neural TTS + lip-sync para Kuota TikTok")
    ap.add_argument("lines", help="Ruta a lines.json")
    ap.add_argument("out_dir", help="Carpeta de salida voices/")
    args = ap.parse_args()

    ffmpeg_bin = find_ffmpeg()
    lines = json.loads(Path(args.lines).read_text(encoding="utf-8"))
    out_dir = Path(args.out_dir)
    cache_dir = out_dir / ".cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    dur = {}
    lips = {}

    for line in lines:
        lid = line["id"]
        who = line.get("who", "PEPE").upper()
        cast = CAST_VOICES.get(who, CAST_VOICES["EXTRA"])
        voice = line.get("voice") or cast["voice"]
        rate = line.get("rate") or cast["rate"]
        pitch = line.get("pitch") or cast["pitch"]
        say = line.get("say") or line["text"]

        key = hashlib.sha1(json.dumps([voice, rate, pitch, say], ensure_ascii=False).encode("utf-8")).hexdigest()[:16]
        mp3 = cache_dir / f"{key}.mp3"

        y = decode_mp3(ffmpeg_bin, mp3) if mp3.exists() else None
        if y is None:
            if mp3.exists():
                mp3.unlink()
            asyncio.run(synth_mp3(say, voice, rate, pitch, mp3))
            y = decode_mp3(ffmpeg_bin, mp3)
            if y is None:
                sys.exit(f"tts_es.py: No se pudo decodificar audio de línea '{lid}'")

        y = trim_silence(y)
        y = process_character(y, who, cut=line.get("cut"))
        sf.write(out_dir / f"{lid}.wav", y, SR)
        dur[lid] = round(len(y) / SR, 3)
        lips[lid] = extract_lipsync(y)
        print(f"  [VO] {lid:6s} ({who:9s}) {dur[lid]:5.2f}s  {line['text']}")

    (out_dir / "dur.json").write_text(json.dumps(dur, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "lips.json").write_text(json.dumps(lips, ensure_ascii=False), encoding="utf-8")
    print(f"OK voices: {len(lines)} lineas -> {out_dir}")


if __name__ == "__main__":
    main()
