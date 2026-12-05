import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStorageRoutingPolicy, validateStorageChoice } from '../src/services/storageRoutingService';
import { appendPersonDocument, uploadPersonDocument, validateDocument, MAX_DOCUMENT_BYTES } from '../src/services/personDocumentService';
import { uploadDocumentToGoogleDrive } from '../src/services/googleDriveStorageService';
import type { Person } from '../src/types';
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
const person = (extra: object = {}) => ({ id: 'qa-person', firstName: 'Іван', lastName: 'Тестовий', ...extra } as Person);
const file = new File(['synthetic document'], 'scan.pdf', { type: 'application/pdf' });
const config = { owner: 'qa', repo: 'archive', branch: 'documents', token: 'test-only', isConfigured: true, baseFolder: 'archive' };

for (const [name, record, expected] of [
  ['living', person({ isLiving: true }), 'gdrive'],
  ['deceased', person({ isLiving: false }), 'github'],
  ['death date', person({ deathDate: '1900' }), 'github'],
  ['death year', person({ deathYear: 1900 }), 'github'],
  ['unknown', person(), 'gdrive'],
  ['old birth is not confirmation of death', person({ birthYear: 1800 }), 'gdrive'],
  ['conflicting living flag stays private', person({ isLiving: true, deathYear: 1900 }), 'gdrive'],
  ['missing person stays private', undefined, 'gdrive']
  ,['unknown death marker', person({ deathDate: '?' }), 'gdrive']
  ,['future death year', person({ deathYear: 2999 }), 'gdrive']
  ,['death place alone', person({ deathPlace: 'Тестове село' }), 'gdrive']
  ,['zero death year', person({ deathYear: 0 }), 'gdrive']
] as const) test(`document destination: ${name}`, () => assert.equal(getStorageRoutingPolicy(record).targetStorage, expected));

test('storage cannot be overridden or replaced by a database fallback', () => {
  assert.equal(validateStorageChoice(person({ isLiving: true }), 'github').isValid, false);
  assert.equal(validateStorageChoice(person(), 'firestore').isValid, false);
  assert.equal(validateStorageChoice(person({ isLiving: false }), 'gdrive').isValid, false);
});

