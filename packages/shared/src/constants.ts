/**
 * Shared constants and configuration DEFAULTS.
 *
 * These defaults seed `AppConfiguration` (P1.11). At runtime the server reads the
 * database values, which are authoritative. Clients may use these only for UX hints.
 */

export const METERS_PER_MILE = 1609.344;

export function milesToMeters(miles: number): number {
  return miles * METERS_PER_MILE;
}

/** App timezone. Used for calendar-year math such as the age screen (D22). */
export const APP_TIME_ZONE = 'America/New_York';

export const CONFIG_DEFAULTS = {
  // §7 radius table (miles)
  // D71: one radius for everything location-based, at most 0.3 mi (528 yd).
  'radius.general.defaultMiles': 0.3,
  'radius.general.minMiles': 0.1,
  'radius.general.maxMiles': 0.3,
  'radius.business.defaultMiles': 0.3,
  'radius.business.minMiles': 0.1,
  'radius.business.maxMiles': 0.3,

  // §4.2 age screen: birthYear <= currentYear - offset
  'age.birthYearOffset': 19,

  // §6.2 location reading validation
  'location.maxAgeSeconds': 60,
  'location.maxAccuracyMeters': 100,
  /** Readings stamped this far in the future (device clock ahead) are refused. */
  'location.maxClockSkewSeconds': 30,

  // P2.6 / D38 impossible travel. Compares a reading with the actor's previous one.
  'location.travel.lookbackMinutes': 120,
  /** Faster than this (over at least blockMinDistanceKm) is refused + temporary restriction. */
  'location.travel.blockSpeedKmh': 1000,
  'location.travel.blockMinDistanceKm': 5,
  /** Faster than this (over at least flagMinDistanceKm) is flagged for admins only. */
  'location.travel.flagSpeedKmh': 160,
  'location.travel.flagMinDistanceKm': 2,
  'location.travel.restrictMinutes': 15,

  // P2.5 / D14 retention (daily maintenance job)
  'retention.locationCheckDays': 30,
  'retention.expiredSessionDays': 7,
  'retention.usedEmailTokenDays': 7,
  /** D14: expired guest session data kept this long (for ban enforcement), then deleted. */
  'retention.guestDataDays': 180,
  /** D37: deleted-account email kept this long before crypto-shredding (unless on legal hold). */
  'retention.deletedAccountDays': 30,
  // D107 retention (P13.7). Nothing with an open report is deleted.
  /** Notifications: read ones this many days after being read… */
  'retention.notificationReadDays': 7,
  /** …unread ones this many days after they were sent (also how far back the bell shows). */
  'retention.notificationUnreadDays': 30,
  /** Posts and comments their author deleted: removed for good after this many days. */
  'retention.deletedContentDays': 30,
  /** Posts and comments a moderator removed: kept this long as evidence. */
  'retention.removedContentDays': 365,
  /** Unsent messages: the row is deleted after this many days. */
  'retention.unsentMessageDays': 1,
  /** Removed or rejected photos, voice clips and videos: row and file deleted after this. */
  'retention.removedMediaDays': 30,
  /** Location flags (impossible / suspicious travel, mocked location). */
  'retention.locationFlagDays': 90,
  /** D188: days someone used the app (giveaway tickets); a year plus a month of giveaways. */
  'retention.activeDayDays': 400,
  /** App installations not seen for this long (never banned ones). */
  'retention.installationUnseenDays': 365,
  /** Resolved Contact-us tickets. */
  'retention.resolvedContactDays': 730,

  // P2.13 / P2.14 directory
  'directory.pageSize': 20,
  /** D69: the Places list only shows places within this distance. */
  'directory.maxListMiles': 0.3,
  /** D69: places with longer names are hidden from the list (and new ones can't be longer). */
  'directory.maxNameLength': 30,
  /** Favorites rank as if this many times closer than they are (D39). */
  'directory.favoriteDistanceFactor': 0.25,
  'favorites.maxPerUser': 200,
  /** D76: friends per person, and requests waiting on others at once. */
  'friends.max': 30, // D111 (was 1000)
  'friends.maxPendingOut': 30, // D111 (was 100): never more waiting than friends allowed

  /** D76 / D89: the friends feed covers posts from this many days. */
  'friends.activityDays': 3,

  // Phase 3 discussions (D41)
  /** D112: posts per page; the app shows a "Load more posts" button for the next 30. */
  'feed.pageSize': 30,
  /** D112: posts per page on a profile ("Load more posts" for the next 10). */
  'profile.pageSize': 10,

  /** "Top" sort looks back this many days. */
  'feed.topWindowDays': 7,
  /**
   * Replies nest at most this deep (0 = top-level comment). D105: 1 = post → comment → reply;
   * a reply to a reply goes under the same comment and tags the person.
   */
  'comments.maxDepth': 1,
  /** D105: a post with this many comments (replies included) takes no more. */
  'comments.limitPerPost': 100,

  /** Comments returned per post (MVP: one page, oldest thread first). */
  'comments.maxPerPost': 300,

  // P5.5 / D57 spam checks
  /** Same text again from the same person within this many hours is refused. */
  'spam.duplicateWindowHours': 24,
  /** Shorter texts ("thanks!") may repeat. Counted after normalization. */
  'spam.duplicateMinLength': 20,
  /** D227: a post this ad-like (promo signals; strong ones count 2) waits for a moderator. */
  'spam.promoHoldScore': 3,
  /** D227: new accounts can't post phone numbers for this many days. */
  'spam.newAccountPhoneDays': 3,
  // D219: links of any kind are refused in posts, comments, edits and messages (no setting).

  // D73: a post reported by this many different people is hidden until a moderator decides.
  'moderation.autoHideReports': 3,
  // D74: this many different people reporting one account (profile or content) within the
  // window suspends it until a moderator decides. Reporters must have a confirmed email and
  // an account at least reporterMinAccountDays old.
  'moderation.autoSuspendReporters': 10,
  'moderation.autoSuspendWindowDays': 7,
  'moderation.reporterMinAccountDays': 3,
  /** Safety net: the automatic suspension ends by itself after this many days. */
  'moderation.autoSuspendDays': 30,

  // P5.6 / D9 strike ladder
  'strikes.decayDays': 180,
  'strikes.firstSuspensionHours': 24,
  'strikes.secondSuspensionHours': 168,
  /** The strike number that becomes a permanent ban. */
  'strikes.banAtStrike': 4,

  // P5.7 / D59 appeals
  /** Warnings and suspensions can be appealed within this many days. */
  'appeals.windowDays': 30,
  /** After a rejected ban appeal, the person can ask again after this many days. */
  'appeals.banRetryDays': 90,

  // §5.1 / D17 guests
  'guest.inactivityDays': 30,
  'guest.expiryWarningDays': 5,
  'guest.commentVisibleDays': 365,

  // §4.3 usernames
  'username.changeCooldownDays': 30,
  /** A released username stays reserved this long, so nobody can grab it to impersonate. */
  'username.releaseHoldDays': 30,

  // D10 sessions
  'session.mobileDays': 30,
  'session.adminHours': 8,
  'session.adminIdleMinutes': 30,
  'passwordReset.expiryMinutes': 30,
  'emailVerification.expiryHours': 24,
  // D31: 6-digit codes typed into the app.
  'emailCode.expiryMinutes': 15,
  'emailCode.maxAttempts': 5,

  // D8 / §18 rate limits (fixed windows). Enforced in P1.15 / P5.3.
  'rateLimit.register.perHourPerIp': 5,
  // Login limits count failed attempts only (D29).
  'rateLimit.login.per15MinPerAccount': 10,
  'rateLimit.login.per15MinPerIp': 15,
  // D175: a short block on rapid-fire failures (typing or guessing), on top of the 15-minute limits.
  'rateLimit.login.perMinutePerAccount': 5,
  'rateLimit.login.perMinutePerIp': 8,
  'rateLimit.passwordReset.perHourPerIp': 5,
  'rateLimit.passwordReset.perHourPerAccount': 3,
  'rateLimit.post.perMinute': 2,
  'rateLimit.post.perDay': 20,
  // §11.3 burst limits (10-second window) on top of per-minute and daily ones (P5.3).
  'rateLimit.post.burstPer10s': 1,
  'rateLimit.comment.burstPer10s': 3,
  'rateLimit.vote.burstPer10s': 15,
  'rateLimit.comment.perMinute': 6,
  'rateLimit.comment.perDay': 100,
  'rateLimit.vote.perMinute': 60,
  'rateLimit.vote.perDay': 1000,
  // D198: a separate daily cap for each kind of upload, so one kind can't use up the others.
  'rateLimit.upload.photosPerDay': 30,
  'rateLimit.upload.voicePerDay': 15,
  'rateLimit.upload.videosPerDay': 5,
  /** P6.2 photo limits. */
  'photos.maxUploadMB': 10,
  // D75 voice posts (60 s of AAC is about 1 MB).
  'voice.maxUploadMB': 3,
  'voice.maxSeconds': 60,
  // D102 video posts (as recorded, no processing).
  'video.maxUploadMB': 25,
  'video.maxSeconds': 30,
  'photos.maxPerPost': 4,
  // D28: reports are limited for everyone (guests can't report, D54).
  'rateLimit.report.perMinute': 3,
  'rateLimit.report.perDay': 20,
  'rateLimit.appeal.perDay': 3,
  /** D188: accepting or declining a giveaway prize. */
  'rateLimit.giveawayResponse.perMinute': 10,
  'rateLimit.verifyEmailResend.perHour': 3,
  /** Wrong email codes per IP, across all accounts (D31). */
  'rateLimit.codeAttempt.per15MinPerIp': 20,
  /**
   * Wrong email codes per account per day, from any IP (security review 2026-12-05). Each code
   * allows 5 guesses and 3 reset emails go out an hour, so without this a spread-out attacker
   * could keep guessing at 15 an hour indefinitely.
   */
  'rateLimit.codeAttempt.perDayPerAccount': 10,
  'rateLimit.submission.perDay': 5,
  /** P5.8 risk limits: brand-new accounts wait before suggesting places. */
  'submission.minAccountAgeHours': 24,
  /** At most this many of your suggestions waiting for review at once. */
  'submission.maxPending': 10,
  // D94 community place voting: votes needed each way, how long a change stays open, who
  // may vote, and how close two suggestions must be to count as the same place.
  'places.votesToDecide': 10,
  'places.changeDays': 60,
  'places.voterMinAccountDays': 3,
  'places.mergeMeters': 50,
  /** D101: a removed place's posts stay archived (hidden, restorable) this long, then go. */
  'places.removedPostDays': 90,
  'rateLimit.placeVote.perMinute': 20,
  /** D144: liking or disliking places. */
  'rateLimit.placeRating.perMinute': 20,
  /** D144: a place's % liked shows once this many people voted. */
  'places.ratingMinVotes': 10,
  /** D144: accounts this new can't vote on places yet (like polls). */
  'places.ratingMinAccountDays': 3,
  /** D123: polls: who may vote, and how fast. */
  'polls.voterMinAccountDays': 3,
  'rateLimit.pollVote.perMinute': 10,
  /** D125: citywide topic suggestions per person per day. */
  'rateLimit.topicSuggest.perDay': 3,
  /** D133: local topics are seen and posted in within this distance of where they were made. */
  'topics.localRadiusMiles': 0.5,
  /** D133: new topics per person per day, follows per minute, poll suggestions per day. */
  'rateLimit.topicCreate.perDay': 5,
  'rateLimit.topicFollow.perMinute': 30,
  'rateLimit.pollSuggest.perDay': 3,
  /** D134: a topic is hidden for review once this many different people report it. */
  'topics.autoHideReports': 15,
  /** D134: a topic its creator deleted stays visible to the admin this long, then goes. */
  'topics.deletedKeepDays': 7,
  /** D143: one new topic of each kind (City, Near me) per this many days, per person. */
  // D222: 1 = a topic someone starts waits for an admin to approve it; 0 = topics appear at once.
  // The admin switches this on the Topics page (staff are never held).
  'topics.requireApproval': 1,
  'topics.newEveryDays': 30,
  /** D147: accounts must be this many days old to start a topic (posting in one is fine). */
  'topics.createMinAccountDays': 5,
  'rateLimit.placeRemoval.perDay': 5,
  /** D276: "Suggest an edit" on a place, per person. */
  'rateLimit.placeEdit.perDay': 5,
  /** D291: asks to remove or claim a listed event, per person. */
  'rateLimit.eventRequest.perDay': 3,
  /** Places within this distance with a similar name are shown as possible duplicates. */
  'submission.duplicateRadiusMeters': 300,
  'rateLimit.guestSession.perDayPerInstallation': 3,
  'rateLimit.guestSession.perHourPerIp': 10,
  'rateLimit.installation.perHourPerIp': 10,
  'rateLimit.locationStatus.perMinute': 30,
  'rateLimit.placeSearch.perMinute': 30,
  'rateLimit.favorite.perMinute': 30,
  'rateLimit.preferences.perMinute': 10,
  'rateLimit.edit.perMinute': 10,
  'rateLimit.profile.perMinute': 10,
  'rateLimit.block.perMinute': 20,
  /** D90: Contact us messages per person per hour. */
  'rateLimit.contact.perHour': 5,
  /** D103: owner claims started per person per day, and code tries per minute. */
  'rateLimit.ownerClaim.perDay': 3,
  'rateLimit.ownerCode.perMinute': 10,
  /** D157: owner team changes (add, rename, remove). */
  'rateLimit.ownerTeam.perMinute': 20,
  // D98 private messages
  'rateLimit.message.perMinute': 30,
  // D176: 300 a day is plenty for one person; 5 per 10 s stops pasted floods; the same text may
  // go out 3 times a day (anything longer than spam.duplicateMinLength), then it's refused.
  'rateLimit.message.perDay': 300,
  'rateLimit.message.burstPer10s': 5,
  'rateLimit.messageSame.perDay': 3,
  'rateLimit.messageNewChat.perDay': 10,
  // D218 live area chat: 1 line per 3 s, 10 a minute, 100 an hour; the newest lines are kept
  // (at least 40, up to 150 while they are under 30 minutes old) and expire after 23 hours.
  'rateLimit.chat.burstPer3s': 1,
  'rateLimit.chat.perMinute': 10,
  'rateLimit.chat.perHour': 100,
  'rateLimit.chatRead.perMinute': 60,
  'chat.keepMinimum': 40,
  'chat.keepMaximum': 150,
  'chat.keepBusyMinutes': 30,
  'chat.expireHours': 23,
  // D230 events and the event calendar
  /** The Nearby filter: events within this distance of you. */
  'events.nearbyMiles': 2,
  /** Event chat opens this long before a session starts… */
  'events.chatOpensBeforeMinutes': 60,
  /** …and closes this long after it ends. */
  'events.chatClosesAfterMinutes': 120,
  /** An event page stays open this long after its last session ended. */
  'events.pastVisibleDays': 30,
  /** The follower count shows from this many followers. */
  'events.followerCountMin': 10,
  'rateLimit.eventList.perMinute': 60,
  'rateLimit.eventFollow.perMinute': 30,
  /** Reading chats and the unread count (a chat checks every 3 s while open). */
  'rateLimit.messageRead.perMinute': 120,
  /** Accounts younger than this can only reply, not start chats. */
  'messages.newChatMinAccountDays': 3,
  // D76 friends and notifications
  'rateLimit.friendRequest.perHour': 30,
  'rateLimit.friendRequest.perDay': 60,
  'rateLimit.friends.perMinute': 60,
  /** The bell is checked about every 30 s while the app is open. */
  'rateLimit.notifications.perMinute': 120,
  /** Wrong current-password attempts (password/email change, deletion) per account. */
  'rateLimit.passwordCheck.per15Min': 5,
  /** Wrong admin authenticator codes per account (P5.11). */
  'rateLimit.adminTotp.per15Min': 5,
  /** Admin portal changes per admin (P5.14). Generous; stops runaway scripts. */
  'rateLimit.adminAction.perMinute': 60,
  'rateLimit.feed.perMinute': 60,

  // D206: ads in the feeds (B3.4)
  /** The first ad comes after this many posts. */
  'ads.firstSlot': 4,
  /** Then one ad about every this many posts (±1), for signed-in people… */
  'ads.every': 8,
  /** …and for guests (D167: guests see ads a little more often). */
  'ads.everyGuest': 6,
  /** The phone doesn't show the same ad again for this many hours. */
  'ads.cooldownHours': 3,
  /** Weight for a place the reader favorited or whose ads they marked Interested. */
  'ads.interestBoost': 2,
  /** At most this share (percent) of the ads picked for someone are boosted ones. */
  'ads.boostedSharePercent': 50,
  /** D248: a boosted ad (the business's Boost) weighs this many times more, and reaches everyone. */
  'ads.boostWeight': 3,
  /** D248: "near" for Free plans: ads and events show within this distance (about a mile). */
  'reach.nearMeters': 1609,
  /** D248: featured (boosted) events shown at the top of the Events tab. */
  'events.featuredMax': 3,
  /** "Not interested" hides that business's ads from the person for this many days. */
  'ads.notInterestedDays': 30,
  /** "Interested" boosts that business for this many days. */
  'ads.interestedDays': 30,
  'rateLimit.ads.perMinute': 60,
  /** Batches of ad views the phone sends (one batch holds up to 50). */
  'rateLimit.adViews.perMinute': 30,
  'rateLimit.adInterest.perMinute': 30,
  /** D216: link taps. */
  'rateLimit.adTaps.perMinute': 30,
  /**
   * D268: App Store / Google Play review mode. 1 = accounts marked as review accounts in the
   * admin portal are placed at REVIEW_POINT wherever the phone is, and the "outside Duval"
   * message offers a review sign-in; 0 = off (they're treated like anyone else).
   */
  'review.enabled': 1,
  /**
   * D275: server health alerts (emailed to HEALTH_ALERT_EMAIL, else SUPPORT_INBOX). Each fires
   * once, reminds at most daily, and says "all clear" when it ends.
   */
  'health.diskUsedPercent': 80,
  /** Memory the server has left (MB), on two snapshots in a row. */
  'health.memAvailableMb': 400,
  /** A container using this much of its own memory cap (the website's is 768 MB). */
  'health.containerMemPercent': 90,
  /** The last good backup / nightly maintenance run is older than this. */
  'health.backupMaxHours': 26,
  'health.maintenanceMaxHours': 26,
  /** No snapshot for this long: the collector on the server stopped. */
  'health.sampleMaxMinutes': 30,
  /** "Jumped too quickly": the database grew this % in a day (and by at least 50 MB). */
  'health.dbJumpPercent': 50,
  /** Pictures and videos in S3 grew by this many GB in a day. */
  'health.s3JumpGb': 1,
  /** Snapshots are kept this many days. */
  'health.keepDays': 30,
  /** D275: the dashboard's cost estimate (US dollars). Lightsail's 4 GB plan; S3; SES. */
  'costs.serverMonthlyUsd': 24,
  'costs.s3PerGbMonthUsd': 0.023,
  'costs.sesPer1000Usd': 0.1,
} as const;

/**
 * D268: where review accounts "are" while review mode is on: Five Points, Riverside (the owner's
 * pick, 2026-11-19). Inside Duval; the server swaps it in for the phone's reading.
 */
export const REVIEW_POINT = { latitude: 30.311, longitude: -81.6823 } as const;

export type ConfigKey = keyof typeof CONFIG_DEFAULTS;

/** Version of the Terms of Service users accept at registration (Q11: text pending legal review). */
export const TOS_VERSION = '2026-10-draft';

export const ROLES = ['USER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** D71: the radius choices people can pick (miles); shown in yards. */
export const RADIUS_OPTIONS_MILES = [0.1, 0.2, 0.3] as const;
export type RadiusMiles = (typeof RADIUS_OPTIONS_MILES)[number];

/**
 * "175 yd", "530 yd": distances up to a mile are shown in yards (D71), rounded to the nearest
 * 5 so the choices read as round numbers (user 2026-10-22). 0.1 / 0.2 / 0.3 mi are 176 / 352 /
 * 528 yd exactly, so the label is never more than 2 yd off.
 */
export function yardsLabel(miles: number): string {
  return `${Math.round((miles * 1760) / 5) * 5} yd`;
}
