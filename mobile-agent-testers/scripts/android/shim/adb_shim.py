"""Cross-platform Python port of scripts/android/shim/adb for Windows & Linux.

Logs tap, swipe, keyevent, text, monkey, and am commands to $ECR_ACTION_LOG
(including intermediate uiautomator trees and keyboard visibility before Back)
so scripts/ecr_trace.py builds full Explore-Compile-Replay (ecr.trace/0) traces
for scripts/dashboard.py on Windows as well as Linux.
"""
import os
import subprocess
import sys
import time
from pathlib import Path


def count_lines(path: Path) -> int:
    try:
        return sum(1 for _ in path.open("rb"))
    except OSError:
        return 0


def last_kind(path: Path) -> str:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        if not lines:
            return ""
        parts = lines[-1].split("\t")
        return parts[1] if len(parts) > 1 else ""
    except OSError:
        return ""


def append_log(path: Path, row: str) -> None:
    try:
        with path.open("a", encoding="utf-8") as f:
            f.write(row)
    except OSError:
        pass


def main() -> int:
    real_adb = os.environ.get("ECR_REAL_ADB", "").strip()
    if not real_adb:
        default_win = Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk" / "platform-tools" / "adb.exe"
        real_adb = str(default_win) if default_win.exists() else "adb.exe"

    args = sys.argv[1:]
    log_env = os.environ.get("ECR_ACTION_LOG", "").strip()
    quiet = os.environ.get("ECR_SHIM_QUIET", "").strip()

    if log_env and not quiet and len(args) >= 2 and args[0] == "shell":
        log_path = Path(log_env)
        cmd2 = args[1]
        joined = " " + " ".join(args) + " "
        tracked = cmd2.startswith(("input", "monkey")) or cmd2 == "am" or cmd2.startswith("am ")
        if tracked:
            save_tree = False
            if cmd2.startswith("input"):
                if " tap " in joined or " swipe " in joined:
                    save_tree = True
            else:
                save_tree = True

            if " keyevent " in joined and (" 4 " in joined or " KEYCODE_BACK " in joined):
                try:
                    im = subprocess.run(
                        [real_adb, "shell", "dumpsys", "input_method"],
                        capture_output=True,
                        text=True,
                        errors="replace",
                        timeout=10,
                    ).stdout
                    if "mInputShown=true" in im:
                        append_log(log_path, f"{int(time.time())}\tkeyboard\tshown\n")
                    elif "mInputShown=false" in im:
                        append_log(log_path, f"{int(time.time())}\tkeyboard\thidden\n")
                except Exception:
                    pass

            if save_tree and last_kind(log_path) != "screen":
                tree_path = log_path.parent / f"tree-{count_lines(log_path)}.xml"
                try:
                    subprocess.run(
                        [real_adb, "shell", "rm -f /data/local/tmp/ecr-tree.xml; uiautomator dump /data/local/tmp/ecr-tree.xml"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=12,
                    )
                    raw = subprocess.run(
                        [real_adb, "exec-out", "cat", "/data/local/tmp/ecr-tree.xml"],
                        capture_output=True,
                        timeout=12,
                    ).stdout
                    if raw.startswith(b"<?xml"):
                        tree_path.write_bytes(raw)
                        append_log(log_path, f"{int(time.time())}\ttree\t{tree_path}\n")
                except Exception:
                    pass

            append_log(log_path, f"{int(time.time())}\tadb\t" + "\t".join(args) + "\n")

    proc = subprocess.run([real_adb, *args])
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
