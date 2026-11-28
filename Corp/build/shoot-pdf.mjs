import { shootPdf } from '../../shared/build/shoot-pdf.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
await shootPdf(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
