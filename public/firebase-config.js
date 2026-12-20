// Firebase-instellingen van je eigen project (Project settings → Your apps → Web app → firebaseConfig).
// Deze waarden zijn niet geheim: ze horen in een webapp te staan. De beveiliging zit in de Firestore-regels
// (firestore.rules) en de toegestane domeinen bij Authentication.
//
// Laat dit op null staan om zonder synchronisatie te werken: de habits blijven dan alleen op het apparaat.
export const firebaseConfig = {
  apiKey: 'AIzaSyAhXOlSulAnPn57vqLVhH1rzjKD310kPSs',
  authDomain: 'habit-tracker-b6958.firebaseapp.com',
  projectId: 'habit-tracker-b6958',
  storageBucket: 'habit-tracker-b6958.firebasestorage.app',
  messagingSenderId: '356835379307',
  appId: '1:356835379307:web:8ea5b773004931ba13492e',
};
