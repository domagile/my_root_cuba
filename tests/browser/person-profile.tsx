import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AddPersonModal } from '../../src/components/Tree/AddPersonModal';
import { normalizePerson, useGenealogyStore } from '../../src/stores/useGenealogyStore';
import { useCloudSyncStore } from '../../src/stores/useCloudSyncStore';
import '../../src/index.css';

const photo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220"><rect width="320" height="220" fill="#d5d9d5"/><circle cx="160" cy="80" r="34" fill="#85958d"/><path d="M90 190a70 70 0 0 1 140 0" fill="#85958d"/></svg>');
const people = [
  { id: 'QA00-001', firstName: 'Марія', lastName: 'Тестова', maidenName: 'Приклад', patronymic: 'Федорівна', gender: 'F', birthDate: '1900', birthPlace: 'Тестове село', deathDate: '1980', isLiving: false,
    fatherId: 'QA00-002', spouseIds: ['QA00-003'], childrenIds: ['QA00-004'], clan: 'Тестові', researchBranch: 'Материнська гілка', occupation: 'Вчителька', bio: 'Біографія з тестового запису.', notes: 'Нотатка дослідника з тестового запису.',
    photos: [photo], documents: [], events: [{ id: 'qa-event', title: 'Переїзд', date: '1935', place: 'Інше тестове село' }] },
  { id: 'QA00-002', firstName: 'Федір', lastName: 'Тестовий', gender: 'M', birthDate: '1870', deathDate: '1945', isLiving: false, childrenIds: ['QA00-001'] },
  { id: 'QA00-003', firstName: 'Іван', lastName: 'Тестовий', gender: 'M', birthDate: '1898', deathDate: '1970', isLiving: false, spouseIds: ['QA00-001'] },
  { id: 'QA00-004', firstName: 'Олена', lastName: 'Тестова', gender: 'F', birthDate: '1930', deathDate: '2000', isLiving: false, motherId: 'QA00-001', fatherId: 'QA00-003', isRoot: true }
].map((person) => normalizePerson(person as any));

const query = new URLSearchParams(location.search);
if (query.has('living') || query.has('unknown')) {
  delete people[0].deathDate;
  delete people[0].deathYear;
  people[0].isLiving = true;
  if (query.has('unknown')) delete people[0].isLiving;
}

useCloudSyncStore.setState({ syncMode: 'manual' });
useGenealogyStore.setState({ persons: people, families: {}, selectedPersonId: 'QA00-001' });

function Fixture() {
  const [personId, setPersonId] = useState('QA00-001');
  const [closed, setClosed] = useState(false);
  const [savedPersonId, setSavedPersonId] = useState<string | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const state = useGenealogyStore();
  const isReadOnly = new URLSearchParams(location.search).has('readonly');
  const log = (value: string) => setActions((items) => [...items, value]);
  const activePersonId = closed ? savedPersonId : personId;
  return (
    <main style={{ height: '100vh', background: '#e9e7e2' }}>
      <output data-testid="profile-actions" className="sr-only">{actions.join(',')}</output>
      {!activePersonId ? <p>Картку закрито</p> : (
        <AddPersonModal
          key={closed ? 'saved-profile' : 'primary-profile'}
          personId={activePersonId}
          initialPersonToEdit={state.persons.find((person) => person.id === activePersonId)}
          initialMode="view"
          isReadOnly={isReadOnly}
          onClose={() => { setClosed(true); if (closed) setSavedPersonId(null); }}
          onChangeRoot={(id) => log('root:' + id)}
          onDeletePerson={(id) => log('delete:' + id)}
          onSelectPerson={closed ? setSavedPersonId : setPersonId}
          onOpenAddRelation={(type, id) => log('relation:' + type + ':' + id)}
          onSaveAndOpenProfile={setSavedPersonId}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
