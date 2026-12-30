import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateNames } from './figmaNames.ts';

test('names equal after trimming are reported once', () => {
    assert.deepEqual(findDuplicateNames(['home', ' home ', 'home', 'cart']), ['home']);
});

test('different names and blank names are allowed', () => {
    assert.deepEqual(findDuplicateNames(['home', 'Home', 'home.png', '', ' ']), []);
});
