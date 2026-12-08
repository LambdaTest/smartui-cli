import { Context } from '../types.js';

// Reports snapshot failures and warnings raised inside the CLI to SmartUI (TE-27113), so the build page
// can show which screenshots are missing or degraded and why. Reporting is best effort: it never throws
// and never changes the user's output or exit code.

// smartui_errors.type: every failure is cli-error and every warning is cli-warning; the status code says which step raised it.
export const ERROR_TYPE = 'cli-error';
export const WARNING_TYPE = 'cli-warning';

// Status codes back the "How to fix?" links on the dashboard: SUI-E for failures, SUI-W for warnings.
export const FAILURE_STATUS_CODE = {
    INVALID_SNAPSHOT: 'SUI-E1001',
    INVALID_THRESHOLD: 'SUI-E1002',
    SNAPSHOT_QUEUE_FAILED: 'SUI-E1003',
    EXEC_FAILED: 'SUI-E1004',
    INVALID_IMAGE: 'SUI-E1005',
    UNSUPPORTED_FILE: 'SUI-E1006',
    CAPTURE_FAILED: 'SUI-E1007',
    // A skipped duplicate is a screenshot missing from the build, so it is an error. SUI-W3001 is retired.
    DUPLICATE_NAME: 'SUI-E1008',
    DISCOVERY_FAILED: 'SUI-E2001',
    DOM_UPLOAD_FAILED: 'SUI-E2002',
    NOT_SAVED: 'SUI-E2003',
    CONFIG_ERROR: 'SUI-E2004',
    DUPLICATE_SELECTOR: 'SUI-W3002',
    SELECTOR_NOT_FOUND: 'SUI-W3003',
    IGNORE_COLORS_SELECTOR_NOT_FOUND: 'SUI-W3004',
    SCROLLABLE_ELEMENT: 'SUI-W3005',
    COORDINATES_INACCURATE: 'SUI-W3006',
    INVALID_COORDINATES: 'SUI-W3007',
    CUSTOM_CSS: 'SUI-W3008',
    SNAPSHOT_WARNING: 'SUI-W3009',
} as const;

export type FailureReason = keyof typeof FAILURE_STATUS_CODE;

export const FAILURE_REASON = Object.keys(FAILURE_STATUS_CODE).reduce((reasons, reason) => {
    reasons[reason] = reason;
    return reasons;
}, {} as Record<string, string>) as { [K in FailureReason]: K };

// Only unexpected errors keep a stack trace; for everything else the message is the whole story.
const STACK_TRACE_REASONS: ReadonlySet<FailureReason> = new Set<FailureReason>([
    'SNAPSHOT_QUEUE_FAILED',
    'DISCOVERY_FAILED',
    'NOT_SAVED',
]);

export interface SnapshotFailure {
    reason: FailureReason;
    error: unknown;
    title?: string;
    // Description shown under the title; defaults to the error message.
    detail?: string;
    snapshotName?: string;
    sessionId?: string;
    browser?: string;
    viewport?: string;
}

interface FailureReport {
    projectToken: string;
    payload: Record<string, any>;
    attempts: number;
}

const MAX_NAME_LENGTH = 255;
const MAX_TRACE_LENGTH = 4000;
const MAX_ATTEMPTS = 2;
const FLUSH_TIMEOUT_MS = 10000;

const inFlight = new Set<Promise<void>>();
const deferred: SnapshotFailure[] = [];
const failed: FailureReport[] = [];

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}

// Strips absolute directories (POSIX or Windows) so the user's machine layout never leaves the CLI.
export function stripLocalPaths(text: string): string {
    // Segments may contain spaces (e.g. C:\Users\John Doe\), so only line breaks and quoting characters end a segment.
    // URLs are matched first and kept as they are, so a web address is not mistaken for a directory.
    return text.replace(/(https?:\/\/[^\s"')]+)|(?:[A-Za-z]:)?(?:[\\/][^\\/:()'"\r\n]+)+[\\/]/g, (match, url) => url ? url : '<path>/');
}

const REDACTED = '<redacted>';
const SECRET_NAME = '[\\w-]*(?:token|access[-_]?key|api[-_]?key|secret|password|authorization)[\\w-]*';

