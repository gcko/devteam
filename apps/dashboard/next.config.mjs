// apps-src@1 (APPS.md): a static export, every route <route>/index.html, served at the
// root. turbopack.root is apps/, the folder holding both apps, so the hub can compile
// apps/dashboard/src/shared/.
import { fileURLToPath } from 'node:url';

export default {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  // kit-1075: Turbopack's default CSS chunking emits the shared/ui stylesheets the design-system page also loads as
  // one group at the first one's place on /, out of views/shell/regions.css's order (compound-box before attachments.css).
  // 'graph' emits / in the entry's order; test/apps-css-order.test.mjs O5 checks it on the built /.
  experimental: { cssChunking: 'graph' },
  turbopack: { root: fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '') },
};
