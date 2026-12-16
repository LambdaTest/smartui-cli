const GITHUB_REPO = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i

export function githubStatusURL(apiHost: string, repoURL: string, sha: string): string {
    const match = (repoURL || '').trim().match(GITHUB_REPO)
    if (!match || !sha) return ''
    return `${apiHost}/repos/${match[1]}/${match[2]}/statuses/${sha}`
}

export interface StatusURLSources {
    apiHost: string
    sha: string
    flagURL?: string
    gitURL?: string
    githubRepository?: string
    ci?: string
    originURL: () => string
}

export function resolveStatusURL(s: StatusURLSources): string {
    if (s.flagURL) return s.flagURL
    // Jenkins sets GIT_URL to the repository URL, not a status URL
    if (s.gitURL) return githubStatusURL(s.apiHost, s.gitURL, s.sha) || s.gitURL
    if (s.githubRepository) return `${s.apiHost}/repos/${s.githubRepository}/statuses/${s.sha}`
    // Only in CI, so a local run never posts a status on an unpushed commit
    if (s.ci && s.ci !== 'false') return githubStatusURL(s.apiHost, s.originURL(), s.sha)
    return ''
}
