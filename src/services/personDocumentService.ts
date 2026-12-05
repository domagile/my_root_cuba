import type { Person, PersonDocumentItem, GitHubStorageConfig } from '../types';
import { generatePersonArchivePath, uploadFileToGitHub } from './githubService';
import { getStorageRoutingPolicy } from './storageRoutingService';
import { uploadDocumentToGoogleDrive } from './googleDriveStorageService';

export const DOCUMENT_TYPES = [
  ['metric', 'Метричний запис'], ['revision', 'Ревізія'], ['confession', 'Сповідний розпис'],
  ['certificate', 'Свідоцтво'], ['passport', 'Паспорт'], ['military', 'Військовий документ'],
  ['photo', 'Фотографія'], ['other', 'Інший документ']
] as const;
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export function validateDocument(file: File, type: string): void {
  if (!DOCUMENT_TYPES.some(([value]) => value === type)) throw new Error('Оберіть тип / тег документа.');
  if (!file.size) throw new Error('Файл порожній.');
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error('Один файл має бути не більшим за 20 МБ.');
}

export function appendPersonDocument(person: Person, document: PersonDocumentItem): Person {
  if (document.personId !== person.id) throw new Error('Документ належить іншій особі.');
  const documents = [...(person.documents || [])];
  if (!documents.some((item) => item.id === document.id)) documents.push(document);
  return { ...person, documents };
}

const readBase64 = (file: File, signal?: AbortSignal) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  const abort = () => reader.abort();
  const cleanup = () => signal?.removeEventListener('abort', abort);
  reader.onload = () => { cleanup(); resolve(String(reader.result)); };
  reader.onerror = () => { cleanup(); reject(new Error('Не вдалося прочитати файл.')); };
  reader.onabort = () => { cleanup(); reject(new Error('Завантаження скасовано.')); };
  if (signal?.aborted) { reject(new Error('Завантаження скасовано.')); return; }
  signal?.addEventListener('abort', abort, { once: true });
  reader.readAsDataURL(file);
});

export async function uploadPersonDocument(input: {
  id: string; file: File; type: string; title?: string; year?: string; notes?: string; archiveRef?: string; page?: string;
  person: Person; getCurrentPerson?: () => Person; githubConfig: GitHubStorageConfig;
  driveAccessToken?: string; signal?: AbortSignal;
  driveFolderCache?: Map<string, string>;
}, dependencies = { uploadGitHub: uploadFileToGitHub, uploadDrive: uploadDocumentToGoogleDrive, readBase64 }) : Promise<PersonDocumentItem> {
  validateDocument(input.file, input.type);
  const getCurrent = () => {
    const person = input.getCurrentPerson?.() || input.person;
    if (person.id !== input.person.id || input.signal?.aborted) throw new Error('Картку змінено або завантаження скасовано.');
    return person;
  };
  const person = getCurrent();
  const storage = getStorageRoutingPolicy(person).targetStorage;
  const document: PersonDocumentItem = { id: input.id, personId: person.id, title: input.title?.trim() || input.file.name,
    type: input.type, url: '', storageType: storage, originalFileName: input.file.name,
    year: input.year?.trim() || undefined, notes: input.notes?.trim() || undefined,
    archiveRef: input.archiveRef?.trim() || undefined, page: input.page?.trim() || undefined,
    createdAt: new Date().toISOString(), isLivingTarget: storage === 'gdrive' };
  if (storage === 'github') {
    if (!input.githubConfig.isConfigured) throw new Error('Підключіть GitHub у Налаштуваннях перед завантаженням.');
    const base64 = await dependencies.readBase64(input.file, input.signal);
    if (getStorageRoutingPolicy(getCurrent()).targetStorage !== storage) throw new Error('Статус особи змінився. Повторіть збереження.');
    const path = generatePersonArchivePath(person, `${input.id}-${input.file.name}`, input.githubConfig.baseFolder || 'archive');
    const result = await dependencies.uploadGitHub({ config: input.githubConfig, path, fileBase64: base64, signal: input.signal,
      commitMessage: `Архівний документ (${input.type}) для особи ${person.id}` });
    if (!result.success || !result.rawUrl) throw new Error('GitHub не підтвердив збереження документа. Перевірте підключення і повторіть спробу.');
    return { ...document, url: result.rawUrl, githubPath: result.path || path };
  }
  if (!input.driveAccessToken) throw new Error('Підключіть Google Drive для приватного збереження.');
  if (getStorageRoutingPolicy(getCurrent()).targetStorage !== storage) throw new Error('Статус особи змінився. Повторіть збереження.');
  const result = await dependencies.uploadDrive({ file: input.file, person, documentId: input.id, documentType: input.type,
    accessToken: input.driveAccessToken, signal: input.signal, folderCache: input.driveFolderCache });
  return { ...document, url: `https://drive.google.com/file/d/${encodeURIComponent(result.id)}/view`, driveFileId: result.id };
}
