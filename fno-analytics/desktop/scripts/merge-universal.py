"""Merge an arm64 and an x64 build of the same macOS .app into one universal .app.

Does what @electron/universal does, without needing a Mac: every Mach-O file present in both builds
is combined with `lipo -create`; every other file must be byte-identical in both builds and is copied
once; symlinks are kept as symlinks. Files named for one architecture (``*.arm64.*`` / ``*.x86_64.*``) are kept from whichever build has them.
Anything else (another file only in one build, or a non-Mach-O file
that differs) is an error, because the merged app would then behave differently on one architecture.

usage: merge-universal.py ARM64.app X64.app OUT.app [LIPO]
"""
import filecmp
import os
import shutil
import subprocess
import sys

MACHO_MAGICS = {
    b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf",  # 64-bit thin
    b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xce",  # 32-bit thin
    b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca",  # fat (also Java class files; checked below)
}


def is_macho(path: str) -> bool:
    with open(path, "rb") as f:
        head = f.read(8)
    if head[:4] not in MACHO_MAGICS:
        return False
    if head[:4] == b"\xca\xfe\xba\xbe":
        # A fat header holds a small slice count; Java class files reuse the magic with a large version.
        return int.from_bytes(head[4:8], "big") < 20
    return True


def tree(root: str) -> dict:
    out = {}
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        for name in dirnames + filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root)
            if os.path.islink(full):
                out[rel] = ("link", os.readlink(full))
            elif os.path.isdir(full):
                out[rel] = ("dir", None)
            else:
                out[rel] = ("file", None)
    return out


def main(arm: str, x64: str, dst: str, lipo: str = "lipo") -> None:
    a, b = tree(arm), tree(x64)
    # Per-architecture files named for their architecture (Electron's v8_context_snapshot.<arch>.bin)
    # exist in one build only; the universal app carries both and each slice loads its own.
    arch_only = {r for r in set(a) ^ set(b) if ".arm64." in os.path.basename(r) or ".x86_64." in os.path.basename(r)}
    only = sorted((set(a) ^ set(b)) - arch_only)
    if only:
        raise SystemExit("Files differ between builds:\n  " + "\n  ".join(only[:40]))
    if os.path.exists(dst):
        shutil.rmtree(dst)
    os.makedirs(dst)
    merged = copied = 0
    for rel in sorted(set(a) - arch_only, key=lambda r: r.count(os.sep)):
        kind, target = a[rel]
        if b[rel][0] != kind:
            raise SystemExit(f"{rel}: {kind} in arm64 but {b[rel][0]} in x64")
        out = os.path.join(dst, rel)
        if kind == "dir":
            os.makedirs(out, exist_ok=True)
        elif kind == "link":
            if b[rel][1] != target:
                raise SystemExit(f"{rel}: symlink targets differ")
            os.symlink(target, out)
        else:
            pa, pb = os.path.join(arm, rel), os.path.join(x64, rel)
            if filecmp.cmp(pa, pb, shallow=False):
                shutil.copy2(pa, out)
                copied += 1
            elif is_macho(pa) and is_macho(pb):
                subprocess.run([lipo, "-create", pa, pb, "-output", out], check=True)
                shutil.copymode(pa, out)
                merged += 1
            else:
                raise SystemExit(f"{rel}: differs between builds and is not a Mach-O binary")
    for rel in sorted(arch_only):
        src = os.path.join(arm if rel in a else x64, rel)
        shutil.copy2(src, os.path.join(dst, rel))
        copied += 1
    print(f"universal app: {merged} binaries merged, {copied} files copied -> {dst}")


if __name__ == "__main__":
    main(*sys.argv[1:])
