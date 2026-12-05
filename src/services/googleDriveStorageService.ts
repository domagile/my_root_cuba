import type { Person } from '../types';

interface DriveFile { id: string; webViewLink?: string; shared?: boolean; size?: string; }
const api = 'https://www.googleapis.com/drive/v3/files';
const escapeQuery = (text: string) => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export async function uploadDocumentToGoogleDrive(options: {
  file: File; person: Person; documentId: string; documentType: string; accessToken: string;
  signal?: AbortSignal; fetcher?: typeof fetch;
  folderCache?: Map<string, string>;
}): Promise<DriveFile> {
  const { person, file, documentId, documentType, accessToken, signal, fetcher = fetch } = options;
  if (!accessToken) throw new Error('Потрібне підключення Google Drive.');
  const request = async (url: string, init: RequestInit = {}) => {
    if (new URL(url).origin !== 'https://www.googleapis.com') throw new Error('Неприпустима адреса Google Drive.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 60_000);
    try {
      const response = await fetcher(url, { ...init, redirect: 'error', signal: controller.signal,
        headers: { Authorization: `Bearer ${accessToken}`, ...init.headers } });
      if (!response.ok) {
        if (response.status === 401) throw new Error('Доступ до Google Drive закінчився. Повторіть підключення.');
        if (response.status === 403) throw new Error('Google Drive відхилив запит. Перевірте дозвіл Drive API та вільне місце.');
        throw new Error(`Помилка Google Drive (HTTP ${response.status}). Повторіть спробу.`);
      }
      return response;
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
  };
  const find = async (query: string): Promise<DriveFile | undefined> => {
    const params = new URLSearchParams({ q: `trashed = false and (${query})`, fields: 'files(id,webViewLink,shared,size)', pageSize: '100' });
    const data = await (await request(`${api}?${params}`)).json();
    if (!Array.isArray(data.files)) throw new Error('Google Drive повернув некоректний список файлів.');
    return data.files.find((item: DriveFile) => typeof item.id === 'string' && !item.shared);
  };
  const property = (key: string, value: string) => `appProperties has { key='${key}' and value='${escapeQuery(value)}' }`;
  const folder = async (name: string, properties: Record<string, string>, parent?: string) => {
    const cacheKey = JSON.stringify([parent || '', properties]);
    const cached = options.folderCache?.get(cacheKey);
    if (cached) return cached;
    const query = ["mimeType = 'application/vnd.google-apps.folder'", ...Object.entries(properties).map(([k, v]) => property(k, v)), ...(parent ? [`'${escapeQuery(parent)}' in parents`] : [])].join(' and ');
    const existing = await find(query);
    if (existing) { options.folderCache?.set(cacheKey, existing.id); return existing.id; }
    const created = await (await request(`${api}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: properties, ...(parent ? { parents: [parent] } : {}) }) })).json();
    if (typeof created.id !== 'string') throw new Error('Google Drive не підтвердив створення папки.');
    options.folderCache?.set(cacheKey, created.id);
    return created.id as string;
  };
  const existing = await find(property('genealogyDocumentId', documentId));
  if (existing && Number(existing.size) === file.size) return existing;
  const rootFolder = await folder('Родовід — документи', { genealogyRoot: 'my_root_cuba' });
  const personName = [person.lastName || person.name?.surname, person.firstName || person.name?.given].filter(Boolean).join(' ') || person.id;
  const personFolder = await folder(`${personName} (${person.id})`, { genealogyPersonId: person.id }, rootFolder);
  const session = await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream' },
    body: JSON.stringify({ name: file.name, parents: [personFolder], mimeType: file.type || 'application/octet-stream',
      appProperties: { genealogyDocumentId: documentId, genealogyPersonId: person.id, documentType } })
  });
  const location = session.headers.get('Location');
  if (!location) throw new Error('Google Drive не створив сесію завантаження.');
  const result = await (await request(location, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file })).json();
  if (typeof result.id !== 'string') throw new Error('Google Drive не підтвердив збереження документа.');
  return result;
}
