"""Assemble the Windows folder distribution from the verified build inputs."""
from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parents[1]
package = json.loads((root / "package.json").read_text(encoding="utf-8"))
version, product = package["version"], package["build"]["productName"]
release = root / "release"
app = release / "win-unpacked"
output = release / f"{product}-{version}-Windows-x64.zip"
temporary = output.with_suffix(".building.zip")
top_level = {
    f"{product}.exe": root / f"{product}.exe",
    "Dealer-Keys.cmd": root / "Dealer-Keys.cmd",
    "README.md": root / "README.md",
    "scripts/start-key-service.ps1": root / "scripts/start-key-service.ps1",
    "NOTICE.md": root / "NOTICE.md",
    "MediaCrawler-LICENSE.txt": root / "integrations/MediaCrawler/LICENSE",
    "Luz-Crawl-LICENSE.txt": root / "vendor/LUZ-CRAWL-LICENSE",
}
required = [f"{product}.exe", "resources/app.asar", "resources/integrations/luzcrawl-extension/manifest.json",
            "resources/integrations/luzcrawl-extension/host.js", "resources/collector/scripts/mediacrawler-worker.py",
            "resources/collector/.runtime/node/node.exe",
            "resources/key-service/src/key-service-main.mjs", "resources/key-service/ui/key-admin.html",
            "resources/collector/.runtime/python/cpython-3.11.15-windows-x86_64-none/python.exe"]
for member in required:
    if not (app / member).is_file():
        raise FileNotFoundError(member)
with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=3, allowZip64=True) as bundle:
    for name, source in top_level.items():
        bundle.write(source, name)
    for item in sorted(app.rglob("*")):
        if item.is_file():
            if item.name.lower() in {"apikey.txt", "connection.json", "state.json", "access.json", "keys.json", "master.key", ".env", "cookies"}:
                raise ValueError(f"Unexpected private file in app directory: {item.name}")
            bundle.write(item, "app/" + item.relative_to(app).as_posix())
with zipfile.ZipFile(temporary) as bundle:
    damaged = bundle.testzip()
    if damaged:
        raise ValueError(f"Damaged entry: {damaged}")
temporary.replace(output)
print(f"{output} ({output.stat().st_size:,} bytes)")
