const PAGE_MATCH_STATUSES = ['Approved', 'moved'];

function isPdfScreenshot(variant: any): boolean {
    return variant.browser_name && variant.browser_name.endsWith('.pdf');
}

export function extractPdfNameAndPage(screenshotName: string, browserName: string): { pdfName: string, pageNumber: string } {
    // --pdfNames allows names without ".pdf", so the document name in browser_name is the safest split point
    if (browserName && screenshotName.startsWith(`${browserName}#`)) {
        return { pdfName: browserName, pageNumber: screenshotName.substring(browserName.length + 1) };
    }
    // Find the last occurrence of ".pdf#" to handle hashes in user-provided names
    // e.g., "my#report.pdf#3" → pdfName: "my#report.pdf", pageNumber: "3"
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
        for (const variant of variants) {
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

export function separateScreenshots(screenshots: Record<string, any[]>, isPdfBuild = false): { normalScreenshots: Record<string, any[]>, pdfScreenshots: any[] } {
    const normalScreenshots: Record<string, any[]> = {};
    const pdfScreenshots: any[] = [];

    for (const [name, variants] of Object.entries(screenshots || {})) {
        if (variants.length > 0 && (isPdfBuild || isPdfScreenshot(variants[0]))) {
            for (const variant of variants) {
                pdfScreenshots.push(variant);
            }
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

export function allPagesMatchBaseline(pages: any[], missingPdfs: string[], buildFailed: boolean): boolean {
    return !buildFailed && missingPdfs.length === 0 && pages.length > 0
        && pages.every(page => PAGE_MATCH_STATUSES.includes(page.status));
}
