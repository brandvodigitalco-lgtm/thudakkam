/**
 * Fernet encryption (same format as Python's cryptography.Fernet), so values the Django backend
 * encrypted with FIELD_ENCRYPTION_KEY (e.g. authenticator secrets) can still be read.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function keys(key: string): { signing: Buffer; encryption: Buffer } {
  const raw = Buffer.from(key, "base64url");
  if (raw.length !== 32) throw new Error("FIELD_ENCRYPTION_KEY must be a 32-byte url-safe base64 Fernet key.");
  return { signing: raw.subarray(0, 16), encryption: raw.subarray(16) };
}

export function fernetEncrypt(key: string, plaintext: string | Buffer, now = Date.now()): string {
  const { signing, encryption } = keys(key);
  const iv = randomBytes(16);
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(now / 1000)));
  const cipher = createCipheriv("aes-128-cbc", encryption, iv);
  const body = Buffer.concat([Buffer.from([0x80]), time, iv, cipher.update(typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext), cipher.final()]);
  const mac = createHmac("sha256", signing).update(body).digest();
  return Buffer.concat([body, mac]).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
}

export function fernetDecrypt(key: string, token: string): string {
  return fernetDecryptBytes(key, token).toString("utf8");
}

/** Decrypt to raw bytes (identity documents are binary). */
export function fernetDecryptBytes(key: string, token: string): Buffer {
  const { signing, encryption } = keys(key);
  const data = Buffer.from(token, "base64url");
  if (data.length < 57 || data[0] !== 0x80) throw new Error("Unable to decrypt field");
  const body = data.subarray(0, data.length - 32);
  const mac = data.subarray(data.length - 32);
  const expected = createHmac("sha256", signing).update(body).digest();
  if (!timingSafeEqual(mac, expected)) throw new Error("Unable to decrypt field");
  const iv = body.subarray(9, 25);
  const decipher = createDecipheriv("aes-128-cbc", encryption, iv);
  return Buffer.concat([decipher.update(body.subarray(25)), decipher.final()]);
}
