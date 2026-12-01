import { access } from "fs";
import { Snapshot, Context } from "../types.js";
import constants from "./constants.js";
import processSnapshot, {prepareSnapshot} from "./processSnapshot.js"
import { v4 as uuidv4 } from 'uuid';
import { startPolling, stopTunnelHelper, calculateVariantCountFromSnapshot } from "./utils.js";
import { reportSnapshotFailure, reportSnapshotWarnings, FAILURE_REASON, FailureReason } from "./snapshotFailures.js";

const uploadDomToS3ViaEnv = process.env.USE_LAMBDA_INTERNAL || false;
export default class Queue {
    private snapshots: Array<Snapshot> = [];
    private processedSnapshots: Array<Record<string, any>> = [];
    private processing: boolean = false;
    private processingSnapshot: string = '';
    private ctx: Context;
    private snapshotNames: Array<string> = [];
    private variants: Array<string> = [];
    private activeProcessingCount: number = 0;
    private readonly MAX_CONCURRENT_PROCESSING = 5;

    constructor(ctx: Context) {
        this.ctx = ctx;
    }

    enqueue(item: Snapshot): void {
        this.snapshots.push(item);
        if (!this.ctx.config.delayedUpload) {
            if (!this.processing) {
                this.processing = true;
                this.processNext();
            }
        }
    }

    enqueueFront(item: Snapshot): void {
        this.snapshots.unshift(item);
        if (!this.ctx.config.delayedUpload) {
            if (!this.processing) {
                this.processing = true;
                this.processNext();
            }
        }
    }

    startProcessingfunc(): void {
        if (!this.processing) {
            this.processing = true;
            this.processNext();
        }
    }

    private processGenerateVariants(snapshot: Snapshot): void {
        let hasWebOptions = snapshot.options?.web && Object.keys(snapshot.options.web).length > 0;
        let hasMobileOptions = snapshot.options?.mobile && Object.keys(snapshot.options.mobile).length > 0;

        if (snapshot.options) {
            if (hasWebOptions) {
                this.generateWebVariants(snapshot, snapshot.options.web);
            }
            if (hasMobileOptions) {
                this.generateMobileVariants(snapshot, snapshot.options.mobile);
            }
        }

        if (!snapshot.options || (!hasWebOptions && !hasMobileOptions)) {
            this.generateVariants(snapshot, this.ctx.config);
        }
    }


    private generateVariants(snapshot: Snapshot, config: any): void {
        // Process web configurations if they exist

        if (config.web) {
            if (config.web.browserViewports) {
                for (const [browser, viewports] of Object.entries(config.web.browserViewports)) {
                    for (const viewport of viewports as Array<{ width: number, height: number }>) {
                        const width = viewport.width;
                        const height = viewport.height || 0;
                        const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;
                        this.variants.push(variant);
                    }
                }
            } else {
            const browsers = config.web.browsers || [];
            const viewports = config.web.viewports || [];

            for (const browser of browsers) {
                for (const viewport of viewports) {
                    const width = viewport.width;
                    const height = viewport.height || 0;  // Use 0 if height is not provided
                    const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;
                    this.variants.push(variant);
                }
            }
            }
        }

        // Process mobile configurations if they exist
        if (config.mobile) {
            const devices = config.mobile.devices || [];
            const orientation = config.mobile.orientation || constants.MOBILE_ORIENTATION_PORTRAIT;

            for (const device of devices) {
                const variant = `${snapshot.name}_${device}_${orientation}`;
                this.variants.push(variant);
            }
        }
    }


    private generateWebVariants(snapshot: Snapshot, webConfig: any): void {
        if (webConfig.customViewports && Array.isArray(webConfig.customViewports) && webConfig.customViewports.length > 0) {
            for (const entry of webConfig.customViewports) {
                const width = entry.viewport[0];
                const height = entry.viewport[1] || 0;
                const variant = `${snapshot.name}_${entry.browser}_viewport[${width}]_viewport[${height}]`;
                this.variants.push(variant);
            }
        } else {
            const browsers = webConfig.browsers ?? this.ctx.config.web?.browsers ?? [constants.CHROME, constants.EDGE, constants.FIREFOX, constants.SAFARI];
            const viewports = webConfig.viewports || [];

            for (const browser of browsers) {
                for (const viewport of viewports) {
                    const width = viewport[0];
                    const height = viewport[1] || 0;  // Use 0 if height is not provided
                    const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;
                    this.variants.push(variant);
                }
            }
        }
    }

