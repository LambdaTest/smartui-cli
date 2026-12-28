import { execSync } from 'child_process'
import { Git, Context } from '../types.js'
import constants from './constants.js'
import { pullRequestHeadSHA, resolveStatusURL } from './gitStatusURL.js'
import fs from 'fs'

function executeCommand(command: string): string {
	let dst = process.cwd()

	try {
		return execSync(command, {
			cwd: dst,
			stdio: ['ignore'],
			encoding: 'utf-8'
		});
	} catch (error: any) {
		throw new Error(error.message)
	}
}

function originURL(): string {
	try {
		return executeCommand('git remote get-url origin')
	} catch (error) {
		return ''
	}
}

function statusURL(ctx: Context, flagURL: string | undefined, sha: string, origin: () => string): string {
	return resolveStatusURL({
		apiHost: constants.GITHUB_API_HOST,
		gitlabApiHost: constants.GITLAB_API_HOST,
		sha,
		flagURL,
		gitURL: ctx.env.GIT_URL,
		githubRepository: process.env.GITHUB_REPOSITORY,
		githubServerURL: process.env.GITHUB_SERVER_URL,
		pullRequestHead: () => pullRequestHeadSHA(process.env.GITHUB_EVENT_NAME, process.env.GITHUB_EVENT_PATH, (p) => fs.readFileSync(p, 'utf-8')),
		gitlabCI: process.env.GITLAB_CI,
		gitlabApiURL: process.env.CI_API_V4_URL,
		gitlabProjectId: process.env.CI_PROJECT_ID,
		ci: process.env.CI,
		originURL: origin,
	})
}

export function isGitRepo(ctx: Context): boolean {
	try {
		executeCommand('git status')
		return true
	} catch (error) {
		setNonGitInfo(ctx)
		return false
	}
}

export default (ctx: Context): Git => {
	if (ctx.env.SMART_GIT) {
		ctx.env.BASELINE_BRANCH = ''
		if (ctx.options.baselineBranch !== '') {
			ctx.env.SMART_GIT = false
		}
	}
	let githubURL;
	if (ctx.options.githubURL && ctx.options.githubURL.startsWith('https://')) {
		githubURL = ctx.options.githubURL;
	}
	if (ctx.options.gitURL && ctx.options.gitURL.startsWith('https://')) {
		githubURL = ctx.options.gitURL;
	}
	if (ctx.env.SMARTUI_GIT_INFO_FILEPATH) {
		let gitInfo = JSON.parse(fs.readFileSync(ctx.env.SMARTUI_GIT_INFO_FILEPATH, 'utf-8'));

		if (ctx.options.markBaseline) {
			ctx.env.BASELINE_BRANCH = ctx.env.CURRENT_BRANCH || gitInfo.branch || ''
			ctx.env.SMART_GIT = false
		}

		return {
			branch: ctx.env.CURRENT_BRANCH || gitInfo.branch || '',
			commitId: (gitInfo.commit_id || '').slice(0, 6),
			commitMessage: gitInfo.commit_body || '',
			commitAuthor: gitInfo.commit_author || '',
			githubURL: statusURL(ctx, githubURL, gitInfo.commit_id, () => ''),
			baselineBranch: ctx.options.baselineBranch || ctx.env.BASELINE_BRANCH || ''
		}
	} else {
		const splitCharacter = '<##>';
		const prettyFormat = ["%h", "%H", "%s", "%f", "%b", "%at", "%ct", "%an", "%ae", "%cn", "%ce", "%N", ""];
		const command = 'git log -1 --pretty=format:"' + prettyFormat.join(splitCharacter) + '"' +
			' && git rev-parse --abbrev-ref HEAD' +
			' && git tag --contains HEAD'

		let res = executeCommand(command).split(splitCharacter);

		// e.g. master\n or master\nv1.1\n or master\nv1.1\nv1.2\n
		var branchAndTags = res[res.length-1].split('\n').filter(n => n);
		var branch = ctx.env.CURRENT_BRANCH || branchAndTags[0];
		var tags = branchAndTags.slice(1);

		if (ctx.options.markBaseline) {
			ctx.env.BASELINE_BRANCH = branch || ''
			ctx.env.SMART_GIT = false
		}

		return {
			branch: branch || '',
			commitId: res[0] || '',
			commitMessage: res[2] || '',
			commitAuthor: res[7] || '',
			githubURL: statusURL(ctx, githubURL, res[1], originURL),
			baselineBranch: ctx.options.baselineBranch || ctx.env.BASELINE_BRANCH || ''
		};
	}
}


function setNonGitInfo(ctx: Context) {
	let branch = ctx.env.CURRENT_BRANCH || 'unknown-branch'
	if (ctx.options.markBaseline) {
		ctx.env.BASELINE_BRANCH = branch
		ctx.env.SMART_GIT = false
	}
	let githubURL;
	if (ctx.options.githubURL && ctx.options.githubURL.startsWith('https://')) {
		githubURL = ctx.options.githubURL;
	}
	if (ctx.options.gitURL && ctx.options.gitURL.startsWith('https://')) {
		githubURL = ctx.options.gitURL;
	}

	ctx.git = {
		branch: branch,
		commitId: '-',
		commitAuthor: '-',
		commitMessage: '-',
		githubURL: githubURL? githubURL : '',
		baselineBranch: ctx.options.baselineBranch || ctx.env.BASELINE_BRANCH || ''
	}
}	