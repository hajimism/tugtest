// Deterministic SHA-256 hashing helpers used across fingerprints, decisions, and holdout selection.

export const sha256Hex = (text: string): string =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");

export const sha256 = (text: string): string => `sha256:${sha256Hex(text)}`;