// Removes what must not reach the terminal or the dashboard: local paths, credentials (the known values and anything
// written as key=value or --flag value), signed URL query strings, LambdaTest internal hosts and private network addresses.
export function sanitizeErrorText(text: string, secrets: string[] = []): string {
    let clean = text;
    for (const secret of secrets) {
        if (typeof secret === 'string' && secret.length >= 6) clean = clean.split(secret).join(REDACTED);
    }
    clean = clean
        // A serialized request/response object (headers, config) is never useful to the user.
        .replace(/\{[^\n]*"(?:config|headers)"[^\n]*\}/g, '<request details removed>')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, `Bearer ${REDACTED}`)
        // A real Basic credential is base64 of user:key and runs well past 16 characters, so prose like "Basic Multilingual Plane" survives.
        .replace(/\bBasic\s+[A-Za-z0-9+/=]{16,}/g, `Basic ${REDACTED}`)
        .replace(new RegExp(`("?${SECRET_NAME}"?\\s*[:=]\\s*"?)[^\\s"',&}]+`, 'gi'), `$1${REDACTED}`)
        // Only a real flag ("--token x"), not a word that ends in one ("access-token header").
        .replace(new RegExp(`(?<![\\w-])(--?${SECRET_NAME})(\\s+)(?!-)[^\\s'"]+`, 'gi'), `$1$2${REDACTED}`)
        .replace(/(https?:\/\/[^\s?#"']+)\?[^\s"')]+/g, `$1?${REDACTED}`)
        .replace(/(?:https?:\/\/)?(?:[\w-]+\.)*lambdatestinternal\.com(?::\d+)?(?:\/[^\s"')]*)?/gi, '<SmartUI service>')
        .replace(/https?:\/\/(?:[\w-]+\.)*(?:[\w-]*api[\w-]*|stage[\w-]*)\.lambdatest\.com(?::\d+)?(?:\/[^\s"')]*)?/gi, '<SmartUI service>')
        .replace(/\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}(?::\d+)?\b/g, '<internal address>');
    return stripLocalPaths(clean);
}

// Credential values the CLI holds, so they are removed even when an error quotes them without a key name.
export function knownSecrets(ctx?: Context, sessionId?: string): string[] {
    const env: any = ctx?.env || {};
    const client: any = ctx?.client || {};
    const caps: any = sessionId ? ctx?.sessionCapabilitiesMap?.get(sessionId) : undefined;
    return [env.PROJECT_TOKEN, env.LT_ACCESS_KEY, env.BASIC_AUTH_PASSWORD, env.FIGMA_TOKEN, client.projectToken, client.accessKey, caps?.projectToken]
        .filter((value): value is string => typeof value === 'string' && value !== '');
}

export function isWarning(reason: FailureReason): boolean {
    return FAILURE_STATUS_CODE[reason].startsWith('SUI-W');
}

// Maps a warning title (from warningTitle, so the snapshot name cannot match a pattern) to its reason; the strings come from
// processSnapshot.ts and dedupeSnapshotSelectors. The duplicate check runs first because its text can name any selector group.
export function classifySnapshotWarning(warning: string): FailureReason {
    if (/listed more than once/i.test(warning)) return 'DUPLICATE_SELECTOR';
    if (/no element found for ignoreColors selector/i.test(warning)) return 'IGNORE_COLORS_SELECTOR_NOT_FOUND';
    if (/scrollableElement/i.test(warning)) return 'SCROLLABLE_ELEMENT';
    if (/no element found for selector/i.test(warning)) return 'SELECTOR_NOT_FOUND';
    if (/coordinates may not be accurate/i.test(warning)) return 'COORDINATES_INACCURATE';
    if (/coordinate/i.test(warning)) return 'INVALID_COORDINATES';
    if (/customCSS|CSS validation/i.test(warning)) return 'CUSTOM_CSS';
    return 'SNAPSHOT_WARNING';
}

// Warning text starts with "for snapshot <name> viewport <vp>, "; dropping it lets the same warning group across snapshots.
export function warningTitle(warning: string): { title: string; viewport?: string } {
    const match = warning.match(/^for snapshot [\s\S]+? viewport ([^,]+?), ([\s\S]+)$/)
        || warning.match(/^for snapshot [\s\S]+?, ([\s\S]+)$/)
        || warning.match(/^Snapshot [\s\S]+?: ([\s\S]+)$/);
    if (!match) return { title: warning };
    if (match.length === 3) return { title: match[2] ?? warning, viewport: match[1] };
    return { title: match[1] ?? warning };
}

// Caps-based sessions report against their own build, matching the queue's useCapsBuildId rule.
function resolveTarget(ctx: Context, sessionId?: string): { buildId: string; projectToken: string } {
    const caps: any = sessionId ? ctx.sessionCapabilitiesMap?.get(sessionId) : undefined;
    if (caps?.buildId && caps?.projectToken) {
        return { buildId: caps.buildId, projectToken: caps.projectToken };
    }
    return { buildId: ctx.build?.id || '', projectToken: '' };
}

function buildTrace(failure: SnapshotFailure, message: string, secrets: string[]): string {
    const stack = failure.error instanceof Error && STACK_TRACE_REASONS.has(failure.reason) ? failure.error.stack : undefined;
    // Playwright's call log carries terminal colour codes, which read as junk on the dashboard.
    return sanitizeErrorText(stack || failure.detail || message, secrets).replace(/\u001b\[[0-9;]*m/g, '').slice(0, MAX_TRACE_LENGTH);
}

// The title is the first non-empty line; multi-line errors (e.g. Playwright's install banner) keep their full text in trace.
export function firstLine(text: string): string {
    const line = text.split(/\r?\n/).find(part => part.trim() !== '');
    return line ? line.trim() : text;
}

function buildReport(failure: SnapshotFailure, target: { buildId: string; projectToken: string }, secrets: string[]): FailureReport {
    const message = errorMessage(failure.error) || 'Unknown error';
    const payload: Record<string, any> = {
        buildId: target.buildId,
        snapshotError: sanitizeErrorText(failure.title || firstLine(message), secrets),
        trace: buildTrace(failure, message, secrets),
        type: isWarning(failure.reason) ? WARNING_TYPE : ERROR_TYPE,
        reason: failure.reason,
        statusCode: FAILURE_STATUS_CODE[failure.reason],
    };
    const name = typeof failure.snapshotName === 'string' ? failure.snapshotName.trim() : '';
    if (name) payload.snapshotName = name.slice(0, MAX_NAME_LENGTH);
    if (failure.browser) payload.browser = failure.browser;
    if (failure.viewport) payload.viewport = failure.viewport;
    return { projectToken: target.projectToken, payload, attempts: 0 };
}

function send(ctx: Context, report: FailureReport): void {
    const request: Promise<void> = ctx.client
        .reportSnapshotFailure(ctx, report.projectToken, report.payload)
        .then(() => {
            ctx.log.debug(`Reported ${report.payload.statusCode} for snapshot '${report.payload.snapshotName || '-'}'`);
        })
        .catch((error: any) => {
            report.attempts += 1;
            failed.push(report);
            ctx.log.debug(`Failed to report snapshot failure (attempt ${report.attempts}): ${error?.message}`);
        })
        .finally(() => {
            inFlight.delete(request);
        });
    inFlight.add(request);
}

function enqueue(ctx: Context, failure: SnapshotFailure, allowDefer: boolean): void {
    const target = resolveTarget(ctx, failure.sessionId);
    if (!target.buildId) {
        if (allowDefer) {
            deferred.push(failure);
            ctx.log.debug(`No build yet; deferring ${failure.reason} report for snapshot '${failure.snapshotName || '-'}'`);
        } else {
            ctx.log.debug(`No build available; dropping ${failure.reason} report for snapshot '${failure.snapshotName || '-'}'`);
        }
        return;
    }
    send(ctx, buildReport(failure, target, knownSecrets(ctx, failure.sessionId)));
}

// One red line per error, in the same "[task:error]" form the yellow warnings use, carrying the text the Issues tab shows.
export function failureLogLine(failure: SnapshotFailure, secrets: string[] = []): string {
    const message = errorMessage(failure.error) || 'Unknown error';
    const title = sanitizeErrorText(failure.title || firstLine(message), secrets).replace(/[.;:\s]+$/, '');
    const variant = [failure.browser, failure.viewport].filter(Boolean).join(', ');
    const name = typeof failure.snapshotName === 'string' ? failure.snapshotName.trim() : '';
    const subject = name ? `Snapshot ${name}${variant ? ` (${variant})` : ''}: ` : '';
    const detail = failure.detail ? ` ${sanitizeErrorText(firstLine(failure.detail), secrets)}` : '';
    return `${subject}${title}.${detail}`;
}

export function reportSnapshotFailure(ctx: Context, failure: SnapshotFailure): void {
    try {
        if (!isWarning(failure.reason)) {
            ctx?.log?.error(failureLogLine(failure, knownSecrets(ctx, failure.sessionId)));
        }
        if (!ctx?.client) return;
        enqueue(ctx, failure, true);
    } catch (error: any) {
        ctx?.log?.debug(`Unable to report snapshot failure: ${error?.message}`);
    }
}

// Reports each warning attached to a processed snapshot as a cli-warning row.
export function reportSnapshotWarnings(ctx: Context, warnings: unknown, snapshotName?: string, sessionId?: string): void {
    if (!Array.isArray(warnings)) return;
    for (const warning of warnings) {
        if (typeof warning !== 'string' || warning.trim() === '') continue;
        const { title, viewport } = warningTitle(warning.trim());
        const reason = classifySnapshotWarning(title);
        const sentence = capitalize(title);
        // "<what> : <what happened and why>" - the title keeps the selector or values so each one is its own issue,
        // and the rest becomes the description instead of repeating the title.
        const split = SPLIT_REASONS.has(reason) ? sentence.lastIndexOf(': ') : -1;
        reportSnapshotFailure(ctx, {
            reason,
            error: warning.trim(),
            title: split > 0 ? sentence.slice(0, split) : sentence,
            detail: split > 0 ? capitalize(sentence.slice(split + 2)) : undefined,
            snapshotName,
            sessionId,
            viewport,
        });
    }
}

async function waitForInFlight(timeoutMs: number): Promise<void> {
    if (inFlight.size === 0 || timeoutMs <= 0) return;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>(resolve => {
        timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([Promise.allSettled([...inFlight]), timeout]);
    if (timer) clearTimeout(timer);
}

// Call before finalizing a build: sends deferred reports, waits for pending ones and retries failures once.
export async function flushSnapshotFailures(ctx: Context): Promise<void> {
    try {
        const start = Date.now();
        for (const failure of deferred.splice(0)) {
            enqueue(ctx, failure, false);
        }
        await waitForInFlight(FLUSH_TIMEOUT_MS);

        let exhausted = 0;
        for (const report of failed.splice(0)) {
            if (report.attempts < MAX_ATTEMPTS) {
                send(ctx, report);
            } else {
                exhausted += 1;
            }
        }
        await waitForInFlight(FLUSH_TIMEOUT_MS - (Date.now() - start));

        const unsent = exhausted + failed.length + inFlight.size;
        if (unsent > 0) {
            ctx.log.debug(`${unsent} snapshot failure report(s) could not be sent`);
        }
    } catch (error: any) {
        ctx?.log?.debug(`Unable to flush snapshot failure reports: ${error?.message}`);
    }
}

// A duplicate name is skipped so it does not overwrite the screenshot that already has that name.
export function reportDuplicateName(ctx: Context, name: string, sessionId?: string): void {
    // reportSnapshotFailure prints the red terminal line, so nothing is logged here.
    const message = `Skipping duplicate SmartUI snapshot '${name}'. Give each snapshot a unique name.`;
    reportSnapshotFailure(ctx, {
        reason: 'DUPLICATE_NAME',
        error: message,
        title: 'Duplicate snapshot name; this snapshot was skipped',
        snapshotName: name,
        sessionId,
    });
}

// Warnings with "<title>: <description>" text; the split happens at the last ": " so selectors keep any colons they contain.
const SPLIT_REASONS: ReadonlySet<FailureReason> = new Set<FailureReason>(['INVALID_COORDINATES', 'SELECTOR_NOT_FOUND', 'DUPLICATE_SELECTOR']);

// Option names such as scrollableElement or customCSS keep their spelling.
function capitalize(text: string): string {
    if (/^[a-z]+[A-Z]/.test(text)) return text;
    return text.charAt(0).toUpperCase() + text.slice(1);
}
