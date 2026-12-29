import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allPagesMatchBaseline, buildPdfScreenshotsGroup, findMissingPdfs, getPageNumber, groupScreenshotsByPdf, separateScreenshots } from './pdfResults.ts';

const page = (doc: string, no: number, status = 'Approved') => ({ screenshot_name: `${doc}#${no}`, browser_name: doc, status });
const response = (...pages: any[]) => Object.fromEntries(pages.map(p => [p.screenshot_name, [p]]));

test('a pdf build groups pages of a document named without .pdf', () => {
    const screenshots = response(page('Invoice', 1), page('Invoice', 2));
    assert.deepEqual(buildPdfScreenshotsGroup(screenshots, true).Invoice.map(p => p.pageNo), [1, 2]);
    assert.deepEqual(separateScreenshots(screenshots, true).normalScreenshots, {});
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

test('the pass message needs every page matched, no missing pdf and no build error', () => {
    const ok = [page('a.pdf', 1), page('a.pdf', 2, 'moved')];
    assert.equal(allPagesMatchBaseline(ok, [], false), true);
    assert.equal(allPagesMatchBaseline(ok, [], true), false);
    assert.equal(allPagesMatchBaseline(ok, ['b.pdf'], false), false);
    assert.equal(allPagesMatchBaseline([], [], false), false);
    for (const status of ['new-screenshot', 'Changes found', 'rejected', 'Under Screening']) {
        assert.equal(allPagesMatchBaseline([...ok, page('a.pdf', 3, status)], [], false), false, status);
    }
});
