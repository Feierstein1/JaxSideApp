#!/usr/bin/env node
/**
 * D293: write the staging stack's settings, deploy/staging-env/secrets/staging.env (git-ignored).
 *
 *   node deploy/staging-env/make-env.mjs
 *
 * Starts from production's non-secret settings and replaces everything that must differ:
 * fresh keys (staging can never read production data, or the reverse), its own database
 * (db-staging), its own address, and the storage / email login from
 * deploy/staging-env/secrets/aws.env (the jaxside-stage-app IAM user; docs/RELEASE.md §5).
 * Refuses to overwrite an existing file.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const prodFile = path.join(root, 'deploy/staging/secrets/staging.env');
const awsFile = path.join(root, 'deploy/staging-env/secrets/aws.env');
const outFile = path.join(root, 'deploy/staging-env/secrets/staging.env');

if (existsSync(outFile))
  throw new Error(`${outFile} exists; delete it first if you mean to replace it`);
if (!existsSync(awsFile)) {
  throw new Error(
    `Missing ${awsFile}: S3_ACCESS_KEY, S3_SECRET_KEY, SMTP_USER, SMTP_PASS of the jaxside-stage-app IAM user`,
  );
}

const parse = (file) =>
  Object.fromEntries(
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
const prod = parse(prodFile);
const aws = parse(awsFile);
for (const k of ['S3_ACCESS_KEY', 'S3_SECRET_KEY', 'SMTP_USER', 'SMTP_PASS']) {
  if (!aws[k]) throw new Error(`${awsFile} has no ${k}`);
}

const b64 = () => randomBytes(32).toString('base64');
const dbPassword = randomBytes(24).toString('base64url');
const KEEP = [
  'NODE_ENV',
  'LOG_LEVEL',
  'TRUST_PROXY',
  'POSTGRES_USER',
  'SMTP_HOST',
  'SMTP_PORT',
  'BUSINESS_BASE_URL',
  'BUSINESS_SITE_URL',
];

const env = {
  ...Object.fromEntries(KEEP.filter((k) => prod[k] !== undefined).map((k) => [k, prod[k]])),
  APP_BASE_URL: 'https://staging-api.jaxside.com',
  CORS_ORIGINS: 'https://staging-api.jaxside.com',
  ADMIN_PORTAL_ENABLED: 'true',
  POSTGRES_PASSWORD: dbPassword,
  POSTGRES_DB: 'jax_staging',
  DATABASE_URL: `postgresql://${prod.POSTGRES_USER}:${dbPassword}@db-staging:5432/jax_staging`,
  DATABASE_POOL_MAX: '5',
  SESSION_SECRET: randomBytes(32).toString('base64url'),
  ENCRYPTION_KEYS: `v1:${b64()}`,
  ENCRYPTION_KEY_ID: 'v1',
  EMAIL_INDEX_KEY: b64(),
  S3_ENDPOINT: 'https://s3.us-east-1.amazonaws.com',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: aws.S3_ACCESS_KEY,
  S3_SECRET_KEY: aws.S3_SECRET_KEY,
  S3_BUCKET_MEDIA: 'jaxside-stage-media',
  S3_BUCKET_QUARANTINE: 'jaxside-stage-quarantine',
  SMTP_USER: aws.SMTP_USER,
  SMTP_PASS: aws.SMTP_PASS,
  // Quoted whole, like production's: docker compose's env_file can't read a bare "<".
  SMTP_FROM: '"JaxSide STAGING <staging@jaxside.com>"',
};

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(
  outFile,
  '# D293: STAGING stack settings (made by deploy/staging-env/make-env.mjs). Never production keys.\n' +
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') +
    '\n',
  { mode: 0o600 },
);
process.stdout.write(
  `Wrote ${path.relative(root, outFile)} (${Object.keys(env).length} settings).\n`,
);
