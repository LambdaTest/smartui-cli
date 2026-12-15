import fs from 'fs';
import os from 'os';
import path from 'path';

export interface StoredCredentials {
    username: string;
    accessKey: string;
}

// Shared with the SmartUI MCP server: written by `smartui login`, read when LT_USERNAME and LT_ACCESS_KEY are not set.
export function storedCredentialsPath(userHome: string = os.homedir()): string {
    return path.join(userHome, '.testmuai', 'smartui', 'credentials.json');
}

// A missing, unreadable or incomplete file means there is no stored login.
export function readStoredCredentials(userHome?: string): StoredCredentials | undefined {
    try {
        const stored = JSON.parse(fs.readFileSync(storedCredentialsPath(userHome), 'utf8'));
        const username = typeof stored?.username === 'string' ? stored.username.trim() : '';
        const accessKey = typeof stored?.access_key === 'string' ? stored.access_key.trim() : '';
        return username && accessKey ? { username, accessKey } : undefined;
    } catch {
        return undefined;
    }
}

// The folder and file are readable by the owner only, like an SSH key.
export function writeStoredCredentials(credentials: StoredCredentials, userHome?: string): string {
    const file = storedCredentialsPath(userHome);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.dirname(file), 0o700);
    // Written to a new owner-only file and renamed over the old one, so the key is never in a file others can read.
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ username: credentials.username, access_key: credentials.accessKey }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
    return file;
}

// Returns whether a stored login was there to remove.
export function removeStoredCredentials(userHome?: string): boolean {
    try {
        fs.unlinkSync(storedCredentialsPath(userHome));
        return true;
    } catch {
        return false;
    }
}
