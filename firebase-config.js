// Firebase web yapılandırmanı buraya yapıştır (README'ye bak).
// Bu değerler gizli değildir; güvenliği Firestore kuralları sağlar.
// Boş bırakırsan uygulama Ayarlar ekranından girilen yapılandırmayı kullanır.
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAOxY-kpOBWW-0RJLhhNVq_yVXcOxF1sTQ",
  authDomain: "odebil-b1abf.firebaseapp.com",
  projectId: "odebil-b1abf",
  storageBucket: "odebil-b1abf.firebasestorage.app",
  messagingSenderId: "257443563426",
  appId: "1:257443563426:web:f17f57b7551dbf15cdd4fb"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
/* Örnek:
window.FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "odeme-takip-xxxx.firebaseapp.com",
  projectId: "odeme-takip-xxxx",
  storageBucket: "odeme-takip-xxxx.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef"
};
*/
