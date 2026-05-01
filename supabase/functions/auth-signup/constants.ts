/**
 * Known disposable email domains — blocked at signup.
 * Requirements: 9.4
 */
export const DISPOSABLE_DOMAINS: string[] = [
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.biz",
  "guerrillamail.de",
  "guerrillamailblock.com",
  "throwaway.email",
  "throwam.com",
  "yopmail.com",
  "yopmail.fr",
  "sharklasers.com",
  "grr.la",
  "spam4.me",
  "trashmail.com",
  "trashmail.me",
  "trashmail.net",
  "trashmail.at",
  "trashmail.io",
  "dispostable.com",
  "fakeinbox.com",
  "mailnull.com",
  "spamgourmet.com",
  "maildrop.cc",
  "getairmail.com",
  "filzmail.com",
  "tempr.email",
  "discard.email",
  "spamherelots.com",
];

/**
 * Consumer email domains — allowed but trigger a warning for hirers.
 * Requirements: 9.4
 */
export const CONSUMER_DOMAINS: string[] = [
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "live.com",
  "msn.com",
];
