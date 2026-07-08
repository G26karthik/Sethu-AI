// Client-side Firebase config. These values are not secret — Firebase web
// API keys identify the project, they don't authorize writes (see
// firestore.rules: the client is read-only by design).
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyCSoRp_52NXKUXRSArAvlZp0EoqaBlhA_s",
  authDomain: "setu-health-net.firebaseapp.com",
  projectId: "setu-health-net",
  storageBucket: "setu-health-net.firebasestorage.app",
  messagingSenderId: "1030742812569",
  appId: "1:1030742812569:web:cf51d1a4cbc6bf790d5508",
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
// Block A — RBAC. Firebase Auth's own web SDK config is not a secret any
// more than the Firestore config above is (see docs/DECISIONS.md, Block A,
// for the free-Spark-plan pricing check that justified using it at all).
export const auth = getAuth(app);
