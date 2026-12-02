"""Cloud worker bootstrap (public on purpose - it holds no secrets): download the encrypted code bundle from this repo's
Release "store", unlock it with the DTH_KEY secret and unpack it into ./work. File format: b"DTH1" + 12-byte nonce +
AES-256-GCM(ciphertext || tag)."""
import base64
import io
import json
import os
import urllib.request
import zipfile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

repo, tok = os.environ["WEB_REPO"], os.environ["WEB_TOKEN"]
key = base64.b64decode(os.environ["DTH_KEY"])
H = {"Authorization": f"Bearer {tok}", "User-Agent": "dth-worker"}


def get(url, accept="application/vnd.github+json"):
    with urllib.request.urlopen(urllib.request.Request(url, headers={**H, "Accept": accept}), timeout=900) as r:
        return r.read()


rel = json.loads(get(f"https://api.github.com/repos/{repo}/releases/tags/store"))
asset = next(a for a in rel["assets"] if a["name"] == "code.zip.enc")
blob = get(asset["url"], "application/octet-stream")
assert blob[:4] == b"DTH1", "not a DTH file"
code = AESGCM(key).decrypt(blob[4:16], blob[16:], None)
with zipfile.ZipFile(io.BytesIO(code)) as z:
    z.extractall("work")
    print("code unpacked:", len(z.namelist()), "files")
