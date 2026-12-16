import { test } from 'node:test';
import assert from 'node:assert/strict';
import { githubStatusURL, resolveStatusURL, type StatusURLSources } from './gitStatusURL.ts';

const API = 'https://api.github.com';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const STATUS = `${API}/repos/acme/shop/statuses/${SHA}`;

function sources(over: Partial<StatusURLSources> = {}): StatusURLSources {
    return { apiHost: API, sha: SHA, originURL: () => { throw new Error('origin must not be read'); }, ...over };
}

test('builds the status URL from every GitHub remote form', () => {
    for (const remote of [
        'https://github.com/acme/shop.git',
        'https://github.com/acme/shop',
        'https://github.com/acme/shop/',
        'http://github.com/acme/shop.git',
        'https://x-access-token:secret@github.com/acme/shop.git',
        'git@github.com:acme/shop.git',
        'ssh://git@github.com/acme/shop.git',
        'git+ssh://git@github.com/acme/shop.git',
        '  https://GitHub.com/acme/shop.git\n',
    ]) {
        assert.equal(githubStatusURL(API, remote, SHA), STATUS, remote);
    }
});

test('keeps dots and dashes in the repository name', () => {
    assert.equal(githubStatusURL(API, 'git@github.com:acme-inc/shop.web.git', SHA), `${API}/repos/acme-inc/shop.web/statuses/${SHA}`);
});

test('gives nothing for anything that is not a github.com repository URL', () => {
    for (const remote of [
        '',
        'https://bitbucket.org/acme/shop.git',
        'https://gitlab.com/acme/shop.git',
        'https://github.mycorp.com/acme/shop.git',
        'https://notgithub.com/acme/shop.git',
        `${API}/repos/acme/shop/statuses/${SHA}`,
        'https://github.com/acme',
        'https://github.com/acme/shop/tree/main',
    ]) {
        assert.equal(githubStatusURL(API, remote, SHA), '', remote);
    }
    assert.equal(githubStatusURL(API, 'https://github.com/acme/shop.git', ''), '');
});

test('the flag wins over everything', () => {
    assert.equal(resolveStatusURL(sources({ flagURL: 'https://example.com/s', gitURL: 'https://github.com/a/b.git', githubRepository: 'a/b', ci: 'true' })), 'https://example.com/s');
});

test('GIT_URL that is a repository URL becomes the status URL (Jenkins)', () => {
    assert.equal(resolveStatusURL(sources({ gitURL: 'https://github.com/acme/shop.git' })), STATUS);
    assert.equal(resolveStatusURL(sources({ gitURL: 'git@github.com:acme/shop.git', githubRepository: 'other/repo' })), STATUS);
});

test('GIT_URL that is not a GitHub repository URL is passed through as before', () => {
    for (const gitURL of [`${API}/repos/acme/shop/statuses/${SHA}`, 'https://gitlab.com/api/v4/projects/1/statuses/abc', 'https://bitbucket.org/acme/shop.git']) {
        assert.equal(resolveStatusURL(sources({ gitURL, ci: 'true' })), gitURL);
    }
});

test('GitHub Actions keeps its URL', () => {
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', ci: 'true' })), STATUS);
});

test('other CI reads the origin remote', () => {
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => 'git@github.com:acme/shop.git\n' })), STATUS);
    assert.equal(resolveStatusURL(sources({ ci: '1', originURL: () => 'https://github.com/acme/shop.git' })), STATUS);
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => 'https://bitbucket.org/acme/shop.git' })), '');
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => '' })), '');
});

test('outside CI nothing is built and the remote is not read', () => {
    assert.equal(resolveStatusURL(sources()), '');
    assert.equal(resolveStatusURL(sources({ ci: '' })), '');
    assert.equal(resolveStatusURL(sources({ ci: 'false' })), '');
});
