import { renderEmail } from './layout';
import type { OutgoingMail } from './mailer';

/*
 * D31: emails lead with a 6-digit code to type into the app, plus a link as a fallback
 * (opening the email on a computer, or before app links exist).
 * The link opens a page with a confirm button that POSTs the token. A plain GET link
 * would be consumed by email security scanners that prefetch links.
 * P15.3: each email has a plain-text version and a branded HTML version (layout.ts) with
 * the same content.
 */

/** "482913" -> "482 913" for readability. The app accepts either. */
function spaced(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

export function verificationEmail(
  to: string,
  baseUrl: string,
  token: string,
  code: string,
): OutgoingMail {
  return {
    to,
    subject: `${spaced(code)} is your JaxSide confirmation code`,
    text: [
      'Welcome to JaxSide.',
      '',
      'Enter this code in the app to confirm your email address:',
      '',
      `    ${spaced(code)}`,
      '',
      'The code expires in 15 minutes. You can request a new one in the app.',
      '',
      'Or confirm in a browser (works for 24 hours):',
      `${baseUrl}/verify-email?token=${encodeURIComponent(token)}`,
      '',
      "If you didn't sign up, ignore this email.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'Enter this code in the app to confirm your email address.',
      heading: 'Welcome to JaxSide',
      intro: ['Enter this code in the app to confirm your email address:'],
      code,
      codeNote: 'The code expires in 15 minutes. You can request a new one in the app.',
      button: {
        label: 'Confirm in a browser',
        url: `${baseUrl}/verify-email?token=${encodeURIComponent(token)}`,
        note: 'The button works for 24 hours.',
      },
      footnotes: ["If you didn't sign up, ignore this email."],
    }),
  };
}

/** D180: sent at most once an hour when a burst of wrong passwords is blocked on an account. */
export function loginAlertEmail(to: string): OutgoingMail {
  const lines = [
    'Someone entered the wrong password for your JaxSide account several times in a minute. They were blocked from trying again for a moment, and nothing was changed.',
    'If that was you, there is nothing to do. If it was not, you can change your password in the app under Account.',
  ];
  return {
    to,
    subject: 'Someone tried to sign in to your account',
    text: lines.join('\n\n'),
    html: renderEmail({
      preheader: 'Several wrong passwords were entered and blocked.',
      heading: 'Someone tried to sign in to your account',
      intro: lines,
    }),
  };
}

export function registrationAttemptEmail(to: string, baseUrl: string): OutgoingMail {
  return {
    to,
    subject: 'Someone tried to sign up with your email',
    text: [
      'Someone tried to create a JaxSide account with this email address, but an account already exists.',
      '',
      `If it was you, sign in instead. Forgot your password? Use "Forgot password?" in the app, or go to ${baseUrl}/reset-password.`,
      "If it wasn't you, you can ignore this email.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'An account already exists with this email address.',
      heading: 'Someone tried to sign up with your email',
      intro: [
        'Someone tried to create a JaxSide account with this email address, but an account already exists.',
        'If it was you, sign in instead. Forgot your password? Use "Forgot password?" in the app, or reset it here:',
      ],
      button: { label: 'Reset password', url: `${baseUrl}/reset-password` },
      footnotes: ["If it wasn't you, you can ignore this email."],
    }),
  };
}

export function passwordResetEmail(
  to: string,
  baseUrl: string,
  token: string,
  code: string,
): OutgoingMail {
  return {
    to,
    subject: `${spaced(code)} is your JaxSide password reset code`,
    text: [
      'We received a request to reset your password.',
      '',
      'Enter this code in the app, along with your new password:',
      '',
      `    ${spaced(code)}`,
      '',
      'Or reset it in a browser:',
      `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`,
      '',
      'The code expires in 15 minutes and the link in 30 minutes. Either one works once.',
      "If you didn't ask for this, ignore this email.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'Enter this code in the app to reset your password.',
      heading: 'Reset your password',
      intro: [
        'We received a request to reset your password.',
        'Enter this code in the app, along with your new password:',
      ],
      code,
      codeNote: 'The code expires in 15 minutes.',
      button: {
        label: 'Reset in a browser',
        url: `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`,
        note: 'The button works for 30 minutes. The code and the button each work once.',
      },
      footnotes: ["If you didn't ask for this, ignore this email."],
    }),
  };
}

/** P4.10: sent to the NEW address; the code confirms the change in the app. */
export function emailChangeCodeEmail(to: string, code: string): OutgoingMail {
  return {
    to,
    subject: `${spaced(code)} is your JaxSide email change code`,
    text: [
      'Someone asked to use this address for their JaxSide account.',
      '',
      'If it was you, enter this code in the app to finish the change:',
      '',
      `    ${spaced(code)}`,
      '',
      "The code expires in 15 minutes. If this wasn't you, ignore this email; nothing changes.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'Enter this code in the app to finish changing your email.',
      heading: 'Confirm your new email',
      intro: [
        'Someone asked to use this address for their JaxSide account.',
        'If it was you, enter this code in the app to finish the change:',
      ],
      code,
      codeNote: 'The code expires in 15 minutes.',
      footnotes: ["If this wasn't you, ignore this email; nothing changes."],
    }),
  };
}

