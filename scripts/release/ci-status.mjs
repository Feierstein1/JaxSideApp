#!/usr/bin/env node
/**
 * D293: is GitHub's CI green for this commit?   node scripts/release/ci-status.mjs [sha]
 *
 * Exit 0 only when the "CI" workflow finished successfully for the commit. Used by
 * deploy/staging/deploy.sh before a production deploy; handy on its own too.
 *
 * While the repo is public no login is needed. If it's made private, it needs a read-only
 * token: a fine-grained GitHub token for Feierstein1/JaxSideApp with "Actions: Read" (nothing
 * else), in GITHUB_TOKEN or in the git-ignored file deploy/staging/secrets/github-token.txt.
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const REPO = 'Feierstein1/JaxSideApp';
const WORKFLOW = 'ci.yml';
const root = path.resolve(import.meta.dirname, '../..');
const sha = process.argv[2] || execSync('git rev-parse HEAD', { cwd: root }).toString().trim();
const tokenFile = path.join(root, 'deploy/staging/secrets/github-token.txt');
const token =
  process.env.GITHUB_TOKEN || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '');

const url = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?head_sha=${sha}&per_page=5`;
const res = await fetch(url, {
  headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    Accept: 'application/vnd.github+json',
    'User-Agent': 'jaxside-release',
  },
});
if (!res.ok) {
  console.error(`GitHub answered ${res.status} for ${url}`);
  if (!token && res.status === 404) {
    console.error(`The repo may be private now: add a token (${path.relative(root, tokenFile)}).`);
  }
  process.exit(1);
}
const { workflow_runs: runs = [] } = await res.json();
const run = runs[0];
const short = sha.slice(0, 7);
if (!run) {
  console.error(`CI hasn't run for ${short} (pushed yet?)`);
  process.exit(1);
}
if (run.status !== 'completed') {
  console.error(`CI for ${short} is still ${run.status}: ${run.html_url}`);
  process.exit(1);
}
if (run.conclusion !== 'success') {
  console.error(`CI for ${short} ended "${run.conclusion}": ${run.html_url}`);
  process.exit(1);
}
console.log(`CI green for ${short}: ${run.html_url}`);
