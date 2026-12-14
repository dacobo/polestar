"""Build the Helper's full replacement ZIP from the matching official release."""
import hashlib
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

REPO = "https://github.com/dacobo/polestar"
CHESS = "BrotherstarChess"


def git(*args):
    return subprocess.check_output(["git", *args])


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def package(base, archive, checksum, output):
    require(digest(archive.read_bytes()) == checksum, "Polestar ZIP checksum mismatch")
    version = archive.stem.removeprefix("Polestar-")
    require(re.fullmatch(r"[0-9]+(?:\.[0-9]+)+", version), "Expected a stable Polestar ZIP")
    revision = git("rev-parse", "HEAD").decode().strip()
    build = f"{version}-{revision[:10]}"
    tag = f"brotherstar-{build}"
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"Brotherstar-{build}.zip"

    # Only the fork's source changes belong on top of the shipped files.
    # Never overwrite a generated file or silently ship an unmerged base.
    git("merge-base", "--is-ancestor", base, "HEAD")
    changes = git("diff", "--name-status", "--no-renames", base, "HEAD", "--", "addon").decode().splitlines()
    with zipfile.ZipFile(archive) as src:
        files = {f.filename: src.read(f) for f in src.infolist() if not f.is_dir()}
    for change in changes:
        status, path = change.split("\t")
        name = path.removeprefix("addon/")
        require(status in ("A", "M", "D"), f"Unsupported change to {name}")
        if status == "A":
            require(name not in files, f"Release already contains {name}")
        else:
            require(files.get(name) == git("show", f"{base}:{path}"), f"Release differs from source at {name}")
        if status == "D":
            del files[name]
        else:
            files[name] = git("show", f"HEAD:{path}")

    # Let the Helper detect a stock updater replacing either integration file.
    for name in ("Polestar/Maps/Arcade.lua", "Polestar_Options/Maps/Options.lua"):
        files[name] = f"-- Brotherstar {build}\n".encode() + files[name]
    toc = f"{CHESS}/{CHESS}.toc"
    files[toc] = f"## Version: {build}\n".encode() + files[toc]
    files[f"{CHESS}/LICENSE"] = git("show", "HEAD:LICENSE")
    folders = sorted({n.split("/")[0] for n in files})
    for folder in folders:
        require(folder in (CHESS, "Polestar") or re.fullmatch(r"Polestar_\w+", folder), folder)
        require(f"{folder}/{folder}.toc" in files, f"Missing TOC for {folder}")
    require(len({n.lower() for n in files}) == len(files), "Duplicate file paths")
    require(sum(map(len, files.values())) <= 500 << 20, "Unpacked build exceeds Helper limit")
    with zipfile.ZipFile(target, "w") as out:
        for name, data in sorted(files.items()):
            require(not any(p in ("", ".", "..") for p in name.split("/")) and not re.search(r"[\\:]", name), name)
            out.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    require(target.stat().st_size <= 200 << 20, "Download exceeds Helper limit")
    entry = dict(id=CHESS, name="Brotherstar", version=build, folders=folders,
                 url=f"{REPO}/releases/download/{tag}/{target.name}",
                 sha256=digest(target.read_bytes()), size=target.stat().st_size)
    (output / "addons.json").write_text(json.dumps({"addons": [entry]}, indent=2) + "\n")
    print(tag)


if __name__ == "__main__":
    package(sys.argv[1], Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]))