    private generateMobileVariants(snapshot: Snapshot, mobileConfig: any): void {
        const devices = mobileConfig.devices || [];
        const orientation = mobileConfig.orientation ?? this.ctx.config.mobile?.orientation ?? constants.MOBILE_ORIENTATION_PORTRAIT;

        for (const device of devices) {
            const variant = `${snapshot.name}_${device}_${orientation}`;
            this.variants.push(variant);
        }
    }


    private filterExistingVariants(snapshot: Snapshot, config: any): boolean {

        let drop = true;
        let hasWebOptions = snapshot.options?.web && Object.keys(snapshot.options.web).length > 0;
        let hasMobileOptions = snapshot.options?.mobile && Object.keys(snapshot.options.mobile).length > 0;

        if (snapshot.options && hasWebOptions) {
            const webDrop = this.filterWebVariants(snapshot, snapshot.options.web);
            if (!webDrop) drop = false;
        }

        if (snapshot.options && hasMobileOptions) {
            const mobileDrop = this.filterMobileVariants(snapshot, snapshot.options.mobile);
            if (!mobileDrop) drop = false;
        }

        // Fallback to the global config if neither web nor mobile options are present in snapshot.options
        if (!snapshot.options || (!hasWebOptions && !hasMobileOptions)) {
            const configDrop = this.filterVariants(snapshot, config);
            if (!configDrop) drop = false;
        }
        return drop;
    }

    

    private filterVariants(snapshot: Snapshot, config: any): boolean {
        let allVariantsDropped = true;

        // Process web configurations if they exist in config
        if (config.web) {
            if (config.web.browserViewports) {
                // Build customViewports array to preserve per-browser pairing downstream
                const customViewports: Array<{ browser: string, viewport: [number] | [number, number] }> = [];
                for (const [browser, viewports] of Object.entries(config.web.browserViewports)) {
                    for (const viewport of viewports as Array<{ width: number, height: number }>) {
                        const width = viewport.width;
                        const height = viewport.height || 0;
                        const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;

                        if (!this.variants.includes(variant)) {
                            allVariantsDropped = false;
                            if (height > 0) {
                                customViewports.push({ browser, viewport: [width, height] });
                            } else {
                                customViewports.push({ browser, viewport: [width] });
                            }
                        }
                    }
                }
                if (customViewports.length > 0) {
                    if (!snapshot.options) snapshot.options = {};
                    snapshot.options.web = { browsers: [], viewports: [], customViewports };
                    // Also populate browsers/viewports for backward compat
                    for (const entry of customViewports) {
                        if (!snapshot.options.web.browsers.includes(entry.browser)) {
                            snapshot.options.web.browsers.push(entry.browser);
                        }
                        const vp = entry.viewport;
                        const viewportExists = snapshot.options.web.viewports.some(ev =>
                            ev[0] === vp[0] && (ev.length < 2 || ev[1] === (vp[1] || 0))
                        );
                        if (!viewportExists) {
                            snapshot.options.web.viewports.push(vp);
                        }
                    }
                }
            } else {
            const browsers = config.web.browsers || [];
            const viewports = config.web.viewports || [];

            for (const browser of browsers) {
                for (const viewport of viewports) {
                    const width = viewport.width;
                    const height = viewport.height || 0;
                    const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;

                    if (!this.variants.includes(variant)) {
                        allVariantsDropped = false; // Found a variant that needs processing
                        if (!snapshot.options) snapshot.options = {};
                        if (!snapshot.options.web) snapshot.options.web = { browsers: [], viewports: [] };

                        if (!snapshot.options.web.browsers.includes(browser)) {
                            snapshot.options.web.browsers.push(browser);
                        }

                        // Check for unique viewports to avoid duplicates
                        const viewportExists = snapshot.options.web.viewports.some(existingViewport =>
                            existingViewport[0] === width &&
                            (existingViewport.length < 2 || existingViewport[1] === height)
                        );

                        if (!viewportExists) {
                            if (height > 0) {
                                snapshot.options.web.viewports.push([width, height]);
                            } else {
                                snapshot.options.web.viewports.push([width]);
                            }
                        }
                    }
                }
            }
            }
        }

        // Process mobile configurations if they exist in config
        if (config.mobile) {
            const devices = config.mobile.devices || [];
            const orientation = config.mobile.orientation || constants.MOBILE_ORIENTATION_PORTRAIT;
            const fullPage = config.mobile.fullPage ?? true;

            for (const device of devices) {
                const variant = `${snapshot.name}_${device}_${orientation}`;

                if (!this.variants.includes(variant)) {
                    allVariantsDropped = false; // Found a variant that needs processing
                    if (!snapshot.options) snapshot.options = {};
                    if (!snapshot.options.mobile) snapshot.options.mobile = { devices: [], orientation: constants.MOBILE_ORIENTATION_PORTRAIT, fullPage: fullPage };

                    if (!snapshot.options.mobile.devices.includes(device)) {
                        snapshot.options.mobile.devices.push(device);
                    }
                    snapshot.options.mobile.orientation = orientation;
                }
            }
        }


        return allVariantsDropped;
    }

