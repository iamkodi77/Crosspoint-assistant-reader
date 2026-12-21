#!/usr/bin/env python3
"""Build dist/crosspoint-ai-assistant.zip for manual SD-card install.

Unzipping the archive at the SD card root places the plugin at
/.crosspoint/plugins/assistant/ -- one of the roots CrossPoint scans.
"""
import hashlib
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLUGIN_DIR = ROOT / "assistant"
FILES = ["manifest.json", "plugin.js", "device.json", "README.md"]
DEST = ROOT / "dist" / "crosspoint-ai-assistant.zip"


def main() -> None:
    DEST.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(DEST, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in FILES:
            src = PLUGIN_DIR / name
            if not src.exists():
                raise SystemExit(f"missing plugin file: {src}")
            info = zipfile.ZipInfo(f".crosspoint/plugins/assistant/{name}", date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, src.read_bytes())
    data = DEST.read_bytes()
    print(f"wrote {DEST} ({len(data)} bytes)")
    print(f"sha256: {hashlib.sha256(data).hexdigest()}")
    with zipfile.ZipFile(DEST) as zf:
        for name in zf.namelist():
            print(f"  {name}")


if __name__ == "__main__":
    main()
