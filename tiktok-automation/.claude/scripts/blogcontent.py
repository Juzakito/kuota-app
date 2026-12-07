"""Excel I/O for the kuota-blog agent.

  python -X utf8 .claude/scripts/blogcontent.py prev            -> preguntas ya propuestas + noticias aún no usadas
  python -X utf8 .claude/scripts/blogcontent.py write ideas.json -> crea Blogcontent/Contenidos<fecha>.xlsx y marca News_Trancking.xlsx

  python -X utf8 .claude/scripts/blogcontent.py list [pilar]     -> preguntas del Contenidos más reciente: #, estado, imagen, slug
  python -X utf8 .claude/scripts/blogcontent.py mark <Estado> 3,5 -> marca esas filas (#): Investigado | Redactado | Subido | "Con imagen"
  python -X utf8 .claude/scripts/blogcontent.py landing 3,5     -> carpeta de cada # en Landing_Kuota (ruta para git) y si existe
  python -X utf8 .claude/scripts/blogcontent.py status [fecha]   -> estado end-to-end y vacíos (fecha = AAAA-MM-DD del Contenidos)
  python -X utf8 .claude/scripts/blogcontent.py export 3,5|listos [fecha] -> copia artículo + imagen a Landing_Kuota/Content_blog/<pilar>/<slug>/

Registro global del equipo (Supabase, proyecto kuota-contenidos, tabla registro; credenciales en .claude/scripts/.env):
  python -X utf8 .claude/scripts/blogcontent.py registro [blog|video|noticia]      -> temas ya tomados por todo el equipo
  python -X utf8 .claude/scripts/blogcontent.py ideas news/<archivo>.md            -> sube cada noticia o consejo (consejos-financieros/<archivo>.md) con su investigación
  python -X utf8 .claude/scripts/blogcontent.py reservar video "<título>" [fuente] -> reserva un tema; sale con error si ya existe. Fuente "<archivo>.md#N" enlaza el video con esa idea
  python -X utf8 .claude/scripts/blogcontent.py estado <tipo> "<título>" <Estado> [url] [publicado_at] -> cambia estado y registra hora Lima (auto-reserva si es video)
  python -X utf8 .claude/scripts/blogcontent.py sync-crm                               -> sincroniza ideas, guiones, renders, horarios y recibos publicados al CRM
  python -X utf8 .claude/scripts/blogcontent.py metricas [videos.json]                 -> guarda la foto de hoy de TikTok; sin archivo, imprime el historial
  python -X utf8 .claude/scripts/blogcontent.py seed                                   -> sube al registro lo local (Excels, guiones, noticias y consejos)

ideas.json: {"preguntas": [{"pilar","formato","pregunta","intencion","negocio","noticia","fuente"}],
             "noticias":  [{"titular","archivo"}]}   # archivo = news/AAAA-MM-DD.md
"""
import json, os, re, sys, datetime, getpass, shutil, unicodedata, urllib.error, urllib.parse, urllib.request
from collections import Counter
from pathlib import Path
import openpyxl
from openpyxl.styles import Font

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "Blogcontent"
TRACK = ROOT / "News_Trancking.xlsx"
LANDING = ROOT.parent / "Landing_Kuota" / "Content_blog"
IMG = OUT / "imágenes blog"
COLS = ["#", "Pilar", "Formato", "Pregunta", "Intención (por qué lo busca el dueño de la mype)", "Tipo de negocio", "Noticia origen", "Fuente", "Estado", "Con imagen"]
KEYS = ["pilar", "formato", "pregunta", "intencion", "negocio", "noticia", "fuente"]
TRACK_COLS = ["Noticia", "Fecha de archivo", "Publicado en Blog", "Publicado en Redes"]  # user's own headers
MARK = "Ideación"
STATES = ["Pendiente", "Investigado", "Redactado", "Subido"]  # only moves forward; Subido = pushed to the landing repo


def norm(s):
    return " ".join(str(s or "").lower().split())


