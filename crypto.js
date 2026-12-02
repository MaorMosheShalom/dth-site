/* The site's encryption (same format as dth/webcrypt.py): AES-256-GCM + PBKDF2-SHA256 with the browser's own WebCrypto.
   File = "DTH1" + 12-byte nonce + AES-GCM(ciphertext || tag) of zlib ("deflate") compressed bytes. */
(function (root) {
'use strict';
const subtle = (root.crypto || globalThis.crypto).subtle;
const MAGIC = [68, 84, 72, 49];   // "DTH1"
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64e = u => {let s = ''; const a = new Uint8Array(u); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s)};

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
const inflate = b => pipe(b, new DecompressionStream('deflate'));
const deflate = b => pipe(b, new CompressionStream('deflate'));

async function importKey(raw) {return subtle.importKey('raw', raw, {name: 'AES-GCM'}, true, ['encrypt', 'decrypt'])}

async function openSealed(key, buf, compressed = true) {
  const u = new Uint8Array(buf);
  if (u.length < 32 || MAGIC.some((m, i) => u[i] !== m)) throw new Error('not a DTH file');
  const plain = new Uint8Array(await subtle.decrypt({name: 'AES-GCM', iv: u.subarray(4, 16)}, key, u.subarray(16)));
  return compressed ? inflate(plain) : plain;
}
async function seal(key, bytes, compress = true) {
  const iv = (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(12));
  const body = compress ? await deflate(bytes) : bytes;
  const ct = new Uint8Array(await subtle.encrypt({name: 'AES-GCM', iv}, key, body));
  const out = new Uint8Array(16 + ct.length); out.set(MAGIC, 0); out.set(iv, 4); out.set(ct, 16);
  return out;
}
async function openJson(key, buf) {return JSON.parse(new TextDecoder().decode(await openSealed(key, buf)))}
async function sealJson(key, obj) {return seal(key, new TextEncoder().encode(JSON.stringify(obj)))}

async function passwordKey(password, salt, iter) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter}, base, 256);
  return importKey(new Uint8Array(bits));
}
/* password + key.json -> the raw 32-byte data key (throws on a wrong password) */
async function unlock(password, kf) {
  const pk = await passwordKey(password, b64d(kf.salt), kf.iter);
  return openSealed(pk, b64d(kf.wrapped), false);
}

root.DTHCrypto = {importKey, openSealed, seal, openJson, sealJson, unlock, b64e, b64d};
})(typeof window !== 'undefined' ? window : globalThis);
