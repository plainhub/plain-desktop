#!/usr/bin/env python3
"""Exercise the installed Flatpak's actual file-index setup on a fresh CI profile."""
from contextlib import closing, suppress
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def wait_for(description, check, timeout=60):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        try:
            last = check()
            if last:
                return last
        except (sqlite3.Error, subprocess.CalledProcessError, ValueError) as error:
            last = str(error)
        time.sleep(0.5)
    raise RuntimeError(f"{description}: did not become ready ({last})")


def smoke(app_id, media, excluded, evidence):
    evidence.mkdir(parents=True, exist_ok=True)
    home = Path(run("flatpak", "run", "--command=sh", app_id, "-c", 'printf "%s" "$HOME"'))
    data = Path(run("flatpak", "run", "--command=sh", app_id, "-c", 'printf "%s" "$XDG_DATA_HOME"'))
    database = data / "com.ismartcoding.plain.desktop" / "plain.db"
    if media.parent != home or excluded.parent != home or database.exists():
        raise RuntimeError("Expected a fresh Flatpak profile and two owned folders directly in its home")
    if not media.name.startswith("000-plainapp-flatpak-index.") or not excluded.name.startswith("001-plainapp-flatpak-excluded."):
        raise RuntimeError("Unexpected fixture paths")
    visible_dirs = sorted((path for path in home.iterdir() if path.is_dir() and not path.name.startswith(".")), key=lambda path: path.name.casefold())
    if not visible_dirs or visible_dirs[0] != media or not (excluded / "outside.jpg").is_file():
        raise RuntimeError("Expected the synthetic media directory first in the fresh home picker")

    def query(statement, params=()):
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
            return db.execute(statement, params).fetchall()

    with (evidence / "startup.log").open("w") as log:
        # Xvfb lacks the DMA-BUF rendering path used by WebKitGTK on real desktops.
        # Keep the headless test on the rendering path that worked in our VM.
        command = [
            "flatpak", "run", "--env=WEBKIT_DISABLE_DMABUF_RENDERER=1",
            "--env=GDK_SCALE=1", "--env=GDK_DPI_SCALE=1", app_id,
        ]
        process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT)
        try:
            def window():
                if process.poll() is not None:
                    raise RuntimeError(f"Flatpak exited before readiness: {process.returncode}")
                # Xvfb has only the installed application's window.
                windows = run("xdotool", "search", "--onlyvisible", "--class", "plainapp-desktop").splitlines()
                return windows[0] if windows else None

            win = wait_for("PlainApp window", window)
            subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=30)
            if window() != win or run("xdotool", "search", "--onlyvisible", "--class", "plainapp-desktop").splitlines() != [win]:
                raise RuntimeError("Second Flatpak launch did not preserve the original window")
            print("Flatpak cold and second launch passed.")
            run("xdotool", "windowsize", "--sync", win, "1920", "1080", "windowmove", "--sync", win, "0", "0", "windowfocus", "--sync", win)
            geometry = run("xdotool", "getwindowgeometry", "--shell", win)
            if "WIDTH=1920" not in geometry or "HEIGHT=1080" not in geometry:
                raise RuntimeError(f"Expected fixed CI window geometry: {geometry}")

            def screenshot(name):
                # Diagnostic only: capture if the runner already supplies a screenshot utility.
                try:
                    if shutil.which("import"):
                        subprocess.run(["import", "-window", win, str(evidence / f"{name}.png")], check=False, timeout=8)
                    elif shutil.which("xwd"):
                        subprocess.run(["xwd", "-silent", "-id", win, "-out", str(evidence / f"{name}.xwd")], check=False, timeout=8)
                except (OSError, subprocess.TimeoutExpired):
                    pass

            def click(x, y):
                run("xdotool", "mousemove", "--window", win, str(x), str(y), "click", "1")
                time.sleep(1)

            # The home mount is the first internal volume after Flatpak mount filtering.
            # Do not attempt to index a runtime/root volume when the actual home is absent.
            def home_volume():
                return query("SELECT id,path,is_available,index_mode FROM volumes WHERE path=?", (str(home),))

            volumes = wait_for("Flatpak home volume", home_volume)
            if len(volumes) != 1 or volumes[0][2:] != (1, "UNCONFIGURED"):
                raise RuntimeError(f"Expected unconfigured available home volume: {volumes}")
            volume_id = volumes[0][0]
            # Let the initial home statistics and volume cards render before interaction.
            time.sleep(3)
            screenshot("01-home")
            # Fixed 1920x1080 Linux layout: Home -> File index -> Index scope.
            # Save starts the real native scan via setFileIndexVolume; no fake DB writes.
            click(1040, 606)
            screenshot("02-index-scope")
            click(760, 567)  # Scan selected folders only
            click(840, 572)  # Select folder
            screenshot("03-directory-picker")
            # A fresh scope's picker starts at the home mount. Its first visible
            # directory is the uniquely prefixed synthetic media folder.
            click(740, 435)
            screenshot("04-directory-selected")
            click(1256, 842)  # Select this folder
            screenshot("05-scope-selected")
            click(1132, 710)  # Save

            def indexed():
                volume = query(
                    "SELECT is_available,index_mode,included_dirs,last_scan_status,last_scan_count FROM volumes WHERE id=?",
                    (volume_id,),
                )
                if not volume:
                    return False
                available, mode, included, status, count = volume[0]
                if mode == "ALLOWLIST" and json.loads(included) != [media.name]:
                    raise RuntimeError(f"Unexpected selected index scope: {included}")
                if status in ("FAILED", "CANCELED"):
                    raise RuntimeError(f"File index ended with {status}")
                if (available, mode, status) != (1, "ALLOWLIST", "COMPLETED") or not count:
                    return False
                rows = query(
                    "SELECT path,kind,size_bytes,width,height FROM files "
                    "WHERE volume_id=? AND indexed=1 AND missing=0 AND trashed_at IS NULL "
                    "AND kind IN ('IMAGE','VIDEO','DOC') ORDER BY path",
                    (volume_id,),
                )
                expected = {
                    f"{media.name}/photo.jpg": ("IMAGE", (media / "photo.jpg").stat().st_size),
                    f"{media.name}/video.mp4": ("VIDEO", (media / "video.mp4").stat().st_size),
                    f"{media.name}/document.txt": ("DOC", (media / "document.txt").stat().st_size),
                }
                actual = {path: (kind, size) for path, kind, size, _, _ in rows}
                if actual != expected:
                    raise RuntimeError(f"Wrong indexed media: {rows}")
                if query("SELECT id FROM files WHERE path=? AND indexed=1 AND missing=0 AND trashed_at IS NULL", (f"{excluded.name}/outside.jpg",)):
                    raise RuntimeError("The folder outside the selected scope was indexed")
                dimensions = {kind: (width, height) for _, kind, _, width, height in rows if kind in ("IMAGE", "VIDEO")}
                if dimensions != {"IMAGE": (1200, 800), "VIDEO": (320, 240)}:
                    raise RuntimeError(f"Wrong indexed image/video dimensions: {rows}")
                return {"volume": volume, "media": rows}

            result = wait_for("Save and complete a real selected-folders scan", indexed, timeout=90)
            (evidence / "file-index.json").write_text(json.dumps(result, indent=2))
            screenshot("06-index-complete")
            print("Flatpak selected-folder scan indexed the real photo, video and document; outside folder excluded.")
        except Exception:
            if "screenshot" in locals():
                screenshot("failure")
            with suppress(sqlite3.Error):
                facts = query("SELECT path,is_available,index_mode,included_dirs,last_scan_status,last_scan_count FROM volumes")
                (evidence / "index-failure.json").write_text(json.dumps(facts, indent=2))
            raise
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit("Usage: test-flatpak-index.py APP_ID MEDIA_DIR EXCLUDED_DIR EVIDENCE_DIR")
    smoke(sys.argv[1], *(Path(value).resolve() for value in sys.argv[2:]))