def api(method, query, body=None, prefer="", table="registro", raise_http=False):
    """PostgREST call on the shared tables. The secret key bypasses RLS; it never leaves .env."""
    f = Path(__file__).with_name(".env")
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            k, _, v = line.partition("=")
            if k.strip():
                os.environ.setdefault(k.strip(), v.strip())
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SECRET_KEY")
    if not (url and key):
        sys.exit("Falta .claude/scripts/.env con SUPABASE_URL y SUPABASE_SECRET_KEY: pídelo al equipo. No se escribió nada.")
    req = urllib.request.Request(f"{url}/rest/v1/{table}?{query}", method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"apikey": key, "Authorization": f"Bearer {key}",
                                          "Content-Type": "application/json", "Prefer": prefer})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            t = r.read()
            return json.loads(t) if t else []
    except urllib.error.HTTPError as e:
        msg = e.read().decode()[:300]
        if raise_http:
            raise RuntimeError(f"Supabase {e.code}: {msg}")
        sys.exit(f"Supabase {e.code}: {msg}")
    except urllib.error.URLError as e:
        sys.exit(f"Sin conexión a Supabase ({e.reason}). No se escribió nada.")


def reservar(tipo, items):
    """Insert items into the registro; returns the claves inserted. Missing ones were already taken by someone."""
    if not items:
        return set()
    rows = [{"tipo": tipo, "pilar": None, "fuente": None, "estado": "Pendiente", "con_imagen": False,
             "responsable": getpass.getuser(), **it} for it in items]  # PostgREST bulk insert needs the same keys in every row
    got = api("POST", "on_conflict=tipo,clave&select=clave", rows, "resolution=ignore-duplicates,return=representation")
    return {r["clave"] for r in got}


def tracking():
    """Return (wb, ws, {header_norm: col_idx}); writes headers if the sheet is empty."""
    wb = openpyxl.load_workbook(TRACK) if TRACK.exists() else openpyxl.Workbook()
    ws = wb.active
    if ws.max_row == 1 and all(c.value is None for c in ws[1]):
        for i, h in enumerate(TRACK_COLS, 1):
            ws.cell(1, i, h).font = Font(bold=True)
    head = {norm(c.value): c.column for c in ws[1] if c.value}
    for h in TRACK_COLS:  # missing columns get appended, existing ones are kept
        if norm(h) not in head:
            col = ws.max_column + 1
            ws.cell(1, col, h).font = Font(bold=True)
            head[norm(h)] = col
    return wb, ws, head


def prev():
    seen = [f'{r["pilar"]} | {r["titulo"]}' for r in api("GET", "tipo=eq.blog&select=pilar,titulo&order=id")]
    print("## Preguntas ya propuestas por todo el equipo (registro global)"); print("\n".join(seen) or "(ninguna)")
    print("\n## Noticias disponibles para News (no están en el tracking; más antiguas primero)")
    print("\n".join(f"{a} | {t}" for a, t in pending()) or "(ninguna: todas las noticias de news/ ya están en el tracking)")


def pending():
    """News from news/*.md not used yet, locally (News_Trancking.xlsx) or by anyone (registro). Any state counts as used."""
    used = {}  # norm(titular) -> report date
    if TRACK.exists():
        _, ws, head = tracking()
        t, f = head[norm("Noticia")], head[norm("Fecha de archivo")]
        for row in ws.iter_rows(min_row=2):
            if row[t - 1].value:
                d = row[f - 1].value
                used[norm(row[t - 1].value)] = d.date().isoformat() if isinstance(d, datetime.datetime) else str(d or "").strip()
    for r in api("GET", "tipo=eq.noticia&estado=neq.Idea&select=titulo,fuente"):
        used.setdefault(norm(r["titulo"]), Path(r["fuente"] or "").stem[:10])
    per_day = Counter(used.values())
    out = []
    for md in sorted((ROOT / "news").glob("*.md")):
        titles = re.findall(r"^## \d+\.\s*(.+?)\s*$", md.read_text(encoding="utf-8"), re.M)
        if per_day.get(md.stem[:10], 0) >= len(titles):  # day complete even if titles were typed differently
            continue
        out += [(f"news/{md.name}", x) for x in titles if norm(x) not in used]
    return out


