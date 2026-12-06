#!/usr/bin/env node
/**
 * D293: production guard for Claude Code sessions in this repo (.claude/settings.json runs it
 * before every Bash / PowerShell command).
 *
 * Anything that can change what live users see or the live database stops and asks Kenny,
 * whatever permission mode the session is in: deploys, SSH / SCP to the server, SQL there,
 * production phone updates, store builds and submissions, AWS changes, force pushes.
 * Ordinary local work (tests, git commit / push, local Docker) passes untouched.
 *
 * It only ever answers "ask" (never "deny" or "allow"), so a mistaken match costs one click.
 * Test: node scripts/guard/prod-guard.test.mjs
 */

/** [pattern, why] — matched against the whole command text, case-insensitive. */
export const RULES = [
  [
    /34\.197\.165\.101|jaxside-staging\.pem|jaxside-server\b/,
    'reaches the production server (SSH / SCP)',
  ],
  [/\bdeploy(\.sh|\/(staging|production)\/deploy)/, 'deploys to the server'],
  [/admin:staging|admin-staging\.mjs/, 'opens a tunnel to the production database'],
  [
    /update:production|ota\.mjs["']?\s+production/,
    'sends a production phone update (every installed app)',
  ],
  [
    /\beas(-cli)?\b[^|;&]*\bupdate\b[^|;&]*--(channel|branch)[ =]production/,
    'sends a production phone update',
  ],
  [
    /\beas(-cli)?\b[^|;&]*\bbuild\b[^|;&]*--profile[ =]production/,
    'starts a store build (uses EAS build credits)',
  ],
  [/\beas(-cli)?\b[^|;&]*\bsubmit\b/, 'submits a build to Google Play / App Store'],
  [
    /\beas(-cli)?\b[^|;&]*\b(channel:edit|update:republish|update:rollback|update:delete)\b/,
    'changes what installed apps receive',
  ],
  [/wipe-for-launch/, 'runs the launch wipe'],
  [/\bmigrate\s+reset\b|db:reset/, 'resets a database'],
  [
    /DATABASE_URL=\S*@(?!localhost|127\.0\.0\.1|\[::1\])[^\s:/]+/,
    'points a command at a non-local database',
  ],
  [
    /\baws\b[^|;&]*\b(s3\s+(rm|mv|sync|cp)|s3api\s+(delete|put)|lightsail\s+(?!get)|iam\s+(?!get|list)|sesv2\s+(put|delete|create)|ses\s+(?!get|list))/,
    'changes AWS (storage, server, keys or email)',
  ],
  [/\bgit\s+push\b[^|;&]*(\s-f\b|--force)/, 'force-pushes (rewrites GitHub history)'],
  [
    /\bgit\s+push\b[^|;&]*\s:\S|--delete\b[^|;&]*origin|git\s+push\s+origin\s+--delete/,
    'deletes a branch on GitHub',
  ],
];

export function check(command) {
  const hits = RULES.filter(([re]) => re.test(command)).map(([, why]) => why);
  return hits.length ? [...new Set(hits)] : null;
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let command;
  try {
    command = JSON.parse(raw)?.tool_input?.command ?? '';
  } catch {
    return; // Not a tool call we understand: say nothing (the normal permission flow applies).
  }
  const hits = check(command);
  if (!hits) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason:
          `PRODUCTION (D293): this command ${hits.join('; ')}. ` +
          'Kenny approves each one; see docs/RELEASE.md.',
      },
    }),
  );
}

if (process.argv[1]?.endsWith('prod-guard.mjs')) main();
