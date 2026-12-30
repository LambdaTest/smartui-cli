import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPdfScreenshotsGroup, countGroupsByStatus, countItemsByStatus, findMissingPdfs, getPageNumber, groupScreenshotsByPdf, separateScreenshots, summarisePdfResults, worstPerPage } from './pdfResults.ts';

const page = (doc: string, no: number, status = 'Approved') => ({ screenshot_name: `${doc}#${no}`, browser_name: doc, status });
const response = (...pages: any[]) => Object.fromEntries(pages.map(p => [p.screenshot_name, [p]]));

test('a pdf build groups pages of a document named without .pdf', () => {
    const screenshots = response(page('Invoice', 1), page('Invoice', 2));
    assert.deepEqual(buildPdfScreenshotsGroup(screenshots, true).Invoice.map(p => p.pageNo), [1, 2]);
    assert.equal(getPageNumber('Invoice#2', 'Invoice'), '2');
});

test('names containing # keep the right page', () => {
    assert.equal(getPageNumber('my#report.pdf#3', 'my#report.pdf'), '3');
    assert.equal(getPageNumber('a#1#12', 'a#1'), '12');
});

test('omni web screenshots stay out of the pdf group', () => {
    const web = { screenshot_name: 'home', browser_name: 'chrome', status: 'Approved' };
    const screenshots = response(page('a.pdf', 1), web);
    assert.deepEqual(Object.keys(buildPdfScreenshotsGroup(screenshots)), ['a.pdf']);
    assert.deepEqual(Object.keys(separateScreenshots(screenshots).normalScreenshots), ['home']);
});

test('pages are ordered by number, not by name', () => {
    const pages = [1, 10, 11, 2].map(no => page('a.pdf', no));
    assert.deepEqual(groupScreenshotsByPdf(pages)['a.pdf'].map(p => p.screenshot_name), ['a.pdf#1', 'a.pdf#2', 'a.pdf#10', 'a.pdf#11']);
    assert.deepEqual(buildPdfScreenshotsGroup(response(...pages))['a.pdf'].map(p => p.pageNo), [1, 2, 10, 11]);
});

test('uploaded pdfs with no pages are reported once', () => {
    const groups = groupScreenshotsByPdf([page('a.pdf', 1)]);
    assert.deepEqual(findMissingPdfs(['a.pdf', 'b.pdf', 'b.pdf'], groups), ['b.pdf']);
    assert.deepEqual(findMissingPdfs([], groups), []);
});

test('omni documents named without .pdf are pdfs, web screenshots with # are not', () => {
    const web = { screenshot_name: 'home#1', browser_name: 'chrome', status: 'Approved' };
    const screenshots = response(page('Invoice', 1), web);
    assert.deepEqual(Object.keys(buildPdfScreenshotsGroup(screenshots)), ['Invoice']);
    assert.deepEqual(Object.keys(separateScreenshots(screenshots).normalScreenshots), ['home#1']);
});

test('a page listed twice is kept once with the worse status', () => {
    const twice = [page('a.pdf', 1, 'Changes found'), page('a.pdf', 1), page('a.pdf', 2), page('a.pdf', 2, 'rejected')];
    assert.deepEqual(worstPerPage(twice).map(p => p.status), ['Changes found', 'rejected']);
    const screenshots = { 'a.pdf#1': twice.slice(0, 2) };
    assert.deepEqual(buildPdfScreenshotsGroup(screenshots)['a.pdf'].map(p => p.status), ['Changes found']);
    assert.equal(separateScreenshots(screenshots).pdfScreenshots.length, 1);
});

test('statuses are counted as the API spells them', () => {
    const pages = ['Changes found', 'Under Screening', 'rejected', 'Approved', 'moved', 'new-screenshot'].map((status, i) => page(`${i}.pdf`, 1, status));
    const expected = { total: 6, mismatches: 3, new: 1, changesFound: 2, approved: 1, rejected: 1, addedToBaseline: 1 };
    assert.deepEqual(countItemsByStatus(pages), expected);
    assert.deepEqual(countGroupsByStatus(groupScreenshotsByPdf(pages)), expected);
});

const build = { build_name: 'b1', build_status_ind: 'completed', build_status: 'approved', baseline: false };
const texts = (overrides: any, pages: any[], uploaded: string[] = []) => summarisePdfResults({ ...build, ...overrides }, pages, uploaded).messages.map(m => m.text);
const matched = [page('a.pdf', 1), page('a.pdf', 2, 'moved')];
const PASS = 'All PDFs match the baseline.';

test('the pass message prints only when every page matched', () => {
    assert.deepEqual(summarisePdfResults(build, matched, ['a.pdf']), { complete: true, missingPdfs: [], messages: [{ level: 'success', text: PASS }], warnings: [] });
    for (const status of ['new-screenshot', 'Changes found', 'rejected', 'Under Screening']) {
        assert.ok(!texts({}, [...matched, page('a.pdf', 3, status)]).includes(PASS), status);
    }
});

test('a build error is reported from either status field', () => {
    for (const overrides of [{ build_status: 'error' }, { build_status_ind: 'error' }]) {
        const summary = summarisePdfResults({ ...build, ...overrides }, matched, []);
        assert.equal(summary.complete, false);
        assert.deepEqual(summary.warnings, ['Build b1 ended with an error, so these results may be incomplete.']);
        assert.deepEqual(summary.messages.map(m => m.level), ['error']);
    }
});

test('no pages is a warning, not a pass', () => {
    const summary = summarisePdfResults(build, [], ['a.pdf']);
    assert.equal(summary.complete, false);
    assert.deepEqual(summary.missingPdfs, ['a.pdf']);
    assert.deepEqual(summary.warnings, ['No pages were returned for build b1. Check the build in SmartUI.']);
});

test('missing pdfs and changes are warnings', () => {
    const summary = summarisePdfResults(build, [...matched, page('a.pdf', 3, 'Changes found')], ['a.pdf', 'b.pdf']);
    assert.deepEqual(summary.missingPdfs, ['b.pdf']);
    assert.deepEqual(summary.warnings, [
        'No results were returned for 1 uploaded PDF(s): b.pdf. Check the build in SmartUI.',
        '1 PDFs and 1 Pages in build b1 have changes present.'
    ]);
});

test('a baseline build is not said to match the baseline', () => {
    assert.deepEqual(texts({ baseline: true }, matched), ['This is the baseline build, so its pages were not compared.']);
});

test('new pages are not said to lack a baseline', () => {
    assert.deepEqual(texts({}, [page('a.pdf', 1, 'new-screenshot')]), ['1 page(s) are new or were not compared.']);
});
