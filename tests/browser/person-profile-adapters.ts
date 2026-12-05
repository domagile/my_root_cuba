export * from './safe-merge-adapters';

export const fetchPersonDoc = async () => {
  throw new Error('Unexpected cloud read in isolated person profile QA');
};

const forbidden = () => { throw new Error('Unexpected research write in isolated person profile QA'); };
export const saveMetricRecordDoc = forbidden, deleteMetricRecordDoc = forbidden,
  saveDocumentDoc = forbidden, deleteDocumentDoc = forbidden,
  saveTaskDoc = forbidden, deleteTaskDoc = forbidden,
  saveFindingDoc = forbidden, deleteFindingDoc = forbidden,
  saveHypothesisDoc = forbidden, deleteHypothesisDoc = forbidden,
  saveRequestDoc = forbidden, deleteRequestDoc = forbidden,
  saveMatrixEntryDoc = forbidden, deleteMatrixEntryDoc = forbidden;
export const getDbInstance = () => null;
export const getFirebaseAuth = () => null;
export const getGoogleDriveAccessToken = async () => {
  if (new URLSearchParams(location.search).has('drive-denied')) throw new Error('Доступ до Google Drive не надано. Файли не завантажено.');
  return 'synthetic-drive-token';
};
