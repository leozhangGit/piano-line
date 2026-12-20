"""Refresh content versions in the local index and package the static app."""
from hashlib import sha256
import re
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]) if len(sys.argv) == 2 else root / "non-prod" / "Piano-Line-1.0.zip"
index = root / "index.html"
html = index.read_text()
scripts = {url.split("?")[0] for url in re.findall(r'<script src="([^"]+)"', html)}
assets = {"LICENSE", "index.html", "style.css", "editor.css", "library.css", "samples/README.md"}
for item in scripts:
    if not re.fullmatch(r"(?:(?:models|vendor)/)?[a-z0-9.-]+\.js", item):
        raise ValueError(item)
    assets.add(item)
models = {"models/general-1.js", "models/general-2.js"}
assert {f for f in assets if f.startswith("models/")} == models
assert {p.relative_to(root).as_posix() for p in (root / "models").glob("*.js")} == models
assert "recognizer.js" in scripts
keys = [41,43,45,47,48,50,52,53,55,57,58,59,60,61,62,63,64,65,66,67,68,69,71,72,73,76]
assets.update("samples/" + str(k) + ".wav" for k in keys)
assets.update("vendor/" + name + "-LICENSE" for name in ("Bravura","VexFlow","fflate","pdf-lib"))
assert not any("non-prod" in name or ".test." in name for name in assets)
for name in assets:
    file = root / name
    assert file.resolve().is_relative_to(root) and file.is_file(), name

# Browsers can reuse the previous release's calibration code with new markup.
# Use the same URLs on localhost and in the archive, including the worklet.
for name in sorted(scripts | {"style.css", "editor.css", "library.css"}):
    digest = sha256((root / name).read_bytes()).hexdigest()[:12]
    pattern = r'((?:src|href)=")' + re.escape(name) + r'(?:\?v=[a-f0-9]+)?"'
    html, count = re.subn(pattern, r'\g<1>' + name + '?v=' + digest + '"', html)
    assert count == 1, name
if html != index.read_text():
    index.write_text(html)

with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=8) as z:
    for name in sorted(assets):
        z.write(root / name, name)
with ZipFile(output) as z:
    assert z.testzip() is None
    assert all(z.read(name) == (root / name).read_bytes() for name in assets)
print(output, len(assets), "files", output.stat().st_size, "bytes")
