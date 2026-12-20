// Astro writes the same CSP hash list into every page: the hashes of every inline script and style it
// processed site-wide, most of which no page ever inlines (chunks that ended up external, other pages' code).
// Each one is ~50 B that gzip cannot compress, on every page. After the build, keep in each page's CSP only
// the hashes of that page's own inline <script>/<style> bodies. Purely subtractive: it never adds a source.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = (body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
const META = /(<meta http-equiv="content-security-policy" content=")([^"]*)(")/i;

export function pruneCsp(html) {
  const meta = html.match(META);
  if (!meta) return html;
  const used = new Set();
  for (const m of html.matchAll(/<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1>/gi)) {
    if (!/(^|\s)src\s*=/i.test(m[2])) used.add(sha(m[3]));
  }
  const csp = meta[2]
    .split(';')
    .map((d) => d.trim().split(/\s+/).filter((s) => !s.startsWith("'sha256-") || used.has(s)).join(' '))
    .filter(Boolean)
    .join(';');
  return html.replace(META, (_, a, __, c) => a + csp + c);
}

async function* htmlFiles(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name.endsWith('.html')) yield p;
  }
}

export default function cspPrune() {
  return {
    name: 'csp-prune',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        for await (const file of htmlFiles(fileURLToPath(dir))) {
          const html = await readFile(file, 'utf8');
          const out = pruneCsp(html);
          if (out !== html) await writeFile(file, out);
        }
      },
    },
  };
}
