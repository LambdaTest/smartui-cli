import { Env } from '../types.js';
import { readStoredCredentials } from './storedCredentials.js';

const PROD_API_URL = 'https://api.lambdatest.com/visualui/1.0';

export default (): Env => {
    const {
        PROJECT_TOKEN = '',
        SMARTUI_CLIENT_API_URL = PROD_API_URL,
        SMARTUI_UPLOAD_URL = 'https://api.lambdatest.com',
        SMARTUI_GIT_INFO_FILEPATH,
        SMARTUI_DO_NOT_USE_CAPTURED_COOKIES,
        HTTP_PROXY,
        HTTPS_PROXY,
        SMARTUI_HTTP_PROXY,
        SMARTUI_HTTPS_PROXY,
        GIT_URL,
        BASIC_AUTH_USERNAME,
        BASIC_AUTH_PASSWORD,
        FIGMA_TOKEN,
        LT_USERNAME,
        LT_ACCESS_KEY,
        LT_SDK_DEBUG,
        LT_SDK_DEBUG_SMARTUI_CLI,
        BASELINE_BRANCH,
        CURRENT_BRANCH,
        PROJECT_NAME,
        SMARTUI_API_PROXY,
        SMARTUI_API_SKIP_CERTIFICATES,
        USE_REMOTE_DISCOVERY,
        SMART_GIT,
        SHOW_RENDER_ERRORS,
        SMARTUI_SSE_URL='https://server-events.lambdatest.com',
        LT_SDK_SKIP_EXECUTION_LOGS,
        SMARTUI_PRESERVE_EXEC_LOGS_COLOR,
        MAX_CONCURRENT_PROCESSING,
        DO_NOT_USE_USER_AGENT,
    } = process.env

    // Unless both LT_USERNAME and LT_ACCESS_KEY are set, production uses the login `smartui login` stored.
    const stored = !(LT_USERNAME && LT_ACCESS_KEY) && SMARTUI_CLIENT_API_URL === PROD_API_URL ? readStoredCredentials() : undefined;

    return {
        PROJECT_TOKEN,
        SMARTUI_CLIENT_API_URL,
        SMARTUI_UPLOAD_URL: SMARTUI_UPLOAD_URL,
        SMARTUI_GIT_INFO_FILEPATH,
        HTTP_PROXY,
        HTTPS_PROXY,
        SMARTUI_HTTP_PROXY,
        SMARTUI_HTTPS_PROXY,
        GIT_URL,
        BASIC_AUTH_USERNAME,
        BASIC_AUTH_PASSWORD,
        FIGMA_TOKEN,
        LT_USERNAME: stored ? stored.username : LT_USERNAME,
        LT_ACCESS_KEY: stored ? stored.accessKey : LT_ACCESS_KEY,
        BASELINE_BRANCH,
        CURRENT_BRANCH,
        LT_SDK_DEBUG: LT_SDK_DEBUG === 'true',
        LT_SDK_DEBUG_SMARTUI_CLI: LT_SDK_DEBUG_SMARTUI_CLI === 'true',
        SMARTUI_DO_NOT_USE_CAPTURED_COOKIES: SMARTUI_DO_NOT_USE_CAPTURED_COOKIES === 'true',
        PROJECT_NAME,
        SMARTUI_API_PROXY,
        SMARTUI_API_SKIP_CERTIFICATES: SMARTUI_API_SKIP_CERTIFICATES === 'true',
        USE_REMOTE_DISCOVERY: USE_REMOTE_DISCOVERY === 'true',
        SMART_GIT: SMART_GIT === 'true',
        SHOW_RENDER_ERRORS: SHOW_RENDER_ERRORS === 'true',
        SMARTUI_SSE_URL,
        LT_SDK_SKIP_EXECUTION_LOGS: LT_SDK_SKIP_EXECUTION_LOGS === 'true',
        SMARTUI_PRESERVE_EXEC_LOGS_COLOR: SMARTUI_PRESERVE_EXEC_LOGS_COLOR === 'true',
        MAX_CONCURRENT_PROCESSING: MAX_CONCURRENT_PROCESSING ? parseInt(MAX_CONCURRENT_PROCESSING, 10) : 0,
        DO_NOT_USE_USER_AGENT: DO_NOT_USE_USER_AGENT === 'true',
        CAPTURE_RENDERING_ERRORS: process.env.CAPTURE_RENDERING_ERRORS === 'true',
    }
}
