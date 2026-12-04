import test from 'node:test';
import assert from 'node:assert/strict';
import { facePolicy } from '../scripts/face-policy.mjs';

test('confident male faces are skipped', () => {
  assert.equal(facePolicy({ gender: 'male', genderScore: 0.95 }), 'skip');
  assert.equal(facePolicy({ gender: 'male', genderScore: 0.8 }), 'skip');
});

test('only confident female faces enter celebrity matching', () => {
  assert.equal(facePolicy({ gender: 'female', genderScore: 0.95 }), 'match');
  assert.equal(facePolicy({ gender: 'female', genderScore: 0.6 }), 'review');
  assert.equal(facePolicy({ gender: 'male', genderScore: 0.6 }), 'review');
  assert.equal(facePolicy({ gender: 'unknown' }), 'review');
});
