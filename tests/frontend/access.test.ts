// Unit tests for the route-guard / login-redirect decisions used by AuthContext, RequireStaff and LoginPage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideStaffAccess, describeLoadError, isAuthLoading, postLoginTarget, safeNext, type AuthSnapshot } from '../../src/lib/access.ts';

const base: AuthSnapshot = { initialized: true, userId: null, loadedFor: null, error: null, roles: [] };

test('1. unauthenticated user opening /admin is sent to /login?next=%2Fadmin', () => {
  assert.deepEqual(decideStaffAccess(base, '/admin'), { kind: 'login', to: '/login?next=%2Fadmin' });
  assert.deepEqual(decideStaffAccess(base, '/admin/lounge'), { kind: 'login', to: '/login?next=%2Fadmin%2Flounge' });
});

test('before the stored session is restored (page refresh) the guard waits instead of redirecting', () => {
  assert.deepEqual(decideStaffAccess({ ...base, initialized: false }, '/admin'), { kind: 'loading' });
});

test('race fix: signed in but roles not loaded yet → loading, never "forbidden"', () => {
  // the exact state that previously redirected a Super Admin away from /admin right after login
  const justSignedIn = { ...base, userId: 'u1', loadedFor: null, roles: [] };
  assert.equal(isAuthLoading(justSignedIn), true);
  assert.deepEqual(decideStaffAccess(justSignedIn, '/admin'), { kind: 'loading' });
  // roles from a previous user must not be reused for a new user
  assert.deepEqual(decideStaffAccess({ ...base, userId: 'u2', loadedFor: 'u1', roles: ['super_admin'] }, '/admin'), { kind: 'loading' });
});

test('3. student (roles loaded) sees an explanation, not a silent redirect', () => {
  assert.deepEqual(decideStaffAccess({ ...base, userId: 's', loadedFor: 's', roles: ['student'] }, '/admin'), { kind: 'forbidden' });
});

test('4. Super Admin and other staff are allowed', () => {
  for (const r of ['super_admin', 'administrator', 'content_manager', 'moderator']) {
    assert.deepEqual(decideStaffAccess({ ...base, userId: 'a', loadedFor: 'a', roles: ['student', r] }, '/admin'), { kind: 'allow' });
  }
});

test('role-load failures are shown as errors (not treated as student)', () => {
  const d = decideStaffAccess({ ...base, userId: 'a', loadedFor: null, error: 'boom', roles: [] }, '/admin');
  assert.deepEqual(d, { kind: 'error', message: 'boom' });
  assert.match(describeLoadError({ code: 'PGRST205', message: "Could not find the table 'public.user_roles' in the schema cache" })!, /schema is not installed/);
  assert.match(describeLoadError({ message: 'TypeError: Failed to fetch' })!, /Could not reach Supabase/);
  assert.equal(describeLoadError(null), null);
});

test('2. post-login redirect honours ?next= and rejects open redirects', () => {
  assert.equal(postLoginTarget('/admin', ['super_admin']), '/admin');
  assert.equal(postLoginTarget('/admin', ['student']), '/admin'); // guard then explains the restriction
  assert.equal(postLoginTarget(null, ['super_admin']), '/admin');
  assert.equal(postLoginTarget(null, ['student']), '/account');
  assert.equal(postLoginTarget('/discussion?room=general', ['student']), '/discussion?room=general');
  for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '']) assert.equal(safeNext(bad), null);
});
