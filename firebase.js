// firebase.js: Quick Register Firebase connection. Paste your own web config below.
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {getAuth} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {getFirestore} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  appId: "YOUR_APP_ID"
};

// Lecturers type this code when creating an account (testing only).
export const LECTURER_CODE = "LECTURER2026";

const fb = initializeApp(firebaseConfig);
export const auth = getAuth(fb);
export const db = getFirestore(fb);

export {createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, EmailAuthProvider, reauthenticateWithCredential}
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
export {doc, setDoc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, collection, query, where, Timestamp}
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// Normalises an ID number so "ab-123" and "AB123" count as the same student.
export const idKey = id => String(id).toUpperCase().replace(/[^A-Z0-9]/g, "");
