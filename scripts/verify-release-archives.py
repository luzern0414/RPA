"""Verify the exact application archive in the portable ZIP and Windows installer."""
from pathlib import Path
from hashlib import file_digest, sha256
import json
import subprocess
import zipfile

root = Path(__file__).resolve().parents[1]
release = root / "release"
package = json.loads((root / "package.json").read_text(encoding="utf-8"))
version, name = package["version"], package["build"]["productName"]
installer = release / "installers" / version / f"{name} Setup {version}.exe"
portable = release / f"{name}-{version}-Windows-x64.zip"
archive = release / "win-unpacked/resources/app.asar"
tool = next((root / ".cache/electron-builder").glob("7zip@*/7zip-win-x64-*/bin/7za.exe"), None)
if not tool:
    tool = root / "node_modules/electron-winstaller/vendor/7z.exe"

def describe(path):
    with path.open("rb") as source:
        return {"file": path.name, "bytes": path.stat().st_size, "sha256": file_digest(source, "sha256").hexdigest()}

expected = describe(archive)
# The self-extracting PE can return 7-Zip warning 1 for its executable prefix.
# Accept it only if every extracted byte matches the unpacked application.
payload = subprocess.run([str(tool), "x", "-so", str(installer), r"resources\app.asar"],
                         capture_output=True, timeout=150)
if payload.returncode not in (0, 1) or len(payload.stdout) != expected["bytes"] or sha256(payload.stdout).hexdigest() != expected["sha256"]:
    raise RuntimeError("The installer application archive did not match the packaged desktop")
with zipfile.ZipFile(portable) as bundle, bundle.open("app/resources/app.asar") as member:
    if file_digest(member, "sha256").hexdigest() != expected["sha256"]:
        raise RuntimeError("The portable application archive did not match the packaged desktop")
report = {"version": version, "installerFile": describe(installer), "portableFile": describe(portable),
          "embeddedAsar": expected, "match": True, "portableAsarMatches": True}
out = root / "docs/04-工程记录" / f"installer-integrity-{version}.json"
out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(out)

