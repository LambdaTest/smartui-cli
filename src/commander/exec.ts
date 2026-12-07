import { Command } from 'commander'
import which from 'which'
import { Context } from '../types.js'
import { color, Listr, ListrDefaultRendererLogLevels } from 'listr2'
import startServer from '../tasks/startServer.js'
import authExec from '../tasks/authExec.js'
import ctxInit from '../lib/ctx.js'
import commandOptionsInit from '../lib/execCommandOptions.js'
import constants from '../lib/constants.js'
import getGitInfo from '../tasks/getGitInfo.js'
import createBuildExec from '../tasks/createBuildExec.js'
import exec from '../tasks/exec.js'
import processSnapshots from '../tasks/processSnapshot.js'
import finalizeBuild from '../tasks/finalizeBuild.js'
import snapshotQueue from '../lib/snapshotQueue.js'
import startTunnel from '../tasks/startTunnel.js'

const command = new Command();

command
    .name('exec')
    .description('Run test commands around SmartUI')
    .argument('<command...>', 'Command supplied for running tests')
    .option('-P, --port <number>', 'Port number for the server')
    .option('--fetch-results [filename]', 'Fetch results and optionally specify an output file, e.g., <filename>.json')
    .option('--buildName <string>', 'Specify the build name')
    .option('--scheduled <string>', 'Specify the schedule ID')
    .option('--show-render-errors', 'Show render errors from SmartUI build')
    .action(async function(execCommand, _, command) {
        const options = command.optsWithGlobals();
        if (options.buildName === '') {
            console.log(`Error: The '--buildName' option cannot be an empty string.`);
            process.exit(1);
        }
        let opts = command.optsWithGlobals();
        opts.commandType = constants.COMMAND_TYPE_EXEC;
        let ctx: Context = ctxInit(opts);

        if (!which.sync(execCommand[0], { nothrow: true })) {
            ctx.log.error(`Error: Command not found "${execCommand[0]}"`);
            return
        }
        ctx.args.execCommand = execCommand
        ctx.snapshotQueue = new snapshotQueue(ctx)
        ctx.totalSnapshots = 0
        ctx.sourceCommand = 'exec'

        commandOptionsInit(ctx);

        let tasks = new Listr<Context>(
            [
                authExec(ctx),
                startServer(ctx),
                getGitInfo(ctx),
                ...(ctx.config.tunnel && ctx.config.tunnel?.type === 'auto' ? [startTunnel(ctx)] : []),
                createBuildExec(ctx),
                exec(ctx),
                processSnapshots(ctx),
                finalizeBuild(ctx)
            ],
            {
                rendererOptions: {
                    icon: {
                        [ListrDefaultRendererLogLevels.OUTPUT]: `→`
                    },
                    color: {
                        [ListrDefaultRendererLogLevels.OUTPUT]: color.gray
                    }
                }
            }
        )

        try {
            await tasks.run(ctx);
        } catch (error) {
            ctx.log.info('\nRefer docs: https://www.lambdatest.com/support/docs/smart-visual-regression-testing/');
            // Exit directly: a throw here becomes an unhandled rejection and Node prints its stack trace.
            process.exit(1);
        }
    })

export default command;
