import { ApiError } from '../http';
import { DISPOSABLE_EMAIL_DOMAINS } from './disposable-domains';

const BLOCKED = new Set(DISPOSABLE_EMAIL_DOMAINS);

/** D282: true when the address is on a throwaway-inbox domain (or a subdomain of one). */
export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').pop() ?? '';
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (BLOCKED.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

/** Refuses throwaway addresses with a message the person can act on. */
export function assertEmailNotDisposable(email: string): void {
  if (isDisposableEmail(email)) {
    throw new ApiError(
      400,
      'EMAIL_NOT_ALLOWED',
      'Temporary or throwaway email addresses can’t be used. Please use your regular email.',
    );
  }
}
