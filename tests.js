const summary = document.getElementById('summary');
const results = document.getElementById('results');
const appFrame = document.getElementById('app-under-test');
let passed = 0;
let failed = 0;

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message} (attendu: ${expected}, obtenu: ${actual})`);
  }
}

async function runCase(name, test) {
  const item = document.createElement('li');
  try {
    await test();
    passed++;
    item.className = 'pass';
    item.textContent = `OK - ${name}`;
  } catch (error) {
    failed++;
    item.className = 'fail';
    item.textContent = `ECHEC - ${name}: ${error.message}`;
  }
  results.appendChild(item);
}

async function loadAppFixture() {
  const response = await fetch('./index.html', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Impossible de charger index.html (${response.status})`);
  }

  let html = await response.text();
  html = html.replace(/<script\s+type="module"\s+src="firebase\.js"><\/script>/i, '');
  html = html.replace(/<script\s+src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/Chart\.js\/[^"]+"><\/script>/i, '');
  html = html.replace(/<link\s+href="https:\/\/fonts\.googleapis\.com[^"]*"\s+rel="stylesheet">/i, '');

  const loaded = new Promise((resolve, reject) => {
    appFrame.addEventListener('load', resolve, { once: true });
    appFrame.addEventListener('error', reject, { once: true });
  });
  appFrame.srcdoc = html;
  await loaded;

  const app = appFrame.contentWindow;
  if (!app || typeof app.collectData !== 'function') {
    throw new Error('Le JavaScript de l’application ne s’est pas charge.');
  }
  app.document.getElementById('login-screen').style.display = 'none';
  app.confirm = () => true;
  return app;
}

function resetApp(app) {
  app.resetForm();
}

async function runTests() {
  summary.textContent = 'Tests en cours...';

  try {
    const app = await loadAppFixture();
    const doc = app.document;

    await runCase('Initialisation du formulaire', () => {
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Etape initiale incorrecte');
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'Une ligne de repas doit etre presente');
      assertEqual(doc.querySelectorAll('#step-1 #date, #step-1 #time, #step-1 #glycemie').length, 3, 'La date, l’heure et la glycemie doivent etre dans la premiere etape');
      assertEqual(doc.querySelectorAll('#step-1 .step-back-btn').length, 0, 'La premiere etape ne doit pas proposer un retour inutile');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.getElementById('date').value)) {
        throw new Error('La date initiale est invalide.');
      }
    });

    await runCase('Navigation et selection de tendance', () => {
      resetApp(app);
      doc.querySelector('.trend-btn[data-val="Stable"]').click();
      assertEqual(app.collectData().tendance, 'Stable', 'La tendance selectionnee n’est pas conservee');
      doc.querySelector('#step-1 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Le bouton Suivant ne change pas d’etape');
      doc.querySelector('#step-2 .step-back-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le bouton Retour ne revient pas a la premiere etape');
    });

    await runCase('Calcul des glucides, bonus et total', () => {
      resetApp(app);
      doc.querySelector('#step-1 .step-next-btn').click();

      const name = doc.querySelector('#meal-list .meal-item input[type="text"]');
      const grams = doc.querySelector('#meal-list .meal-item input[type="number"]');
      name.value = 'banane';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));

      assertEqual(doc.querySelector('#meal-list .meal-item input[type="number"]:last-of-type').value, '3', 'La dose calculee pour 100g de banane est incorrecte');
      assertEqual(doc.getElementById('total-insulin').textContent, '3 U', 'Le total sans bonus est incorrect');

      const bonus = doc.getElementById('bonus');
      bonus.value = '-1';
      bonus.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.getElementById('total-insulin').textContent, '2 U', 'Le malus n’est pas applique au total');
      assertEqual(app.collectData().total_insuline, 2, 'Le total enregistre ne correspond pas au total affiche');
    });

    await runCase('Activite et notes dans la meme etape', () => {
      resetApp(app);
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 4 / 5', 'L’etape Activite et notes est mal positionnee');
      assertEqual(doc.querySelectorAll('#step-4 #activite, #step-4 #notes').length, 2, 'Activite et notes ne sont pas regroupees');
      doc.querySelector('#step-4 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le formulaire ne va pas directement a l’enregistrement');
    });

    await runCase('Reinitialisation du formulaire', () => {
      doc.querySelector('#step-5 .reset-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire ne revient pas a la premiere etape');
      assertEqual(doc.getElementById('bonus').value, '', 'Le bonus n’a pas ete efface');
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'La ligne de repas initiale n’a pas ete restauree');
      assertEqual(doc.querySelector('.trend-btn.active'), null, 'La tendance n’a pas ete effacee');
    });

    await runCase('Chargement du bilan et navigation par jour', async () => {
      app.fetchEntries = async () => [];
      await app.loadReport();
      assertEqual(doc.getElementById('report-error').style.display, 'block', 'Le message sans donnees ne s’affiche pas');

      app.fetchEntries = async () => [
        { date: '2026-04-01', heure: '08:00', glycemie: 120, tendance: 'Stable', repas: '', bonus: '', total_insuline: 0 },
        { date: '2026-04-02', heure: '09:00', glycemie: 180, tendance: 'Hausse', repas: '', bonus: '', total_insuline: 0 }
      ];
      await app.loadReport();
      assertEqual(doc.getElementById('avg-gly').textContent, '150', 'La moyenne glycémique est incorrecte');
      assertEqual(doc.getElementById('day-title').textContent, 'Jeudi 2 avril 2026', 'Le bilan ne selectionne pas le jour le plus recent');
      doc.getElementById('day-prev').click();
      assertEqual(doc.getElementById('day-title').textContent, 'Mercredi 1 avril 2026', 'La navigation vers le jour precedent ne fonctionne pas');
    });
  } catch (error) {
    failed++;
    const item = document.createElement('li');
    item.className = 'fail';
    item.textContent = `ECHEC - Initialisation: ${error.message}`;
    results.appendChild(item);
  }

  summary.textContent = `${passed} test(s) reussi(s), ${failed} echec(s).`;
  summary.className = failed ? 'fail' : 'pass';
}

runTests();
