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

function getTransform(app, element) {
  const display = appFrame.style.display;
  const panel = element.closest('.tab-panel');
  const panelDisplay = panel.style.display;
  appFrame.style.display = 'block';
  panel.style.display = 'block';
  try {
    return app.getComputedStyle(element).transform;
  } finally {
    panel.style.display = panelDisplay;
    appFrame.style.display = display;
  }
}

function dateKeyDaysAgo(app, daysAgo) {
  const date = new app.Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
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
      assertEqual(doc.getElementById('glycemie').required, true, 'La glycemie doit etre obligatoire');
      assertEqual(doc.querySelectorAll('#step-1 .step-back-btn').length, 0, 'La premiere etape ne doit pas proposer un retour inutile');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.getElementById('date').value)) {
        throw new Error('La date initiale est invalide.');
      }
    });

    await runCase('Navigation et selection de tendance', () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      doc.querySelector('.trend-btn[data-val="Stable"]').click();
      assertEqual(app.collectData().tendance, 'Stable', 'La tendance selectionnee n’est pas conservee');
      const stableArrow = doc.querySelector('.trend-btn[data-val="Stable"] .arr');
      assertEqual(stableArrow.textContent, doc.querySelector('.trend-btn[data-val="Hausse"] .arr').textContent, 'La fleche stable doit utiliser la meme forme que la fleche de hausse');
      assertEqual(getTransform(app, stableArrow), 'matrix(0, 1, -1, 0, 0, 0)', 'La fleche stable doit pointer vers la droite');
      doc.querySelector('#step-1 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Le bouton Suivant ne change pas d’etape');
      doc.querySelector('#step-2 .step-back-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le bouton Retour ne revient pas a la premiere etape');
    });

    await runCase('Glycemie valide requise pour passer a l’etape suivante', () => {
      resetApp(app);
      const glycemie = doc.getElementById('glycemie');
      const reportValidity = glycemie.reportValidity;
      let reports = 0;
      glycemie.reportValidity = () => { reports++; return false; };
      try {
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Une glycemie vide doit bloquer la navigation');
        assertEqual(reports, 1, 'Le message de validation doit etre affiche');
        glycemie.value = '10';
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Une glycemie hors limites doit bloquer la navigation');
        assertEqual(reports, 2, 'Le message de validation doit aussi signaler une valeur hors limites');
        glycemie.value = '120';
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Une glycemie valide doit permettre la navigation');
      } finally {
        glycemie.reportValidity = reportValidity;
      }
    });

    await runCase('Gestion des modeles masquee par defaut', () => {
      const manager = doc.querySelector('#step-2 .modele-manager');
      assertEqual(manager.open, false, 'Les actions de gestion doivent etre repliees par defaut');
      assertEqual(doc.querySelector('#modele-select').hidden, false, 'Le choix du modele doit rester visible');
      assertEqual(doc.querySelector('#step-2 button[onclick="applyModele()"]').textContent, 'Appliquer', 'L’action Appliquer doit rester visible');
      manager.querySelector('summary').click();
      assertEqual(manager.open, true, 'Le menu de gestion ne peut pas etre ouvert');
      assertEqual(manager.querySelectorAll('.modele-manager-actions button').length, 2, 'Les actions de mise a jour et suppression doivent etre disponibles');
    });

    await runCase('Calcul des glucides, bonus et total', () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      assertEqual(doc.getElementById('insulin-ratio').textContent, '8 g/U', 'Le ratio utilise doit etre visible');
      doc.querySelector('#step-1 .step-next-btn').click();

      const name = doc.querySelector('#meal-list .meal-item input[type="text"]');
      const grams = doc.querySelector('#meal-list .meal-item input[type="number"]');
      name.value = 'banane';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      if (!doc.querySelector('#meal-list .carb-hint').textContent.includes('estimation')) {
        throw new Error('L’indication par aliment doit préciser qu’il s’agit d’une estimation.');
      }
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
      doc.getElementById('glycemie').value = '123';
      doc.querySelector('.trend-btn[data-val="Stable"]').click();
      doc.getElementById('activite').value = 'Marche 30 min';
      doc.getElementById('notes').value = '<b>test</b>';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 4 / 5', 'L’etape Activite et notes est mal positionnee');
      assertEqual(doc.querySelectorAll('#step-4 #activite, #step-4 #notes').length, 2, 'Activite et notes ne sont pas regroupees');
      doc.querySelector('#step-4 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le formulaire ne va pas directement a l’enregistrement');
      const summary = doc.getElementById('entry-summary');
      if (!summary.textContent.includes('123 mg/dL') || !summary.textContent.includes('Marche 30 min') || !summary.textContent.includes('<b>test</b>')) {
        throw new Error('Le récapitulatif doit présenter les valeurs saisies.');
      }
      assertEqual(summary.querySelector('b'), null, 'Les notes doivent rester du texte et ne pas etre interpretees comme du HTML');
    });

    await runCase('Glycemie valide requise avant enregistrement', async () => {
      resetApp(app);
      let saveCalls = 0;
      let savedData = null;
      app.saveEntry = async data => {
        saveCalls++;
        savedData = data;
      };

      const glycemie = doc.getElementById('glycemie');
      glycemie.value = '120';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      doc.querySelector('#step-4 .step-next-btn').click();
      glycemie.value = '';
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une entree sans glycemie ne doit pas etre enregistree');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire doit revenir au champ glycémie invalide');

      glycemie.value = '10';
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une glycemie hors limites ne doit pas etre enregistree');

      glycemie.value = '120';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      doc.querySelector('#step-4 .step-next-btn').click();
      await app.submitData();
      assertEqual(saveCalls, 1, 'Une glycemie valide doit permettre l’enregistrement');
      assertEqual(savedData.glycemie, '120', 'La glycemie valide n’est pas incluse dans l’entree');
    });

    await runCase('Reinitialisation du formulaire', () => {
      doc.querySelector('#step-5 .reset-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire ne revient pas a la premiere etape');
      assertEqual(doc.getElementById('bonus').value, '', 'Le bonus n’a pas ete efface');
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'La ligne de repas initiale n’a pas ete restauree');
      assertEqual(doc.querySelector('.trend-btn.active'), null, 'La tendance n’a pas ete effacee');
    });

    await runCase('Format de la date du bilan', () => {
      assertEqual(app.humanDateLabel('2026-12-18'), 'Vendredi 18/12/2026', 'Le format de date du bilan est incorrect');
      assertEqual(app.humanDateLabel('2026-01-05'), 'Lundi 05/01/2026', 'Le jour et le mois doivent avoir deux chiffres');
    });

    await runCase('Chargement du bilan et navigation par jour', async () => {
      app.fetchEntries = async () => [];
      await app.loadReport();
      assertEqual(doc.getElementById('report-error').style.display, 'block', 'Le message sans donnees ne s’affiche pas');
      if (doc.getElementById('report-content').contains(doc.getElementById('report-period'))) {
        throw new Error('Le choix de période doit rester accessible si le bilan est vide.');
      }

      const todayKey = dateKeyDaysAgo(app, 0);
      const yesterdayKey = dateKeyDaysAgo(app, 1);
      const tenDaysAgoKey = dateKeyDaysAgo(app, 10);
      const fortyDaysAgoKey = dateKeyDaysAgo(app, 40);
      const hundredDaysAgoKey = dateKeyDaysAgo(app, 100);
      let entries = [
        { id: 'entry-yesterday', date: yesterdayKey, heure: '08:00', glycemie: 120, tendance: 'Stable', repas: '', bonus: '', total_insuline: 0 },
        { id: 'entry-today-1', date: todayKey, heure: '09:00', glycemie: 180, tendance: 'Hausse', repas: '', bonus: '', total_insuline: 0 },
        { id: 'entry-today-empty', date: todayKey, heure: '13:00', glycemie: 0, tendance: '', repas: '', bonus: '', total_insuline: 0 },
        { id: 'entry-10-days', date: tenDaysAgoKey, heure: '08:00', glycemie: 90, tendance: 'Stable', repas: '', bonus: '', total_insuline: 0 },
        { id: 'entry-40-days', date: fortyDaysAgoKey, heure: '08:00', glycemie: 210, tendance: 'Stable', repas: '', bonus: '', total_insuline: 0 },
        { id: 'entry-100-days', date: hundredDaysAgoKey, heure: '08:00', glycemie: 60, tendance: 'Stable', repas: '', bonus: '', total_insuline: 0 }
      ];
      app.fetchEntries = async () => entries;
      const periodSelect = doc.getElementById('report-period');
      assertEqual(periodSelect.value, '30', 'La periode par defaut doit etre de 30 jours');
      assertEqual(Array.from(periodSelect.options).map(option => option.value).join(','), '7,15,30,90', 'Les quatre periodes doivent etre disponibles');
      assertEqual(periodSelect.getAttribute('aria-label'), 'Période du bilan', 'Le choix de période doit avoir un libelle accessible');
      await app.loadReport();
      assertEqual(doc.getElementById('avg-gly').textContent, '130', 'La moyenne sur 30 jours est incorrecte');
      assertEqual(doc.getElementById('day-title').textContent, app.humanDateLabel(todayKey), 'Le bilan ne selectionne pas le jour le plus recent');
      assertEqual(doc.getElementById('day-subtitle').textContent, '2 entrees', 'Le bilan doit inclure les entrees sans glycemie pour la suppression par jour');

      periodSelect.value = '7';
      await app.loadReport();
      assertEqual(doc.getElementById('avg-gly').textContent, '150', 'La moyenne sur 7 jours est incorrecte');
      periodSelect.value = '15';
      await app.loadReport();
      assertEqual(doc.getElementById('avg-gly').textContent, '130', 'La moyenne sur 15 jours est incorrecte');
      periodSelect.value = '90';
      await app.loadReport();
      assertEqual(doc.getElementById('avg-gly').textContent, '150', 'La moyenne sur 90 jours est incorrecte');

      const allEntries = entries;
      entries = [allEntries.find(entry => entry.id === 'entry-100-days')];
      periodSelect.value = '7';
      await app.loadReport();
      if (!doc.getElementById('report-error').textContent.includes('7 derniers jours')) {
        throw new Error('Un bilan vide doit indiquer la periode choisie.');
      }

      entries = allEntries;
      periodSelect.value = '30';
      await app.loadReport();
      assertEqual(doc.getElementById('day-subtitle').parentElement, doc.getElementById('delete-day-btn').parentElement, 'La corbeille de la journee doit etre a cote du nombre d’entrees');
      assertEqual(app.getComputedStyle(doc.querySelector('.swipe-hint')).textAlign, 'center', 'L’indication de glissement doit etre centree');
      const entryDeleteButton = doc.querySelector('#entries-list .entry-delete-btn');
      assertEqual(entryDeleteButton.previousElementSibling.textContent, '09:00', 'La corbeille de l’entree doit suivre son heure');
      assertEqual(app.getComputedStyle(entryDeleteButton).color, app.getComputedStyle(doc.getElementById('delete-day-btn')).color, 'Les corbeilles doivent avoir la meme couleur');
      for (const button of [entryDeleteButton, doc.getElementById('delete-day-btn')]) {
        const hitArea = app.getComputedStyle(button, '::after');
        assertEqual(hitArea.width, '44px', 'La zone tactile de la corbeille doit mesurer 44 pixels de large');
        assertEqual(hitArea.height, '44px', 'La zone tactile de la corbeille doit mesurer 44 pixels de haut');
      }
      doc.getElementById('day-prev').click();
      assertEqual(doc.getElementById('day-title').textContent, app.humanDateLabel(yesterdayKey), 'La navigation vers le jour precedent ne fonctionne pas');
      const reportStableArrow = doc.querySelector('#entries-list .trend-arrow-stable');
      assertEqual(reportStableArrow.getAttribute('aria-label'), 'Stable', 'La tendance stable du bilan doit rester accessible');
      assertEqual(getTransform(app, reportStableArrow), 'matrix(0, 1, -1, 0, 0, 0)', 'La fleche stable du bilan doit pointer vers la droite');
      doc.getElementById('day-next').click();

      let deletedEntryId = '';
      let deletedDayIds = [];
      app.deleteEntry = async id => {
        deletedEntryId = id;
        entries = entries.filter(entry => entry.id !== id);
      };
      app.deleteEntries = async ids => {
        deletedDayIds = ids;
        entries = entries.filter(entry => !ids.includes(entry.id));
      };

      app.confirm = () => false;
      doc.querySelector('#entries-list .entry-delete-btn').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(deletedEntryId, '', 'Une suppression annulee ne doit rien effacer');

      app.confirm = () => true;
      doc.querySelector('#entries-list .entry-delete-btn').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(deletedEntryId, 'entry-today-1', 'La suppression individuelle vise la mauvaise entree');
      assertEqual(doc.getElementById('day-title').textContent, app.humanDateLabel(todayKey), 'Le bilan doit rester sur le jour consulte apres une suppression');
      assertEqual(doc.getElementById('delete-day-btn').textContent, '🗑︎', 'Le bouton de suppression de la journée doit contenir seulement la corbeille');
      assertEqual(doc.querySelectorAll('#delete-day-btn .delete-day-arrow').length, 0, 'La flèche ne doit plus apparaitre');
      assertEqual(doc.getElementById('delete-day-btn').getAttribute('aria-label'), `Supprimer l’entrée du ${app.humanDateLabel(todayKey)}`, 'Le bouton discret doit conserver son libelle accessible');

      doc.getElementById('delete-day-btn').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(deletedDayIds.join(','), 'entry-today-empty', 'La suppression journaliere doit inclure toutes les entrees du jour');
      assertEqual(doc.getElementById('day-title').textContent, app.humanDateLabel(yesterdayKey), 'Le bilan doit revenir au jour precedent apres suppression de toute la journee');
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