    private filterWebVariants(snapshot: Snapshot, webConfig: any): boolean {
        let allVariantsDropped = true;

        if (!snapshot.options) {
            snapshot.options = {};
        }

        if (webConfig.customViewports && Array.isArray(webConfig.customViewports) && webConfig.customViewports.length > 0) {
            // Preserve customViewports so per-browser pairing isn't lost downstream
            const filteredCustomViewports: Array<{ browser: string, viewport: [number] | [number, number] }> = [];
            const browsers: string[] = [];
            const viewports: ([number] | [number, number])[] = [];

            for (const entry of webConfig.customViewports) {
                const width = entry.viewport[0];
                const height = entry.viewport[1] || 0;
                const variant = `${snapshot.name}_${entry.browser}_viewport[${width}]_viewport[${height}]`;

                if (!this.variants.includes(variant)) {
                    allVariantsDropped = false;
                    filteredCustomViewports.push(entry);
                    if (!browsers.includes(entry.browser)) {
                        browsers.push(entry.browser);
                    }
                    const viewportExists = viewports.some(ev =>
                        ev[0] === width && (ev.length < 2 || ev[1] === height)
                    );
                    if (!viewportExists) {
                        if (height > 0) {
                            viewports.push([width, height]);
                        } else {
                            viewports.push([width]);
                        }
                    }
                }
            }
            snapshot.options.web = { browsers, viewports, customViewports: filteredCustomViewports };
        } else {
            snapshot.options.web = { browsers: [], viewports: [] };
            const browsers = webConfig.browsers ?? this.ctx.config.web?.browsers ?? [constants.CHROME, constants.EDGE, constants.FIREFOX, constants.SAFARI];
            const viewports = webConfig.viewports || [];

            for (const browser of browsers) {
                for (const viewport of viewports) {
                    const width = viewport[0];
                    const height = viewport[1] || 0;
                    const variant = `${snapshot.name}_${browser}_viewport[${width}]_viewport[${height}]`;

                    if (!this.variants.includes(variant)) {
                        allVariantsDropped = false; // Found a variant that needs processing
                        if (!snapshot.options.web.browsers.includes(browser)) {
                            snapshot.options.web.browsers.push(browser);
                        }
                        // Only add unique viewports to avoid duplicates
                        const viewportExists = snapshot.options.web.viewports.some(existingViewport =>
                            existingViewport[0] === width &&
                            (existingViewport.length < 2 || existingViewport[1] === height)
                        );
                        if (!viewportExists) {
                            if (height > 0) {
                                snapshot.options.web.viewports.push([width, height]);
                            } else {
                                snapshot.options.web.viewports.push([width]);
                            }
                        }
                    }
                }
            }
        }
        return allVariantsDropped;
    }


