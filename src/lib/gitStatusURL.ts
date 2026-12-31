const GITHUB_REPO = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i
// No credentials in the host part, so a URL with a password in it is never sent or printed
const STATUS_URL = /^https:\/\/[^\s/@]+\/\S*\/statuses\/[0-9a-f]{7,64}$/i
const GITLAB_REPO = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?gitlab\.com[:/]((?:[\w.][\w.-]*\/)+[\w.][\w.-]*?)(?:\.git)?\/?$/i

export function githubStatusURL(apiHost: string, repoURL: string, sha: string): string {
    const match = (repoURL || '').trim().match(GITHUB_REPO)
    if (!match || !sha) return ''
    return `${apiHost}/repos/${match[1]}/${match[2]}/statuses/${sha}`
}

export function gitlabStatusURL(apiHost: string, repoURL: string, sha: string): string {
    const match = (repoURL || '').trim().match(GITLAB_REPO)
    // "api" is a reserved GitLab namespace, so such a URL is an API URL, not a repository
    if (!match || !sha || /^api\//i.test(match[1])) return ''
    return `${apiHost}/projects/${encodeURIComponent(match[1])}/statuses/${sha}`
}

// On pull_request runs the checkout is a temporary merge commit, so the check must go on the pull request's head commit
export function pullRequestHeadSHA(eventName: string | undefined, eventPath: string | undefined, read: (path: string) => string): string {
    if (!/^pull_request(_target)?$/.test(eventName || '') || !eventPath) return ''
    try {
        const sha = JSON.parse(read(eventPath))?.pull_request?.head?.sha
        return typeof sha === 'string' && /^[0-9a-f]{40}$/i.test(sha) ? sha : ''
    } catch {
        return ''
    }
}

export interface StatusURLSources {
    apiHost: string
    gitlabApiHost: string
    sha: string
    flagURL?: string
    gitURL?: string
    githubRepository?: string
    pullRequestHead?: () => string
    githubServerURL?: string
    gitlabCI?: string
    gitlabApiURL?: string
    gitlabProjectId?: string
    ci?: string
    originURL: () => string
}

function repoStatusURL(s: StatusURLSources, repoURL: string): string {
    return githubStatusURL(s.apiHost, repoURL, s.sha) || gitlabStatusURL(s.gitlabApiHost, repoURL, s.sha)
}

export function resolveStatusURL(s: StatusURLSources): string {
    if (s.flagURL) return s.flagURL
    // Jenkins sets GIT_URL to the repository URL, not a status URL
    if (s.gitURL) return repoStatusURL(s, s.gitURL) || (STATUS_URL.test(s.gitURL.trim()) ? s.gitURL.trim() : '')
    if (!s.sha) return ''
    if (s.githubRepository) {
        // GitHub Enterprise Server also sets GITHUB_REPOSITORY, and its repositories are not on github.com
        if ((s.githubServerURL || 'https://github.com').replace(/\/+$/, '') !== 'https://github.com') return ''
        return `${s.apiHost}/repos/${s.githubRepository}/statuses/${s.pullRequestHead?.() || s.sha}`
    }
    // DES routes a URL to GitLab only when it contains "gitlab", so self-hosted GitLab is left out
    if (s.gitlabCI === 'true' && s.gitlabApiURL?.replace(/\/+$/, '') === s.gitlabApiHost && s.gitlabProjectId && s.sha) return `${s.gitlabApiHost}/projects/${s.gitlabProjectId}/statuses/${s.sha}`
    // Only in CI, so a local run never posts a status on an unpushed commit
    if (s.ci && s.ci !== 'false') return repoStatusURL(s, s.originURL())
    return ''
}
