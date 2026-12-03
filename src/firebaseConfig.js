// Paste your Firebase web-app config here (Firebase console -> Project settings
// -> Your apps -> SDK setup and configuration -> Config). These values are safe
// to commit: they identify the project, they don't grant access. Access is
// controlled by Authentication + Firestore security rules.
export const firebaseConfig = {
  apiKey: 'AIzaSyC8mVZVXI8qjrymQcr-pzUY43VwHmZz6Go',
  authDomain: 'bill-tracker-ced44.firebaseapp.com',
  projectId: 'bill-tracker-ced44',
  storageBucket: 'bill-tracker-ced44.firebasestorage.app',
  messagingSenderId: '187387152624',
  appId: '1:187387152624:web:af0e59dd465561799fda35',
}

export const isConfigured = firebaseConfig.apiKey !== 'PASTE_ME'
