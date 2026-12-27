import test from 'node:test';
import assert from 'node:assert/strict';
import { SB_DEPARTMENTS, planDepartmentImport } from '../../src/lib/sbDepartments.ts';
import { decide, filterCandidates, validateInput, allowedOrigin } from '../../api/_college.ts';

test('seed has 55 unique departments', () => {
  assert.equal(SB_DEPARTMENTS.length, 55);
  assert.equal(new Set(SB_DEPARTMENTS.map((d) => d.toLowerCase())).size, 55);
});
test('import adds only missing departments, preserves existing, avoids duplicate Gender Studies', () => {
  const existing = [{ name: 'Computer Science', slug: 'computer-science' }, { name: 'gender  studies', slug: 'gender-studies' }, { name: 'Custom Dept', slug: 'custom' }];
  const { missing, present } = planDepartmentImport(existing);
  assert.equal(present.length, 2);
  assert.equal(missing.length, 53);
  assert.ok(!missing.some((m) => m.name === 'Gender Studies' || m.name === 'Computer Science'));
  assert.ok(missing.find((m) => m.name === 'Social and Cultural Studies')?.description?.includes('Criminology'));
  for (const n of ['Sociology', 'Criminology']) assert.ok(missing.find((m) => m.name === n)?.description?.includes('Social and Cultural Studies'));
  assert.equal(SB_DEPARTMENTS.filter((d) => d === 'Gender Studies').length, 1);
});
test('import is idempotent (second run adds nothing)', () => {
  const first = planDepartmentImport([]);
  const again = planDepartmentImport(first.missing);
  assert.equal(again.missing.length, 0);
});
test('slug collision with a differently named existing row gets a distinct slug', () => {
  const { missing } = planDepartmentImport([{ name: 'Other', slug: 'law' }]);
  assert.equal(missing.find((m) => m.name === 'Law')?.slug, 'law-dept');
});

const place = (id, name, addr, types = ['university']) => ({ id, displayName: { text: name }, formattedAddress: addr, types });
test('google results: filters type, country, name and city', () => {
  const places = [
    place('p1', 'Government College University', 'Lahore, Pakistan'),
    place('p2', 'Government College University', 'Dhaka, Bangladesh'),
    place('p3', 'Government College University Cafe', 'Lahore, Pakistan', ['cafe']),
    place('p4', 'Random Bakery', 'Lahore, Pakistan', ['university']),
  ];
  const c = filterCandidates(places, 'Government College University', 'Lahore');
  assert.deepEqual(c.map((x) => x.placeId), ['p1']);
  assert.equal(decide(c).kind, 'verified');
  assert.equal(decide([]).kind, 'not_found');
});
test('multiple campuses need confirmation; chosen id verifies', () => {
  const c = filterCandidates([place('a', 'Punjab College Gulberg', 'Lahore, Pakistan', ['school']), place('b', 'Punjab College Johar Town', 'Lahore, Pakistan', ['school'])], 'Punjab College', 'Lahore');
  assert.equal(decide(c).kind, 'ambiguous');
  assert.deepEqual(decide(c, 'b'), { kind: 'verified', placeId: 'b' });
});
test('input validation and origin check', () => {
  assert.equal(validateInput('x', 'Lahore'), null);
  assert.equal(validateInput('<script>alert(1)</script>', 'Lahore'), null);
  assert.deepEqual(validateInput('  Govt  College Lahore ', 'Lahore'), { name: 'Govt College Lahore', city: 'Lahore' });
  assert.equal(allowedOrigin('https://evil.example', 'https://sb.example'), false);
  assert.equal(allowedOrigin('https://sb.example', 'https://sb.example, https://x.y'), true);
});
