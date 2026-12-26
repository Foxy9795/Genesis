"""Copy the license notices supplied by the installed production dependencies."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess

project = Path(__file__).resolve().parents[1]

def bundle_notices(destination):
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    packages = subprocess.check_output([npm, "ls", "--omit=dev", "--all", "--parseable"], cwd=project, text=True)
    destination.mkdir(parents=True, exist_ok=True)
    rows = set()
    for package in map(Path, packages.splitlines()):
        if package == project:
            continue
        metadata = json.loads((package / "package.json").read_text(encoding="utf-8"))
        name, version = metadata["name"], metadata["version"]
        folder = name.replace("/", "__") + "-" + version
        files = sorted(file for file in package.iterdir() if file.is_file() and
                       file.stem.lower() in {"license", "licence", "copying", "notice", "copyright", "authors"})
        for file in files:
            (destination / folder).mkdir(exist_ok=True)
            shutil.copyfile(file, destination / folder / file.name)
        caption = metadata.get("license") or "See upstream package metadata"
        rows.add((name, version, str(caption), ", ".join(folder + "/" + file.name for file in files)))
    (destination / "DEPENDENCIES.txt").write_text(
        "Genesis production dependency notices\n"
        "This inventory covers installed runtime packages, including their peer and transitive dependencies.\n\n"
        + "\n".join("  |  ".join(row) for row in sorted(rows)) + "\n", encoding="utf-8")
    shutil.copyfile(project / "THIRD_PARTY_NOTICES.md", destination / "ASSET_CREDITS.md")
    print(f"{len(rows)} installed production packages described in {destination}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    bundle_notices(parser.parse_args().destination)
