import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, collection, addDoc, getDocs, deleteDoc, updateDoc, setDoc, doc, serverTimestamp, writeBatch } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

const firebaseConfig = {
  apiKey: "AIzaSyB-amcZcy8uRgtGKq2ks7ApxqJXaUeTdy0",
  authDomain: "seafusion-diabete.firebaseapp.com",
  projectId: "seafusion-diabete",
  storageBucket: "seafusion-diabete.firebasestorage.app",
  messagingSenderId: "386840391746",
  appId: "1:386840391746:web:5616d46bc4ba9a3c28bddb",
  measurementId: "G-NZDBHVKTT3"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
window.saveEntry = data => addDoc(collection(db, 'entrees'), { ...data, createdAt: serverTimestamp() });
window.fetchEntries = async () => (await getDocs(collection(db, 'entrees'))).docs.map(d => ({ ...d.data(), id: d.id }));
window.deleteEntry = id => deleteDoc(doc(db, 'entrees', id));
window.deleteEntries = async ids => {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('Aucune entrée à supprimer.');
  if (ids.length > 500) throw new Error('La suppression est limitée à 500 entrées par journée.');
  const batch = writeBatch(db);
  ids.forEach(id => batch.delete(doc(db, 'entrees', id)));
  await batch.commit();
};
window.saveModele = data => addDoc(collection(db, 'modeles'), data);
window.fetchModeles = async () => (await getDocs(collection(db, 'modeles'))).docs.map(d => ({ id: d.id, ...d.data() }));
window.deleteModele = id => deleteDoc(doc(db, 'modeles', id));
window.updateModele = (id, data) => updateDoc(doc(db, 'modeles', id), data);
function customFoodsCollection() {
  if (!auth.currentUser) throw new Error('Connectez-vous pour gérer vos aliments personnalisés.');
  return collection(db, 'users', auth.currentUser.uid, 'alimentsPersonnalises');
}
window.fetchCustomFoods = async () => (await getDocs(customFoodsCollection())).docs.map(d => ({ id: d.id, ...d.data() }));
window.persistCustomFood = (id, data) => setDoc(doc(customFoodsCollection(), id), data);
window.removeCustomFood = id => deleteDoc(doc(customFoodsCollection(), id));
function resucragesCollection() {
  if (!auth.currentUser) throw new Error('Connectez-vous pour gérer vos modèles de resucrage.');
  return collection(db, 'users', auth.currentUser.uid, 'resucrages');
}
window.fetchResucrages = async () => (await getDocs(resucragesCollection())).docs.map(d => ({ ...d.data(), id: d.id }));
window.saveResucrage = data => addDoc(resucragesCollection(), data);
window.updateResucrage = (id, data) => updateDoc(doc(resucragesCollection(), id), data);
window.deleteResucrage = id => deleteDoc(doc(resucragesCollection(), id));

document.getElementById('login-btn').onclick = () =>
  signInWithPopup(auth, new GoogleAuthProvider()).catch(e => showNotice('Connexion impossible : ' + e.message, 'Connexion impossible'));
onAuthStateChanged(auth, user => {
  document.getElementById('login-screen').style.display = user ? 'none' : 'flex';
  if (user) {
    refreshModeles().catch(error => console.error('Chargement des modèles impossible :', error));
    loadRecentFoods();
    loadCustomFoods();
    loadResucrages();
  } else {
    clearRecentFoods();
    clearCustomFoods();
    clearResucrages();
  }
});
