"""Build the portable Windows launcher and package the browser edition."""
import argparse
import json
import os
from pathlib import Path
from shutil import copyfile, copytree
from subprocess import run
from zipfile import ZipFile, ZIP_DEFLATED

from bundle_notices import bundle_notices

project = Path(__file__).resolve().parents[1]
version = json.loads((project / "package.json").read_text(encoding="utf-8"))["version"]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("stage", type=Path)
parser.add_argument("--pack", action="store_true", help="Archive a stage that has passed the release smoke test.")
options = parser.parse_args()
stage = options.stage.resolve()

if options.pack:
    archive = project.parent / f"Genesis-Browser-{version}.zip"
    staging = archive.with_suffix(".incomplete")
    root = "Genesis Browser/"
    with ZipFile(staging, "x", ZIP_DEFLATED, compresslevel=5) as bundle:
        for file in sorted(stage.rglob("*")):
            if file.is_file():
                bundle.write(file, root + file.relative_to(stage).as_posix())
    with ZipFile(staging) as bundle:
        required = ["Play Genesis.exe", "START HERE.txt", "Game/index.html", "Game/Third-Party/DEPENDENCIES.txt"]
        if bundle.testzip() or not all(root + file in bundle.namelist() for file in required):
            raise RuntimeError("The browser archive failed validation.")
    staging.replace(archive)
    print(archive)
else:
    stage.mkdir(parents=True, exist_ok=True)
    copytree(project / "dist", stage / "Game")
    bundle_notices(stage / "Game" / "Third-Party")
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
    run([str(compiler), "/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/nowarn:4014",
         "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/out:" + str(stage / "Play Genesis.exe"),
         str(project / "scripts/BrowserLauncher.cs")], check=True)
    (stage / "START HERE.txt").write_text(
        f"GENESIS {version}  |  BROWSER EDITION\n\n"
        "1. Extract the entire archive. Keep Play Genesis.exe beside the Game folder.\n"
        "2. Open Play Genesis.exe. Keep the small Genesis launcher window open.\n"
        "3. Play in the browser tab that opens. Use Esc for the in-game menu and save before leaving.\n\n"
        "If your browser did not open, use http://127.0.0.1:41735/.\n"
        "Use the same browser profile and address to load your checkpoints.\n"
        "Choose Fullscreen on the title screen or in the campaign menu.\n"
        "The game requires WebGL 2. The game files run locally.\n\n"
        "For other systems or web hosting, serve Game at your site's root.\n"
        "See README.md for controls and THIRD_PARTY_NOTICES.md for credits.\n",
        encoding="utf-8",
    )
    copyfile(project / "README.md", stage / "README.md")
    copyfile(project / "THIRD_PARTY_NOTICES.md", stage / "THIRD_PARTY_NOTICES.md")
    print(stage)
