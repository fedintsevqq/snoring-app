"""Synthetic-only fixture and bounded archive checks for the hosted native proof."""
import argparse
import hashlib
import plistlib
import unicodedata
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import uuid
import wave
import zipfile


MAX_ARCHIVE_BYTES = 500 * 1024 * 1024


def validate_archive(path, mode):
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if not entries or len(entries) > 20000:
            raise ValueError("unexpected archive entry count")
        if sum(entry.file_size for entry in entries) > MAX_ARCHIVE_BYTES:
            raise ValueError("oversized archive")
        names = set()
        normalized_names = set()
        roots = set()
        for entry in entries:
            name = entry.filename
            parts = PurePosixPath(name).parts
            if (not parts or name.startswith("/") or "\\" in name or ".." in parts
                    or ":" in name or name in names
                    or str(PurePosixPath(name)).casefold() in normalized_names
                    or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("unsafe archive member")
            names.add(name)
            normalized_names.add(str(PurePosixPath(name)).casefold())
            roots.add(parts[0])
        if mode == "outer" and names != {"xrapanet-ios-simulator.zip"}:
            raise ValueError("unexpected outer artifact contents")
        if mode == "inner":
            app_roots = roots - {"__MACOSX"}
            if len(app_roots) != 1 or not next(iter(app_roots)).endswith(".app"):
                raise ValueError("unexpected app bundle roots")
        if archive.testzip() is not None:
            raise ValueError("archive CRC failure")


def executable_receipt(app):
    app = Path(app)
    if not app.is_dir() or app.is_symlink():
        raise ValueError("unsafe app bundle")
    info = app / "Info.plist"
    if not info.is_file() or info.is_symlink():
        raise ValueError("unsafe app metadata")
    metadata = plistlib.loads(info.read_bytes())
    name = metadata.get("CFBundleExecutable")
    if (metadata.get("CFBundleIdentifier") != "net.xrapa.hrapanet"
            or not isinstance(name, str) or not name or name in (".", "..")
            or len(name.encode("utf-8")) > 255
            or any(not (unicodedata.category(char)[0] in "LN" or char in "._-") for char in name)):
        raise ValueError("unsafe or unexpected executable basename")
    executable = app / name
    if not executable.is_file() or executable.is_symlink():
        raise ValueError("missing or symlinked executable")
    digest = hashlib.sha256()
    with executable.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return {"name": name, "sha256": digest.hexdigest()}


def seed(container, ordinal):
    # Shell verifies exact created simulator UDID and resolves its app container.
    # Reject symlinked storage, preexisting pending sessions, or outside paths.
    container = Path(container)
    if not container.is_absolute() or not re.search(
        r"/Devices/[0-9A-Fa-f-]{36}/data/Containers/Data/Application/[0-9A-Fa-f-]{36}$",
        str(container),
    ):
        raise ValueError("not an iOS simulator app data container")
    root = container / "Library" / "Application Support" / "NightRecorder"
    for ancestor in (container, container / "Library", root.parent, root):
        if ancestor.is_symlink():
            raise ValueError("symlinked fixture storage")
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("unexpected pending native session; no overwrite")
    ident = str(uuid.UUID(int=ordinal))
    session = root / ident
    session.mkdir()
    (session / "session.json").write_text(json.dumps({"state": "recording"}), encoding="utf-8")
    for index, frames in enumerate((960000, 20800)):
        with wave.open(str(session / f"{index:04d}.wav"), "wb") as writer:
            writer.setnchannels(1)
            writer.setsampwidth(2)
            writer.setframerate(16000)
            writer.writeframes(b"\0\0" * frames)
    return {"fixture": ident, "chunks": 2, "frames": 980800, "durationMs": 61300,
            "source": "synthetic-zero-pcm", "interrupted": True}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    archive = sub.add_parser("validate-archive")
    archive.add_argument("path", type=Path)
    archive.add_argument("mode", choices=("outer", "inner"))
    receipt = sub.add_parser("executable-receipt")
    receipt.add_argument("app", type=Path)
    fixture = sub.add_parser("seed")
    fixture.add_argument("container", type=Path)
    fixture.add_argument("ordinal", type=int, choices=(1, 2))
    args = parser.parse_args()
    if args.command == "seed":
        if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_OS") != "macOS":
            parser.error("fixture CLI is restricted to hosted macOS QA")
        print(json.dumps(seed(args.container, args.ordinal)))
    elif args.command == "executable-receipt":
        print(json.dumps(executable_receipt(args.app), ensure_ascii=False))
    else:
        validate_archive(args.path, args.mode)


if __name__ == "__main__":
    main()
