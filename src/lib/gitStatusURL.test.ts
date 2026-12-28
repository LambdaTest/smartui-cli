import { test } from 'node:test';
import assert from 'node:assert/strict';
import { githubStatusURL, gitlabStatusURL, pullRequestHeadSHA, resolveStatusURL, type StatusURLSources } from './gitStatusURL.ts';

const API = 'https://api.github.com';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const STATUS = `${API}/repos/acme/shop/statuses/${SHA}`;
const GL_API = 'https://gitlab.com/api/v4';
const GL_STATUS = `${GL_API}/projects/acme%2Fshop/statuses/${SHA}`;

function sources(over: Partial<StatusURLSources> = {}): StatusURLSources {
    return { apiHost: API, gitlabApiHost: GL_API, sha: SHA, originURL: () => { throw new Error('origin must not be read'); }, ...over };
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

test('GIT_URL that is already a status URL is passed through', () => {
    for (const gitURL of [`${API}/repos/acme/shop/statuses/${SHA}`, 'https://gitlab.com/api/v4/projects/1/statuses/abc1234', 'https://github.acme.com/api/v3/repos/a/b/statuses/abc1234']) {
        assert.equal(resolveStatusURL(sources({ gitURL, ci: 'true' })), gitURL);
    }
});

test('any other GIT_URL sends nothing, so a password in it is never sent or printed', () => {
    for (const gitURL of ['https://bitbucket.org/acme/shop.git', 'https://user:secret@bitbucket.org/acme/shop.git', 'https://github.acme.com/acme/shop.git', 'https://user:secret@github.acme.com/api/v3/repos/a/b/statuses/abc1234', 'http://github.acme.com/api/v3/repos/a/b/statuses/abc1234', 'not a url']) {
        assert.equal(resolveStatusURL(sources({ gitURL, ci: 'true', githubRepository: 'acme/shop' })), '');
    }
});

test('GitHub Actions keeps its URL', () => {
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', ci: 'true' })), STATUS);
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', githubServerURL: 'https://github.com', ci: 'true' })), STATUS);
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', githubServerURL: 'https://github.com/', ci: 'true' })), STATUS);
});

test('without a commit nothing is built, as when the git info file has no commit_id', () => {
    for (const sha of ['', undefined as unknown as string]) {
        assert.equal(resolveStatusURL(sources({ sha, githubRepository: 'acme/shop', ci: 'true' })), '');
        assert.equal(resolveStatusURL(sources({ sha, gitlabCI: 'true', gitlabApiURL: GL_API, gitlabProjectId: '42', ci: 'true' })), '');
        assert.equal(resolveStatusURL(sources({ sha, ci: 'true', originURL: () => 'git@github.com:acme/shop.git' })), '');
        assert.equal(resolveStatusURL(sources({ sha, gitURL: 'https://github.com/acme/shop.git' })), '');
    }
    assert.equal(resolveStatusURL(sources({ sha: '', flagURL: 'https://example.com/s' })), 'https://example.com/s');
});

test('GitHub Enterprise Server sends nothing', () => {
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', githubServerURL: 'https://github.acme.com', ci: 'true' })), '');
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', githubServerURL: 'https://github.com.evil.io', ci: 'true' })), '');
});

test('GitHub Actions pull_request runs post on the pull request head commit', () => {
    const HEAD = 'fedcba9876543210fedcba9876543210fedcba98';
    const event = JSON.stringify({ pull_request: { head: { sha: HEAD } } });
    for (const name of ['pull_request', 'pull_request_target']) {
        assert.equal(pullRequestHeadSHA(name, '/e.json', () => event), HEAD);
    }
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', pullRequestHead: () => HEAD })), `${API}/repos/acme/shop/statuses/${HEAD}`);
    assert.equal(resolveStatusURL(sources({ githubRepository: 'acme/shop', pullRequestHead: () => '' })), STATUS);
});

test('push runs and unreadable or odd event files give no pull request head', () => {
    const event = JSON.stringify({ pull_request: { head: { sha: 'fedcba9876543210fedcba9876543210fedcba98' } } });
    assert.equal(pullRequestHeadSHA('push', '/e.json', () => event), '');
    assert.equal(pullRequestHeadSHA('pull_request', undefined, () => event), '');
    assert.equal(pullRequestHeadSHA('pull_request', '/e.json', () => { throw new Error('ENOENT'); }), '');
    assert.equal(pullRequestHeadSHA('pull_request', '/e.json', () => 'not json'), '');
    assert.equal(pullRequestHeadSHA('pull_request', '/e.json', () => JSON.stringify({ pull_request: { head: { sha: '../x' } } })), '');
    assert.equal(pullRequestHeadSHA('pull_request', '/e.json', () => '{}'), '');
});

test('other CI reads the origin remote', () => {
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => 'git@github.com:acme/shop.git\n' })), STATUS);
    assert.equal(resolveStatusURL(sources({ ci: '1', originURL: () => 'https://github.com/acme/shop.git' })), STATUS);
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => 'git@gitlab.com:acme/shop.git\n' })), GL_STATUS);
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => 'https://bitbucket.org/acme/shop.git' })), '');
    assert.equal(resolveStatusURL(sources({ ci: 'true', originURL: () => '' })), '');
});

