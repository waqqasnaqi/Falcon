import { randomBytes } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';

// WebAssembly rather than a compiled library, so that one build of Falcon runs on Windows and Linux.
// The cost settings are the ones OWASP recommends. They are stored in each hash, so changing them keeps old passwords working.
export const hash = (password: string): Promise<string> =>
  argon2id({ password, salt: randomBytes(16), memorySize: 19_456, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'encoded' });
export const verify = (stored: string, password: string): Promise<boolean> => argon2Verify({ password, hash: stored });
