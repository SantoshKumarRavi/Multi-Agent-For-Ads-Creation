import { cp, mkdir, rm, writeFile } from 'node:fs/promises';

let apiOrigin;
try {
  apiOrigin = new URL(process.env.GRAPES_API_ORIGIN);
} catch {
  throw new Error('Set GRAPES_API_ORIGIN to the HTTPS origin of the hosted Catalog-to-Reels backend.');
}

if (apiOrigin.protocol !== 'https:' || apiOrigin.username || apiOrigin.password ||
    apiOrigin.pathname !== '/' || apiOrigin.search || apiOrigin.hash) {
  throw new Error('GRAPES_API_ORIGIN must be an HTTPS origin without credentials, a path, or a query.');
}

const output = new URL('../.vercel/output/', import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(new URL('../frontend/dist/', import.meta.url), new URL('static/', output), { recursive: true });
const config = {
  version: 3,
  routes: [
    { src: '^/api(/.*)?$', dest: `${apiOrigin.origin}/api$1` },
    { handle: 'filesystem' },
    { src: '^/$', dest: '/index.html' },
  ],
};
await writeFile(new URL('config.json', output), `${JSON.stringify(config, null, 2)}\n`);