/** P4.10: sent to the OLD address when a change starts and when it completes. */
export function emailChangeNoticeEmail(to: string, stage: 'requested' | 'completed'): OutgoingMail {
  return {
    to,
    subject:
      stage === 'requested'
        ? 'Your JaxSide email change was requested'
        : 'Your JaxSide email was changed',
    text: [
      stage === 'requested'
        ? 'A change of the email address on your JaxSide account was requested. It completes only once the new address is confirmed.'
        : 'The email address on your JaxSide account was changed. This address will no longer receive messages from JaxSide.',
      '',
      "If this wasn't you, reset your password from the app right away and contact support.",
    ].join('\n'),
    html: renderEmail({
      preheader:
        stage === 'requested'
          ? 'An email change was requested.'
          : 'Your email address was changed.',
      heading: stage === 'requested' ? 'Email change requested' : 'Your email was changed',
      intro: [
        stage === 'requested'
          ? 'A change of the email address on your JaxSide account was requested. It completes only once the new address is confirmed.'
          : 'The email address on your JaxSide account was changed. This address will no longer receive messages from JaxSide.',
      ],
      footnotes: [
        "If this wasn't you, reset your password from the app right away and contact support.",
      ],
    }),
  };
}

/** P4.10: sent to a new address that already belongs to another account (no disclosure in the app). */
export function emailChangeTakenEmail(to: string): OutgoingMail {
  return {
    to,
    subject: 'Someone tried to use your email on JaxSide',
    text: [
      'Someone tried to switch their JaxSide account to this address, but it already belongs to an account, so nothing changed.',
      "If this wasn't you, you can ignore this email.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'This address already belongs to an account, so nothing changed.',
      heading: 'Someone tried to use your email',
      intro: [
        'Someone tried to switch their JaxSide account to this address, but it already belongs to an account, so nothing changed.',
      ],
      footnotes: ["If this wasn't you, you can ignore this email."],
    }),
  };
}

/** P4.12: confirmation that an account was deleted. */
export function accountDeletedEmail(to: string, days: number): OutgoingMail {
  return {
    to,
    subject: 'Your JaxSide account was deleted',
    text: [
      'Your JaxSide account has been deleted. You can no longer sign in, and your profile is hidden.',
      '',
      `Your email address is kept encrypted for ${days} days in case of abuse reports, then permanently destroyed.`,
      "If you didn't do this, contact support right away.",
    ].join('\n'),
    html: renderEmail({
      preheader: 'Your JaxSide account has been deleted.',
      heading: 'Your account was deleted',
      intro: [
        'Your JaxSide account has been deleted. You can no longer sign in, and your profile is hidden.',
        `Your email address is kept encrypted for ${days} days in case of abuse reports, then permanently destroyed.`,
      ],
      footnotes: ["If you didn't do this, contact support right away."],
    }),
  };
}

/** D248: a business's trial (or free plan) ends in a few days; Free comes next. */
export function planEndingEmail(to: string, title: string, body: string): OutgoingMail {
  const lines = [
    body,
    'You can see your plan, and upgrade, on JaxSide for Business under Account → Plan.',
  ];
  return {
    to,
    subject: title,
    text: lines.join('\n\n'),
    html: renderEmail({ preheader: body, heading: title, intro: lines }),
  };
}

/**
 * D251: JaxSide's answer to a Contact ticket. "Resolved" (with an optional note) or "Need more
 * details" (the note says what's needed). A business ticket carries the website's "FOR
 * BUSINESS" label and a link back to its Contact page; replies to this email reach support.
 */
export function contactAnswerEmail(input: {
  to: string;
  kind: 'resolved' | 'needs_info';
  subject: string;
  note: string | null;
  /** The website's Contact page, for a business ticket (null for the app's own tickets). */
  businessContactUrl: string | null;
  business: boolean;
  /** Support's inbox: replies go there (without one, the email doesn't invite a reply). */
  replyTo: string | null;
}): OutgoingMail {
  const resolved = input.kind === 'resolved';
  const heading = resolved ? 'Your message is resolved' : 'We need a few more details';
  const intro = [
    resolved
      ? `We've looked into your message "${input.subject}" and marked it resolved.`
      : `Thanks for your message "${input.subject}". To help you, we need a little more from you:`,
    ...(input.note ? [input.note] : []),
    resolved
      ? 'If something still isn’t right, send us a new message and we’ll take another look.'
      : input.replyTo
        ? input.business
          ? 'Reply to this email, or send the details from the Contact page.'
          : 'Reply to this email with the details.'
        : input.business
          ? 'Send the details from the Contact page.'
          : 'Send the details in a new message from Contact us in the app.',
  ];
  const button = input.businessContactUrl
    ? { label: 'Go to Contact', url: input.businessContactUrl }
    : undefined;
  return {
    to: input.to,
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    subject: resolved ? `Resolved: ${input.subject}` : `More details needed: ${input.subject}`,
    text: [...intro, ...(button ? [button.url] : []), '— JaxSide support'].join('\n\n'),
    html: renderEmail({
      preheader: resolved ? 'Your message is resolved.' : 'We need a few more details from you.',
      heading,
      intro,
      button,
      footnotes: ['— JaxSide support'],
      label: input.business ? 'FOR BUSINESS' : undefined,
    }),
  };
}

/** D278: a plan or boosts from JaxSide (admin portal gifts). */
export function giftEmail(to: string, subject: string, lines: string[]): OutgoingMail {
  const all = [...lines, 'You can see it on JaxSide for Business (jaxside.com).'];
  return {
    to,
    subject,
    text: all.join('\n\n'),
    html: renderEmail({ preheader: lines[0] ?? subject, heading: subject, intro: all }),
  };
}
