import { shoot } from '../../shared/build/shoot.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
await shoot(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
