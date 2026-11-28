import { makePptx } from '../../shared/build/make-pptx.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
await makePptx(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
