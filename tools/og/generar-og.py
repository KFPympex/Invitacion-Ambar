"""
Genera public/assets/og.jpg (1200x630) a partir de tools/og/og.html.

Requisitos: Microsoft Edge o Google Chrome instalados y Python con Pillow.
Uso:  npm run og
"""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
HTML = ROOT / "tools" / "og" / "og.html"
OUT = ROOT / "public" / "assets" / "og.jpg"

CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
]


def find_browser():
    for path in CANDIDATES:
        if os.path.exists(path):
            return path
    sys.exit("No se encontró Edge ni Chrome.")


def main():
    browser = find_browser()
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "og.png"
        subprocess.run(
            [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--force-device-scale-factor=1",
                "--window-size=1200,630",
                "--virtual-time-budget=8000",
                f"--user-data-dir={Path(tmp) / 'perfil'}",
                f"--screenshot={png}",
                HTML.as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=90,
        )
        img = Image.open(png).convert("RGB")
        if img.size != (1200, 630):
            img = img.crop((0, 0, 1200, 630))
        OUT.parent.mkdir(parents=True, exist_ok=True)
        img.save(OUT, "JPEG", quality=86, optimize=True, progressive=True)
    print(f"Listo: {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
