/* global process, console, window, File, navigator, Buffer, atob */

import { chromium } from 'playwright';
import initSqlJs from 'sql.js';

const baseUrl = process.env.CACABLU_E2E_URL ?? 'http://127.0.0.1:5191/';

async function createFixtureProject() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE "variables" ("variable" TEXT PRIMARY KEY, "value" TEXT)');
  db.run('CREATE TABLE "BARS" ("id" INTEGER PRIMARY KEY, "name" TEXT, "type" TEXT, "layer" INTEGER, "startTime" REAL, "endTime" REAL, "enabled" INTEGER, "selected" INTEGER, "script" TEXT, "srcBlending" TEXT, "dstBlending" TEXT, "blendingEQ" TEXT, "srcAlpha" TEXT, "dstAlpha" TEXT)');
  db.run('CREATE TABLE "FBOs" ("id" INTEGER PRIMARY KEY, "ratio" INTEGER, "width" INTEGER, "height" INTEGER, "format" TEXT, "colorAttachments" INTEGER, "filter" TEXT)');
  db.run('CREATE TABLE "FILES" ("id" INTEGER PRIMARY KEY, "name" TEXT, "parent" INTEGER, "bytes" INTEGER, "type" TEXT, "data" BLOB, "format" TEXT, "enabled" INTEGER)');
  db.run('CREATE TABLE "FOLDERS" ("id" INTEGER PRIMARY KEY, "name" TEXT, "parent" INTEGER, "enabled" INTEGER)');
  const bytes = Buffer.from(db.export());
  db.close();
  return bytes;
}

async function installProjectPicker(page, name, projectBase64) {
  await page.addInitScript(({ projectName, encodedProject }) => {
    const projectBytes = Uint8Array.from(atob(encodedProject), (character) => character.charCodeAt(0));
    const createHandle = () => ({
      kind: 'file',
      name: projectName,
      getFile: async () => new File([projectBytes], projectName, { type: 'application/x-sqlite3' }),
      createWritable: async () => ({ write: async () => {}, close: async () => {} }),
    });
    window.showOpenFilePicker = async () => [createHandle()];
    window.showSaveFilePicker = async () => createHandle();
  }, { projectName: name, encodedProject: projectBase64 });
}

async function openProject(page) {
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.keyboard.press('Control+O');
  await page.locator('.resources__root-row').waitFor();
  await page.locator('.dv-tab', { hasText: 'Pool' }).click();
}

async function createPoolFolder(page, name) {
  await page.getByRole('button', { name: 'Actions for Pool root' }).click();
  await page.getByRole('menuitem', { name: 'New Folder' }).click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  const folder = page.locator('[data-resource-kind="folder"]', { hasText: name });
  await folder.waitFor();
  return folder;
}

async function runEditMenuAction(page, label) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.menu-bar__item', { hasText: label }).click();
}

async function waitForClipboardText(page, expectedText) {
  await page.waitForFunction(async (text) => (
    (await navigator.clipboard.readText()).includes(text)
  ), expectedText);
}

const fixtureProject = await createFixtureProject();
const projectBase64 = fixtureProject.toString('base64');
const browser = await chromium.launch({
  headless: process.env.CACABLU_HEADLESS !== 'false',
  ...(process.env.CACABLU_BROWSER_CHANNEL ? { channel: process.env.CACABLU_BROWSER_CHANNEL } : {}),
});

try {
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1200, height: 800 },
  });
  const source = await context.newPage();
  const destination = await context.newPage();
  for (const page of [source, destination]) {
    page.setDefaultTimeout(30_000);
    page.on('pageerror', (error) => console.error(`PAGE ERROR: ${error.message}`));
  }

  await installProjectPicker(source, 'source-project.sqlite', projectBase64);
  await installProjectPicker(destination, 'destination-project.sqlite', projectBase64);
  await Promise.all([openProject(source), openProject(destination)]);

  const destinationRoot = destination.locator('.resources__root-row');

  const copyName = `__menu_copy_${Date.now()}__`;
  const sourceCopy = await createPoolFolder(source, copyName);
  await sourceCopy.click();
  await runEditMenuAction(source, 'Copy');
  await waitForClipboardText(source, copyName);
  const copyClipboardTypes = await source.evaluate(async () => (
    (await navigator.clipboard.read()).flatMap((item) => item.types)
  ));
  const copiedHtml = await source.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return item?.types.includes('text/html') ? (await item.getType('text/html')).text() : '';
  });
  if (!copyClipboardTypes.includes('text/html')) {
    throw new Error(`Edit > Copy did not publish the rich HTML fallback: ${JSON.stringify(copyClipboardTypes)}`);
  }
  await destinationRoot.click();
  await runEditMenuAction(destination, 'Paste');
  const destinationCopy = destination.locator('[data-resource-kind="folder"]', { hasText: copyName });
  await destination.waitForTimeout(1_000);
  if (await destinationCopy.count() === 0) {
    await destination.locator('.dv-tab', { hasText: 'Events' }).click();
    throw new Error(`Edit > Paste did not create the copied folder. Clipboard types: ${JSON.stringify(copyClipboardTypes)}. HTML: ${JSON.stringify(copiedHtml.slice(0, 160))}. Events: ${JSON.stringify(await destination.locator('body').innerText())}`);
  }
  await destinationCopy.waitFor();
  await sourceCopy.waitFor();
  await destination.keyboard.press('Control+Z');
  await destinationCopy.waitFor({ state: 'detached' });

  const cutName = `__menu_cut_${Date.now()}__`;
  const sourceCut = await createPoolFolder(source, cutName);
  await sourceCut.click();
  await runEditMenuAction(source, 'Cut');
  await waitForClipboardText(source, cutName);
  await destinationRoot.click();
  await runEditMenuAction(destination, 'Paste');
  const destinationCut = destination.locator('[data-resource-kind="folder"]', { hasText: cutName });
  await destinationCut.waitFor();
  await sourceCut.waitFor({ state: 'detached' });

  await source.keyboard.press('Control+Z');
  await source.locator('[data-resource-kind="folder"]', { hasText: cutName }).waitFor();
  await destination.keyboard.press('Control+Z');
  await destinationCut.waitFor({ state: 'detached' });

  console.log(JSON.stringify({
    pages: 2,
    independentProjectHandles: true,
    editMenuCopyPaste: true,
    copyPreservesSource: true,
    editMenuCutPaste: true,
    cutRemovesSourceAfterDestinationCommit: true,
    destinationUndo: true,
    sourceCutUndo: true,
  }, null, 2));
} finally {
  await browser.close();
}
