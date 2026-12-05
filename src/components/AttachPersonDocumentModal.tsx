import React, { useEffect, useRef, useState } from 'react';
import { X, FileText, Upload, Trash2 } from 'lucide-react';
import type { Person, PersonDocumentItem } from '../types';
import { getGitHubConfig } from '../services/githubService';
import { getStorageRoutingPolicy } from '../services/storageRoutingService';
import { DOCUMENT_TYPES, uploadPersonDocument, validateDocument } from '../services/personDocumentService';
import { getGoogleDriveAccessToken } from '../services/googleDriveAuth';

interface PendingDocument { id: string; file: File; uploaded?: PersonDocumentItem; }
interface Props {
  person: Person;
  getCurrentPerson: () => Person;
  onAttach: (document: PersonDocumentItem) => void | Promise<void>;
  onClose: () => void;
}

export const AttachPersonDocumentModal: React.FC<Props> = ({ person, getCurrentPerson, onAttach, onClose }) => {
  const [files, setFiles] = useState<PendingDocument[]>([]);
  const [type, setType] = useState('');
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [notes, setNotes] = useState('');
  const [archiveRef, setArchiveRef] = useState('');
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const busyRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const policy = getStorageRoutingPolicy(person);
  const github = getGitHubConfig();
  const metadataLocked = busy || files.some((file) => Boolean(file.uploaded));
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controllerRef.current?.abort(); };
  }, []);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLSelectElement>('select')?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        if (!busyRef.current) onCloseRef.current();
      } else if (event.key === 'Tab') {
        const elements = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary') || []).filter((element) => element.offsetParent !== null);
        const first = elements[0], last = elements[elements.length - 1];
        if (!dialogRef.current?.contains(document.activeElement)) { event.preventDefault(); first?.focus(); }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('keydown', escape, true); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  const save = async () => {
    if (busyRef.current || !files.length) return;
    setError('');
    try { files.forEach((item) => validateDocument(item.file, type)); }
    catch (failure) { setError((failure as Error).message); return; }
    busyRef.current = true;
    setBusy(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const current = getCurrentPerson();
      if (current.id !== person.id) throw new Error('Відкрита інша картка. Повторіть прикріплення.');
      const needsDrive = getStorageRoutingPolicy(current).targetStorage === 'gdrive';
      const needsToken = needsDrive && files.some((item) => !item.uploaded);
      const token = needsToken ? await getGoogleDriveAccessToken() : undefined;
      const driveFolderCache = new Map<string, string>();
      for (let index = 0; index < files.length; index++) {
        const item = files[index];
        if (controller.signal.aborted) return;
        setProgress(`Збереження ${index + 1} з ${files.length}: ${item.file.name}`);
        const document = item.uploaded || await uploadPersonDocument({ id: item.id, file: item.file, type,
          title: files.length === 1 ? title : undefined, year, notes, archiveRef,
          page: files.length === 1 ? page : undefined, person,
          getCurrentPerson, githubConfig: github, driveAccessToken: token, driveFolderCache, signal: controller.signal });
        if (!mounted.current || controller.signal.aborted) return;
        // Retain the confirmed remote result if saving the card fails, so retry won't re-upload it.
        setFiles((pending) => pending.map((entry) => entry.id === item.id ? { ...entry, uploaded: document } : entry));
        await onAttach(document);
        if (!mounted.current) return;
        setFiles((pending) => pending.filter((entry) => entry.id !== item.id));
      }
      if (mounted.current) onClose();
    } catch (failure) {
      if (mounted.current) setError((failure as Error).message || 'Не вдалося зберегти документ. Повторіть спробу.');
    } finally {
      busyRef.current = false;
      if (mounted.current) { setBusy(false); setProgress(''); }
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-3">
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-busy={busy} aria-label="Прикріпити документ" className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#1a1e24] text-stone-900 dark:text-stone-100 shadow-xl">
        <header className="p-4 border-b border-stone-200 dark:border-stone-700 flex items-start gap-3">
          <FileText className="w-5 h-5 mt-1 text-stone-400" />
          <div className="flex-1 min-w-0"><h3 className="font-semibold">Прикріпити документ</h3><p className="text-sm text-stone-500">{person.lastName} {person.firstName}</p></div>
          <button type="button" aria-label="Закрити прикріплення документа" disabled={busy} onClick={onClose} className="p-2 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"><X className="w-4 h-4" /></button>
        </header>
        <div className="p-4 space-y-4">
          <p className="text-sm text-stone-500" role="note">Збереження: <strong>{policy.targetStorage === 'github' ? 'GitHub — архів померлої особи' : 'Google Drive — приватні документи'}</strong></p>
          {!policy.isLiving && !policy.isDeceased && <p className="text-xs text-stone-500">Статус життя не вказано, тому використовується приватне сховище.</p>}
          <label className="block text-sm font-medium">Тип / тег документа
            <select aria-label="Тип / тег документа" value={type} onChange={(event) => setType(event.target.value)} disabled={metadataLocked} className="mt-1 w-full border border-stone-300 dark:border-stone-600 rounded-lg p-2 bg-transparent">
              <option value="">Оберіть тип документа</option>
              {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="block border border-dashed border-stone-300 dark:border-stone-600 rounded-xl p-4 text-center text-sm cursor-pointer">
            <Upload className="w-5 h-5 mx-auto mb-2 text-stone-400" /> Обрати файли
            <span className="block mt-1 text-xs text-stone-500">До 20 МБ на файл</span>
            <input ref={inputRef} aria-label="Файли документа" type="file" multiple disabled={busy} className="sr-only" onChange={(event) => {
              const added = Array.from(event.target.files || []).map((file) => ({ id: crypto.randomUUID(), file }));
              setFiles((pending) => [...pending, ...added]); event.target.value = ''; setError('');
            }} />
          </label>
          {files.length > 0 && <ul className="space-y-2">{files.map((item) => <li key={item.id} className="flex items-center gap-2 text-sm"><span className="flex-1 min-w-0 break-all">{item.file.name}</span><button type="button" disabled={busy} aria-label={`Прибрати ${item.file.name}`} onClick={() => setFiles((pending) => pending.filter((file) => file.id !== item.id))} className="p-2 text-stone-400 disabled:opacity-40"><Trash2 className="w-4 h-4" /></button></li>)}</ul>}
          {files.length === 1 && <label className="block text-sm">Назва <span className="text-stone-400">(необов’язково)</span><input value={title} onChange={(event) => setTitle(event.target.value)} disabled={metadataLocked} className="mt-1 w-full p-2 border border-stone-300 dark:border-stone-600 rounded-lg bg-transparent" placeholder={files[0].file.name} /></label>}
          <details className="text-sm"><summary className="cursor-pointer text-stone-500">Архівні відомості та примітка</summary><div className="mt-2 space-y-2"><label className="block">Рік<input value={year} onChange={(event) => setYear(event.target.value)} disabled={metadataLocked} className="block mt-1 w-full p-2 border border-stone-300 rounded-lg bg-transparent" /></label><label className="block">Архівний шифр<input value={archiveRef} onChange={(event) => setArchiveRef(event.target.value)} disabled={metadataLocked} className="block mt-1 w-full p-2 border border-stone-300 rounded-lg bg-transparent" /></label>{files.length === 1 && <label className="block">Аркуш / сторінка<input value={page} onChange={(event) => setPage(event.target.value)} disabled={metadataLocked} className="block mt-1 w-full p-2 border border-stone-300 rounded-lg bg-transparent" /></label>}<label className="block">Примітка<textarea value={notes} onChange={(event) => setNotes(event.target.value)} disabled={metadataLocked} className="block mt-1 w-full p-2 border border-stone-300 rounded-lg bg-transparent" /></label></div></details>
          {policy.targetStorage === 'github' && !github.isConfigured && <p role="status" className="text-sm text-amber-700 dark:text-amber-400">Підключіть репозиторій GitHub у Налаштуваннях, щоб зберігати документи померлих осіб.</p>}
          {progress && <p role="status" className="text-sm">{progress}</p>}
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
        <footer className="p-4 border-t border-stone-200 dark:border-stone-700 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-3 py-2 text-sm rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40">Скасувати</button>
          <button type="button" onClick={save} disabled={busy || !files.length || !type || (policy.targetStorage === 'github' && !github.isConfigured)} className="px-4 py-2 rounded-lg bg-amber-500 text-stone-950 text-sm font-semibold disabled:opacity-40">{busy ? 'Збереження…' : 'Зберегти документ'}</button>
        </footer>
      </section>
    </div>
  );
};