function fixture(record: Person) {
  const calls: string[] = [];
  const deps = {
    readBase64: async () => { calls.push('read'); return 'data:application/pdf;base64,dGVzdA=='; },
    uploadGitHub: async (_input: any) => { calls.push('github'); return { success: true, rawUrl: 'https://raw.githubusercontent.com/qa/archive/documents/scan.pdf', path: 'archive/unique.pdf' }; },
    uploadDrive: async (_input: any) => { calls.push('drive'); return { id: 'private-file' }; }
  };
  const input = { id: 'doc-1', file, type: 'revision', person: record, githubConfig: config, driveAccessToken: 'test-token' };
  return { calls, deps, input };
}
test('deceased document uploads only to GitHub and retains its type tag and identity', async () => {
  const { calls, deps, input } = fixture(person({ isLiving: false }));
  const doc = await uploadPersonDocument(input, deps);
  assert.deepEqual(calls, ['read', 'github']);
  assert.equal(doc.type, 'revision'); assert.equal(doc.personId, input.person.id); assert.equal(doc.originalFileName, file.name);
  assert.equal(doc.storageType, 'github'); assert.ok(doc.githubPath);
});
test('living and unknown documents never use GitHub or Base64 storage', async () => {
  for (const record of [person({ isLiving: true }), person()]) {
    const { calls, deps, input } = fixture(record);
    const doc = await uploadPersonDocument(input, deps);
    assert.deepEqual(calls, ['drive']); assert.equal(doc.driveFileId, 'private-file'); assert.equal(doc.storageType, 'gdrive');
  }
});
test('invalid type, empty file and file limit reject before any provider call', async () => {
  const { calls, deps, input } = fixture(person({ isLiving: false }));
  await assert.rejects(uploadPersonDocument({ ...input, type: '' }, deps), /тип/);
  await assert.rejects(uploadPersonDocument({ ...input, file: new File([], 'empty.pdf') }, deps), /порожній/);
  const oversized = new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], 'big.pdf');
  await assert.rejects(uploadPersonDocument({ ...input, file: oversized }, deps), /20 МБ/);
  assert.doesNotThrow(() => validateDocument(new File([new Uint8Array(MAX_DOCUMENT_BYTES)], 'boundary.pdf'), 'other'));
  assert.deepEqual(calls, []);
});
test('missing configuration, denied access and provider failure never announce a saved attachment', async () => {
  const f = fixture(person({ isLiving: false }));
  await assert.rejects(uploadPersonDocument({ ...f.input, githubConfig: { ...config, isConfigured: false } }, f.deps), /Підключіть GitHub/);
  assert.deepEqual(f.calls, []);
  await assert.rejects(uploadPersonDocument(f.input, { ...f.deps, uploadGitHub: async () => ({ success: false }) }), /не підтвердив/);
  const privateFile = fixture(person({ isLiving: true }));
  await assert.rejects(uploadPersonDocument({ ...privateFile.input, driveAccessToken: undefined }, privateFile.deps), /Підключіть Google Drive/);
  assert.deepEqual(privateFile.calls, []);
});
test('a status change while reading the file blocks the public upload', async () => {
  const f = fixture(person({ isLiving: false }));
  let latest = f.input.person;
  await assert.rejects(uploadPersonDocument({ ...f.input, getCurrentPerson: () => latest }, {
    ...f.deps, readBase64: async () => { latest = person({ isLiving: true }); return 'test'; }
  }), /Статус особи змінився/);
  assert.deepEqual(f.calls, []);
});
test('attachment retry preserves other documents and fields, without duplicating an existing document', async () => {
  const f = fixture(person({ isLiving: false })); const doc = await uploadPersonDocument(f.input, f.deps);
  const current = person({ notes: 'later edit', documents: [{ id: 'other', title: 'other', url: 'https://example.invalid' }] });
  const result = appendPersonDocument(appendPersonDocument(current, doc), doc);
  assert.equal(result.documents?.length, 2); assert.equal(result.notes, 'later edit');
  assert.throws(() => appendPersonDocument(person({ id: 'somebody-else' }), doc), /іншій особі/);
});
test('Drive stores binary content in app-created folders, without granting public permissions', async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  let folders = 0;
  const fetcher = async (target: any, init: RequestInit = {}) => {
    const url = String(target); requests.push({ url, init });
    if (init.method === 'PUT') return Response.json({ id: 'saved-file' });
    if (url.includes('uploadType=resumable')) return new Response(null, { headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test' } });
    if (init.method === 'POST') return Response.json({ id: `folder-${++folders}` });
    return Response.json({ files: [] });
  };
  const result = await uploadDocumentToGoogleDrive({ file, person: person({ isLiving: true }), documentId: 'doc-1', documentType: 'passport', accessToken: 'test-token', fetcher: fetcher as typeof fetch });
  assert.equal(result.id, 'saved-file'); assert.equal(folders, 2);
  assert.ok(requests.every((request) => !request.url.includes('permissions')));
  const createFile = requests.find((request) => request.url.includes('uploadType=resumable'))!;
  const metadata = JSON.parse(String(createFile.init.body));
  assert.equal(metadata.appProperties.documentType, 'passport'); assert.deepEqual(metadata.parents, ['folder-2']);
  assert.equal(requests.find((request) => request.init.method === 'PUT')?.init.body, file);
});
test('Drive reuses a complete upload on retry and rejects a foreign session URL', async () => {
  let calls = 0;
  const reused = await uploadDocumentToGoogleDrive({ file, person: person(), documentId: 'doc-1', documentType: 'other', accessToken: 'test',
    fetcher: (async () => { calls++; return Response.json({ files: [{ id: 'existing', size: String(file.size) }] }); }) as typeof fetch });
  assert.equal(reused.id, 'existing'); assert.equal(calls, 1);
  const fetcher = async (target: any, init: RequestInit = {}) => {
    assert.equal(new URL(String(target)).origin, 'https://www.googleapis.com');
    if (String(target).includes('uploadType=resumable')) return new Response(null, { headers: { Location: 'https://example.invalid/leak' } });
    if (init.method === 'POST') return Response.json({ id: 'folder' });
    return Response.json({ files: [] });
  };
  await assert.rejects(uploadDocumentToGoogleDrive({ file, person: person(), documentId: 'doc-2', documentType: 'other', accessToken: 'test', fetcher: fetcher as typeof fetch }), /Неприпустима адреса/);
});
