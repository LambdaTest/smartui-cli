import { Command } from 'commander';
import axios from 'axios';
import chalk from 'chalk';
import readline from 'readline';
import { readStoredCredentials, removeStoredCredentials, storedCredentialsPath, writeStoredCredentials } from '../lib/storedCredentials.js';

const PROD_API_HOST = 'https://api.lambdatest.com';

// Asks for the username and access key on one readline, so a pasted answer is not lost; the key is never echoed.
function askCredentials(username?: string): Promise<{ username: string; accessKey: string }> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let hide = false;
    const write = (rl as any)._writeToOutput.bind(rl);
    (rl as any)._writeToOutput = (text: string) => { if (!hide || text.includes('Access key: ')) write(text); };
    const ask = (question: string) => new Promise<string>((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
    return (async () => {
        const name = username || await ask('Username: ');
        hide = true;
        const accessKey = await ask('Access key: ');
        rl.close();
        process.stdout.write('\n');
        return { username: name, accessKey };
    })();
}

// The same read-only call the SmartUI MCP server uses to check credentials: 401 means SmartUI refused them.
async function verify(username: string, accessKey: string): Promise<'accepted' | 'rejected'> {
    try {
        await axios.post(`${PROD_API_HOST}/des-smartui/3.0/project`, { Keyword: 'smartui-cli-login-check' }, { auth: { username, password: accessKey }, timeout: 15000 });
        return 'accepted';
    } catch (error: any) {
        if (error?.response?.status === 401) return 'rejected';
        throw new Error(error?.response ? `SmartUI answered ${error.response.status}` : `SmartUI could not be reached: ${error?.code ?? error?.message}`);
    }
}

export const login = new Command();

login
    .name('login')
    .description('Store your TestMu AI username and access key for the SmartUI CLI and MCP server')
    .option('--username <string>', 'TestMu AI username; asked for when left out')
    .action(async function (this: Command) {
        if (!process.stdin.isTTY) {
            console.error(chalk.red('smartui login needs a terminal: the access key is typed in, never passed as an argument.'));
            process.exitCode = 1;
            return;
        }
        console.log(chalk.yellow('Find your access key in TestMu AI under Profile > Access key.'));
        const { username, accessKey } = await askCredentials(this.opts().username?.trim());
        if (!username || !accessKey) {
            console.error(chalk.red('Username and access key are both needed.'));
            process.exitCode = 1;
            return;
        }
        try {
            if (await verify(username, accessKey) === 'rejected') {
                console.error(chalk.red('SmartUI refused this username and access key. Nothing was stored.'));
                process.exitCode = 1;
                return;
            }
        } catch (error: any) {
            console.error(chalk.red(`${error.message}. Nothing was stored.`));
            process.exitCode = 1;
            return;
        }
        const file = writeStoredCredentials({ username, accessKey });
        console.log(chalk.green(`Logged in as ${username}. Stored in ${file}, readable by you only.`));
        console.log(chalk.green('LT_USERNAME and LT_ACCESS_KEY still take priority when set. Restart your agent so its SmartUI MCP server picks this up.'));
    });

export const logout = new Command();

logout
    .name('logout')
    .description('Remove the login stored by smartui login')
    .action(() => {
        console.log(removeStoredCredentials() ? chalk.green(`Removed ${storedCredentialsPath()}.`) : chalk.yellow('No stored login to remove.'));
    });

export const whoami = new Command();

whoami
    .name('whoami')
    .description('Show which TestMu AI username the SmartUI CLI will use, and where it comes from')
    .action(() => {
        if (process.env.LT_USERNAME && process.env.LT_ACCESS_KEY) {
            console.log(`${process.env.LT_USERNAME} (from LT_USERNAME and LT_ACCESS_KEY)`);
            return;
        }
        const stored = readStoredCredentials();
        if (stored) {
            console.log(`${stored.username} (from ${storedCredentialsPath()})`);
            return;
        }
        console.log(chalk.yellow('Not logged in. Run smartui login, or set LT_USERNAME and LT_ACCESS_KEY.'));
        process.exitCode = 1;
    });
