import { Command } from 'commander'
import exec from './exec.js'
import { configWeb, configStatic, configFigma, configWebFigma, configAppFigma} from './config.js'
import capture from './capture.js'
import upload from './upload.js'
import { version } from '../../package.json'
import { uploadFigma, uploadWebFigmaCommand,uploadAppFigmaCommand  } from './uploadFigma.js'
import startServer from './server.js';
import stopServer from './stopServer.js'
import ping from './ping.js'
import merge from './merge.js'
import pingTest from './pingTest.js'
import uploadPdf from "./uploadPdf.js";
import { login, logout, whoami } from "./login.js";

const program = new Command();

program
    .name('smartui')
    .description('CLI to help you run your SmartUI tests on LambdaTest platform')
    .version(`v${version}`)
    .option('-c --config <filepath>', 'Config file path')
    .option('--markBaseline', 'Mark this build baseline')
    .option('--baselineBranch <string>', 'Mark this build baseline')
    .option('--baselineBuild <string>', 'Mark this build baseline')
    .option('--githubURL <string>', 'GitHub URL including commitId')
    .option('--gitURL <string>', 'Git URL including commitId')
    .option('--userName <string>', 'Specify the LT username')
    .option('--accessKey <string>', 'Specify the LT accesskey')
    .option('--createUniqueLogFile', 'Create a unique log file for each CLI execution to avoid file lock issues in parallel runs')
    .option('--disableLogFile', 'Disable writing logs to a file')
    .addCommand(exec)
    .addCommand(capture)
    .addCommand(configWeb)
    .addCommand(configStatic)
    .addCommand(upload)
    .addCommand(startServer)
    .addCommand(stopServer)
    .addCommand(merge)
    .addCommand(ping)
    .addCommand(configFigma)
    .addCommand(uploadFigma)
    .addCommand(configWebFigma)
    .addCommand(configAppFigma)
    .addCommand(uploadWebFigmaCommand)
    .addCommand(uploadAppFigmaCommand)
    .addCommand(pingTest)
    .addCommand(uploadPdf)
    .addCommand(login)
    .addCommand(logout)
    .addCommand(whoami)



export default program;
