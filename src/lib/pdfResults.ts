const NON_MISMATCH_STATUSES = ['approved', 'moved', 'new-screenshot'];

type StatusCategory = 'new' | 'changesFound' | 'approved' | 'rejected' | 'addedToBaseline';

// The API mixes cases across statuses: 'Approved', 'Changes found', 'rejected'
const STATUS_CATEGORIES: Record<string, StatusCategory> = {
    'new-screenshot': 'new',
    'changes found': 'changesFound',
    'under screening': 'changesFound',
    'approved': 'approved',
    'rejected': 'rejected',
    'moved': 'addedToBaseline'
};

export interface StatusCounts extends Record<StatusCategory, number> {
    total: number;
    mismatches: number;
}

function statusCategory(item: any): StatusCategory | undefined {
    return STATUS_CATEGORIES[item.status?.toLowerCase()];
}

export function isPageMismatch(page: any): boolean {
    return !NON_MISMATCH_STATUSES.includes(page.status?.toLowerCase());
}

function emptyCounts(total: number): StatusCounts {
    return { total, mismatches: 0, new: 0, changesFound: 0, approved: 0, rejected: 0, addedToBaseline: 0 };
}

export function countItemsByStatus(items: any[]): StatusCounts {
    const counts = emptyCounts(items.length);
    for (const item of items) {
        if (isPageMismatch(item)) counts.mismatches++;
        const category = statusCategory(item);
        if (category) counts[category]++;
    }
    return counts;
}

export function countGroupsByStatus(groups: Record<string, any[]>): StatusCounts {
    const counts = emptyCounts(Object.keys(groups).length);
    for (const items of Object.values(groups)) {
        const has = (category: StatusCategory) => items.some(item => statusCategory(item) === category);
        if (items.some(isPageMismatch)) counts.mismatches++;
        if (has('new')) counts.new++;
        if (has('changesFound')) counts.changesFound++;
        if (items.every(item => statusCategory(item) === 'approved')) counts.approved++;
        if (has('rejected')) counts.rejected++;
        if (has('addedToBaseline')) counts.addedToBaseline++;
    }
    return counts;
}

function severity(page: any): number {
    const category = statusCategory(page);
    if (category === 'rejected') return 3;
    if (isPageMismatch(page)) return 2;
    return category === 'new' ? 1 : 0;
}

export function worstPerPage(pages: any[]): any[] {
    const worst = new Map<string, any>();
    for (const page of pages) {
        const key = JSON.stringify([page.browser_name, page.screenshot_name]);
        const current = worst.get(key);
        if (!current || severity(page) > severity(current)) worst.set(key, page);
    }
    return [...worst.values()];
}

function isPdfScreenshot(variant: any): boolean {
    const documentName = variant.browser_name;
    if (!documentName) return false;
    return documentName.endsWith('.pdf')
        || (variant.screenshot_name?.startsWith(`${documentName}#`) && /^\d+$/.test(variant.screenshot_name.slice(documentName.length + 1)));
}

export function extractPdfNameAndPage(screenshotName: string, browserName: string): { pdfName: string, pageNumber: string } {
    // --pdfNames allows names without ".pdf", so the document name in browser_name is the safest split point
    if (browserName && screenshotName.startsWith(`${browserName}#`)) {
        return { pdfName: browserName, pageNumber: screenshotName.substring(browserName.length + 1) };
    }
    // A document name can itself contain "#", as in "my#report.pdf#3"
    const marker = '.pdf#';
    const lastIdx = screenshotName.lastIndexOf(marker);
    if (lastIdx !== -1) {
        return {
            pdfName: screenshotName.substring(0, lastIdx + 4), // include ".pdf"
            pageNumber: screenshotName.substring(lastIdx + 5)  // after "#"
        };
    }
    // Fallback: use browser_name as pdf name
    return { pdfName: browserName, pageNumber: '1' };
}

export function getPageNumber(screenshotName: string, browserName?: string): string {
    return extractPdfNameAndPage(screenshotName, browserName || '').pageNumber;
}

