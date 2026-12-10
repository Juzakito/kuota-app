"""parse_script.py — Compila cualquier guion de kuota-guion-video (.md) en episode.json + lines.json + tiktok-post.json + CREDITS.

También soporta --retime <episode_dir> después de correr tts_es.py para garantizar que ninguna línea de voz
se solape ni se corte por ser más larga que el estimado del guion.

Uso:
  .venv/Scripts/python.exe engine/pipeline/parse_script.py Videos_redes/Guiones/<slug>.md episodes/<slug>
  .venv/Scripts/python.exe engine/pipeline/parse_script.py --retime episodes/<slug>
"""
import argparse
import json
import re
import unicodedata
from pathlib import Path


def slugify(text: str) -> str:
    s = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def spanish_tts_normalize(text: str) -> str:
    """Prepara texto en español peruano para pronunciación natural en edge-tts."""
    t = text.strip()
    t = re.sub(r"\bPOS\b", "pe o ese", t)
    t = re.sub(r"\bIGV\b", "i ge ve", t)
    t = re.sub(r"\bDNI\b", "de ene i", t)
    t = re.sub(r"\bRUC\b", "ruc", t)
    t = re.sub(r"\bRUS\b", "rus", t)
    t = re.sub(r"\bSUNAT\b", "sunat", t)
    t = re.sub(r"\bS/\s*([\d,\.]+)", r"\1 soles", t)
    t = t.replace("°C", " grados")
    t = t.replace("…", ", ")
    t = t.replace("...", ", ")
    # Afinar tartamudeo "…¿Pre-qué?" para que edge-tts no lea el guion literal
    t = re.sub(r"Pre-qué", "pre, qué", t, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", t).strip()


def parse_time_range(cell: str) -> tuple[float, float]:
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", cell)]
    if len(nums) >= 2:
        return nums[0], nums[1]
    if len(nums) == 1:
        return nums[0], nums[0] + 2.5
    return 0.0, 2.5


def parse_dialogue(cell: str) -> list[tuple[str, str]]:
    """Extrae pares (HABLANTE, frase) desde la celda Diálogo del guion."""
    cleaned = re.sub(r"\s+", " ", cell.strip())
    if not cleaned:
        return []
    # Busca patrones como PEPE: ..., CARLA: ..., CAJERA (off): ..., ROCKI: ...
    pat = re.compile(r"\b([A-ZÁÉÍÓÚÑ]{3,16})(?:\s*\([^)]*\))?:\s*")
    matches = list(pat.finditer(cleaned))
    if not matches:
        return []
    out = []
    for i, m in enumerate(matches):
        who = m.group(1).upper()
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(cleaned)
        utter = cleaned[start:end].strip(" \"'“”")
        if utter:
            out.append((who, utter))
    return out


def infer_shot_kind(plano: str, fase: str, visual: str, texto: str, world: str) -> tuple[str, dict]:
    low = f"{plano} {fase} {visual} {texto}".lower()
    if "cartel de título" in low or "cierre" in fase.lower():
        return "title_card", {}
    if "meses después" in low or "corte a negro" in low or "días después" in low:
        return "time_skip", {"text": texto.strip() or "3 MESES DESPUÉS"}
    if "ráfaga" in low or "ametralladora" in low:
        return "rafaga", {"prop": "lentes3d"}
    if "silencio" in low and ("empuje" in low or "gota" in low):
        return "pepe_rocki", {"silence": True}
    if "portal" in low and "pos" in low:
        return "pos_insert", {"posState": "portal", "rockiHit": True, "portalRush": True}
    if "pos" in low and "inserto" in low:
        st = "green" if "verde" in low or "aprobada" in low else "red"
        return "pos_insert", {"posState": st, "cardSwipe": "tarjeta" in low}
    if "explota" in low and "rocki" in low:
        return "rocki_explode", {}
    if "tropieza" in low and "carla" in low:
        return "carla_trip", {}
    if "camioneta" in low or "desde la calle" in low:
        return "street_finale", {}
    if "calculadora" in low or "barra de" in low:
        return "calc_world", {"showBar": "barra" in low}
    if "contador" in low:
        return "counter_drop", {}
    if "iphone" in low or "tentación" in low:
        return "temptation", {}
    if "sepia" in low or "flashback" in low or "proveedor" in low:
        return "flashback_two", {"prop": "casacas_tower" if "casaca" in low else "jeans_tower"}
    if "pepe–carla" in low or ("pepe" in low and "carla" in low):
        return "pepe_carla", {}
    if "pepe–rocki" in low or ("pepe" in low and "rocki" in low):
        return "pepe_rocki", {"lookAway": "sin mirarlo" in low}
    if "cajera" in low or "mostrador" in low:
        return "counter_two", {"warm": "cálida" in low or "lentes de sol" in low, "shades": "lentes de sol" in low}
    if ("primer plano" in low or "reacción" in low) and "rocki" in low:
        return "rocki_cu", {
            "shake": 11 if "sacudida" in low else 0,
            "fanJean": "abanica" in low,
            "sweat": "sudando" in low,
            "calm": "calmada" in low,
            "point": "señala" in low,
        }
    if "primer plano" in low or "reacción" in low:
        return "pepe_cu", {"shrinkPupils": "pupilas" in low, "hugPaca": "abrazando" in low}
    return "pepe_rocki", {}


def infer_sfx(sfx_cell: str, t0: float, t1: float) -> list[dict]:
    low = sfx_cell.lower()
    out = []
    if "bip" in low or "error" in low:
        out.append({"type": "posError", "t": t0 + 0.05})
    if "ding dorado" in low:
        out.append({"type": "dingGold", "t": t0 + 0.15})
    elif "ding" in low:
        out.append({"type": "ding", "t": t0 + 0.6})
    if "cadena" in low or "clinc" in low:
        out.append({"type": "chain", "t": t0 + 0.35})
    if "blip" in low:
        out.append({"type": "blip", "t": t0 + 0.12})
    if "tropiezo" in low or "rodando" in low:
        out.append({"type": "trip", "t": t0 + 0.8})
    if "grillos" in low:
        out.append({"type": "crickets", "t": t0 + 0.1})
    if "kraa" in low:
        out.append({"type": "kraa", "t": t0 + 0.45})
    if "explosión" in low:
        out.append({"type": "clothesBoom", "t": t0 + 0.4})
    if "whoosh" in low:
        out.append({"type": "whoosh", "t": max(t0, t1 - 0.35)})
    if "trombón" in low:
        out.append({"type": "sadTrombone", "t": t0 + 0.1})
    if "gota" in low:
        out.append({"type": "drop", "t": t0 + 0.7})
    if "portal" in low or "sub-boom" in low:
        out.append({"type": "portalOpen", "t": t0 + 0.4})
    if "teclas" in low or "calculadora" in low:
        out.append({"type": "calcKeys", "t": t0 + 0.2})
    if "puñetazo" in low:
        for k in range(3):
            out.append({"type": "punch", "t": t0 + 0.25 + k * 0.8})
    if "candado" in low:
        out.append({"type": "lock", "t": max(t0, t1 - 0.6)})
    if "caja registradora" in low:
        out.append({"type": "cashRegister", "t": t0 + 0.9})
    if "disco rayado" in low:
        out.append({"type": "scratch", "t": t0 + 0.8})
    if "motor" in low:
        out.append({"type": "motor", "t": t0 + 0.05})
    if "golpe" in low:
        out.append({"type": "slam", "t": t0 + 0.05})
        out.append({"type": "slam", "t": t0 + 0.42, "v": 0.85})
    return out


def parse_script_md(md_path: Path, out_dir: Path) -> dict:
    raw = md_path.read_text(encoding="utf-8")
    m_title = re.search(r"^#\s+(?:Ejemplo:\s*)?(.+)$", raw, re.M)
    full_title = (m_title.group(1).strip() if m_title else md_path.stem).strip('"“”')
    clean_title = re.sub(r"\s*\([^)]*\)\s*$", "", full_title).strip('"“” ')
    m_obj = re.search(r"\*\*Objetivo:\*\*\s*(.+)", raw)
    objetivo = m_obj.group(1).strip() if m_obj else clean_title

    # Extraer filas de tabla de planos
    table_lines = [ln.strip() for ln in raw.splitlines() if ln.strip().startswith("|") and ln.strip().endswith("|")]
    rows = []
    for ln in table_lines[2:]:  # salta encabezado y separador
        cols = [c.strip() for c in ln.strip("|").split("|")]
        if len(cols) >= 8 and re.match(r"^\d+$", cols[0]):
            rows.append(cols)

    shots = []
    lines = []
    vo = {}
    wipes = []
    tags = []
    callouts = []
    sfx = []
    cues = []
    world_cuts = []

    line_idx = 1
    current_world = "bodega" if "bodega" in raw[:900].lower() else "importadora"
    home_world = current_world

    for cols in rows:
        num, tiempo, plano, fase, visual, dialogo, texto, sfx_cell = cols[:8]
        t0, t1 = parse_time_range(tiempo)
        low_all = f"{plano} {fase} {visual} {texto}".lower()

        if "sepia" in low_all or "flashback" in low_all:
            current_world = "flashback"
        elif "calculadora" in low_all or "barra de" in low_all:
            current_world = "calculadora"
        elif "calle" in low_all or "camioneta" in low_all:
            current_world = "calle"
        elif "3 meses" in low_all or "cálida" in low_all:
            current_world = f"{home_world}_warm"
        elif "bodega" in low_all:
            current_world = "bodega"
        elif "vuelta" in low_all or "importadora" in low_all:
            current_world = home_world

        if "espiral" in plano.lower():
            wipes.append([t0, 0.20])
            world_cuts.append(t0)

        kind, params = infer_shot_kind(plano, fase, visual, texto, current_world)
        amb = "silence" if params.get("silence") else current_world
        shots.append({"id": f"s{num}", "t0": t0, "t1": t1, "kind": kind, "world": current_world, "amb": amb, "params": params})

        # Diálogos
        utts = parse_dialogue(dialogo)
        if utts:
            span = max(0.6, (t1 - t0) / len(utts))
            for k, (who, text_str) in enumerate(utts):
                lid = f"l{line_idx:02d}"
                line_idx += 1
                vo[lid] = round(t0 + 0.12 + k * span, 2)
                lines.append({
                    "id": lid,
                    "who": who,
                    "text": text_str,
                    "say": spanish_tts_normalize(text_str),
                })

        # Etiquetas de mundo o carteles kinéticos
        txt_clean = re.sub(r"\*\*|\(CTA opcional\)", "", texto).strip()
        if txt_clean:
            if txt_clean.upper().startswith("MUNDO "):
                parts = txt_clean.split(":", 1)
                tags.append({"t0": t0 + 0.1, "t1": t1, "title": parts[0].strip(), "sub": parts[1].strip() if len(parts) > 1 else "", "bg": "#1A3BB0", "fg": "#ffffff"})
            elif kind != "time_skip":
                bg = "#1f9a52" if ("✅" in txt_clean or "ganancia" in txt_clean.lower()) else "#ff334b" if ("❌" in txt_clean or "0.00" in txt_clean) else "#f2541b"
                callouts.append({"t0": t0 + 0.12, "t1": max(t0 + 1.2, t1 - 0.08), "text": txt_clean, "bg": bg, "fg": "#ffffff", "big": "🔒" in txt_clean or "S/" in txt_clean})

        sfx.extend(infer_sfx(sfx_cell, t0, t1))

        # Cues musicales automáticos
        sl = sfx_cell.lower()
        if "guitarra surf" in sl:
            cues.append({"name": f"surf_{num}", "kind": "surf_sting", "t0": t0, "t1": t1 + 0.4})
        elif "theremin" in sl or "tema principal" in sl:
            cues.append({"name": f"theme_{num}", "kind": "theme", "t0": t0, "t1": t1 + 2.5})
        elif "polka" in sl:
            cues.append({"name": f"polka_{num}", "kind": "polka", "t0": t0, "t1": t1})
        elif "piano de juguete" in sl:
            cues.append({"name": f"toy_{num}", "kind": "toypiano", "t0": t0, "t1": t1})
        elif "stinger" in sl or "ráfaga" in low_all:
            cues.append({"name": f"mont_{num}", "kind": "montage", "t0": t0, "t1": t1})
        elif "trémolo" in sl:
            cues.append({"name": f"trem_{num}", "kind": "tremolo", "t0": t0, "t1": t1})
        elif "corte seco de música" in sl or params.get("silence"):
            cues.append({"name": f"sil_{num}", "kind": "silence", "t0": t0, "t1": t1})

    dur = max((s["t1"] for s in shots), default=60.0)
    # Asegurar cierre musical triunfal en los últimos segundos
    if shots:
        end_shot = shots[-1]
        cues.append({"name": "finale", "kind": "finale", "t0": max(0, end_shot["t0"] - 4.0), "t1": dur, "hit": end_shot["t0"]})

    # Dividir título en 2 líneas cortas para el cartel de título
    words = clean_title.split()
    mid = max(1, len(words) // 2)
    title_lines = [" ".join(words[:mid]), " ".join(words[mid:])] if len(words) > 2 else [clean_title]

    episode = {
        "slug": slugify(clean_title),
        "title": clean_title,
        "titleLines": title_lines,
        "objetivo": objetivo,
        "cta": "DESCARGA KUOTA · ORDENA TU PLATA",
        "sourceScript": str(md_path),
        "duration": dur,
        "shots": shots,
        "vo": vo,
        "wipes": wipes,
        "tags": tags,
        "callouts": callouts,
        "cues": cues,
        "sfx": sfx,
        "worldCuts": sorted(set(world_cuts)),
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "episode.json").write_text(json.dumps(episode, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "lines.json").write_text(json.dumps(lines, indent=2, ensure_ascii=False), encoding="utf-8")
    write_metadata(out_dir, episode)
    print(f"OK parsed {md_path.name} -> {out_dir} ({len(shots)} shots, {len(lines)} lines, {dur:.1f}s)")
    return episode


def write_metadata(out_dir: Path, episode: dict) -> None:
    tiktok_post = {
        "slug": episode["slug"],
        "title": episode["title"],
        "caption": episode.get("caption") or f"{episode['title']} — {episode['objetivo']} Descarga Kuota y ordena la plata de tu negocio en soles.",
        "hashtags": episode.get("hashtags") or [
            "#Kuota", "#EmprendedoresPeru", "#FinanzasMYPE", "#NegociosPeru",
            "#Gamarra", "#EducacionFinanciera", "#MYPESPeru", "#TikTokPeru", "#Presupuesto"
        ],
        "format": "1080x1920 (9:16 TikTok)",
        "fps": 24,
        "targetLufs": -14.0,
        "durationSec": episode["duration"],
        "coverSec": round(episode["duration"] - 2.0, 2),
        **({"cover": episode["cover"]} if episode.get("cover") else {}),
    }
    (out_dir / "tiktok-post.json").write_text(json.dumps(tiktok_post, indent=2, ensure_ascii=False), encoding="utf-8")

    credits = "\n".join([
        f"CREDITS — {episode['title']} (Kuota)",
        "",
        "Original characters (Pepe, Carla, Rocki), script, animation and brand assets: Kuota Inc.",
        "Original music score & procedural cartoon foley: synthesized in Python/NumPy (MIT / Kuota)",
        "Voices: Microsoft Edge Neural TTS (es-PE / es-MX / es-CO via edge-tts) — verify commercial voice terms before paid ads",
        "Rendering toolkit adapted from Lemo-Opuscar core/render (see engine/lemo-opuscar/LICENSE)",
        "Fonts: Baloo 2, Titan One, Bungee, VT323 — Google Fonts, SIL Open Font License 1.1",
        "",
    ])
    (out_dir / "CREDITS").write_text(credits, encoding="utf-8")


def retime_episode(ep_dir: Path) -> None:
    """Ajusta los tiempos de VO y planos usando las duraciones reales de voices/dur.json para cero solapamientos."""
    ep_path = ep_dir / "episode.json"
    dur_path = ep_dir / "voices" / "dur.json"
    if not (ep_path.exists() and dur_path.exists()):
        return
    ep = json.loads(ep_path.read_text(encoding="utf-8"))
    durs = json.loads(dur_path.read_text(encoding="utf-8"))
    vo = ep.get("vo", {})
    shots = ep.get("shots", [])

    # Agrupar líneas por plano original
    shot_lines: list[list[tuple[str, float]]] = [[] for _ in shots]
    for lid, t0 in sorted(vo.items(), key=lambda kv: kv[1]):
        idx = next((i for i, s in enumerate(shots) if s["t0"] - 0.05 <= t0 < s["t1"]), len(shots) - 1)
        shot_lines[idx].append((lid, durs.get(lid, 1.5)))

    # Recalcular línea de tiempo acumulativa sin recortar ninguna voz
    old_bounds = [(s["t0"], s["t1"]) for s in shots]
    new_bounds = []
    cur_t = 0.0
    new_vo = {}

    for i, sh in enumerate(shots):
        orig_len = max(0.5, sh["t1"] - sh["t0"])
        lns = shot_lines[i]
        pad_pre = 0.08
        gap = 0.12
        pad_post = 0.16
        voice_need = (pad_pre + sum(d for _, d in lns) + gap * max(0, len(lns) - 1) + pad_post) if lns else 0.0
        new_len = round(max(orig_len, voice_need), 2)
        if sh.get("kind") == "title_card":
            new_len = max(new_len, 4.5)  # regla >= 4 s para cartel de título!

        t_cursor = cur_t + pad_pre
        for lid, d in lns:
            new_vo[lid] = round(t_cursor, 3)
            t_cursor += d + gap

        sh["t0"] = round(cur_t, 3)
        sh["t1"] = round(cur_t + new_len, 3)
        new_bounds.append((sh["t0"], sh["t1"]))
        cur_t = sh["t1"]

    def remap(old_t: float) -> float:
        for (a0, a1), (b0, b1) in zip(old_bounds, new_bounds):
            if old_t <= a1 + 1e-4:
                u = (old_t - a0) / max(a1 - a0, 1e-4)
                return round(b0 + max(0.0, min(1.0, u)) * (b1 - b0), 3)
        return round(cur_t, 3)

    ep["vo"] = new_vo
    ep["duration"] = round(cur_t, 2)
    ep["wipes"] = [[remap(tc), hw] for tc, hw in ep.get("wipes", [])]
    ep["tags"] = [{**tg, "t0": remap(tg["t0"]), "t1": remap(tg["t1"])} for tg in ep.get("tags", [])]
    ep["callouts"] = [{**c, "t0": remap(c["t0"]), "t1": remap(c["t1"])} for c in ep.get("callouts", [])]
    ep["cues"] = [
        {**c, "t0": remap(c["t0"]), "t1": remap(c["t1"]),
         **({"hit": remap(c["hit"])} if "hit" in c else {}),
         **({"hits": [remap(h) for h in c["hits"]]} if "hits" in c else {})}
        for c in ep.get("cues", [])
    ]
    ep["sfx"] = [{**s, "t": remap(s["t"])} for s in ep.get("sfx", [])]
    ep["worldCuts"] = sorted(set(remap(wc) for wc in ep.get("worldCuts", [])))

    ep_path.write_text(json.dumps(ep, indent=2, ensure_ascii=False), encoding="utf-8")
    write_metadata(ep_dir, ep)
    print(f"OK retimed {ep_dir.name}: {ep['duration']:.2f}s (cero solapamientos de voz)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", nargs="?", help="Guion .md o carpeta de episodio (con --retime)")
    ap.add_argument("dst", nargs="?", help="Carpeta de salida episodes/<slug>")
    ap.add_argument("--retime", action="store_true", help="Reajusta timeline con duraciones reales de voices/dur.json")
    args = ap.parse_args()

    if args.retime:
        retime_episode(Path(args.src))
    else:
        if not args.src:
            raise SystemExit("Uso: parse_script.py <guion.md> [episodes/<slug>]")
        md = Path(args.src)
        dst = Path(args.dst) if args.dst else Path("episodes") / md.stem
        parse_script_md(md, dst)


if __name__ == "__main__":
    main()
