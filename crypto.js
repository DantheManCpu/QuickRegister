// crypto.js: protects student data before it leaves the device. Uses the browser's built-in WebCrypto (needs https or localhost).
//
// Plan:
//  * Each class gets an RSA key pair. The PUBLIC key is copied into every session so student phones can encrypt with it.
//  * The PRIVATE key is stored encrypted ("vault") under the lecturer's password (PBKDF2, 600,000 rounds, then AES-GCM).
//  * A student's name, ID and answer are encrypted with a fresh AES key per record, and that AES key is wrapped with the public key.
//  * The attendance record's id is a slow salted hash (PBKDF2) of the student ID, so duplicates are still blocked without storing the ID.
const te = new TextEncoder(), td = new TextDecoder();
export const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const RSA = {name:"RSA-OAEP", hash:"SHA-256"};

// One-way, salted, deliberately slow hash of an ID. Used only as a record id.
export async function idHash(id, saltB64) {
  const base = await crypto.subtle.importKey("raw", te.encode(id), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", salt:unb64(saltB64), iterations:100000}, base, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
}

const passKey = async (pw, salt) => crypto.subtle.deriveKey(
  {name:"PBKDF2", hash:"SHA-256", salt, iterations:600000},
  await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveKey"]),
  {name:"AES-GCM", length:256}, false, ["encrypt", "decrypt"]);

// Creates a class key pair. Returns the public key and the password-locked private key.
export async function makeVault(pw) {
  const kp = await crypto.subtle.generateKey({...RSA, modulusLength:2048, publicExponent:new Uint8Array([1, 0, 1])}, true, ["encrypt", "decrypt"]);
  const pub = JSON.stringify(await crypto.subtle.exportKey("jwk", kp.publicKey)), priv = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name:"AES-GCM", iv}, await passKey(pw, salt), priv);
  return {pub, vault:{salt:b64(salt), iv:b64(iv), ct:b64(ct)}};
}
// Throws if the password is wrong.
export async function unlockVault(pw, v) {
  const raw = await crypto.subtle.decrypt({name:"AES-GCM", iv:unb64(v.iv)}, await passKey(pw, unb64(v.salt)), unb64(v.ct));
  return crypto.subtle.importKey("pkcs8", raw, RSA, false, ["decrypt"]);
}

// Encrypts any JSON value so only the holder of the class private key can read it.
export async function seal(pubStr, obj) {
  const pub = await crypto.subtle.importKey("jwk", JSON.parse(pubStr), RSA, false, ["encrypt"]);
  const aes = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, true, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name:"AES-GCM", iv}, aes, te.encode(JSON.stringify(obj)));
  const k = await crypto.subtle.encrypt({name:"RSA-OAEP"}, pub, await crypto.subtle.exportKey("raw", aes));
  return {k:b64(k), iv:b64(iv), ct:b64(ct)};
}
export async function unseal(priv, rec) {
  const aes = await crypto.subtle.importKey("raw", await crypto.subtle.decrypt({name:"RSA-OAEP"}, priv, unb64(rec.k)), "AES-GCM", false, ["decrypt"]);
  return JSON.parse(td.decode(await crypto.subtle.decrypt({name:"AES-GCM", iv:unb64(rec.iv)}, aes, unb64(rec.ct))));
}
