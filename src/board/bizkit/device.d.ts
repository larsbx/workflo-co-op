// Types for the parts of biz-kit's device.js the board uses (the module is vendored unchanged).
export function load(name?: string): Promise<CryptoKeyPair>;
export function publicKey(pair: CryptoKeyPair): Promise<Uint8Array>;
export function keyId(pub: Uint8Array): string;
export function isExpectedCommand(
  core: unknown,
  expected: { keyId: string; type: string; payload: Record<string, unknown>; chapter?: string; exact?: boolean },
): boolean;
export function sign(pair: CryptoKeyPair, bytes: Uint8Array): Promise<Uint8Array>;
