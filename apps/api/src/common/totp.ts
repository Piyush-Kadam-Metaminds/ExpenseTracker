import { createHmac, randomBytes } from 'node:crypto';

// Time-based codes as authenticator apps make them (RFC 6238, with the defaults every app uses:
// SHA-1, 6 digits, 30 seconds).
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Random text in base32, 5 bits for each character. */
export function randomBase32(characters: number): string {
  return [...randomBytes(characters)].map((b) => ALPHABET[b % 32]).join('');
}

function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const c of text) {
    value = ((value << 5) | ALPHABET.indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export const counterAt = (time: Date) => Math.floor(time.getTime() / 1000 / STEP_SECONDS);

export function totp(secret: string, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', fromBase32(secret)).update(message).digest();
  const at = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * The time step a code belongs to, or null. A phone's clock may be one step off either way. Steps
 * up to `after` are refused: their codes may have been used, or seen, already.
 */
export function matchTotp(secret: string, code: string, after = 0, now = new Date()): number | null {
  const current = counterAt(now);
  return [current, current - 1, current + 1].find((c) => c > after && totp(secret, c) === code) ?? null;
}