    private filterMobileVariants(snapshot: Snapshot, mobileConfig: any): boolean {
        if (!snapshot.options) {
            snapshot.options = {};
        }

        const devices = mobileConfig.devices || [];
        const orientation = mobileConfig.orientation ?? this.ctx.config.mobile?.orientation ?? constants.MOBILE_ORIENTATION_PORTRAIT;
        const fullPage = mobileConfig.fullPage ?? this.ctx.config.mobile?.fullPage ?? true;
        let allVariantsDropped = true;

        snapshot.options.mobile = { devices: [], orientation: constants.MOBILE_ORIENTATION_PORTRAIT, fullPage: fullPage };

        for (const device of devices) {
            const variant = `${snapshot.name}_${device}_${orientation}`;

            if (!this.variants.includes(variant)) {
                allVariantsDropped = false; // Found a variant that needs processing
                snapshot.options.mobile.devices.push(device);
                snapshot.options.mobile.orientation = orientation;
            }
        }
        return allVariantsDropped;
    }

    private async processNext(): Promise<void> {
        if (!this.isEmpty()) {
            const useRemoteDiscovery = this.ctx.env.USE_REMOTE_DISCOVERY || this.ctx.config.useRemoteDiscovery;

            if (useRemoteDiscovery && !this.ctx.config.delayedUpload && !this.ctx.config.allowDuplicateSnapshotNames) {
                let maxConcurrentProcessing = this.ctx.env.MAX_CONCURRENT_PROCESSING === 0 ? this.MAX_CONCURRENT_PROCESSING : this.ctx.env.MAX_CONCURRENT_PROCESSING;
                if (maxConcurrentProcessing > 15 || maxConcurrentProcessing < 1) {
                    this.ctx.log.info(`Larger than 15 concurrent processing. Setting to 5.`);
                    maxConcurrentProcessing = 5;
                }

                this.ctx.log.info(`Max concurrent processing: ${maxConcurrentProcessing}`);
                const snapshotsToProcess: Array<Snapshot> = [];
                const maxSnapshots = Math.min(maxConcurrentProcessing - this.activeProcessingCount, this.snapshots.length);
                
                for (let i = 0; i < maxSnapshots; i++) {
                    let snapshot;
                    if (this.ctx.config.delayedUpload) {
                        snapshot = this.snapshots.pop();
                    } else {
                        snapshot = this.snapshots.shift();
                    }
                    if (snapshot) {
                        snapshotsToProcess.push(snapshot);
                    }
                }
                
                if (snapshotsToProcess.length > 0) {
                    this.activeProcessingCount += snapshotsToProcess.length;
                    const processingPromises = snapshotsToProcess.map(snapshot => this.processSnapshot(snapshot));
                    await Promise.allSettled(processingPromises);
                    this.activeProcessingCount -= snapshotsToProcess.length;
                    
                    if (!this.isEmpty()) {
                        this.processNext();
                    } else {
                        this.processing = false;
                    }
                    return;
                }
            }
            
            let snapshot;
            if (this.ctx.config.delayedUpload) {
                snapshot = this.snapshots.pop();
            } else {
                snapshot = this.snapshots.shift();
            }
            if (snapshot) {
                await this.processSnapshot(snapshot);
                this.processNext();
            }
        } else {
            this.processing = false;
        }
    }

    private reportDuplicate(snapshot: Snapshot): void {
        const message = `Skipping duplicate SmartUI snapshot '${snapshot.name}'. To capture duplicate screenshots, please set the 'allowDuplicateSnapshotNames' or 'delayedUpload' configuration as true in your config file.`;
        this.ctx.log.warn(message);
        reportSnapshotFailure(this.ctx, {
            reason: FAILURE_REASON.DUPLICATE_NAME,
            error: message,
            title: `Duplicate snapshot name; this snapshot was skipped`,
            snapshotName: snapshot.name,
            sessionId: snapshot.options?.sessionId,
        });
    }