test('outside CI nothing is built and the remote is not read', () => {
    assert.equal(resolveStatusURL(sources()), '');
    assert.equal(resolveStatusURL(sources({ ci: '' })), '');
    assert.equal(resolveStatusURL(sources({ ci: 'false' })), '');
});

test('builds the GitLab status URL from every gitlab.com remote form', () => {
    for (const remote of [
        'https://gitlab.com/acme/shop.git',
        'https://gitlab.com/acme/shop',
        'https://gitlab.com/acme/shop/',
        'https://gitlab-ci-token:secret@gitlab.com/acme/shop.git',
        'git@gitlab.com:acme/shop.git',
        'ssh://git@gitlab.com/acme/shop.git',
        '  https://GitLab.com/acme/shop.git\n',
    ]) {
        assert.equal(gitlabStatusURL(GL_API, remote, SHA), GL_STATUS, remote);
    }
});

test('encodes subgroups and keeps dots and dashes', () => {
    assert.equal(gitlabStatusURL(GL_API, 'git@gitlab.com:acme-inc/web/shop.app.git', SHA), `${GL_API}/projects/acme-inc%2Fweb%2Fshop.app/statuses/${SHA}`);
});

test('gives nothing for anything that is not a gitlab.com repository URL', () => {
    for (const remote of [
        '',
        'https://github.com/acme/shop.git',
        'https://gitlab.mycorp.com/acme/shop.git',
        'https://notgitlab.com/acme/shop.git',
        'https://gitlab.com/acme',
        'https://gitlab.com/acme/shop/-/tree/main',
        `${GL_API}/projects/1/statuses/${SHA}`,
        `${GL_API}/projects/acme%2Fshop/statuses/${SHA}`,
    ]) {
        assert.equal(gitlabStatusURL(GL_API, remote, SHA), '', remote);
    }
    assert.equal(gitlabStatusURL(GL_API, 'https://gitlab.com/acme/shop.git', ''), '');
});

test('GIT_URL that is a GitLab repository URL becomes the GitLab status URL', () => {
    assert.equal(resolveStatusURL(sources({ gitURL: 'https://gitlab.com/acme/shop.git' })), GL_STATUS);
});

test('GitLab CI on gitlab.com uses its project id', () => {
    const env = { gitlabCI: 'true', gitlabApiURL: GL_API, gitlabProjectId: '42', ci: 'true' };
    assert.equal(resolveStatusURL(sources(env)), `${GL_API}/projects/42/statuses/${SHA}`);
    assert.equal(resolveStatusURL(sources({ ...env, gitlabApiURL: `${GL_API}/` })), `${GL_API}/projects/42/statuses/${SHA}`);
    assert.equal(resolveStatusURL(sources({ ...env, gitURL: 'https://github.com/acme/shop.git' })), STATUS);
    assert.equal(resolveStatusURL(sources({ ...env, gitlabProjectId: '', originURL: () => 'git@gitlab.com:acme/shop.git' })), GL_STATUS);
});

test('self-hosted GitLab CI sends nothing', () => {
    const env = { gitlabCI: 'true', gitlabApiURL: 'https://git.acme.com/api/v4', gitlabProjectId: '42', ci: 'true', originURL: () => 'git@git.acme.com:acme/shop.git' };
    assert.equal(resolveStatusURL(sources(env)), '');
    assert.equal(resolveStatusURL(sources({ ...env, gitlabApiURL: 'https://gitlab.acme.com/api/v4', originURL: () => 'https://gitlab.acme.com/acme/shop.git' })), '');
});
