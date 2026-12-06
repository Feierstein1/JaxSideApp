// D293: node scripts/guard/prod-guard.test.mjs — what the production guard asks about, and what it lets through.
import assert from 'node:assert/strict';
import { check } from './prod-guard.mjs';

const ASK = [
  'bash deploy/staging/deploy.sh',
  'bash deploy/staging/deploy.sh --env',
  'bash deploy/production/deploy.sh --yes',
  'ssh -i ~/.ssh/jaxside-staging.pem ubuntu@34.197.165.101 "free -m"',
  'scp -i key file ubuntu@34.197.165.101:/opt/jaxside/',
  'Set-Location \'C:\\Users\\kenfe\\Projects\\JaxApp\'; npm run update:production -w @jax/mobile -- "Fix"',
  'node scripts/ota.mjs production "Fix"',
  'npx eas-cli update --channel production --platform android',
  'npx eas-cli build --platform ios --profile production',
  'eas build -p android --profile=production',
  'npx eas-cli submit --platform android --latest',
  'npx eas-cli update:republish --group abc',
  'psql -v confirm=WIPE -f - < wipe-for-launch.sql',
  'npx prisma migrate reset --force',
  'DATABASE_URL=postgresql://u:p@db.example.com:5432/x npx prisma migrate deploy',
  'aws s3 rm s3://jaxside-staging-media --recursive',
  'aws lightsail stop-instance --instance-name x',
  'aws iam create-access-key --user-name y',
  'aws sesv2 put-email-identity-mail-from-attributes --email-identity jaxside.com',
  'git push --force origin main',
  'git push -f origin main',
  'npm run admin:staging',
];
const PASS = [
  'npm test',
  'npm run verify',
  'git push origin main',
  'git commit -m "Deploy notes"',
  'npm run update:staging -w @jax/mobile -- "Fix"',
  'npx eas-cli build --platform android --profile staging',
  'DATABASE_URL=postgresql://u:p@localhost:5433/jax_dev npx prisma migrate deploy',
  'DATABASE_URL=postgresql://u:p@127.0.0.1:5433/jax_test npx prisma migrate reset --skip-seed'.replace(
    'migrate reset',
    'migrate status',
  ),
  'aws s3 ls s3://jaxside-staging-backups',
  'aws lightsail get-instances',
  'aws iam list-users',
  'curl -s https://api.jaxside.com/api/v1/health',
  'cat docs/RELEASE.md',
  'docker compose up -d',
];

let failed = 0;
for (const c of ASK) {
  if (!check(c)) {
    failed++;
    console.error('should ASK :', c);
  }
}
for (const c of PASS) {
  if (check(c)) {
    failed++;
    console.error('should PASS:', c, '→', check(c));
  }
}
assert.equal(failed, 0, `${failed} guard case(s) wrong`);
console.log(`prod-guard: ${ASK.length} ask + ${PASS.length} pass cases OK`);
