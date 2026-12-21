import { test, expect } from '@playwright/test';
import path from 'path';
import fs from 'fs';

const EVIDENCE_DIR = '/Users/zahidshaikh/Documents/Code-Editor-Live-Verification/Phase-1.3.1';
const BASE = 'http://127.0.0.1:4177/';
const AXE_PATH = path.resolve('node_modules/axe-core/axe.min.js');

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '430x932', width: 430, height: 932 },
  { name: '390x844', width: 390, height: 844 },
  { name: '360x800', width: 360, height: 800 },
  { name: '756x469-diagnostic', width: 756, height: 469 },
];

for (const vp of VIEWPORTS) {
  test(`screenshot ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(BASE);
    await page.waitForTimeout(1200);
    await page.addScriptTag({ path: AXE_PATH });

    // Explorer closed state
    await page.screenshot({ path: `${EVIDENCE_DIR}/${vp.name}-explorer-closed.png`, fullPage: true });

    // Open explorer via real click on activity bar explorer button
    const explorer = page.locator('.activity-btn[data-view="explorer"]').first();
    await expect(explorer).toBeVisible();
    await explorer.click();
    await page.waitForTimeout(800);

    // Explorer open state
    await page.screenshot({ path: `${EVIDENCE_DIR}/${vp.name}-explorer-open.png`, fullPage: true });

    // Measure sidebar/editor
    const sidebar = page.locator('#sidebar');
    const editor = page.locator('#editor-area');
    const sbBox = await sidebar.boundingBox();
    const edBox = await editor.boundingBox();
    const sbDisp = await sidebar.evaluate(el => getComputedStyle(el).display);

    // axe audit at required sizes only
    let axeResults = null;
    if (vp.name === '1440x900' || vp.name === '390x844') {
      axeResults = await page.evaluate(async () => {
        return await (window as any).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'section508'] } });
      });
      fs.writeFileSync(`${EVIDENCE_DIR}/${vp.name}-axe-results.json`, JSON.stringify(axeResults, null, 2));
    }

    console.log(JSON.stringify({
      viewport: vp.name,
      screenshotClosed: `${vp.name}-explorer-closed.png`,
      screenshotOpen: `${vp.name}-explorer-open.png`,
      sidebarDisplay: sbDisp,
      sidebarBox: sbBox ? { x: Math.round(sbBox.x), y: Math.round(sbBox.y), w: Math.round(sbBox.width), h: Math.round(sbBox.height) } : null,
      editorBox: edBox ? { x: Math.round(edBox.x), y: Math.round(edBox.y), w: Math.round(edBox.width), h: Math.round(edBox.height) } : null,
      overlap: sbBox && edBox ? sbBox.x + sbBox.width > edBox.x : null,
      axeViolations: axeResults ? axeResults.violations.length : null,
    }));
  });
}
