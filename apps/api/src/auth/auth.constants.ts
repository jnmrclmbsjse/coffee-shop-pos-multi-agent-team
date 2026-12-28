export const AUTH_COOKIE_NAME = 'ucm_admin_session';
export const INVALID_CREDENTIALS_MESSAGE = 'Invalid username or password.';
export const INVALID_STAFF_CREDENTIALS_MESSAGE = 'Invalid staff credentials.';
export const INVALID_CASHIER_PIN_MESSAGE = 'Unable to authorize cashier.';
export const CREDENTIALS_CHANGED_MESSAGE =
  'The password or PIN was changed. Sign in again.';
export const THROTTLED_MESSAGE =
  'Too many failed attempts. Try again in {seconds} seconds.';
export const USERNAME_REQUIRED_MESSAGE = 'Username is required';
export const PASSWORD_REQUIRED_MESSAGE = 'Password is required';
export const DEVICE_ID_REQUIRED_MESSAGE = 'Device identifier is required';

export const KNOWN_DEVICE_COOKIE_NAME = 'ucm_known_device';
/** Browsers keep a cookie for 400 days at most. */
export const KNOWN_DEVICE_DAYS = 400;
export const AUTH_COOKIE_MAX_AGE_MS = 8 * 60 * 60 * 1000;
