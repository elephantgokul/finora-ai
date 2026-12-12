import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';

const env = process.env;
try {
  const contents = await readFile('.env', 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !env[match[1]]) env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}
const supabaseUrl = env.SUPABASE_URL || '';
const supabaseKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '';
if (env.REQUIRE_SUPABASE_CONFIG === '1' && (!supabaseUrl || !supabaseKey)) {
  throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured for this deployment.');
}
await mkdir('assets', { recursive: true });
await writeFile('js/runtime-config.generated.js', `export const config = ${JSON.stringify({ supabaseUrl, supabasePublishableKey: supabaseKey })};\n`);
execFileSync(process.execPath, ['node_modules/tailwindcss/lib/cli.js', '-i', 'css/input.css', '-o', 'assets/app.css', '--minify'], { stdio: 'inherit' });
await build({ entryPoints: ['js/app.js'], bundle: true, minify: true, format: 'iife', target: ['es2020'], outfile: 'assets/app.js' });
const builtApp = await readFile('assets/app.js', 'utf8');
await writeFile('assets/app.js', builtApp.replace(/[ \t]+$/gm, '').replace(/\n*$/, '\n'));
console.log(`Finora assets built. Supabase ${supabaseUrl && supabaseKey ? 'configured' : 'not configured'}.`);
