import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readStoredCredentials, removeStoredCredentials, resolveCredentials, storedCredentialsPath, writeStoredCredentials } from './storedCredentials.ts';

// A fresh home folder per test, so the real ~/.testmuai is never touched.
function tempHome(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'smartui-login-'));
}

test('reads back what it writes, in the format the MCP server reads', () => {
    const home = tempHome();
    const file = writeStoredCredentials({ username: 'me', accessKey: 'key' }, home);
    assert.equal(file, path.join(home, '.testmuai', 'smartui', 'credentials.json'));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { username: 'me', access_key: 'key' });
    assert.deepEqual(readStoredCredentials(home), { username: 'me', accessKey: 'key' });
});

test('makes the folder and file readable by the owner only, even when both existed', { skip: process.platform === 'win32' }, () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, '.testmuai', 'smartui'), { recursive: true, mode: 0o755 });
    fs.writeFileSync(storedCredentialsPath(home), '{}', { mode: 0o644 });
    const file = writeStoredCredentials({ username: 'me', accessKey: 'key' }, home);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readStoredCredentials(home), { username: 'me', accessKey: 'key' });
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['credentials.json']);
});

test('treats a missing, broken or incomplete file as no login', () => {
    const home = tempHome();
    assert.equal(readStoredCredentials(home), undefined);
    fs.mkdirSync(path.dirname(storedCredentialsPath(home)), { recursive: true });
    for (const content of ['not json', '{"username":"me"}', '{"username":" ","access_key":"key"}', '{"username":1,"access_key":"key"}']) {
        fs.writeFileSync(storedCredentialsPath(home), content);
        assert.equal(readStoredCredentials(home), undefined, content);
    }
});

test('trims stored values', () => {
    const home = tempHome();
    fs.mkdirSync(path.dirname(storedCredentialsPath(home)), { recursive: true });
    fs.writeFileSync(storedCredentialsPath(home), '{"username":" me ","access_key":" key\\n"}');
    assert.deepEqual(readStoredCredentials(home), { username: 'me', accessKey: 'key' });
});

test('remove says whether there was a login to remove', () => {
    const home = tempHome();
    writeStoredCredentials({ username: 'me', accessKey: 'key' }, home);
    assert.equal(removeStoredCredentials(home), true);
    assert.equal(readStoredCredentials(home), undefined);
    assert.equal(removeStoredCredentials(home), false);
});

test('uses both LT_* when set, otherwise the stored login, and never for a project token or another API', () => {
    const home = tempHome();
    writeStoredCredentials({ username: 'stored', accessKey: 'stored-key' }, home);
    assert.deepEqual(resolveCredentials({ LT_USERNAME: 'env', LT_ACCESS_KEY: 'env-key' }, home), { username: 'env', accessKey: 'env-key', source: 'environment' });
    assert.deepEqual(resolveCredentials({ LT_USERNAME: 'env' }, home), { username: 'stored', accessKey: 'stored-key', source: 'stored_login' });
    assert.equal(resolveCredentials({ PROJECT_TOKEN: 'token' }, home).source, 'none');
    assert.equal(resolveCredentials({ SMARTUI_CLIENT_API_URL: 'https://stage-api.lambdatestinternal.com/visualui/1.0' }, home).source, 'none');
});
