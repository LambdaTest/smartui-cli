import { Command } from 'commander';
import axios, { AxiosProxyConfig } from 'axios';
import chalk from 'chalk';
import https from 'https';
import readline from 'readline';
import { removeStoredCredentials, resolveCredentials, storedCredentialsPath, writeStoredCredentials } from '../lib/storedCredentials.js';

const PROD_API_HOST = 'https://api.lambdatest.com';

const KEY_PROMPT = 'Access key: ';

// Asks for the username and access key; resolves undefined on Ctrl+C or end of input. The key is never echoed.
function askCredentials(username?: string): Promise<{ username: string; accessKey: string } | undefined> {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const answers: string[] = username ? [username] : [];
    let hide = answers.length > 0;
    const write = (rl as any)._writeToOutput.bind(rl);
    // While the key is typed only the bare prompt is shown: a redraw writes the prompt together with the whole key.
    (rl as any)._writeToOutput = (text: string) => { if (!hide || text === KEY_PROMPT) write(text); };
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result?: { username: string; accessKey: string }) => {
            if (settled) return;
            settled = true;
            rl.close();
            process.stdout.write('\n');
            resolve(result);
        };
        // One handler for both answers runs synchronously per line, so a pasted "username, newline, key" hides the key in time.
        rl.on('line', (line) => {
            if (settled) return;
            answers.push(line.trim());
            if (answers.length < 2) {
                hide = true;
                rl.setPrompt(KEY_PROMPT);
                rl.prompt();
                return;
            }
            finish({ username: answers[0], accessKey: answers[1] });
        });
        rl.on('SIGINT', () => finish());
        rl.on('close', () => finish());
        rl.setPrompt(hide ? KEY_PROMPT : 'Username: ');
        rl.prompt();
    });
}

// The same read-only call the SmartUI MCP server uses to check credentials: 401 means SmartUI refused them.
async function verify(username: string, accessKey: string): Promise<'accepted' | 'rejected'> {
    try {
        await axios.post(`${PROD_API_HOST}/des-smartui/3.0/project`, { Keyword: 'smartui-cli-login-check' }, { auth: { username, password: accessKey }, timeout: 15000, ...apiNetworkConfig() });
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
        const answers = await askCredentials(this.opts().username?.trim());
        if (!answers) {
            console.error(chalk.yellow('Login cancelled. Nothing was stored.'));
            process.exitCode = 1;
            return;
        }
        const { username, accessKey } = answers;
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
        let file: string;
        try {
            file = writeStoredCredentials({ username, accessKey });
        } catch (error: any) {
            console.error(chalk.red(`Could not store the login in ${storedCredentialsPath()}: ${error?.message ?? error}. Nothing was stored.`));
            process.exitCode = 1;
            return;
        }
        console.log(chalk.green(`Logged in as ${username}. Stored in ${file}, readable by you only.`));
        console.log(chalk.green('LT_USERNAME and LT_ACCESS_KEY still take priority when both are set. Restart your agent so its SmartUI MCP server picks this up.'));
    });

export const logout = new Command();

logout
    .name('logout')
    .description('Remove the login stored by smartui login')
    .action(() => {
        try {
            console.log(removeStoredCredentials() ? chalk.green(`Removed ${storedCredentialsPath()}.`) : chalk.yellow('No stored login to remove.'));
        } catch (error: any) {
            console.error(chalk.red(`Could not remove ${storedCredentialsPath()}: ${error?.message ?? error}. The stored login is still there.`));
            process.exitCode = 1;
        }
    });

export const whoami = new Command();

whoami
    .name('whoami')
    .description('Show which TestMu AI username the SmartUI CLI will use, and where it comes from')
    .action(() => {
        const credentials = resolveCredentials(process.env);
        if (credentials.source === 'environment') {
            console.log(`${credentials.username} (from LT_USERNAME and LT_ACCESS_KEY)`);
        } else if (credentials.source === 'stored_login') {
            console.log(`${credentials.username} (from ${storedCredentialsPath()})`);
        } else if (process.env.PROJECT_TOKEN) {
            console.log('PROJECT_TOKEN is set, so runs use the project token; the stored login is not used.');
        } else {
            console.log(chalk.yellow('No credentials for this run. Run smartui login (production only), or set LT_USERNAME and LT_ACCESS_KEY.'));
            process.exitCode = 1;
        }
    });

// Proxy and certificate settings the same way httpClient applies them to every other SmartUI API call.
function apiNetworkConfig(): { proxy: AxiosProxyConfig | false; httpsAgent?: https.Agent } {
    const { SMARTUI_API_PROXY, SMARTUI_API_SKIP_CERTIFICATES } = process.env;
    let proxyUrl: URL | null = null;
    try {
        proxyUrl = SMARTUI_API_PROXY ? new URL(SMARTUI_API_PROXY.startsWith('http') ? SMARTUI_API_PROXY : `http://${SMARTUI_API_PROXY}`) : null;
    } catch (error) {
        console.error('Invalid proxy URL:', error);
    }
    return {
        proxy: proxyUrl ? {
            host: proxyUrl.hostname,
            port: proxyUrl.port ? Number(proxyUrl.port) : 80,
            ...(proxyUrl.username && proxyUrl.password ? { auth: { username: proxyUrl.username, password: proxyUrl.password } } : {})
        } : false,
        ...(SMARTUI_API_SKIP_CERTIFICATES ? { httpsAgent: new https.Agent({ rejectUnauthorized: false }) } : {})
    };
}