    private async processSnapshot(snapshot: Snapshot): Promise<void> {
        let failureReason: FailureReason = FAILURE_REASON.DISCOVERY_FAILED;
        try {
            this.processingSnapshot = snapshot?.name;
            let drop = false;


                if (this.ctx.isStartExec) {
                    this.ctx.log.info(`Processing Snapshot: ${snapshot?.name}`);
                }

                if (!this.ctx.config.delayedUpload && snapshot && snapshot.name && this.snapshotNames.includes(snapshot.name) && !this.ctx.config.allowDuplicateSnapshotNames) {
                    // check if sessionIdToSnapshotNameMap has snapshot name for the sessionId
                    if (this.ctx.sessionIdToSnapshotNameMap && snapshot.options && snapshot.options.sessionId) {
                        if (this.ctx.sessionIdToSnapshotNameMap.has(snapshot.options.sessionId)) {
                            const existingNames = this.ctx.sessionIdToSnapshotNameMap.get(snapshot.options.sessionId) || [];
                            if (existingNames.includes(snapshot.name)) {
                                drop = true;
                                this.reportDuplicate(snapshot);
                            } else {
                                existingNames.push(snapshot.name);
                                this.ctx.sessionIdToSnapshotNameMap.set(snapshot.options.sessionId, existingNames);
                            }
                        } else {
                            this.ctx.sessionIdToSnapshotNameMap.set(snapshot.options.sessionId, [snapshot.name]);
                        }
                    } else {
                        drop = true;
                        this.reportDuplicate(snapshot);
                    }
                }

                if (this.ctx.config.delayedUpload && snapshot && snapshot.name && this.snapshotNames.includes(snapshot.name)) {
                    drop = this.filterExistingVariants(snapshot, this.ctx.config);
                }

                if (snapshot && snapshot.name && !this.snapshotNames.includes(snapshot.name) && !drop) {
                    this.snapshotNames.push(snapshot.name);
                }

                if (this.ctx.config.delayedUpload && snapshot && !drop) {
                    this.processGenerateVariants(snapshot);
                }

                if (!drop) {
                    // Fetch sessionId from snapshot options if present
                    const sessionId = snapshot?.options?.sessionId;
                    let capsBuildId = ''
                    let capsProjectToken = '';
                    let useCapsBuildId = false
                    let useKafkaFlowCaps = false

                    // Fetch projectToken and buildId if sessionId exists in sessionCapabilitiesMap
                    if (sessionId && this.ctx.sessionCapabilitiesMap?.has(sessionId)) {
                        const cachedCapabilities = this.ctx.sessionCapabilitiesMap.get(sessionId);
                        capsProjectToken = cachedCapabilities?.projectToken || '';
                        capsBuildId = cachedCapabilities?.buildId || '';
                        useKafkaFlowCaps = cachedCapabilities?.useKafkaFlow || false;
                        if (capsBuildId != '' && capsProjectToken != '') {
                            useCapsBuildId = true;
                        }
                    }

                    let processedSnapshot, warnings, discoveryErrors;
                    if (this.ctx.env.USE_REMOTE_DISCOVERY || this.ctx.config.useRemoteDiscovery) {
                        this.ctx.log.debug(`Using remote discovery`);
                        let result = await prepareSnapshot(snapshot, this.ctx);
                        
                        processedSnapshot = result.processedSnapshot;
                        warnings = result.warnings;
                    } else {
                         this.ctx.log.debug(`Using local discovery`);
                         let result = await processSnapshot(snapshot, this.ctx);

                         processedSnapshot = result.processedSnapshot;
                         warnings = result.warnings;
                         discoveryErrors = result.discoveryErrors;
                    }
                    failureReason = FAILURE_REASON.NOT_SAVED;


                    if (useCapsBuildId) {
                        this.ctx.log.info(`Using cached buildId: ${capsBuildId}`);
                        let approvalThreshold = snapshot?.options?.approvalThreshold || this.ctx.config.approvalThreshold;
                        let rejectionThreshold = snapshot?.options?.rejectionThreshold || this.ctx.config.rejectionThreshold;
                        if (useKafkaFlowCaps) {
                            let snapshotUuid = uuidv4();
                            if (snapshot?.options?.contextId && this.ctx.contextToSnapshotMap?.has(snapshot.options.contextId)) {
                                snapshotUuid = snapshot.options.contextId;
                             }
                            let uploadDomToS3 = this.ctx.config.useLambdaInternal || uploadDomToS3ViaEnv;
                            if (!uploadDomToS3) {
                                this.ctx.log.debug(`Uploading dom to S3 for snapshot using presigned URL for CAPS`);
                                const presignedResponse = await this.ctx.client.getS3PresignedURLForSnapshotUploadCaps(this.ctx, processedSnapshot.name, snapshotUuid, capsBuildId, capsProjectToken);
                                const uploadUrl = presignedResponse.data.url;
                                await this.ctx.client.uploadSnapshotToS3Caps(this.ctx, uploadUrl, processedSnapshot, capsProjectToken)
                            } else {
                                this.ctx.log.debug(`Uploading dom to S3 for snapshot using LSRS`);
                                await this.ctx.client.sendDomToLSRSForCaps(this.ctx, processedSnapshot, snapshotUuid, capsBuildId, capsProjectToken);
                            }
                            await this.ctx.client.processSnapshotCaps(this.ctx, processedSnapshot, snapshotUuid, capsBuildId, capsProjectToken, discoveryErrors, calculateVariantCountFromSnapshot(processedSnapshot, this.ctx.config), snapshot?.options?.sync, approvalThreshold, rejectionThreshold);
                        } else {
                            await this.ctx.client.uploadSnapshotForCaps(this.ctx, processedSnapshot, capsBuildId, capsProjectToken, discoveryErrors, calculateVariantCountFromSnapshot(processedSnapshot, this.ctx.config), snapshot?.options?.sync, approvalThreshold, rejectionThreshold);
                        }

                        // Increment snapshot count for the specific buildId
                        const cachedCapabilities = this.ctx.sessionCapabilitiesMap.get(sessionId);
                        const currentCount = cachedCapabilities?.snapshotCount || 0; // Get the current snapshot count for sessionId
                        cachedCapabilities.snapshotCount = currentCount + 1; // Increment snapshot count
                        this.ctx.sessionCapabilitiesMap.set(sessionId, cachedCapabilities);

                        if (snapshot?.options?.contextId && this.ctx.contextToSnapshotMap) {
                            this.ctx.contextToSnapshotMap.set(snapshot.options.contextId, capsBuildId);
                        }
                    } else {
                        if (!this.ctx.build?.id) {
                            if (this.ctx.authenticatedInitially) {
                                let resp = await this.ctx.client.createBuild(this.ctx.git, this.ctx.config, this.ctx.log, this.ctx.build.name, false, false, false, '');
                                this.ctx.build = {
                                    id: resp.data.buildId,
                                    name: resp.data.buildName,
                                    url: resp.data.buildURL,
                                    baseline: resp.data.baseline,
                                    useKafkaFlow: resp.data.useKafkaFlow || false,
                                }
                            } else {
                                failureReason = FAILURE_REASON.CONFIG_ERROR;
                                if (this.ctx.autoTunnelStarted) {
                                    await stopTunnelHelper(this.ctx)
                                }
                                throw new Error('SmartUI capabilities are missing in env variables or in driver capabilities');
                            }
                            if (this.ctx.options.fetchResults) {
                                if (this.ctx.build && this.ctx.build.id) {
                                    startPolling(this.ctx, '', false, '');
                                }
                            }
                        }
                        if (this.ctx.build && this.ctx.build.useKafkaFlow) {
                            let snapshotUuid = uuidv4();
                            let snapshotUploadResponse
                            if (snapshot?.options?.contextId && this.ctx.contextToSnapshotMap?.has(snapshot.options.contextId)) {
                                snapshotUuid = snapshot.options.contextId;
                             }
                             let uploadDomToS3 = this.ctx.config.useLambdaInternal || uploadDomToS3ViaEnv;
                             if (!uploadDomToS3) {
                                this.ctx.log.debug(`Uploading dom to S3 for snapshot using presigned URL`);
                                const presignedResponse = await this.ctx.client.getS3PresignedURLForSnapshotUpload(this.ctx, processedSnapshot.name, snapshotUuid);
                                const uploadUrl = presignedResponse.data.url;
                                snapshotUploadResponse = await this.ctx.client.uploadSnapshotToS3(this.ctx, uploadUrl, processedSnapshot);
                             } else {
                                this.ctx.log.debug(`Uploading dom to S3 for snapshot using LSRS`);
                                snapshotUploadResponse = await this.ctx.client.sendDomToLSRS(this.ctx, processedSnapshot, snapshotUuid);
                             }


                            if (!snapshotUploadResponse || Object.keys(snapshotUploadResponse).length === 0) {
                                this.ctx.log.debug(`snapshot failed; Unable to upload dom to S3`);
                                this.processedSnapshots.push({ name: snapshot?.name, error: `snapshot failed; Unable to upload dom to S3` });
                                reportSnapshotFailure(this.ctx, {
                                    reason: FAILURE_REASON.DOM_UPLOAD_FAILED,
                                    error: 'snapshot failed; Unable to upload dom to S3',
                                    snapshotName: snapshot?.name,
                                });
                                if (this.ctx.browser) {
                                    for (let context of this.ctx.browser.contexts()) {
                                        for (let page of context.pages()) {
                                            await page.close();
                                            this.ctx.log.debug(`Closed browser page for snapshot ${snapshot.name}`);
                                        }
                                        await context.close();
                                        this.ctx.log.debug(`Closed browser context for snapshot ${snapshot.name}`);
                                    }
                                }
                                if(snapshot?.options?.contextId){
                                    this.ctx.contextToSnapshotMap?.set(snapshot?.options?.contextId,'2');
                                }
                            } else {
                                let approvalThreshold = snapshot?.options?.approvalThreshold || this.ctx.config.approvalThreshold;
                                let rejectionThreshold = snapshot?.options?.rejectionThreshold || this.ctx.config.rejectionThreshold;
                                await this.ctx.client.processSnapshot(this.ctx, processedSnapshot, snapshotUuid, discoveryErrors,calculateVariantCountFromSnapshot(processedSnapshot, this.ctx.config),snapshot?.options?.sync, approvalThreshold, rejectionThreshold);
                                if(snapshot?.options?.contextId && this.ctx.contextToSnapshotMap?.has(snapshot.options.contextId)){
                                    this.ctx.contextToSnapshotMap.set(snapshot.options.contextId, this.ctx.build.id);
                                }
                                this.ctx.log.debug(`ContextId: ${snapshot?.options?.contextId} status set to uploaded`);
                            }
                        } else {
                            this.ctx.log.info(`Uploading snapshot to S3`);
                            await this.ctx.client.uploadSnapshot(this.ctx, processedSnapshot,  discoveryErrors);
                        }
                        this.ctx.totalSnapshots++;
                    }
                    this.processedSnapshots.push({ name: snapshot?.name, warnings });
                    reportSnapshotWarnings(this.ctx, warnings, snapshot?.name, snapshot?.options?.sessionId);
                }

            } catch (error: any) {
                this.ctx.log.debug(`snapshot failed; ${error}`);
                this.processedSnapshots.push({ name: snapshot?.name, error: error.message });
                reportSnapshotFailure(this.ctx, {
                    reason: failureReason,
                    error,
                    snapshotName: snapshot?.name,
                    sessionId: snapshot?.options?.sessionId,
                });
                if (snapshot?.options?.contextId && this.ctx.contextToSnapshotMap) {
                    this.ctx.contextToSnapshotMap.set(snapshot.options.contextId, '2');
                }
            }
            // Close open browser contexts and pages
            if (this.ctx.browser) {
                for (let context of this.ctx.browser.contexts()) {
                    for (let page of context.pages()) {
                        await page.close();
                        this.ctx.log.debug(`Closed browser page for snapshot ${snapshot.name}`);
                    }
                    await context.close();
                    this.ctx.log.debug(`Closed browser context for snapshot ${snapshot.name}`);
                }
            }
    }

    isProcessing(): boolean {
        return this.processing;
    }

    getProcessingSnapshot(): string {
        return this.processingSnapshot;
    }

    getProcessedSnapshots(): Array<Record<string, any>> {
        return this.processedSnapshots;
    }

    isEmpty(): boolean {
        return this.snapshots && this.snapshots.length ? false : true;
    }
}