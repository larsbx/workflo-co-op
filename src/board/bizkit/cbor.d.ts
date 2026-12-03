// Types for the parts of biz-kit's cbor.js the board uses (the module is vendored unchanged).
export function decode(bytes: Uint8Array): unknown;
export function encode(value: unknown): Uint8Array;
export function hex(bytes: Uint8Array): string;
