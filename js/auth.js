const dashboardPages = new Set([
  'analytics.html',
  'billing.html',
  'categories.html',
  'dashboard.html',
  'expenses.html',
  'invoice-details.html',
  'invoices.html',
  'profile.html',
  'reports.html',
  'settings.html',
  'upload-invoice.html',
  'vendors.html'
]);

export function validateSignup(input = {}) {
  const fullName = String(input.full_name ?? input.fullName ?? '').trim();
  const email = String(input.email ?? '').trim();
  const password = String(input.password ?? '');
  const confirmPassword = String(input.confirm_password ?? input.password_confirm ?? input.confirmPassword ?? '');

  if (!fullName) return { valid: false, field: 'full_name', message: 'Enter your full name.' };
  if (fullName.length > 120) return { valid: false, field: 'full_name', message: 'Your name must be 120 characters or fewer.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, field: 'email', message: 'Enter a valid email address.' };
  }
  if (password.length < 8) return { valid: false, field: 'password', message: 'Use a password with at least 8 characters.' };
  if (password !== confirmPassword) return { valid: false, field: 'confirm_password', message: 'The passwords do not match.' };

  return { valid: true, values: { fullName, email, password } };
}

export function validatePasswordReset(input = {}) {
  const password = String(input.password ?? '');
  const confirmPassword = String(input.confirm_password ?? input.password_confirm ?? input.confirmPassword ?? '');
  if (password.length < 8) return { valid: false, field: 'password', message: 'Use a password with at least 8 characters.' };
  if (password !== confirmPassword) return { valid: false, field: 'confirm_password', message: 'The passwords do not match.' };
  return { valid: true, values: { password } };
}

export function isDuplicateSignupResponse(data) {
  return Array.isArray(data?.user?.identities) && data.user.identities.length === 0;
}

export function authErrorMessage(error, mode = 'login') {
  const code = String(error?.code || error?.name || '').toLowerCase();
  const message = String(error?.message || error || '').trim();
  const normalized = message.toLowerCase();

  if (code.includes('email_not_confirmed') || normalized.includes('email not confirmed')) {
    return 'Confirm your email using the link we sent before logging in.';
  }
  if (code.includes('weak_password') || normalized.includes('weak password')) {
    return 'Choose a stronger password that meets the project requirements.';
  }
  if (code.includes('over_email_send_rate_limit') || (normalized.includes('rate limit') && normalized.includes('email'))) {
    return 'Too many email requests were made. Wait a few minutes, then try again.';
  }
  if (code.includes('email_address_not_authorized') || normalized.includes('email address not authorized')) {
    return 'Supabase could not send a confirmation email to this address. Configure a custom SMTP sender in Supabase, then try again.';
  }
  if (code.includes('signup_disabled') || normalized.includes('signups not allowed') || normalized.includes('signup is disabled')) {
    return 'New account registration is disabled for this project. Contact support for help.';
  }
  if (normalized.includes('redirect') && (normalized.includes('not allowed') || normalized.includes('allow list'))) {
    return 'The authentication redirect is not allowed for this site. Contact support for help.';
  }
  if (mode === 'login' && (code.includes('invalid_credentials') || normalized.includes('invalid login credentials') || normalized.includes('invalid email or password'))) {
    return 'Email or password is incorrect.';
  }
  if (mode === 'signup' && (normalized.includes('already registered') || normalized.includes('already exists') || normalized.includes('user already'))) {
    return 'If this email is already registered, log in or reset your password.';
  }
  if (error?.name === 'TypeError' || normalized.includes('failed to fetch') || normalized.includes('fetch failed') || normalized.includes('network') || normalized.includes('timed out')) {
    return 'Could not reach Finora authentication. Check your internet connection and try again.';
  }
  if (Number(error?.status) === 429 || code.includes('rate_limit')) {
    return 'Too many attempts were made. Wait a few minutes, then try again.';
  }
  if (mode === 'signup' && (normalized.includes('database error') || normalized.includes('saving new user') || normalized.includes('trigger'))) {
    return 'Account setup failed while creating your profile. Please try again later.';
  }
  if (message) return message.replace(/\s+/g, ' ').slice(0, 180);
  return mode === 'login' ? 'Login could not be completed. Try again.' : 'Authentication could not be completed. Try again.';
}

export function appBasePath(pathname = '/') {
  const path = String(pathname || '/');
  const dashboardIndex = path.indexOf('/dashboard/');
  if (dashboardIndex >= 0) return path.slice(0, dashboardIndex + 1);
  const lastSlash = path.lastIndexOf('/');
  return path.slice(0, lastSlash + 1) || '/';
}

export function appUrl(relativePath, locationLike = globalThis.location) {
  if (!locationLike?.origin) throw new Error('A browser location is required to build an app URL.');
  const baseUrl = locationLike.origin + appBasePath(locationLike.pathname);
  return new URL(String(relativePath || '').replace(/^\/+/, ''), baseUrl).toString();
}

export function dashboardUrl(nextPage, locationLike = globalThis.location) {
  const page = dashboardPages.has(String(nextPage || '')) ? String(nextPage) : 'dashboard.html';
  return appUrl('dashboard/' + page, locationLike);
}
