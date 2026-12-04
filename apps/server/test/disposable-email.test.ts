import { beforeEach, describe, expect, it } from 'vitest';
import { POST as registerPOST } from '@/app/api/v1/auth/register/route';
import { db } from '@/server/db';
import { isDisposableEmail } from '@/server/auth/disposable-email';
import { DISPOSABLE_EMAIL_DOMAINS } from '@/server/auth/disposable-domains';
import { setMailer } from '@/server/mail/mailer';
import { resetDb } from './db-helpers';
import { call, captureMailer } from './http-helpers';

beforeEach(async () => {
  await resetDb();
  setMailer(captureMailer().mailer);
});

const reg = (email: string) => ({
  username: 'RiverRat',
  email,
  password: 'correct horse battery',
  birthYear: 1990,
  acceptTerms: true,
  confirmAdult: true,
});

describe('throwaway email addresses (D282)', () => {
  it('knows a long list, including subdomains and any capitalization', () => {
    expect(DISPOSABLE_EMAIL_DOMAINS.length).toBeGreaterThan(5000);
    expect(isDisposableEmail('a@mailinator.com')).toBe(true);
    expect(isDisposableEmail('A@MAILINATOR.COM')).toBe(true);
    expect(isDisposableEmail('a@inbox.mailinator.com')).toBe(true);
    expect(isDisposableEmail('a@gmail.com')).toBe(false);
    expect(isDisposableEmail('a@mailinator.com.example.org')).toBe(false);
  });

  // 🔒 A throwaway address can't create an account, and no account is made.
  it('refuses sign-up from a throwaway address', async () => {
    const r = await call(registerPOST, 'POST', { body: reg('bot123@yopmail.com') });
    expect(r.status).toBe(400);
    expect(await db.user.count()).toBe(0);
  });

  it('still accepts a normal address', async () => {
    const r = await call(registerPOST, 'POST', { body: reg('river@example.test') });
    expect(r.status).toBe(202);
  });
});
