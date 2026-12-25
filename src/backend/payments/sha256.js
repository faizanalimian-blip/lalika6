// SHA-256 and HMAC-SHA-256 in plain JavaScript (no Node module needed), used to check the signature of a
// Systempay answer (kr-hash). The functions work on text (UTF-8) and give a lowercase hexadecimal result.
// Tested against Node's crypto and the official test vectors (RFC 4231) before every release.

// The 64 round constants and the 8 start values come from the first prime numbers (cube roots and square roots).
const ROUND_CONSTANTS = [];
const START_VALUES = [];
(function buildConstants() {
  let found = 0;
  for (let candidate = 2; found < 64; candidate += 1) {
    let prime = true;
    for (let divisor = 2; divisor * divisor <= candidate; divisor += 1) {
      if (candidate % divisor === 0) {
        prime = false;
        break;
      }
    }
    if (prime) {
      if (found < 8) {
        START_VALUES[found] = (Math.pow(candidate, 1 / 2) * 4294967296) | 0;
      }
      ROUND_CONSTANTS[found] = (Math.pow(candidate, 1 / 3) * 4294967296) | 0;
      found += 1;
    }
  }
})();

/** The UTF-8 bytes of a text. */
export function utf8Bytes(text) {
  const bytes = [];
  const value = String(text);
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      // A lone half of a surrogate pair is not valid text: standard UTF-8 writes the replacement character.
      code = 0xfffd;
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else {
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
  }
  return bytes;
}

const rotateRight = (value, amount) => (value >>> amount) | (value << (32 - amount));

/** The SHA-256 digest of a list of bytes, as a list of 32 bytes. */
export function sha256Bytes(input) {
  const message = input.slice();
  const bitLength = input.length * 8;
  message.push(0x80);
  while (message.length % 64 !== 56) {
    message.push(0);
  }
  // The length in bits as a 64-bit number (big endian).
  const high = Math.floor(bitLength / 4294967296);
  const low = bitLength >>> 0;
  message.push((high >>> 24) & 255, (high >>> 16) & 255, (high >>> 8) & 255, high & 255);
  message.push((low >>> 24) & 255, (low >>> 16) & 255, (low >>> 8) & 255, low & 255);

  const state = START_VALUES.slice();
  const words = new Array(64);
  for (let offset = 0; offset < message.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const at = offset + index * 4;
      words[index] = (message[at] << 24) | (message[at + 1] << 16) | (message[at + 2] << 8) | message[at + 3];
    }
    for (let index = 16; index < 64; index += 1) {
      const w15 = words[index - 15];
      const w2 = words[index - 2];
      const small0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3);
      const small1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10);
      words[index] = (words[index - 16] + small0 + words[index - 7] + small1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let index = 0; index < 64; index += 1) {
      const big1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + big1 + choose + ROUND_CONSTANTS[index] + words[index]) | 0;
      const big0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (big0 + majority) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    state[0] = (state[0] + a) | 0;
    state[1] = (state[1] + b) | 0;
    state[2] = (state[2] + c) | 0;
    state[3] = (state[3] + d) | 0;
    state[4] = (state[4] + e) | 0;
    state[5] = (state[5] + f) | 0;
    state[6] = (state[6] + g) | 0;
    state[7] = (state[7] + h) | 0;
  }
  const digest = [];
  state.forEach((word) => {
    digest.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  });
  return digest;
}

const toHex = (bytes) => bytes.map((byte) => (byte < 16 ? '0' : '') + byte.toString(16)).join('');

/** SHA-256 of a text, in hexadecimal. */
export function sha256Hex(text) {
  return toHex(sha256Bytes(utf8Bytes(text)));
}

/** HMAC-SHA-256 of a message with a key (both texts), in hexadecimal. */
export function hmacSha256Hex(key, message) {
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > 64) {
    keyBytes = sha256Bytes(keyBytes);
  }
  while (keyBytes.length < 64) {
    keyBytes.push(0);
  }
  const inner = keyBytes.map((byte) => byte ^ 0x36).concat(utf8Bytes(message));
  const outer = keyBytes.map((byte) => byte ^ 0x5c).concat(sha256Bytes(inner));
  return toHex(sha256Bytes(outer));
}
