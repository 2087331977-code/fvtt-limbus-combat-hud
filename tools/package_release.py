#!/usr/bin/env python3
"""Build a release ZIP and optionally install it into a local Foundry data directory."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE_ID = "fvtt-limbus-combat-hud"
INCLUDE = ("module.json", "README.md", "lang", "scripts", "styles", "templates", "assets")


def package_files() -> list[Path]:
    files: list[Path] = []
    for item in INCLUDE:
        path = ROOT / item
        if not path.exists():
            raise FileNotFoundError(item)
        if path.is_file():
            files.append(path)
        else:
            files.extend(p for p in path.rglob("*") if p.is_file() and
                         "__pycache__" not in p.parts and p.suffix != ".pyc")
    return sorted(files, key=lambda path: path.relative_to(ROOT).as_posix())


def next_version(version: str, part: str) -> str:
    pieces = [int(piece) for piece in version.split(".")]
    if len(pieces) != 3:
        raise ValueError("Expected semantic version MAJOR.MINOR.PATCH")
    index = {"major": 0, "minor": 1, "patch": 2}[part]
    pieces[index] += 1
    for later in range(index + 1, 3):
        pieces[later] = 0
    return ".".join(map(str, pieces))


def update_manifest(args: argparse.Namespace) -> None:
    path = ROOT / "module.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if args.bump:
        manifest["version"] = next_version(manifest["version"], args.bump)
    if args.set_version:
        manifest["version"] = args.set_version
    if args.repo:
        owner_repo = args.repo.removeprefix("https://github.com/").removesuffix(".git").strip("/")
        if len(owner_repo.split("/")) != 2:
            raise ValueError("--repo expects OWNER/REPOSITORY")
        manifest["url"] = f"https://github.com/{owner_repo}"
        manifest["manifest"] = f"https://raw.githubusercontent.com/{owner_repo}/main/module.json"
        manifest["download"] = f"https://github.com/{owner_repo}/releases/latest/download/module.zip"
    if args.bump or args.set_version or args.repo:
        path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def local_modules_dir(args: argparse.Namespace) -> Path | None:
    if args.local_modules_dir:
        return Path(args.local_modules_dir).expanduser().resolve()
    appdata = os.environ.get("LOCALAPPDATA")
    if appdata:
        return Path(appdata) / "FoundryVTT" / "Data" / "modules"
    return None


def install_local(files: list[Path], args: argparse.Namespace) -> None:
    modules = local_modules_dir(args)
    if not modules or not modules.is_dir():
        message = "Local Foundry modules directory was not found"
        if args.require_local:
            raise FileNotFoundError(message)
        print("NOTE:", message, "- package built without local install")
        return
    destination = (modules / MODULE_ID).resolve()
    if destination.parent != modules.resolve():
        raise ValueError("Unsafe local install destination")
    staging = Path(tempfile.mkdtemp(prefix=f".{MODULE_ID}-", dir=modules))
    try:
        for file in files:
            target = staging / file.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(file, target)
        backup = modules / f".{MODULE_ID}-previous"
        if backup.exists():
            shutil.rmtree(backup)
        if destination.exists():
            destination.rename(backup)
        staging.rename(destination)
        if backup.exists():
            shutil.rmtree(backup)
        print(f"Installed locally: {destination}")
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--bump", nargs="?", const="patch", choices=("major", "minor", "patch"))
    parser.add_argument("--set-version")
    parser.add_argument("--repo")
    parser.add_argument("--install-local", action="store_true")
    parser.add_argument("--local-modules-dir")
    parser.add_argument("--require-local", action="store_true")
    args = parser.parse_args()
    update_manifest(args)
    if args.verify:
        env = os.environ.copy()
        if args.repo:
            env["LIMBUS_EXPECTED_REPO"] = args.repo.removeprefix("https://github.com/").removesuffix(".git").strip("/")
        result = subprocess.run([sys.executable, str(ROOT / "tests" / "validate_module.py")], cwd=ROOT, env=env)
        if result.returncode:
            return result.returncode
    files = package_files()
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    archive = dist / "module.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for file in files:
            bundle.write(file, file.relative_to(ROOT).as_posix())
    shutil.copy2(ROOT / "module.json", dist / "module.json")
    with zipfile.ZipFile(archive) as bundle:
        expected = {file.relative_to(ROOT).as_posix() for file in files}
        if set(bundle.namelist()) != expected or bundle.testzip():
            raise RuntimeError("Release archive verification failed")
    print(f"PASS: packaged {len(files)} files to {archive}")
    if args.install_local:
        install_local(files, args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
