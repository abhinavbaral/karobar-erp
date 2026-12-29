// Encrypted company file ("vault"), like TallyVault but with one password per user.
//
// The company database is encrypted with one random 256-bit data key (AES-256-GCM).
// That data key is stored several times in the file header, each copy locked with a key
// derived from one user's password (PBKDF2-SHA256), plus one copy locked with a recovery key.
// So each user opens the file with their own password, nobody's password is stored anywhere,
// and a wrong password simply fails to unlock the data key.
//
// File layout:  "LKVAULT1" | uint32 header length | header JSON | 12-byte IV | ciphertext
//
// Works with WebCrypto, so it runs the same in the browser, in Electron and in Node 20+.

const MAGIC = 'LKVAULT1';
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
export const DEFAULT_ITERATIONS = 600_000; // OWASP 2023 figure for PBKDF2-SHA256

export class VaultError extends Error {}

const b64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export const userKeyId = (username) => `u:${String(username).trim().toLowerCase()}`;
export const RECOVERY_ID = 'recovery';

/** true when these bytes are an encrypted company file */
export function isVault(bytes) {
  if (!bytes || bytes.length < 12) return false;
  return dec.decode(bytes.subarray(0, 8)) === MAGIC;
}

function split(bytes) {
  if (!isVault(bytes)) throw new VaultError('Not an encrypted company file.');
  const len = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0);
  const header = JSON.parse(dec.decode(bytes.subarray(12, 12 + len)));
  const body = bytes.subarray(12 + len);
  return { header, iv: body.subarray(0, 12), data: body.subarray(12) };
}

async function kekFrom(secret, salt, iterations) {
  const base = await subtle().importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** A readable recovery key: 6 groups of 5 characters, about 150 bits */
export function newRecoveryKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
  const r = random(30);
  const chars = [...r].map((x) => alphabet[x % 32]).join('');
  return chars.match(/.{5}/g).join('-');
}
const normRecovery = (k) => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '');

export class Vault {
  constructor(raw, header) {
    this.raw = raw; // the data key bytes, kept only in memory
    this.header = header;
    this._key = null;
  }

  static create(iterations = DEFAULT_ITERATIONS) {
    return new Vault(random(32), { v: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations }, keys: [] });
  }

  async key() {
    if (!this._key) this._key = await subtle().importKey('raw', this.raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return this._key;
  }

  /** Lock a copy of the data key with this secret (adds or replaces the entry for id). */
  async addKey(id, secret) {
    const secretText = id === RECOVERY_ID ? normRecovery(secret) : String(secret);
    const salt = random(16), iv = random(12);
    const kek = await kekFrom(secretText, salt, this.header.kdf.iterations);
    const wrapped = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, kek, this.raw));
    this.header.keys = this.header.keys.filter((k) => k.id !== id);
    this.header.keys.push({ id, salt: b64(salt), iv: b64(iv), wrapped: b64(wrapped) });
  }

  removeKey(id) {
    this.header.keys = this.header.keys.filter((k) => k.id !== id);
  }

  /** true if this secret opens the entry for id (used to confirm a current password) */
  async checkKey(id, secret) {
    const entry = this.header.keys.find((k) => k.id === id);
    if (!entry) return false;
    const secretText = id === RECOVERY_ID ? normRecovery(secret) : String(secret);
    try {
      const kek = await kekFrom(secretText, unb64(entry.salt), this.header.kdf.iterations);
      await subtle().decrypt({ name: 'AES-GCM', iv: unb64(entry.iv) }, kek, unb64(entry.wrapped));
      return true;
    } catch {
      return false;
    }
  }

  hasKey(id) {
    return this.header.keys.some((k) => k.id === id);
  }

  /** Decrypt a vault file sealed with this same data key (a newer copy of the open company, from another device). */
  async open(bytes) {
    const { iv, data } = split(bytes);
    try {
      return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, await this.key(), data));
    } catch {
      throw new VaultError('That copy of the company was locked with a different key.');
    }
  }

  /** Encrypt the plain database bytes into a vault file. */
  async seal(plain) {
    const iv = random(12);
    const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await this.key(), plain));
    const head = enc.encode(JSON.stringify(this.header));
    const out = new Uint8Array(12 + head.length + 12 + data.length);
    out.set(enc.encode(MAGIC), 0);
    new DataView(out.buffer).setUint32(8, head.length);
    out.set(head, 12);
    out.set(iv, 12 + head.length);
    out.set(data, 24 + head.length);
    return out;
  }

  /**
   * Open a vault file with one user's password (or the recovery key with id RECOVERY_ID).
   * -> { vault, plain }. Throws VaultError('wrong') if the name or password is wrong.
   */
  static async unlock(bytes, id, secret) {
    const { header, iv, data } = split(bytes);
    const entry = header.keys.find((k) => k.id === id);
    // same error for an unknown user and a wrong password, so names can't be guessed
    if (!entry) throw new VaultError('wrong');
    const secretText = id === RECOVERY_ID ? normRecovery(secret) : String(secret);
    let raw;
    try {
      const kek = await kekFrom(secretText, unb64(entry.salt), header.kdf.iterations);
      raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(entry.iv) }, kek, unb64(entry.wrapped)));
    } catch {
      throw new VaultError('wrong');
    }
    const vault = new Vault(raw, header);
    let plain;
    try {
      plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, await vault.key(), data));
    } catch {
      throw new VaultError('The company file is damaged and cannot be decrypted.');
    }
    return { vault, plain };
  }
}
