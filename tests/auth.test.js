import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appBasePath,
  appUrl,
  authErrorMessage,
  dashboardUrl,
  isDuplicateSignupResponse,
  validatePasswordReset,
  validateSignup
} from '../js/auth.js';

test('signup trims name and email but preserves password', () => {
  const result = validateSignup({
    full_name: '  Ada Lovelace  ',
    email: ' ada@example.com ',
    password: '  long pass  ',
    confirm_password: '  long pass  '
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.values, { fullName: 'Ada Lovelace', email: 'ada@example.com', password: '  long pass  ' });
});

test('signup rejects empty fields and malformed email', () => {
  assert.equal(validateSignup({}).field, 'full_name');
  assert.equal(validateSignup({ full_name: 'Ada', email: 'bad', password: 'longpass', confirm_password: 'longpass' }).field, 'email');
});

test('signup rejects short and mismatched passwords', () => {
  assert.equal(validateSignup({ full_name: 'Ada', email: 'ada@example.com', password: 'short', confirm_password: 'short' }).field, 'password');
  assert.equal(validateSignup({ full_name: 'Ada', email: 'ada@example.com', password: 'longpass', confirm_password: 'different' }).field, 'confirm_password');
});

test('signup rejects names that are blank after trimming or too long', () => {
  assert.equal(validateSignup({ full_name: '   ', email: 'ada@example.com', password: 'longpass', confirm_password: 'longpass' }).field, 'full_name');
  assert.equal(validateSignup({ full_name: 'a'.repeat(121), email: 'ada@example.com', password: 'longpass', confirm_password: 'longpass' }).field, 'full_name');
});

test('password reset checks length and confirmation', () => {
  assert.equal(validatePasswordReset({ password: 'short', confirm_password: 'short' }).field, 'password');
  assert.equal(validatePasswordReset({ password: 'longpass', confirm_password: 'different' }).field, 'confirm_password');
  assert.equal(validatePasswordReset({ password: 'longpass', confirm_password: 'longpass' }).valid, true);
});

test('Pages redirects preserve the repository path from public and dashboard pages', () => {
  const publicLocation = { origin: 'https://elephantgokul.github.io', pathname: '/finora-ai/signup.html' };
  const dashboardLocation = { origin: 'https://elephantgokul.github.io', pathname: '/finora-ai/dashboard/profile.html' };
  assert.equal(appBasePath(publicLocation.pathname), '/finora-ai/');
  assert.equal(appUrl('reset-password.html', publicLocation), 'https://elephantgokul.github.io/finora-ai/reset-password.html');
  assert.equal(dashboardUrl('dashboard.html', publicLocation), 'https://elephantgokul.github.io/finora-ai/dashboard/dashboard.html');
  assert.equal(appUrl('reset-password.html', dashboardLocation), 'https://elephantgokul.github.io/finora-ai/reset-password.html');
});

test('login next path is restricted to known dashboard files', () => {
  const locationLike = { origin: 'https://example.com', pathname: '/finora-ai/login.html' };
  assert.equal(dashboardUrl('expenses.html', locationLike), 'https://example.com/finora-ai/dashboard/expenses.html');
  assert.equal(dashboardUrl('../login.html', locationLike), 'https://example.com/finora-ai/dashboard/dashboard.html');
});

test('signup duplicate response is detected without exposing account existence', () => {
  assert.equal(isDuplicateSignupResponse({ user: { identities: [] } }), true);
  assert.equal(isDuplicateSignupResponse({ user: { identities: [{ provider: 'email' }] } }), false);
  assert.match(authErrorMessage({ message: 'User already registered' }, 'signup'), /log in or reset your password/i);
});

test('authentication failures map to useful safe messages', () => {
  assert.equal(authErrorMessage({ code: 'invalid_credentials' }, 'login'), 'Email or password is incorrect.');
  assert.equal(authErrorMessage({ code: 'email_not_confirmed' }, 'login'), 'Confirm your email using the link we sent before logging in.');
  assert.match(authErrorMessage({ name: 'TypeError', message: 'Failed to fetch' }, 'signup'), /internet connection/i);
  assert.match(authErrorMessage({ code: 'over_email_send_rate_limit' }, 'signup'), /few minutes/i);
  assert.match(authErrorMessage({ code: 'email_address_not_authorized' }, 'signup'), /custom SMTP/i);
  assert.match(authErrorMessage({ message: 'Database error saving new user' }, 'signup'), /creating your profile/i);
});
