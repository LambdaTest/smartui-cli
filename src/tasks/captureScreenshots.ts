import { ListrTask, ListrRendererFactory } from 'listr2';
import { Context } from '../types.js'
import { captureScreenshots, captureScreenshotsConcurrent } from '../lib/screenshot.js'
import chalk from 'chalk';
import { updateLogContext } from '../lib/logger.js'
import { startPolling } from '../lib/utils.js';
import { reportDuplicateName } from '../lib/snapshotFailures.js';

// Keeps the first URL for each name; later ones would overwrite it in the build, so they are skipped and reported.
function skipDuplicateNames(ctx: Context): number {
    if (ctx.config.allowDuplicateSnapshotNames) return 0;
    const seen = new Set<string>();
    const kept = ctx.webStaticConfig.filter((entry) => {
        if (!seen.has(entry.name)) {
            seen.add(entry.name);
            return true;
        }
        reportDuplicateName(ctx, entry.name);
        return false;
    });
    const skipped = ctx.webStaticConfig.length - kept.length;
    ctx.webStaticConfig = kept;
    return skipped;
}

export default (ctx: Context): ListrTask<Context, ListrRendererFactory, ListrRendererFactory>  =>  {
    return {
        title: 'Capturing screenshots',
        task: async (ctx, task): Promise<void> => {
            try {
                ctx.task = task;
                if (ctx.options.fetchResults) {
                    startPolling(ctx, '', false, '');
                }
                updateLogContext({task: 'capture'});
                const duplicates = skipDuplicateNames(ctx);

                let partial = 0;
                if (ctx.options.parallel) {
                    let { totalCapturedScreenshots, totalPartialScreenshots, output } = await captureScreenshotsConcurrent(ctx);
                    partial = totalPartialScreenshots;
                    if (totalCapturedScreenshots != ctx.webStaticConfig.length) {
                        throw new Error(output)
                    }
                } else {
                    let { capturedScreenshots, partialScreenshots, output } = await captureScreenshots(ctx);
                    partial = partialScreenshots;
                    if (capturedScreenshots != ctx.webStaticConfig.length) {
                        throw new Error(output)
                    }
                }
                const problems = [
                    partial ? `${partial} URL(s) failed in some browsers` : '',
                    duplicates ? `${duplicates} URL(s) skipped for a duplicate snapshot name` : '',
                ].filter(Boolean);
                task.title = problems.length
                    ? `Screenshots captured; ${problems.join('; ')}`
                    : 'Screenshots captured successfully'
            } catch (error: any) {
                ctx.log.debug(error);
                task.output = chalk.gray(`${error.message}`);
                throw new Error('Capturing screenshots failed');
            }
        },
        rendererOptions: { persistentOutput: true },
        exitOnError: false
    }
}