"""Build a macOS .icns from one 1024x1024 PNG (no macOS tools needed).

The ICNS container is a 'icns' header followed by typed chunks; modern macOS reads PNG payloads for
these types: ic07 128, ic08 256, ic09 512, ic10 1024 (512@2x), ic11 32 (16@2x), ic12 64 (32@2x),
ic13 256 (128@2x), ic14 512 (256@2x), icp4 16, icp5 32.
"""
import io
import struct
import sys

from PIL import Image

TYPES = [("icp4", 16), ("icp5", 32), ("ic11", 32), ("ic12", 64), ("ic07", 128), ("ic08", 256),
         ("ic13", 256), ("ic09", 512), ("ic14", 512), ("ic10", 1024)]


def main(src: str, dst: str) -> None:
    base = Image.open(src).convert("RGBA")
    if base.size != (1024, 1024):
        raise SystemExit(f"{src} must be 1024x1024, got {base.size}")
    chunks = b""
    for kind, size in TYPES:
        buf = io.BytesIO()
        base.resize((size, size), Image.LANCZOS).save(buf, format="PNG", optimize=True)
        data = buf.getvalue()
        chunks += kind.encode() + struct.pack(">I", len(data) + 8) + data
    with open(dst, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(chunks) + 8) + chunks)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
