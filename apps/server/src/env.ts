import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Settings from a .env file beside the program, read the same way on every system. Settings already in the environment win.
const file = resolve(import.meta.dirname, '../../../.env');
if (existsSync(file)) process.loadEnvFile(file);
