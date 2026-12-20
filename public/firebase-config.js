// Firebase-instellingen van je eigen project (Project settings → Your apps → Web app → firebaseConfig).
// Deze waarden zijn niet geheim: ze horen in een webapp te staan. De beveiliging zit in de Firestore-regels
// (firestore.rules) en de toegestane domeinen bij Authentication.
//
// Laat dit op null staan om zonder synchronisatie te werken: de habits blijven dan alleen op het apparaat.
export const firebaseConfig = null;

// Voorbeeld:
// export const firebaseConfig = {
//   apiKey: '...',
//   authDomain: 'jouw-project.firebaseapp.com',
//   projectId: 'jouw-project',
//   storageBucket: 'jouw-project.firebasestorage.app',
//   messagingSenderId: '...',
//   appId: '...',
// };