export function buildPdfScreenshotsGroup(screenshots: Record<string, any[]>, isPdfBuild = false): Record<string, any[]> {
    const grouped: Record<string, any[]> = {};

    for (const [, variants] of Object.entries(screenshots || {})) {
        for (const variant of worstPerPage(variants)) {
            if (isPdfBuild || isPdfScreenshot(variant)) {
                const { pdfName, pageNumber } = extractPdfNameAndPage(variant.screenshot_name, variant.browser_name);
                if (!grouped[pdfName]) {
                    grouped[pdfName] = [];
                }
                const { browser_name, screenshot_name, ...rest } = variant;
                grouped[pdfName].push({
                    ...rest,
                    documentName: pdfName,
                    pageNo: parseInt(pageNumber, 10)
                });
            }
        }
    }

    // the API keys pages by name, which orders them 1, 10, 2
    Object.values(grouped).forEach(pages => pages.sort((a, b) => a.pageNo - b.pageNo));

    return grouped;
}

export function separateScreenshots(screenshots: Record<string, any[]>): { normalScreenshots: Record<string, any[]>, pdfScreenshots: any[] } {
    const normalScreenshots: Record<string, any[]> = {};
    const pdfScreenshots: any[] = [];

    for (const [name, variants] of Object.entries(screenshots || {})) {
        if (variants.length > 0 && isPdfScreenshot(variants[0])) {
            pdfScreenshots.push(...worstPerPage(variants));
        } else {
            normalScreenshots[name] = variants;
        }
    }

    return { normalScreenshots, pdfScreenshots };
}

export function groupScreenshotsByPdf(screenshots: any[]): Record<string, any[]> {
    const pdfGroups: Record<string, any[]> = {};

    screenshots.forEach(screenshot => {
        const { pdfName } = extractPdfNameAndPage(screenshot.screenshot_name, screenshot.browser_name);

        if (!pdfGroups[pdfName]) {
            pdfGroups[pdfName] = [];
        }

        pdfGroups[pdfName].push(screenshot);
    });

    const pageOf = (page: any) => parseInt(getPageNumber(page.screenshot_name, page.browser_name), 10);
    Object.values(pdfGroups).forEach(pages => pages.sort((a, b) => pageOf(a) - pageOf(b)));

    return pdfGroups;
}

export function findMissingPdfs(uploadedNames: string[], pdfGroups: Record<string, any[]>): string[] {
    const returned = new Set(Object.keys(pdfGroups).map(name => name.trim()));
    return [...new Set(uploadedNames.map(name => name.trim()))].filter(name => !returned.has(name));
}

export interface PdfResultMessage {
    level: 'error' | 'warning' | 'info' | 'success';
    text: string;
}

export interface PdfResultSummary {
    complete: boolean;
    missingPdfs: string[];
    messages: PdfResultMessage[];
    warnings: string[];
}

export function summarisePdfResults(build: any, pages: any[], uploadedNames: string[]): PdfResultSummary {
    const pdfGroups = groupScreenshotsByPdf(pages);
    const missingPdfs = findMissingPdfs(uploadedNames, pdfGroups);
    const buildFailed = build.build_status_ind === 'error' || build.build_status === 'error';
    const pageCounts = countItemsByStatus(pages);
    const messages: PdfResultMessage[] = [];

    if (buildFailed) {
        messages.push({ level: 'error', text: `Build ${build.build_name} ended with an error, so these results may be incomplete.` });
    }
    if (pages.length === 0) {
        messages.push({ level: 'warning', text: `No pages were returned for build ${build.build_name}. Check the build in SmartUI.` });
    } else {
        if (missingPdfs.length > 0) {
            messages.push({ level: 'warning', text: `No results were returned for ${missingPdfs.length} uploaded PDF(s): ${missingPdfs.join(', ')}. Check the build in SmartUI.` });
        }
        if (pageCounts.mismatches > 0) {
            messages.push({ level: 'warning', text: `${countGroupsByStatus(pdfGroups).mismatches} PDFs and ${pageCounts.mismatches} Pages in build ${build.build_name} have changes present.` });
        }
        if (build.baseline) {
            messages.push({ level: 'info', text: 'This is the baseline build, so its pages were not compared.' });
        } else if (pageCounts.new > 0) {
            messages.push({ level: 'info', text: `${pageCounts.new} page(s) are new or were not compared.` });
        } else if (!buildFailed && missingPdfs.length === 0 && pageCounts.mismatches === 0) {
            messages.push({ level: 'success', text: 'All PDFs match the baseline.' });
        }
    }

    return {
        complete: !buildFailed && pages.length > 0 && missingPdfs.length === 0,
        missingPdfs,
        messages,
        warnings: messages.filter(({ level }) => level === 'error' || level === 'warning').map(({ text }) => text)
    };
}
