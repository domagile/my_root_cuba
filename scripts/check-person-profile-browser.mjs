import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const output = process.env.PROFILE_BROWSER_OUTPUT || path.join(root, 'artifacts', 'person-profile-browser');
await mkdir(output, { recursive: true });
const adapter = path.join(root, 'tests/browser/person-profile-adapters.ts');
const server = await createServer({ root, cacheDir: path.join(output, '.vite'),
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', 'zustand'] },
  resolve: { alias: [/^.*useAuthStore$/, /^.*\/context\/GenealogyContext$/, /^.*\/lib\/firebase$/, /^.*\/services\/googleDriveAuth$/].map(find => ({ find, replacement: adapter })) },
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false } });
const results = [], errors = [], external = [];
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  async function check(name, run, options = {}) {
    const context = await browser.newContext({ viewport: options.viewport || { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const calls = [];
    let folders = 0, driveFiles = 0, failedOnce = false;
    if (options.mockCloud && options.github !== false) await context.addInitScript(() => {
      localStorage.setItem('rodovid_github_config', JSON.stringify({ owner: 'qa', repo: 'archive', branch: 'documents', token: 'synthetic-github-token', isConfigured: true }));
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === 'data:') return route.continue();
      if (options.mockCloud && ['api.github.com', 'www.googleapis.com'].includes(url.hostname)) {
        const request = route.request();
        const method = request.method();
        calls.push({ host: url.hostname, method, path: url.pathname, data: method === 'POST' || (method === 'PUT' && url.hostname === 'api.github.com') ? request.postDataJSON() : null });
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.hostname === 'api.github.com') {
          if (method === 'GET') return json({}, 404);
          if (options.failSecond && url.pathname.includes('two.pdf') && !failedOnce) { failedOnce = true; return json({}, 500); }
          return json({ content: { sha: 'synthetic-file' } });
        }
        if (method === 'GET') return json({ files: [] });
        if (url.searchParams.get('uploadType') === 'resumable') return route.fulfill({ status: 200, headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=synthetic', 'Access-Control-Expose-Headers': 'Location' } });
        if (method === 'POST') return json({ id: `folder-${++folders}` });
        return json({ id: `drive-file-${++driveFiles}` });
      }
      external.push(url.origin); return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(origin + '/tests/browser/person-profile.html' + (options.query || (options.readonly ? '?readonly' : '')));
      await page.getByRole('tab', { name: 'Родина', exact: true }).waitFor();
      await run(page, calls);
      results.push({ name, status: 'PASS' });
    } catch (error) {
      results.push({ name, status: 'FAIL', error: error.message });
      await page.screenshot({ path: path.join(output, `failure-${results.length}.png`) });
      console.log(JSON.stringify({ name, error: error.message, pageErrors: errors }));
    } finally { await context.close(); }
    if (errors.length) throw new Error(errors[0]);
  }
  await check('one profile header keeps the family and kinship available without the duplicate toolbar', async page => {
    assert.equal(await page.getByRole('tab').count(), 3);
    assert.equal(await page.getByRole('button', { name: 'Редагувати картку', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Закрити картку', exact: true }).count(), 1);
    await page.getByText('Подружжя і діти', { exact: true }).waitFor();
    await page.getByText('Батьки та брати/сестри', { exact: true }).waitFor();
    const disclosure = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Родинний зв’язок' }) });
    assert.equal(await disclosure.getAttribute('open'), null);
    await disclosure.locator('summary').click();
    await disclosure.getByPlaceholder(/ім.*роком/).waitFor();
    await disclosure.locator('summary').click();
    await page.screenshot({ path: path.join(output, 'profile-desktop.png') });
  });
  await check('biography contains life events and the moved research information', async page => {
    await page.getByRole('tab', { name: 'Біографія', exact: true }).click();
    await page.getByText('Біографія з тестового запису.', { exact: true }).waitFor();
    await page.getByText('Нотатка дослідника з тестового запису.', { exact: true }).waitFor();
    await page.getByText('Переїзд', { exact: true }).waitFor();
    await page.getByText('Дослідницькі відомості', { exact: true }).click();
    await page.getByText('Код особи', { exact: true }).waitFor();
    await page.getByText('Материнська гілка', { exact: true }).waitFor();
  });
  await check('the documents tab keeps photographs accessible', async page => {
    await page.getByRole('tab', { name: 'Документи', exact: true }).click();
    await page.getByAltText('Світлина 1', { exact: true }).waitFor();
  });
  await check('keyboard navigation closes the actions menu without closing the profile', async page => {
    const more = page.getByRole('button', { name: 'Додаткові дії', exact: true });
    await more.focus(); await page.keyboard.press('ArrowDown');
    await page.getByRole('menuitem', { name: 'Звіт про особу', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.equal(await more.evaluate(el => el === document.activeElement), true);
    await page.getByRole('tab', { name: 'Родина', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab', { name: 'Біографія', exact: true }).getAttribute('aria-selected'), 'true');
  });
  await check('deleting from the actions menu still requires the existing confirmation', async page => {
    await page.getByRole('button', { name: 'Додаткові дії', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Видалити особу', exact: true }).click();
    await page.getByRole('button', { name: /Скасувати/ }).last().waitFor();
    assert.equal(await page.getByTestId('profile-actions').textContent(), '');
    await page.getByRole('button', { name: /Скасувати/ }).last().click();
    assert.equal(await page.getByRole('tab').count(), 3);
  });
  await check('ancestor deletion retains its confirmation and can be cancelled', async page => {
    await page.getByRole('button', { name: 'Додаткові дії', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Видалити предків', exact: true }).click();
    await page.getByRole('button', { name: 'Так, видалити предків', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Скасувати', exact: true }).click();
    await page.getByText('Тестовий Федір', { exact: true }).waitFor();
  });
  await check('the single edit action still saves the form and reopens the profile', async page => {
    await page.getByRole('button', { name: 'Редагувати картку', exact: true }).click();
    await page.getByRole('heading', { name: 'Імена та варіанти', exact: true }).click();
    await page.locator('input[value="Марія"]').fill('Марія QA');
    await page.getByRole('button', { name: 'Зберегти й відкрити профіль', exact: true }).click();
    await page.getByRole('heading', { name: /Марія QA/ }).waitFor();
    assert.equal(await page.getByRole('tab').count(), 3);
  });
  await check('family controls have one entry per relation and keep their original targets', async page => {
    assert.equal(await page.getByRole('button', { name: 'Додати подружжя', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Додати матір', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Додати батьків', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Додати матір', exact: true }).click();
    assert.equal(await page.getByTestId('profile-actions').textContent(), 'relation:mother:QA00-001');
  });
  await check('opening a relative keeps the streamlined card and resets the disclosure', async page => {
    const disclosure = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Родинний зв’язок' }) });
    await disclosure.locator('summary').click();
    await page.locator('[data-person-id="QA00-002"]').click();
    await page.getByRole('heading', { name: 'Тестовий Федір', exact: true }).waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Родина', exact: true }).getAttribute('aria-selected'), 'true');
    assert.equal(await disclosure.getAttribute('open'), null);
  });
  await check('read-only viewing exposes no editing or deletion actions', async page => {
    assert.equal(await page.getByRole('button', { name: 'Редагувати картку', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Додаткові дії', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: /Видалити/ }).count(), 0);
    await page.getByRole('menuitem', { name: 'Звіт про особу', exact: true }).waitFor();
  }, { readonly: true });
  await check('mobile profile keeps the main actions and tabs within the viewport', async page => {
    const viewport = page.viewportSize();
    const controls = page.getByRole('button', { name: /^(Показати особу в дереві|Редагувати картку|Додаткові дії|Закрити картку)$/ });
    for (const button of await controls.all()) {
      const rect = await button.boundingBox(); assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= viewport.width);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(output, 'profile-mobile.png') });
  }, { viewport: { width: 390, height: 844 } });
  async function attach(page, type, names = ['scan.pdf']) {
    await page.getByRole('tab', { name: 'Документи', exact: true }).click();
    await page.getByRole('button', { name: 'Прикріпити документ', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'Прикріпити документ', exact: true });
    await modal.getByLabel('Файли документа', { exact: true }).setInputFiles(names.map(name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('synthetic scan') })));
    assert.equal(await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).isEnabled(), false);
    await modal.getByLabel('Тип / тег документа', { exact: true }).selectOption(type);
    return modal;
  }
  await check('deceased attachment requires a type tag and persists through the GitHub route', async (page, calls) => {
    const modal = await attach(page, 'revision');
    await page.screenshot({ path: path.join(output, 'document-upload.png') });
    await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).click();
    await modal.waitFor({ state: 'hidden' });
    await page.getByText('Ревізія', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, 'documents-attached.png') });
    assert.ok(calls.some(call => call.host === 'api.github.com' && call.method === 'PUT' && call.data.branch === 'documents'));
    assert.ok(!calls.some(call => call.host === 'www.googleapis.com'));
  }, { mockCloud: true });
  for (const status of ['living', 'unknown']) await check(`${status} attachment uploads to Drive without contacting GitHub`, async (page, calls) => {
    const modal = await attach(page, 'passport');
    await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).click();
    await modal.waitFor({ state: 'hidden' });
    await page.getByText('Паспорт', { exact: true }).waitFor();
    assert.ok(calls.some(call => call.host === 'www.googleapis.com' && call.method === 'PUT'));
    assert.ok(!calls.some(call => call.host === 'api.github.com'));
    assert.ok(!calls.some(call => call.path.includes('permissions')));
  }, { mockCloud: true, query: '?' + status });
  await check('a partial batch keeps successful attachments and retries only the failed file', async (page, calls) => {
    const modal = await attach(page, 'metric', ['one.pdf', 'two.pdf']);
    await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).click();
    await modal.getByRole('alert').waitFor();
    assert.equal(await modal.getByRole('button', { name: 'Прибрати one.pdf', exact: true }).count(), 0);
    await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).click();
    await modal.waitFor({ state: 'hidden' });
    assert.equal(calls.filter(call => call.method === 'PUT' && call.path.includes('one.pdf')).length, 1);
    assert.equal(calls.filter(call => call.method === 'PUT' && call.path.includes('two.pdf')).length, 2);
    await page.getByText('one.pdf', { exact: true }).waitFor();
    await page.getByText('two.pdf', { exact: true }).waitFor();
  }, { mockCloud: true, failSecond: true });
  await check('denied Drive consent does not create an attachment or use GitHub as a fallback', async (page, calls) => {
    const modal = await attach(page, 'passport');
    await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).click();
    await modal.getByRole('alert').waitFor();
    assert.deepEqual(calls, []);
  }, { mockCloud: true, query: '?living&drive-denied' });
  await check('missing GitHub settings blocks saving without a different storage fallback', async (page, calls) => {
    const modal = await attach(page, 'revision');
    assert.equal(await modal.getByRole('button', { name: 'Зберегти документ', exact: true }).isEnabled(), false);
    assert.equal(await modal.getByRole('button', { name: /Зберегти файл у базу/ }).count(), 0);
    assert.deepEqual(calls, []);
  }, { mockCloud: true, github: false });
  await check('Escape closes only document attachment and restores focus to the profile', async page => {
    const modal = await attach(page, 'revision');
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('tab').count(), 3);
    assert.equal(await page.getByRole('button', { name: 'Прикріпити документ', exact: true }).evaluate(el => el === document.activeElement), true);
  });
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
} catch (error) { errors.push(error.message); }
finally {
  const report = { results, pageErrors: errors, externalRequests: external, component: 'real profile and attachment components; synthetic data; intercepted provider requests and stubbed Drive consent; no live cloud writes' };
  await writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  await browser?.close(); await server.close();
  if (errors.length || results.some(result => result.status !== 'PASS')) process.exitCode = 1;
}
