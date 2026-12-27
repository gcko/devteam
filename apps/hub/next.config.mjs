// apps-src@1 (apps/dashboard/APPS.md): a static export, every route <route>/index.html, served
// at the root. The hub imports apps/dashboard/src/shared/ as @shared/* (tsconfig.json's
// paths), so turbopack.root is apps/, the folder holding both apps.
import { fileURLToPath } from 'node:url';

export default {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: { root: fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '') },
};