def write(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    qs = data["preguntas"]
    assert qs and all(q.get("pregunta") and q.get("pilar") for q in qs), "cada pregunta necesita pilar y pregunta"

    # fail before writing anything if Excel holds the tracking file
    if TRACK.exists():
        try:
            open(TRACK, "r+b").close()
        except PermissionError:
            sys.exit(f"{TRACK.name} está abierto en Excel: ciérralo y vuelve a correr.")
    wb_t, ws_t, head = tracking()

    # reserve in the shared registro first: a question someone already took (same slug) is dropped here
    qs = list({slug(q["pregunta"]): q for q in qs}.values())
    ok = reservar("blog", [{"clave": slug(q["pregunta"]), "titulo": q["pregunta"], "pilar": q["pilar"],
                            "fuente": q.get("fuente") or None} for q in qs])
    taken = [q["pregunta"] for q in qs if slug(q["pregunta"]) not in ok]
    qs = [q for q in qs if slug(q["pregunta"]) in ok]
    reservar("noticia", [{"clave": slug(n["titular"]), "titulo": n["titular"], "fuente": n.get("archivo") or None,
                          "estado": MARK} for n in data.get("noticias", [])])
    if data.get("noticias"):  # the ones already there as "Idea" are now used
        api("PATCH", "tipo=eq.noticia&estado=eq.Idea&clave=in.(" + ",".join(slug(n["titular"]) for n in data["noticias"]) + ")",
            {"estado": MARK})
    if taken:
        print(f"YA TOMADAS por el equipo ({len(taken)}), no se guardaron:\n" + "\n".join(f"- {t}" for t in taken))
    if not qs:
        sys.exit("Todas las preguntas ya existían en el registro: escribe otras.")

    OUT.mkdir(exist_ok=True)
    day = datetime.date.today().isoformat()
    dest, n = OUT / f"Contenidos{day}.xlsx", 2
    while dest.exists():
        dest, n = OUT / f"Contenidos{day}-{n}.xlsx", n + 1
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Preguntas"
    ws.append(COLS)
    for c in ws[1]:
        c.font = Font(bold=True)
    for i, q in enumerate(qs, 1):
        ws.append([i] + [q.get(k, "") for k in KEYS] + [STATES[0], ""])
    for col, w in zip("ABCDEFGHIJ", (4, 22, 16, 70, 50, 24, 40, 40, 14, 12)):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"; ws.auto_filter.ref = ws.dimensions
    wb.save(dest)

    t, p, f = head[norm("Noticia")], head[norm("Publicado en Blog")], head[norm("Fecha de archivo")]
    rows = {norm(r[t - 1].value): r[0].row for r in ws_t.iter_rows(min_row=2) if r[t - 1].value}
    for nw in data.get("noticias", []):
        r = rows.get(norm(nw["titular"]))
        if r is None:
            r = ws_t.max_row + 1
            ws_t.cell(r, t, nw["titular"])
            ws_t.cell(r, f, Path(nw.get("archivo", "")).stem)  # report date, e.g. 2026-11-26
            rows[norm(nw["titular"])] = r
        if norm(ws_t.cell(r, p).value) in ("", norm(MARK)):  # never downgrade a later state (e.g. "Publicado")
            ws_t.cell(r, p, MARK)
    wb_t.save(TRACK)
    print(f"OK {dest}\nTracking: {len(data.get('noticias', []))} noticias marcadas como {MARK}")


def slug(q):
    """Shared file name for research, article, image and landing folder."""
    q = unicodedata.normalize("NFKD", str(q)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", q).strip("-")


def latest(fecha=""):
    """Newest Contenidos file by its date and -N suffix (Contenidos2026-11-29-2 > Contenidos2026-11-29); fecha filters by day."""
    def key(f):
        m = re.match(r"Contenidos(\d{4}-\d{2}-\d{2})(?:-(\d+))?$", f.stem)
        return (m.group(1), int(m.group(2) or 1)) if m else ("", 0)
    files = sorted((f for f in OUT.glob("Contenidos*.xlsx") if key(f)[0].startswith(fecha)), key=key)
    if not files:
        sys.exit(f"No hay Contenidos{fecha}*.xlsx en Blogcontent/")
    return files[-1]


def sheet(f):
    """(wb, ws, {"estado": col, "img": col}); adds missing columns to older files."""
    wb = openpyxl.load_workbook(f); ws = wb.active
    head = {norm(c.value): c.column for c in ws[1] if c.value}
    cols = {}
    for key, name in (("estado", "Estado"), ("img", "Con imagen")):
        if norm(name) not in head:
            head[norm(name)] = ws.max_column + 1
            ws.cell(1, head[norm(name)], name).font = Font(bold=True)
        cols[key] = head[norm(name)]
    return wb, ws, cols


def rows(ws, cols):
    for r in ws.iter_rows(min_row=2):
        if r[3].value:
            yield {"n": r[0].value, "pilar": r[1].value, "pregunta": r[3].value, "slug": slug(r[3].value),
                   "estado": ws.cell(r[0].row, cols["estado"]).value or STATES[0],
                   "img": ws.cell(r[0].row, cols["img"]).value or "", "row": r[0].row}


def writable(f):
    try:
        open(f, "r+b").close()
    except PermissionError:
        sys.exit(f"{f.name} está abierto en Excel: ciérralo y vuelve a correr.")


def list_(pilar=""):
    f = latest(); _, ws, cols = sheet(f)
    print(f"## {f.relative_to(ROOT)}  (# | Pilar | Estado | Con imagen | Pregunta | slug)")
    for x in rows(ws, cols):
        if not pilar or norm(pilar) in norm(x["pilar"]):
            print(f'{x["n"]} | {x["pilar"]} | {x["estado"]} | {x["img"] or "-"} | {x["pregunta"]} | {x["slug"]}')


def mark(state, nums):
    is_img = norm(state) == "con imagen"
    if not is_img:
        state = next((s for s in STATES if norm(s) == norm(state)), None)
        assert state, f'Estado debe ser uno de {STATES} o "Con imagen"'
    f = latest(); writable(f)
    wb, ws, cols = sheet(f)
    want = {int(n) for n in nums.split(",") if n.strip()}
    done, changed = set(), []
    for x in rows(ws, cols):
        if x["n"] in want:
            if is_img:
                ws.cell(x["row"], cols["img"], "Sí"); changed.append(x["slug"])
            elif STATES.index(state) > STATES.index(x["estado"] if x["estado"] in STATES else STATES[0]):  # never downgrade
                ws.cell(x["row"], cols["estado"], state); changed.append(x["slug"])
            done.add(x["n"])
    wb.save(f)
    if changed:
        api("PATCH", "tipo=eq.blog&clave=in.(" + ",".join(changed) + ")",  # slugs are [a-z0-9-]: no quoting needed
            {"con_imagen": True} if is_img else {"estado": state})
    label = "Con imagen" if is_img else state
    print(f"OK {f.name}: {sorted(done)} -> {label}" + (f" | no encontradas: {sorted(want - done)}" if want - done else ""))


PILAR_DIR = {"opciones-para-emprendedores": "oportunidades"}  # Landing folder name when it differs from the pilar's slug


def files_of(x):
    s = x["slug"]; img = sorted(IMG.glob(f"{s}.*")) if IMG.exists() else []
    pilar = slug(x["pilar"])
    return {"research": OUT / "research" / f"{s}.md", "articulo": OUT / "articulos" / f"{s}.md",
            "imagen": img[0] if img else None, "landing": LANDING / PILAR_DIR.get(pilar, pilar) / s}


def gaps(x):
    """What is missing or inconsistent between the Excel and the files, for one question."""
    f, e, out = files_of(x), x["estado"], []
    written = e in ("Redactado", "Subido")
    if e in ("Investigado", "Redactado", "Subido") and not f["research"].exists(): out.append("Excel dice investigado pero falta research")
    if e == "Pendiente" and f["research"].exists(): out.append("hay research pero Excel dice Pendiente")
    if written and not f["articulo"].exists(): out.append("Excel dice redactado pero falta artículo")
    if not written and f["articulo"].exists(): out.append("hay artículo pero Excel no dice Redactado")
    if e == "Subido" and not f["landing"].exists(): out.append("Excel dice Subido pero falta la carpeta en Landing")
    if x["img"] and not f["imagen"]: out.append("Excel dice Con imagen pero falta la imagen")
    if not x["img"] and f["imagen"]: out.append("hay imagen pero Excel no dice Con imagen")
    if written and not f["imagen"]: out.append("falta imagen")
    return out


def ready(x):
    f = files_of(x)
    return bool(x["estado"] == "Redactado" and x["img"] and f["articulo"].exists() and f["imagen"] and not gaps(x))


def status(fecha=""):
    f = latest(fecha); _, ws, cols = sheet(f)
    news = sorted((ROOT / "news").glob("*.md"))
    last = news[-1].stem if news else "-"
    print(f"## Paso 0 · Noticias: {len(news)} reportes en news/ (último: {last}); {len(pending())} noticias sin usar")
    print(f"## Control: {f.relative_to(ROOT)}")
    xs = list(rows(ws, cols)); cnt = {}
    for x in xs:
        cnt[x["estado"]] = cnt.get(x["estado"], 0) + 1
    print("## Resumen: " + " | ".join(f"{k}: {v}" for k, v in cnt.items())
          + f" | Con imagen: {sum(1 for x in xs if x['img'])} | Listos para enviar: {sum(1 for x in xs if ready(x))}"
          + f" | Ya en Landing: {sum(1 for x in xs if files_of(x)['landing'].exists())}")
    print("\n# | Pilar | Estado | Research | Artículo | Imagen | Landing | Vacíos")
    ok = lambda b: "✓" if b else "·"
    for x in xs:
        fl = files_of(x)
        print(f'{x["n"]} | {x["pilar"]} | {x["estado"]} | {ok(fl["research"].exists())} | {ok(fl["articulo"].exists())} | '
              f'{ok(fl["imagen"])} | {ok(fl["landing"].exists())} | {"; ".join(gaps(x)) or "-"}')


def export(nums, fecha=""):
    f = latest(fecha); _, ws, cols = sheet(f)
    xs = list(rows(ws, cols))
    if norm(nums) == "listos":
        sel = [x for x in xs if ready(x) and not files_of(x)["landing"].exists()]
    else:
        want = {int(n) for n in nums.split(",") if n.strip()}
        sel = [x for x in xs if x["n"] in want]
    for x in sel:
        fl = files_of(x)
        if not ready(x):
            print(f'SKIP {x["n"]}: no está listo ({"; ".join(gaps(x)) or "falta Redactado o Con imagen"})'); continue
        if fl["landing"].exists():
            print(f'SKIP {x["n"]}: ya existe {fl["landing"]}'); continue  # never overwrite what was already sent
        fl["landing"].mkdir(parents=True)
        shutil.copy2(fl["articulo"], fl["landing"] / "articulo.md")
        shutil.copy2(fl["imagen"], fl["landing"] / f'imagen{fl["imagen"].suffix}')
        print(f'OK {x["n"]} -> {fl["landing"]}')
    if not sel:
        print("Nada que enviar.")


def landing(nums, fecha=""):
    f = latest(fecha); _, ws, cols = sheet(f)
    want = {int(n) for n in nums.split(",") if n.strip()}
    for x in rows(ws, cols):
        if x["n"] in want:
            p = files_of(x)["landing"]
            print(f'{x["n"]} | {x["estado"]} | {p.relative_to(LANDING.parent).as_posix()} | {"existe" if p.exists() else "no existe"}')


TIPOS = ("blog", "video", "noticia", "consejo")
IDEAS = {"news": "noticia", "consejos-financieros": "consejo"}  # folder -> tipo
FUENTE = re.compile(r"(news|consejos-financieros)/([\w.-]+\.md)\D{0,20}#(\d+)")  # "<file>.md#3" or "<file>.md · consejo #3"


def secciones(path):
    """[(N, row)] for each "## N. title" of a news report or advice file; the section is the research."""
    f = (ROOT / path).resolve()
    tipo = IDEAS.get(f.parent.name)
    assert tipo and f.is_file(), f"{path}: debe ser un .md de news/ o consejos-financieros/"
    out = []
    for m in re.finditer(r"^## (\d+)\.[ \t]*(.+?)[ \t]*$\n(.*?)(?=^## |^---[ \t]*$|\Z)", f.read_text(encoding="utf-8"), re.M | re.S):
        n, title, body = m.groups()
        tag = re.search(r"^(?:\*\*Target:\*\*|Formato:)[ \t]*([^|\n]+)", body, re.M)
        out.append((int(n), {"tipo": tipo, "clave": slug(title), "titulo": title, "pilar": tag.group(1).strip() if tag else None,
                             "fuente": f"{f.parent.name}/{f.name}#{n}", "estado": "Idea", "detalle": body.strip()}))
    return out


def ideas(path):
    items = list({r["clave"]: r for _, r in secciones(path)}.values())
    assert items, f'{path}: no encontré secciones "## 1. ..."'
    new = reservar(items[0]["tipo"], items)
    for r in items:
        if r["clave"] not in new:  # already there (e.g. used by the blog): only fill in missing research
            api("PATCH", f"tipo=eq.{r['tipo']}&clave=eq.{r['clave']}&detalle=is.null",
                {"detalle": r["detalle"], "pilar": r["pilar"]})
    print(f"OK {path}: {len(new)} ideas nuevas de {len(items)}")


def idea_id(fuente):
    """registro id of the idea a video comes from, or None when the source is not a news/advice item."""
    m = FUENTE.search(fuente or "")
    if not m:
        return None
    path = f"{m[1]}/{m[2]}"
    row = dict(secciones(path)).get(int(m[3]))
    assert row, f"{path} no tiene la idea #{m[3]}"
    reservar(row["tipo"], [row])  # no-op when it is already there
    return api("GET", f"tipo=eq.{row['tipo']}&clave=eq.{row['clave']}&select=id")[0]["id"]


def registro(tipo=""):
    q = f"tipo=eq.{tipo}&" if tipo else ""
    for r in api("GET", q + "select=tipo,pilar,titulo,estado,responsable,url&order=tipo,id"):
        print(f'{r["tipo"]} | {r["pilar"] or "-"} | {r["estado"]} | {r["responsable"] or "-"} | {r["titulo"]}' + (f' | {r["url"]}' if r["url"] else ""))


def reservar_cli(tipo, titulo, fuente=""):
    assert tipo in TIPOS and titulo.strip(), f"uso: reservar {'|'.join(TIPOS)} \"<título>\" [fuente]"
    idea = idea_id(fuente) if tipo == "video" else None
    if reservar(tipo, [{"clave": slug(titulo), "titulo": titulo.strip(), "fuente": fuente or None,
                        **({"idea_id": idea} if idea else {})}]):
        print(f"OK reservado: {tipo} | {slug(titulo)}")
    else:
        r = api("GET", f"tipo=eq.{tipo}&clave=eq.{urllib.parse.quote(slug(titulo))}&select=titulo,responsable,estado")
        sys.exit(f"YA EXISTE: {r[0]['titulo']} ({r[0]['responsable']}, {r[0]['estado']}). Elige otro tema." if r else "YA EXISTE")


def lima_hour(iso_ts):
    """Returns 0..23 hour in America/Lima (UTC-5) from an ISO-8601 timestamp string."""
    if not iso_ts:
        return None
    try:
        dt = datetime.datetime.fromisoformat(str(iso_ts).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return (dt - datetime.timedelta(hours=5)).hour
    except Exception:
        return None


def patch_registro_safe(query, base_payload, extra_payload=None):
    """Patches registro with extended schedule/hour columns, falling back gracefully if migration isn't applied yet."""
    if extra_payload:
        try:
            return api("PATCH", query, {**base_payload, **extra_payload}, "return=representation", raise_http=True)
        except RuntimeError as e:
            if "400" not in str(e) and "PGRST" not in str(e) and "column" not in str(e).lower():
                sys.exit(str(e))
    return api("PATCH", query, base_payload, "return=representation")


def estado_cli(tipo, titulo, estado, url="", publicado_at="", fuente=""):
    assert tipo in TIPOS and titulo and estado, 'uso: estado <tipo> "<título o slug>" <Estado> [url] [publicado_at]'
    cl = slug(titulo)
    base = {"estado": estado, **({"url": url} if url else {})}
    extra = {}
    if estado == "Publicado":
        ts = publicado_at or datetime.datetime.now(datetime.timezone.utc).isoformat()
        extra["publicado_at"] = ts
        hr = lima_hour(ts)
        if hr is not None:
            extra["hora_lima"] = hr
    got = patch_registro_safe(f"tipo=eq.{tipo}&clave=eq.{urllib.parse.quote(cl)}&select=clave", base, extra)
    if not got and tipo == "video":
        idea = idea_id(fuente) if fuente else None
        reservar("video", [{"clave": cl, "titulo": titulo.strip(), "fuente": fuente or None,
                            "estado": estado, **({"idea_id": idea} if idea else {}),
                            **({"url": url} if url else {})}])
        got = patch_registro_safe(f"tipo=eq.{tipo}&clave=eq.{urllib.parse.quote(cl)}&select=clave", base, extra)
    hr_lbl = f" (hora Lima: {extra['hora_lima']:02d}:00)" if "hora_lima" in extra else ""
    print(f"OK {tipo} | {cl} -> {estado}{hr_lbl}" if got else f"No está en el registro: {tipo} | {cl} (resérvalo primero)")


def sync_crm():
    """Sincroniza ideas, guiones, renders, horarios programados y recibos publicados con el CRM en Supabase."""
    seed()
    sched_path = ROOT / "Videos_redes" / "schedule.json"
    sched_map = {}
    if sched_path.exists():
        try:
            for s in json.loads(sched_path.read_text(encoding="utf-8")).get("slots", []):
                sched_map[s.get("slug")] = s
        except Exception:
            pass
    renders_root = ROOT / "Videos_redes" / "Renders"
    guiones_root = ROOT / "Videos_redes" / "Guiones"
    updated = 0
    for g in sorted(guiones_root.glob("*.md")) if guiones_root.exists() else []:
        txt = g.read_text(encoding="utf-8")
        h = re.search(r"^#\s+(.+)$", txt, re.M)
        src = re.search(r"^\*\*Fuente:\*\*(.+)$", txt, re.M)
        cl = re.sub(r"-\d+$", "", g.stem)
        title = re.sub(r"\s*\([^)]*\)\s*$", "", h.group(1).strip()).strip('"“” ') if h else cl
        rdir = renders_root / cl
        receipt_path = rdir / "publish-receipt.json"
        mp4_path = rdir / f"{cl}-tiktok-9x16.mp4"
        slot = sched_map.get(cl, {})
        if receipt_path.exists():
            rec = json.loads(receipt_path.read_text(encoding="utf-8"))
            ts = rec.get("publishedAt") or datetime.datetime.now(datetime.timezone.utc).isoformat()
            estado = "Publicado" if rec.get("status") in ("PUBLISH_COMPLETE", "PUBLISHED_UNDER_REVIEW") else "Borrador"
            base = {"estado": estado, **({"url": rec["url"]} if rec.get("url") else {})}
            extra = {"publicado_at": ts, "hora_lima": lima_hour(ts), "plataforma": "tiktok"}
            got = patch_registro_safe(f"tipo=eq.video&clave=eq.{urllib.parse.quote(cl)}&select=clave", base, extra)
            if not got:
                estado_cli("video", title, estado, rec.get("url", ""), ts, src.group(1).strip() if src else f"Videos_redes/Guiones/{g.name}")
            updated += 1
        elif slot.get("scheduledAt"):
            base = {"estado": "Programado" if mp4_path.exists() else "Guion"}
            extra = {"programado_para": slot["scheduledAt"], "hora_lima": lima_hour(slot["scheduledAt"])}
            patch_registro_safe(f"tipo=eq.video&clave=eq.{urllib.parse.quote(cl)}&select=clave", base, extra)
            updated += 1
        elif mp4_path.exists():
            patch_registro_safe(f"tipo=eq.video&clave=eq.{urllib.parse.quote(cl)}&select=clave", {"estado": "Renderizado"})
            updated += 1
    print(f"OK sync-crm: {updated} videos sincronizados con estados y horarios Lima.")


COLUMNAS = {"duracion": "video_duration", "vistas": "video_views", "likes": "likes", "comentarios": "comments",
            "compartidos": "shares", "guardados": "favorites", "seguidores_nuevos": "new_followers",
            "tiempo_promedio": "average_time_watched", "ve_completo": "full_video_watched_rate",
            "retencion": "retencion", "fuentes": "fuentes"}  # metricas column -> TikTok field


CUENTA = {"vistas": "video_views", "alcance": "unique_video_views", "likes": "likes", "comentarios": "comments",
          "compartidos": "shares", "visitas_perfil": "profile_views", "seguidores": "followers_count"}


def titulo_de(v):
    return re.split(r"—|#", v.get("caption") or "")[0].strip()


def enlazar(videos):
    """A script waiting in the registro is marked Publicado when its video shows up. Other videos stay out of Redes."""
    regs = api("GET", "tipo=eq.video&select=id,clave,url")
    for v in videos:
        s = slug(titulo_de(v))
        if not s or any(v["item_id"] in (r["url"] or "") for r in regs):
            continue
        guion = next((r for r in regs if not r["url"] and (r["clave"] == s or r["clave"].startswith(s + "-"))), None)
        if guion:
            guion["url"] = v["share_url"].split("?")[0]
            api("PATCH", f"id=eq.{guion['id']}", {"estado": "Publicado", "url": guion["url"]})


def metricas(path=""):
    if not path:  # history for the analyst, with the kind of idea each video came from
        regs = api("GET", "select=id,tipo,idea_id,url")
        tipos = {r["id"]: r["tipo"] for r in regs}
        for m in api("GET", "select=*&order=item_id,fecha", table="metricas"):
            r = next((r for r in regs if r["tipo"] == "video" and m["item_id"] in (r["url"] or "")), {})
            print(json.dumps({"fuente": tipos.get(r.get("idea_id")), **m}, ensure_ascii=False))
        for d in api("GET", "select=*&order=fecha", table="metricas_cuenta"):
            print(json.dumps({"cuenta": d}))
        return
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    videos, dias = data["videos"], data.get("cuenta", [])
    assert videos and all(str(v.get("item_id", "")).isdigit() and v.get("share_url") for v in videos), \
        "cada video necesita item_id y share_url"
    hoy = datetime.date.today().isoformat()
    filas = [{"item_id": v["item_id"], "fecha": hoy, "titulo": titulo_de(v) or None,
              "publicado": datetime.datetime.fromtimestamp(int(v["create_time"]), datetime.timezone.utc).isoformat(),
              **{col: v.get(campo) for col, campo in COLUMNAS.items()}} for v in videos]
    api("POST", "on_conflict=item_id,fecha", filas, "resolution=merge-duplicates", table="metricas")
    if dias:  # TikTok corrects past days later: the newest reading wins
        api("POST", "on_conflict=fecha", [{"fecha": d["date"], **{col: d.get(campo) for col, campo in CUENTA.items()}}
                                          for d in dias], "resolution=merge-duplicates", table="metricas_cuenta")
    enlazar(videos)
    print(f"OK {len(filas)} videos y {len(dias)} días de cuenta guardados ({hoy})")


def seed():
    """Upload what exists locally (Contenidos Excels, News_Trancking, guiones) so the team sees it as taken."""
    blog = {}
    for f in sorted(OUT.glob("Contenidos*.xlsx")):
        _, ws, cols = sheet(f)
        for x in rows(ws, cols):
            blog.setdefault(x["slug"], {"clave": x["slug"], "titulo": x["pregunta"], "pilar": x["pilar"],
                                        "estado": x["estado"], "con_imagen": bool(x["img"])})
    news = {}
    if TRACK.exists():
        _, ws, head = tracking()
        t, p = head[norm("Noticia")], head[norm("Publicado en Blog")]
        for r in ws.iter_rows(min_row=2):
            if r[t - 1].value:
                news.setdefault(slug(r[t - 1].value), {"clave": slug(r[t - 1].value), "titulo": str(r[t - 1].value),
                                                       "estado": str(r[p - 1].value or MARK)})
    vids = {}
    for g in sorted((ROOT / "Videos_redes" / "Guiones").glob("*.md")):
        h = re.search(r"^#\s+(.+)$", g.read_text(encoding="utf-8"), re.M)
        s = re.sub(r"-\d+$", "", g.stem)  # guion-2 is the same lesson as guion
        src = re.search(r"^\*\*Fuente:\*\*(.+)$", g.read_text(encoding="utf-8"), re.M)
        vids.setdefault(s, {"clave": s, "titulo": h.group(1).strip() if h else g.stem, "estado": "Guion",
                            "idea_id": idea_id(src.group(1)) if src else None,
                            "fuente": f"Videos_redes/Guiones/{g.name}"})
    for tipo, d in (("blog", blog), ("noticia", news), ("video", vids)):
        new = reservar(tipo, list(d.values()))
        for r in d.values():
            if r.get("idea_id") and r["clave"] not in new:
                api("PATCH", f"tipo=eq.{tipo}&clave=eq.{r['clave']}&idea_id=is.null", {"idea_id": r["idea_id"]})
        print(f"{tipo}: {len(new)} nuevos de {len(d)} locales")
    for folder in IDEAS:  # after the loop above, so news already used by the blog keep their state
        for f in sorted((ROOT / folder).glob("*.md")):
            ideas(f"{folder}/{f.name}")


if __name__ == "__main__":
    a = sys.argv + ["", "", "", "", "", ""]
    {"prev": lambda: prev(), "write": lambda: write(a[2]), "list": lambda: list_(a[2]),
     "mark": lambda: mark(a[2], a[3]), "status": lambda: status(a[2]), "export": lambda: export(a[2], a[3]),
     "landing": lambda: landing(a[2], a[3]), "registro": lambda: registro(a[2]),
     "reservar": lambda: reservar_cli(a[2], a[3], a[4]), "estado": lambda: estado_cli(a[2], a[3], a[4], a[5], a[6], a[7]),
     "sync-crm": lambda: sync_crm(), "seed": lambda: seed(), "metricas": lambda: metricas(a[2]), "ideas": lambda: ideas(a[2])}[a[1]]()
