import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth';
import { getFirebaseAuth } from '../lib/firebase';

/** Authorize only app-created Drive files, without changing the signed-in Firebase account. */
export async function getGoogleDriveAccessToken(): Promise<string> {
  const user = getFirebaseAuth()?.currentUser;
  if (!user) throw new Error('Для Google Drive спочатку увійдіть через Google.');
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  provider.setCustomParameters({ prompt: 'consent', login_hint: user.email || '' });
  try {
    const result = await reauthenticateWithPopup(user, provider);
    const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
    if (!token) throw new Error('Google не надав доступ до Drive. Спробуйте ще раз.');
    // The short-lived token is deliberately not stored in localStorage or the database.
    return token;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') throw new Error('Доступ до Google Drive не надано. Файли не завантажено.');
    if (code === 'auth/popup-blocked') throw new Error('Дозвольте спливне вікно Google для підключення Drive.');
    if (code) throw new Error('Не вдалося підключити Google Drive. Перевірте Google-вхід та доступ Drive API для проєкту.');
    throw error;
  }
}
