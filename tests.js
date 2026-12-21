const summary = document.getElementById('summary');
const results = document.getElementById('results');
const appFrame = document.getElementById('app-under-test');
let passed = 0;
let failed = 0;
let realDialogActions;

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
  realDialogActions = { confirmAction: app.confirmAction, promptAction: app.promptAction, showNotice: app.showNotice };
  app.confirm = () => true;
  app.alert = () => {};
  app.confirmAction = (message, onConfirm, options, onCancel = () => {}) =>
    app.confirm(message) ? onConfirm() : onCancel();
  app.promptAction = (message, onConfirm) => {
    const value = app.prompt(message);
    if (value && value.trim()) return onConfirm(value);
  };
  app.showNotice = message => app.alert(message);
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

function mockReportPdf(definition, download, hasGlyphForCodePoint = () => true) {
  return {
    getStream: async () => {
      definition.content.filter(item => item.id && (item.id.startsWith('report-day-') || item.id.startsWith('report-entry-'))).forEach(group => {
        if (group.stack[0].pageBreak === 'before') {
          definition.pageBreakBefore({ id: group.id, pageNumbers: [1] });
        }
      });
      return { _font: { font: { hasGlyphForCodePoint } } };
    },
    download
  };
}

async function runTests() {
  summary.textContent = 'Tests en cours...';

  try {
    const app = await loadAppFixture();
    const doc = app.document;

    await runCase('Initialisation du formulaire', () => {
      assertEqual(doc.querySelector('header h1').textContent, 'Suivi des glycémies', 'Le titre de l’application est incorrect');
      assertEqual(doc.title, 'Suivi des glycémies', 'Le titre de l’onglet doit correspondre a celui de l’application');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Etape initiale incorrecte');
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'Une ligne de repas doit etre presente');
      assertEqual(doc.querySelectorAll('#step-1 #date, #step-1 #time, #step-1 #glycemie').length, 3, 'La date, l’heure et la glycemie doivent etre dans la premiere etape');
      assertEqual(doc.getElementById('glycemie').required, true, 'La glycemie doit etre obligatoire');
    });

    await runCase('Gestion accessible sans perdre le mode ni la saisie en cours', () => {
      resetApp(app);
      app.setMealMode('manual');
      const foodName = doc.querySelector('#meal-list input[type="text"]');
      foodName.value = 'repas en cours';
      foodName.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.openMealManagement();
      assertEqual(doc.getElementById('main-view').hidden, true, 'La saisie doit etre masquee pendant la gestion');
      assertEqual(doc.getElementById('meal-management-view').hidden, false, 'La gestion doit etre accessible depuis le mode manuel');
      assertEqual(doc.getElementById('modele-manager').closest('#meal-management-view') !== null, true, 'Les gestionnaires doivent etre regroupes dans la vue de gestion');
      app.closeMealManagement();
      assertEqual(doc.getElementById('main-view').hidden, false, 'Le retour doit restaurer la saisie');
      assertEqual(doc.getElementById('meal-management-view').hidden, true, 'Le retour doit refermer la gestion');
      assertEqual(doc.getElementById('meal-manual').hidden, false, 'Le retour doit conserver le mode manuel');
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'repas en cours', 'Le retour ne doit pas effacer le repas en cours');
      app.setMealMode('bolus');
      app.openMealManagement();
      app.closeMealManagement();
      assertEqual(doc.getElementById('meal-bolus-only').hidden, false, 'La gestion doit aussi etre accessible depuis le mode bolus');
      resetApp(app);
      assertEqual(doc.querySelectorAll('#step-1 .step-back-btn').length, 0, 'La premiere etape ne doit pas proposer un retour inutile');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.getElementById('date').value)) {
        throw new Error('La date initiale est invalide.');
      }
    });

    await runCase('Gestion dans l’en-tete depuis chaque etape et le bilan', async () => {
      resetApp(app);
      const frameStyle = appFrame.style.cssText;
      const button = doc.getElementById('meal-management-button');
      const back = doc.getElementById('meal-management-back');
      assertEqual(button.textContent.trim(), '', 'Le bouton global doit rester compact sans texte visible');
      assertEqual(button.getAttribute('aria-label'), 'Gérer', 'Le bouton global doit conserver un libelle accessible');
      assertEqual(button.querySelector('use').getAttribute('href'), '#icon-settings', 'Le bouton global doit conserver son icone');
      assertEqual(doc.querySelector('#step-3 .meal-management-hint').textContent.includes('roue dentée'), true, 'L’etape repas doit indiquer ou gerer les modeles');
      assertEqual(doc.querySelector('#step-3 .meal-management-hint use').getAttribute('href'), '#icon-settings', 'L’indication doit montrer la meme icone');
      app.fetchEntries = async () => [];
      appFrame.style.display = 'block';
      try {
        doc.getElementById('glycemie').value = '123';
        for (const step of [1, 2, 3, 4, 5]) {
          app.goStep(step);
          button.click();
          assertEqual(doc.getElementById('main-view').hidden, true, 'La vue principale doit etre masquee');
          assertEqual(button.getAttribute('aria-expanded'), 'true', 'Le bouton doit annoncer la gestion ouverte');
          assertEqual(doc.activeElement, back, 'Le retour doit recevoir le focus');
          back.click();
          assertEqual(button.getAttribute('aria-expanded'), 'false', 'Le bouton doit annoncer la gestion fermee');
          assertEqual(doc.activeElement, button, 'Le focus doit revenir au bouton de gestion');
          assertEqual(doc.getElementById('wizard-label').textContent, `Étape ${step} / 5`, 'Le retour doit conserver l’etape');
          assertEqual(doc.getElementById('glycemie').value, '123', 'La saisie doit etre conservee');
        }
        doc.querySelector('.tab[onclick*="rapport"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        button.click();
        button.click();
        assertEqual(doc.getElementById('tab-rapport').classList.contains('active'), true, 'Le retour doit conserver le bilan');
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le retour du bilan doit conserver l’etape de saisie');
        assertEqual(doc.getElementById('glycemie').value, '123', 'Le retour du bilan doit conserver la saisie');
      } finally {
        app.closeMealManagement(false);
        doc.getElementById('tab-saisie-button').click();
        appFrame.style.cssText = frameStyle;
        resetApp(app);
      }
    });

    await runCase('Brouillons conserves pendant la gestion globale', async () => {
      resetApp(app);
      app.fetchCustomFoods = async () => [{ id: 'existing', name: 'repas existant', portion: 'assiette', dose: 3 }];
      app.fetchModeles = async () => [{ id: 'draft', nom: 'Repas', repas: [{ name: 'pomme', grammes: '100', insulin: '2' }] }];
      await app.loadCustomFoods();
      await app.refreshModeles();
      try {
        app.goStep(3);
        app.setMealMode('custom');
        app.openCustomFoodCreator();
        doc.getElementById('custom-food-name').value = 'brouillon rapide';
        doc.getElementById('custom-food-portion').value = 'une portion';
        doc.getElementById('custom-food-dose').value = '2';
        doc.getElementById('custom-food-status').textContent = 'Message conservé';
        app.openMealManagement();
        assertEqual(doc.getElementById('custom-food-form').parentElement.id, 'custom-food-form-home', 'Le formulaire doit etre accessible dans la gestion');
        app.confirm = () => false;
        app.editCustomFood('existing');
        assertEqual(doc.getElementById('custom-food-name').value, 'brouillon rapide', 'Refuser une modification doit conserver le brouillon rapide');
        app.confirm = () => true;
        doc.getElementById('modele-manager').open = true;
        app.editModele('draft');
        doc.getElementById('modele-name').value = 'brouillon modèle';
        doc.getElementById('modele-name').dispatchEvent(new app.Event('input', { bubbles: true }));
        app.closeMealManagement();
        assertEqual(doc.getElementById('custom-food-form').parentElement.id, 'meal-custom-form-slot', 'Le formulaire doit revenir dans le createur');
        assertEqual(doc.getElementById('custom-food-status').parentElement.id, 'meal-custom-status-slot', 'Le statut doit revenir dans le createur');
        assertEqual(doc.getElementById('custom-food-name').value, 'brouillon rapide', 'Le brouillon rapide doit etre conserve');
        assertEqual(doc.getElementById('custom-food-portion').value, 'une portion', 'La portion doit etre conservee');
        assertEqual(doc.getElementById('custom-food-dose').value, '2', 'La dose doit etre conservee');
        assertEqual(doc.getElementById('custom-food-status').textContent, 'Message conservé', 'Le statut doit etre conserve');
        app.openMealManagement();
        assertEqual(doc.getElementById('modele-name').value, 'brouillon modèle', 'Le brouillon du modele doit etre conserve');
      } finally {
        app.closeMealManagement(false);
        doc.getElementById('modele-manager').open = false;
        resetApp(app);
      }
    });

    await runCase('Utiliser un repas depuis la gestion affiche la saisie chargee', async () => {
      resetApp(app);
      app.fetchModeles = async () => [
        { id: 'a', nom: 'Repas A', repas: [{ name: 'aliment A', grammes: '100', insulin: '2' }], bonus: '' },
        { id: 'b', nom: 'Repas B', repas: [{ name: 'aliment B', grammes: '150', insulin: '5' }], bonus: '+1' }
      ];
      await app.refreshModeles();
      const manager = doc.getElementById('modele-manager');
      manager.open = true;
      try {
        app.fetchEntries = async () => [];
        for (const mode of ['modele', 'custom', 'bolus', 'resucrage', 'manual', 'menu', 'bilan']) {
          resetApp(app);
          app.setMealMode('modele');
          const select = doc.getElementById('meal-preset-select');
          select.value = 'a';
          app.selectMealPreset();
          if (mode !== 'modele' && mode !== 'bilan') app.setMealMode(mode);
          if (mode === 'bilan') doc.querySelector('.tab[onclick*="rapport"]').click();
          app.openMealManagement();
          doc.querySelector('#modele-items [data-modele-id="b"]').click();
          const use = doc.querySelector('#modele-items button[aria-label="Utiliser Repas B"]');
          app.confirm = () => false;
          use.click();
          assertEqual(doc.getElementById('meal-management-view').hidden, false, 'Refuser doit conserver la gestion ouverte');
          assertEqual(app.collectData().repas.includes('aliment A'), true, 'Refuser doit conserver le repas precedent');
          app.confirm = () => true;
          use.click();
          assertEqual(doc.getElementById('meal-management-view').hidden, true, 'Confirmer doit fermer la gestion');
          assertEqual(doc.getElementById('tab-saisie').classList.contains('active'), true, 'Le repas doit etre charge dans l’onglet saisie');
          assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 3 / 5', 'Le repas doit etre affiche a l’etape 3');
          assertEqual(doc.getElementById('meal-manual').hidden, false, 'Le repas charge doit etre affiche dans Manuel');
          assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'aliment B', 'Le repas affiche doit etre celui charge');
          assertEqual(doc.querySelector('#meal-list input[type="number"]').value, '150', 'La quantite affichee doit correspondre au repas charge');
          assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '5', 'La dose affichee doit correspondre au repas charge');
          assertEqual(doc.getElementById('total-insulin').textContent, '6 U', 'Le total affiche doit inclure le bonus du repas charge');
          assertEqual(app.collectData().repas.includes('aliment B'), true, 'Le repas affiche doit correspondre aux donnees enregistrees');
          assertEqual(doc.getElementById('quick-modele-status').textContent.includes('Vérifiez'), true, 'La verification des doses doit etre rappelee');
        }
      } finally {
        app.confirm = () => true;
        doc.getElementById('tab-saisie-button').click();
        manager.open = false;
        resetApp(app);
      }
    });

    await runCase('Dialogues de confirmation et de saisie', async () => {
      const stubs = { confirmAction: app.confirmAction, promptAction: app.promptAction, showNotice: app.showNotice };
      const frameStyle = appFrame.style.cssText;
      const dialog = doc.getElementById('app-dialog');
      const cancel = doc.getElementById('app-dialog-cancel');
      const confirm = doc.getElementById('app-dialog-confirm');
      const field = doc.getElementById('app-dialog-input-field');
      const input = doc.getElementById('app-dialog-input');
      const originalSaveModele = app.saveModele, originalFetchModeles = app.fetchModeles, originalDeleteModele = app.deleteModele;
      const closeWith = async action => {
        const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
        action();
        await closed;
      };
      Object.assign(app, realDialogActions);
      appFrame.style.display = 'block';
      appFrame.style.width = '320px';
      try {
        doc.getElementById('glycemie').value = '120';
        doc.getElementById('reset-icon').click();
        assertEqual(dialog.open, true, 'La reinitialisation doit ouvrir un dialogue');
        assertEqual(confirm.textContent, 'Réinitialiser', 'L’action destructive doit etre explicite');
        assertEqual(doc.activeElement, cancel, 'Une confirmation doit donner le focus a Annuler');
        assertEqual(app.getComputedStyle(field).display, 'none', 'Une confirmation ne doit pas montrer le champ de saisie');
        await closeWith(() => cancel.click());
        assertEqual(doc.getElementById('glycemie').value, '120', 'Annuler doit conserver les donnees');
        doc.getElementById('reset-icon').click();
        await closeWith(() => confirm.click());
        assertEqual(doc.getElementById('glycemie').value, '', 'Confirmer doit reinitialiser le formulaire');

        let accepted = false, cancelled = false;
        app.confirmAction('Tester', () => { accepted = true; }, {}, () => { cancelled = true; });
        await closeWith(() => dialog.dispatchEvent(new app.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        assertEqual(accepted, false, 'Fermer le dialogue ne doit jamais confirmer');
        assertEqual(cancelled, true, 'Fermer le dialogue doit annuler');

        let entered = '';
        app.promptAction('Nom du repas type calculé', value => { entered = value; });
        assertEqual(doc.activeElement, input, 'La saisie du nom doit recevoir le focus');
        input.value = '   ';
        input.dispatchEvent(new app.Event('input', { bubbles: true }));
        confirm.click();
        assertEqual(dialog.open, true, 'Un nom vide ne doit pas fermer la saisie');
        input.value = 'Repas exemple';
        input.dispatchEvent(new app.Event('input', { bubbles: true }));
        await closeWith(() => confirm.click());
        assertEqual(entered, 'Repas exemple', 'Le nom saisi doit etre transmis');
        app.showNotice('Premier message');
        app.showNotice('Second message');
        assertEqual(doc.getElementById('app-dialog-message').textContent, 'Premier message', 'Les messages doivent rester ordonnes');
        await closeWith(() => confirm.click());
        assertEqual(doc.getElementById('app-dialog-message').textContent, 'Second message', 'Un message en attente doit rester visible');
        assertEqual(cancel.hidden, true, 'Une notification ne doit pas afficher Annuler');
        await closeWith(() => confirm.click());

        let saved;
        app.saveModele = async data => { saved = data; };
        app.fetchModeles = async () => [{ id: 'dialog-test', ...saved }];
        const name = doc.querySelector('#meal-list input[type="text"]');
        name.value = 'pomme';
        name.dispatchEvent(new app.Event('input', { bubbles: true }));
        app.saveAsModele();
        input.value = 'Repas enregistré';
        input.dispatchEvent(new app.Event('input', { bubbles: true }));
        await closeWith(() => confirm.click());
        await new Promise(resolve => setTimeout(resolve, 0));
        assertEqual(saved.nom, 'Repas enregistré', 'Confirmer doit enregistrer le nom saisi');
        assertEqual(dialog.open, true, 'La reussite doit etre affichee dans un dialogue');
        await closeWith(() => confirm.click());
        name.value = 'autre repas';
        name.dispatchEvent(new app.Event('input', { bubbles: true }));
        app.useModele('dialog-test');
        await closeWith(() => cancel.click());
        assertEqual(name.value, 'autre repas', 'Annuler le remplacement doit conserver la saisie');
        app.useModele('dialog-test');
        await closeWith(() => confirm.click());
        assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'pomme', 'Confirmer doit charger le repas type calculé');
        let deleted = false;
        app.deleteModele = async () => { deleted = true; };
        app.fetchModeles = async () => deleted ? [] : [{ id: 'dialog-test', ...saved }];
        app.deleteSelectedModele('dialog-test');
        await closeWith(() => cancel.click());
        assertEqual(deleted, false, 'Annuler la suppression doit conserver le repas type calculé');
        app.deleteSelectedModele('dialog-test');
        assertEqual(confirm.textContent, 'Supprimer', 'La suppression doit afficher une action explicite');
        await closeWith(() => confirm.click());
        await new Promise(resolve => setTimeout(resolve, 0));
        assertEqual(deleted, true, 'La suppression doit attendre la confirmation');
      } finally {
        if (dialog.open) await closeWith(() => dialog.close('cancel'));
        app.saveModele = originalSaveModele;
        app.fetchModeles = originalFetchModeles;
        app.deleteModele = originalDeleteModele;
        Object.assign(app, stubs);
        appFrame.style.cssText = frameStyle;
        resetApp(app);
      }
    });

    await runCase('Champs de saisie sur petit ecran', () => {
      const frameStyle = appFrame.style.cssText;
      try {
        appFrame.style.display = 'block';
        appFrame.style.height = '667px';
        for (const id of ['date', 'time', 'insuline-lente']) {
          assertEqual(doc.querySelector(`label[for="${id}"]`).control, doc.getElementById(id), 'Chaque libelle doit etre associe a son champ');
        }
        assertEqual(doc.querySelector('[aria-labelledby="bonus-label"]').getAttribute('role'), 'group', 'Le compteur doit etre associe a son libelle');
        for (const width of [320, 360, 375]) {
          appFrame.style.width = `${width}px`;
          const logo = doc.querySelector('header .logo').getBoundingClientRect();
          const title = doc.querySelector('header h1').getBoundingClientRect();
          const manage = doc.getElementById('meal-management-button').getBoundingClientRect();
          const reset = doc.getElementById('reset-icon').getBoundingClientRect();
          assertEqual(logo.right <= title.left && title.right <= manage.left && manage.right <= reset.left, true, 'Les elements de l’en-tete ne doivent pas se chevaucher');
          assertEqual(manage.width, 44, 'Le bouton de gestion doit rester compact');
          assertEqual(manage.width >= 44 && manage.height >= 44 && reset.width >= 44 && reset.height >= 44, true, 'Les actions de l’en-tete doivent rester tactiles');
          assertEqual(doc.querySelector('#meal-management-button svg').getBoundingClientRect().width, 24, 'L’icone de gestion doit etre plus grande');
          assertEqual(reset.right <= app.innerWidth, true, 'Les actions doivent tenir sur mobile');
          const row = doc.querySelector('.date-time-row');
          const date = doc.getElementById('date').getBoundingClientRect();
          const time = doc.getElementById('time').getBoundingClientRect();
          const bounds = row.getBoundingClientRect();
          assertEqual(date.top, time.top, 'La date et l’heure doivent rester sur la meme ligne sur mobile');
          assertEqual(date.left >= bounds.left - 1 && date.right <= time.left && time.right <= bounds.right + 1, true, 'La date et l’heure doivent rester dans leur carte sans se chevaucher');
          assertEqual(time.width >= 130, true, 'Le champ heure doit laisser de la place au format 12 heures');
          for (const button of doc.querySelectorAll('#step-1 .step-nav button')) {
            const rect = button.getBoundingClientRect();
            assertEqual(rect.bottom <= app.innerHeight, true, 'Les boutons de la premiere etape doivent etre visibles sur un ecran de 667 pixels de haut');
            assertEqual(rect.height >= 44, true, 'Les boutons doivent conserver une zone tactile suffisante');
          }
        }
        assertEqual(app.getComputedStyle(doc.querySelector('.quick-save-hint')).color, 'rgb(155, 165, 189)', 'Le texte d’aide doit rester lisible');
        assertEqual(app.getComputedStyle(doc.querySelector('.meal-header span')).color, 'rgb(155, 165, 189)', 'Le libelle des aliments doit rester lisible');
        for (const id of ['reset-icon', 'mic-activite', 'mic-notes', 'mic-quick-food']) {
          const style = app.getComputedStyle(doc.getElementById(id));
          assertEqual(style.width, '44px', 'La zone tactile doit mesurer 44 pixels de large');
          assertEqual(style.height, '44px', 'La zone tactile doit mesurer 44 pixels de haut');
        }
      } finally {
        appFrame.style.cssText = frameStyle;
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

    await runCase('Reinitialisation depuis l’en-tete', async () => {
      resetApp(app);
      const button = doc.getElementById('reset-icon');
      const glycemie = doc.getElementById('glycemie');
      assertEqual(button.classList.contains('visible'), true, 'La reinitialisation doit etre visible en saisie');
      glycemie.value = '120';
      doc.querySelector('#step-1 .step-next-btn').click();
      app.confirm = () => false;
      button.click();
      assertEqual(glycemie.value, '120', 'Annuler la confirmation doit conserver les donnees');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Annuler doit conserver l’etape actuelle');
      app.confirm = () => true;
      button.click();
      assertEqual(glycemie.value, '', 'Confirmer doit effacer les donnees');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Confirmer doit revenir a la premiere etape');
      app.fetchEntries = async () => [];
      doc.querySelector('.tab[onclick*="rapport"]').click();
      assertEqual(button.classList.contains('visible'), false, 'La reinitialisation doit etre masquee dans le bilan');
      assertEqual(doc.getElementById('refresh-icon').classList.contains('visible'), true, 'L’actualisation du bilan doit rester disponible');
      doc.querySelector('.tab[onclick*="saisie"]').click();
      assertEqual(button.classList.contains('visible'), true, 'La reinitialisation doit reapparaitre en saisie');
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    await runCase('Navigation et gestion sans glycémie', () => {
      resetApp(app);
      const glycemie = doc.getElementById('glycemie');
      const reportValidity = glycemie.reportValidity;
      let reports = 0;
      glycemie.reportValidity = () => { reports++; return false; };
      try {
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Une glycemie vide ne doit pas bloquer la navigation');
        doc.querySelector('#step-2 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 3 / 5', 'La gestion doit etre accessible sans glycemie');
        doc.getElementById('meal-management-button').click();
        assertEqual(doc.getElementById('meal-management-view').hidden, false, 'Le menu de gestion doit pouvoir s’ouvrir');
        app.closeMealManagement();
        app.goStep(1);
        glycemie.value = '10';
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Une glycemie hors limites ne doit pas bloquer la navigation');
        assertEqual(reports, 0, 'La validation ne doit pas interrompre la navigation');
        app.goStep(1);
        glycemie.value = '120';
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Une glycemie valide doit permettre la navigation');
      } finally {
        glycemie.reportValidity = reportValidity;
      }
    });

    await runCase('Resume depuis la premiere etape', async () => {
      resetApp(app);
      const glycemie = doc.getElementById('glycemie');
      const quickButton = doc.getElementById('quick-submit-btn');
      const fullButton = doc.getElementById('submit-btn');
      assertEqual(quickButton.textContent, '↗ Enregistrer *', 'Le bouton doit signaler la precision');
      const reportValidity = glycemie.reportValidity;
      let saveCalls = 0;
      let savedData;
      let resolveSave;
      app.saveEntry = data => {
        saveCalls++;
        savedData = data;
        return new Promise(resolve => { resolveSave = resolve; });
      };
      let reports = 0;
      glycemie.reportValidity = () => { reports++; return false; };
      quickButton.click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le resume doit rester accessible sans glycemie');
      assertEqual(doc.getElementById('entry-summary').textContent.includes('Non renseignée · Requise pour enregistrer'), true, 'Le resume doit signaler la glycemie manquante');
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une glycemie vide doit bloquer l’enregistrement');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'L’enregistrement doit revenir a la glycemie manquante');
      glycemie.value = '10';
      quickButton.click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Une glycemie hors limites ne doit pas bloquer le resume');
      assertEqual(doc.getElementById('entry-summary').textContent.includes('Valeur invalide'), true, 'Le resume doit signaler une glycemie hors limites');
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une glycemie hors limites doit bloquer l’enregistrement');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'L’enregistrement doit revenir a la glycemie invalide');
      assertEqual(reports, 2, 'Le message de validation doit etre affiche seulement a l’enregistrement');
      glycemie.reportValidity = reportValidity;
      glycemie.value = '125';
      doc.querySelector('.trend-btn[data-val="Stable"]').click();
      doc.getElementById('notes').value = 'Note déjà saisie';
      quickButton.click();
      assertEqual(saveCalls, 0, 'Le raccourci ne doit pas enregistrer avant confirmation');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le raccourci doit ouvrir le resume');
      if (!doc.getElementById('entry-summary').textContent.includes('Note déjà saisie')) {
        throw new Error('Le resume doit inclure les autres donnees deja saisies.');
      }
      doc.querySelector('#step-5 .step-back-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Retour doit revenir a l’etape de depart');
      quickButton.click();
      fullButton.click();
      assertEqual(saveCalls, 1, 'Seul le bouton final doit enregistrer');
      assertEqual(quickButton.disabled, true, 'Le raccourci doit etre bloque pendant l’envoi');
      assertEqual(doc.getElementById('activity-submit-btn').disabled, true, 'Le second raccourci doit etre bloque pendant l’envoi');
      assertEqual(fullButton.disabled, true, 'Le bouton final doit etre bloque pendant l’envoi');
      assertEqual(doc.getElementById('new-entry-btn').disabled, true, 'Une nouvelle saisie doit attendre la fin de l’envoi');
      await app.submitData();
      assertEqual(saveCalls, 1, 'Un second envoi simultane doit etre refuse');
      resolveSave();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(doc.getElementById('new-entry-btn').disabled, false, 'Une nouvelle saisie doit etre possible des la fin de l’envoi');
      assertEqual(savedData.glycemie, '125', 'La glycemie doit etre enregistree');
      assertEqual(savedData.tendance, 'Stable', 'La tendance doit etre conservee');
      assertEqual(savedData.notes, 'Note déjà saisie', 'Les autres donnees verifiees doivent etre conservees');
      assertEqual(savedData.repas, '', 'Une mesure seule ne doit pas contenir de repas');
      assertEqual(savedData.total_insuline, 0, 'Une mesure seule ne doit pas contenir de dose rapide');
      assertEqual(doc.getElementById('status-msg').classList.contains('ok'), true, 'La reussite doit etre visible depuis la saisie');
      resetApp(app);
      assertEqual(quickButton.textContent, '↗ Enregistrer *', 'La precision doit rester apres la reinitialisation');

      glycemie.value = '125';
      quickButton.click();
      app.saveEntry = async () => { throw new Error('test'); };
      await app.submitData();
      assertEqual(doc.getElementById('status-msg').classList.contains('err'), true, 'Une erreur doit etre visible depuis la saisie');
      assertEqual(quickButton.disabled, false, 'Une erreur doit permettre de reessayer');
      assertEqual(doc.getElementById('new-entry-btn').disabled, false, 'Une erreur doit permettre une nouvelle saisie');
      assertEqual(glycemie.value, '125', 'Une erreur doit conserver la mesure');
      resetApp(app);
    });

    await runCase('Choix rapide du repas et retour au menu', async () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      app.goStep(3);
      app.fetchModeles = async () => [
        { id: 'midi', nom: 'Midi', repas: [{ name: 'pates cuites', grammes: '160', insulin: '5' }], bonus: '+1' },
        { id: 'soir', nom: 'Soir', repas: [{ name: 'riz blanc cuit', grammes: '100', insulin: '3' }], bonus: '' },
        { id: 'invalide', nom: 'Invalide', repas: [{ name: 'repas', insulin: '0x10' }] }
      ];
      app.fetchCustomFoods = async () => [{ id: 'sushi', name: 'sushi maison', portion: '8 pièces', dose: 4.5 }];
      await app.refreshModeles();
      await app.loadCustomFoods();
      assertEqual(doc.getElementById('meal-mode-menu').hidden, false, 'Le menu de choix doit etre affiche par defaut');
      assertEqual(doc.getElementById('meal-manual').hidden, true, 'La saisie manuelle doit etre masquee au depart');
      const bolusButton = doc.querySelector('#meal-mode-menu button[onclick*="startBolusOnly"]');
      assertEqual(bolusButton.textContent, 'Bolus seul (Hyper)', 'Le choix rapide doit etre present');
      bolusButton.click();
      assertEqual(doc.getElementById('meal-bolus-only').hidden, false, 'Le choix rapide doit ouvrir le compteur bolus seul');
      assertEqual(doc.getElementById('meal-manual').hidden, true, 'Le mode bolus seul ne doit pas afficher les aliments');
      doc.getElementById('bolus-only-plus').click();
      doc.getElementById('bolus-only-plus').click();
      assertEqual(doc.getElementById('bonus').value, '2', 'Le compteur doit synchroniser le bolus');
      assertEqual(app.collectData().repas, '', 'Le bolus seul ne doit pas enregistrer d’aliment');
      assertEqual(app.collectData().total_insuline, 2, 'Le bolus seul doit devenir le total');
      doc.querySelector('#meal-bolus-only .meal-mode-return').click();
      doc.getElementById('bonus').value = '';
      app.updateTotal();
      assertEqual(doc.querySelector('#meal-mode-menu button[onclick*="modele"]').textContent, 'Repas type calculé', 'Le choix doit etre nomme repas type calculé');
      doc.querySelector('#meal-mode-menu button[onclick*="modele"]').click();
      assertEqual(doc.getElementById('meal-preset-label').textContent, 'Choisir un repas type calculé', 'La liste doit utiliser le nouveau nom');
      const select = doc.getElementById('meal-preset-select');
      select.value = 'midi';
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(doc.getElementById('meal-preset-details').hidden, false, 'Le detail du modele doit etre visible');
      assertEqual(doc.getElementById('meal-prepared-dose-note').hidden, true, 'Un repas sans portion preparee ne doit pas afficher le rappel');
      if (!doc.getElementById('meal-preset-summary').textContent.includes('pates cuites · 160 g · 5 U')) {
        throw new Error('Le resume doit montrer les aliments, quantites et doses du modele.');
      }
      assertEqual(doc.getElementById('meal-preset-bonus').textContent, '+1 U', 'Le bonus du modele doit etre conserve');
      assertEqual(doc.getElementById('meal-preset-total').textContent, '6 U', 'Le total du modele doit inclure son bonus');
      const bonus = doc.getElementById('bonus');
      doc.getElementById('meal-preset-bonus-minus').click();
      doc.getElementById('meal-preset-bonus-minus').click();
      doc.getElementById('meal-preset-bonus-minus').click();
      assertEqual(doc.getElementById('bonus').value, '-2', 'Le bonus rapide doit synchroniser la saisie manuelle');
      assertEqual(app.collectData().total_insuline, 3, 'Le bonus rapide doit modifier les donnees enregistrees');
      select.value = 'invalide';
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(select.value, 'midi', 'Un modele invalide ne doit pas remplacer le choix precedent');
      if (!doc.getElementById('meal-preset-status').textContent.includes('invalides')) {
        throw new Error('Un modele invalide doit etre signale.');
      }
      app.confirm = () => false;
      select.value = 'soir';
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(select.value, 'midi', 'Annuler le remplacement doit restaurer le choix precedent');
      assertEqual(app.collectData().total_insuline, 3, 'Annuler doit conserver le repas et son bonus');
      const frameDisplay = appFrame.style.display;
      appFrame.style.display = 'block';
      try {
        doc.querySelector('.meal-preset-edit').click();
        assertEqual(doc.activeElement.id, 'meal-list-heading', 'Le raccourci doit amener aux aliments a modifier');
      } finally {
        appFrame.style.display = frameDisplay;
      }
      assertEqual(doc.getElementById('meal-manual').hidden, false, 'Le raccourci doit ouvrir directement le mode manuel');
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'pates cuites', 'Le raccourci doit conserver le repas type calculé');
      assertEqual(doc.querySelector('#meal-list input[type="number"]').value, '160', 'Le raccourci doit conserver la quantite');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '5', 'Le raccourci doit conserver la dose');
      assertEqual(doc.getElementById('bonus').value, '-2', 'Le raccourci doit conserver le bonus modifie');
      doc.querySelector('#meal-manual .meal-mode-return').click();
      if (!doc.getElementById('meal-current-summary').textContent.includes('pates cuites')) {
        throw new Error('Le menu doit indiquer que la saisie est conservee.');
      }
      doc.querySelector('#meal-mode-menu button[onclick*="custom"]').click();
      select.value = 'sushi';
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(select.value, '', 'Annuler doit laisser le repas precedent sans choisir l’aliment');
      assertEqual(app.collectData().total_insuline, 3, 'Le refus ne doit pas modifier la dose precedente');
      app.confirm = () => true;
      select.value = 'sushi';
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      if (!doc.getElementById('meal-preset-summary').textContent.includes('sushi maison · 8 pièces · 4.5 U')) {
        throw new Error('Le resume doit montrer la portion et la dose de l’aliment personnalise.');
      }
      const preparedNote = doc.getElementById('meal-prepared-dose-note');
      assertEqual(preparedNote.hidden, false, 'Le detail du repas prepare doit afficher le rappel');
      assertEqual(preparedNote.textContent.includes('ne recalcule pas'), true, 'Le rappel doit expliquer que la dose ne change pas automatiquement');
      assertEqual(bonus.value, '', 'Un nouvel aliment ne doit pas reutiliser le bonus precedent');
      doc.getElementById('meal-preset-bonus-plus').click();
      assertEqual(app.collectData().total_insuline, 5.5, 'Le bonus doit s’appliquer a la dose personnalisee');
      doc.querySelector('.meal-preset-edit').click();
      assertEqual(doc.getElementById('meal-manual').hidden, false, 'Le raccourci doit aussi fonctionner pour un repas prepare');
      const insulin = doc.querySelector('#meal-list input[type="number"]:last-of-type');
      assertEqual(insulin.value, '4.5', 'La dose doit etre conservee dans le mode manuel');
      assertEqual(app.collectData().repas.includes('[portion : 8 pièces]'), true, 'La portion doit etre conservee dans le mode manuel');
      assertEqual(doc.getElementById('bonus').value, '1', 'Le bonus du repas prepare doit etre conserve');
      const portion = doc.querySelector('#meal-list input[id^="meal-portion-"]');
      assertEqual(portion.value, '8 pièces', 'La portion du repas prepare doit etre editable');
      const portionNote = doc.getElementById(portion.getAttribute('aria-describedby'));
      assertEqual(portionNote.textContent.includes('ne recalcule pas'), true, 'Le champ portion doit etre associe au rappel');
      portion.value = '10 pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '4.5', 'Modifier la portion ne doit pas recalculer la dose');
      insulin.value = '6';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.querySelector('#meal-manual .meal-mode-return').click();
      doc.querySelector('#meal-mode-menu button[onclick*="custom"]').click();
      if (!doc.getElementById('meal-preset-summary').textContent.includes('6 U')) {
        throw new Error('Revenir au menu doit conserver les modifications manuelles.');
      }
      assertEqual(doc.getElementById('meal-preset-total').textContent, '7 U', 'Le total doit rester synchronise');
      app.renderEntrySummary();
      if (!doc.getElementById('entry-summary').textContent.includes('sushi maison [portion : 10 pièces]: 6U')) {
        throw new Error('Le recapitulatif final doit conserver la portion et la dose modifiee.');
      }
      resetApp(app);
      app.clearCustomFoods();
    });

    await runCase('Compteur du bolus seul', () => {
      resetApp(app);
      app.startBolusOnly();
      const dose = doc.getElementById('bolus-only');
      const minus = doc.getElementById('bolus-only-minus');
      const plus = doc.getElementById('bolus-only-plus');
      assertEqual(dose.tagName, 'OUTPUT', 'La dose ne doit pas etre saisissable au clavier');
      assertEqual(dose.textContent, '0 U', 'Le bolus doit commencer a zero');
      assertEqual(minus.disabled, true, 'Le minimum doit etre zero');
      plus.click();
      plus.click();
      assertEqual(dose.textContent, '2 U', 'Chaque appui sur plus doit ajouter une unite');
      assertEqual(app.collectData().total_insuline, 2, 'Le total doit correspondre au compteur');
      minus.click();
      assertEqual(dose.textContent, '1 U', 'Moins doit retirer une unite');
      minus.click();
      minus.click();
      assertEqual(dose.textContent, '0 U', 'Le compteur ne doit pas descendre sous zero');
      assertEqual(app.collectData().total_insuline, 0, 'Le total doit rester a zero au minimum');
      plus.click();
      app.setMealMode('menu');
      app.confirm = () => false;
      app.startBolusOnly();
      assertEqual(app.collectData().total_insuline, 1, 'Refuser le remplacement doit conserver la dose');
      assertEqual(doc.getElementById('meal-mode-menu').hidden, false, 'Refuser doit conserver le menu');
      app.confirm = () => true;
      app.startBolusOnly();
      assertEqual(dose.textContent, '0 U', 'Confirmer une nouvelle saisie doit initialiser a zero');
      assertEqual(app.collectData().total_insuline, 0, 'Le total doit suivre la reinitialisation');
      resetApp(app);
    });

    await runCase('Bolus et malus des repas restent synchronises et non negatifs', async () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      app.goStep(3);
      app.setMealMode('manual');
      const insulin = doc.querySelector('#meal-list input[type="number"]:last-of-type');
      insulin.value = '2.5';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      const minus = doc.getElementById('bonus-minus');
      minus.click();
      minus.click();
      assertEqual(doc.getElementById('bonus').value, '-2', 'Le malus doit etre autorise par pas de 1 U');
      assertEqual(doc.getElementById('bonus-output').textContent, '-2 U', 'Le compteur manuel doit afficher le malus');
      assertEqual(doc.getElementById('meal-preset-bonus').textContent, '-2 U', 'Le compteur rapide doit etre synchronise');
      assertEqual(doc.getElementById('total-insulin').textContent, '0.5 U', 'Le total doit conserver les doses decimales');
      assertEqual(minus.disabled, true, 'Le compteur doit bloquer un malus qui rendrait le total negatif');
      insulin.value = '1';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.getElementById('bonus-status').textContent.includes('négatif'), true, 'Une reduction de dose doit signaler un total negatif sans modifier le malus');
      app.alert = () => {};
      app.goStep(4);
      assertEqual(doc.getElementById('step-3').classList.contains('active'), true, 'Un total negatif doit empecher de continuer');
      let saved = false;
      app.saveEntry = async () => { saved = true; };
      await app.submitData();
      assertEqual(saved, false, 'Un total negatif ne doit pas etre enregistre');
      doc.getElementById('bonus-plus').click();
      assertEqual(doc.getElementById('total-insulin').textContent, '0 U', 'Augmenter le malus doit permettre de corriger un total negatif');
      app.goStep(4);
      assertEqual(doc.getElementById('step-4').classList.contains('active'), true, 'Un total corrige doit permettre de continuer');
      resetApp(app);
    });

    await runCase('Corrections historiques decimales ou invalides', async () => {
      resetApp(app);
      app.fetchModeles = async () => [
        { id: 'fraction', nom: 'Fraction', repas: [{ name: 'repas', insulin: '2.5' }], bonus: '-0.5' },
        { id: 'incorrect', nom: 'Invalide', repas: [{ name: 'repas', insulin: '2' }], bonus: '2abc' }
      ];
      await app.refreshModeles();
      app.setMealMode('modele');
      const select = doc.getElementById('meal-preset-select');
      select.value = 'fraction';
      app.selectMealPreset();
      assertEqual(doc.getElementById('meal-preset-bonus').textContent, '-0.5 U', 'Une correction decimale existante doit rester inchangee');
      assertEqual(app.bonusState('-0.3', [{ insulin: '0.1' }, { insulin: '0.2' }]).valid, true, 'La limite zero doit etre exacte avec des decimales');
      assertEqual(doc.getElementById('meal-preset-bonus-reset').hidden, false, 'Une correction decimale doit pouvoir etre remise explicitement a zero');
      doc.getElementById('meal-preset-bonus-plus').click();
      assertEqual(doc.getElementById('bonus').value, '0.5', 'Un pas de 1 U doit conserver la partie decimale');
      doc.getElementById('meal-preset-bonus-minus').click();
      assertEqual(doc.getElementById('bonus').value, '-0.5', 'Un aller-retour doit conserver exactement la correction');
      app.confirm = () => true;
      select.value = 'incorrect';
      app.selectMealPreset();
      assertEqual(doc.getElementById('bonus').value, '2abc', 'Une correction historique invalide ne doit pas etre modifiee silencieusement');
      assertEqual(doc.getElementById('meal-preset-total').textContent, '—', 'Une correction invalide ne doit pas donner un total trompeur');
      assertEqual(doc.getElementById('meal-preset-bonus-status').textContent.includes('invalide'), true, 'La correction invalide doit etre signalee');
      assertEqual(doc.getElementById('meal-preset-bonus-reset').hidden, false, 'La correction invalide doit pouvoir etre reinitialisee explicitement');
      doc.getElementById('meal-preset-bonus-reset').click();
      assertEqual(doc.getElementById('bonus').value, '0', 'La reinitialisation doit etre explicite');
      app.editModele('fraction');
      assertEqual(doc.getElementById('modele-editor-bonus-output').textContent, '-0.5 U', 'La gestion doit conserver la correction decimale');
      doc.getElementById('modele-editor-bonus-minus').click();
      assertEqual(doc.getElementById('modele-editor-bonus').value, '-1.5', 'La gestion doit utiliser le meme compteur');
      doc.getElementById('modele-editor-bonus-minus').click();
      assertEqual(doc.getElementById('modele-editor-bonus-minus').disabled, true, 'La gestion doit aussi empecher un total negatif');
      const editorDose = doc.querySelector('#modele-editor-meals input[type="number"]:last-of-type');
      editorDose.value = '1';
      editorDose.dispatchEvent(new app.Event('input', { bubbles: true }));
      let updated = false;
      app.updateModele = async () => { updated = true; };
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(updated, false, 'Le modele ne doit pas etre enregistre avec un total negatif');
      assertEqual(doc.getElementById('modele-editor-bonus-status').textContent.includes('négatif'), true, 'La gestion doit signaler un total devenu negatif');
      doc.getElementById('modele-editor-bonus-plus').click();
      doc.getElementById('modele-editor-bonus-plus').click();
      assertEqual(doc.getElementById('modele-editor-bonus-status').textContent, '', 'Le message doit disparaitre apres correction');
      resetApp(app);
    });

    await runCase('Chargement et nouvelles tentatives des choix rapides', async () => {
      resetApp(app);
      app.fetchModeles = async () => { throw new Error('test chargement modeles'); };
      try { await app.refreshModeles(); } catch (error) {
        assertEqual(error.message, 'test chargement modeles', 'L’erreur de chargement doit remonter');
      }
      app.setMealMode('modele');
      assertEqual(doc.getElementById('meal-preset-retry').hidden, false, 'Le rechargement des modeles doit etre propose');
      assertEqual(doc.getElementById('modele-retry').hidden, false, 'Le rechargement doit aussi etre propose dans Composer rapidement');
      if (!doc.getElementById('meal-preset-status').textContent.includes('impossible')) {
        throw new Error('L’erreur de chargement des modeles doit etre visible.');
      }
      app.fetchModeles = async () => [];
      await app.retryMealPreset();
      assertEqual(doc.getElementById('meal-preset-retry').hidden, true, 'La relance reussie doit masquer le bouton');
      if (!doc.getElementById('meal-preset-status').textContent.includes('Aucun repas type calculé')) {
        throw new Error('Une liste vide doit expliquer comment creer un repas type calculé.');
      }
      app.fetchCustomFoods = async () => [];
      await app.loadCustomFoods();
      app.setMealMode('custom');
      if (!doc.getElementById('meal-preset-status').textContent.includes('Aucun repas préparé')) {
        throw new Error('Une liste vide doit expliquer comment creer un repas prepare.');
      }
      resetApp(app);
      app.clearCustomFoods();
    });

    await runCase('Création de repas préparé depuis le choix rapide', async () => {
      resetApp(app);
      let stored = [];
      app.fetchCustomFoods = async () => stored.map(item => ({ ...item }));
      app.persistCustomFood = async () => { throw new Error('test sauvegarde rapide'); };
      await app.loadCustomFoods();
      doc.getElementById('glycemie').value = '120';
      app.goStep(3);
      const currentName = doc.querySelector('#meal-list input[type="text"]');
      currentName.value = 'repas actuel';
      currentName.dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.getElementById('bonus').value = '+2';
      app.updateTotal();
      const originalEntry = app.collectData().repas;
      app.setMealMode('custom');
      const create = doc.getElementById('meal-custom-create');
      assertEqual(create.hidden, false, 'La creation doit etre proposee quand la liste est vide');
      assertEqual(create.disabled, false, 'La creation doit etre disponible apres chargement');
      create.click();
      const creator = doc.getElementById('meal-custom-creator');
      assertEqual(creator.hidden, false, 'Le formulaire doit etre visible dans le choix rapide');
      assertEqual(creator.contains(doc.getElementById('custom-food-form')), true, 'Le formulaire partage doit etre dans le choix rapide');
      doc.getElementById('custom-food-name').value = 'plat du jour';
      doc.getElementById('custom-food-portion').value = 'une assiette';
      doc.getElementById('custom-food-dose').value = '4.5';
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(doc.getElementById('custom-food-status').textContent.includes('test sauvegarde rapide'), true, 'Une erreur doit etre visible dans le formulaire rapide');
      assertEqual(doc.getElementById('custom-food-name').value, 'plat du jour', 'Une erreur doit conserver le formulaire');
      app.persistCustomFood = async (id, data) => { stored.push({ id, ...data }); };
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(stored.length, 1, 'Le repas doit etre enregistre');
      assertEqual(stored[0].portion, 'une assiette', 'La portion saisie doit etre enregistree');
      assertEqual(stored[0].dose, 4.5, 'La dose saisie doit etre enregistree');
      assertEqual(doc.getElementById('custom-food-status').textContent.includes('Sélectionnez-le'), true, 'La suite doit etre indiquee');
      assertEqual(app.collectData().repas, originalEntry, 'La creation seule ne doit pas remplacer le repas courant');
      assertEqual(app.collectData().bonus, '+2', 'La creation seule doit conserver le bolus');
      const select = doc.getElementById('meal-preset-select');
      assertEqual(Array.from(select.options).some(option => option.value === stored[0].id), true, 'Le nouveau repas doit etre selectionnable immediatement');
      app.confirm = () => false;
      select.value = stored[0].id;
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(app.collectData().repas, originalEntry, 'Refuser le remplacement doit conserver la saisie');
      app.confirm = () => true;
      select.value = stored[0].id;
      select.dispatchEvent(new app.Event('change', { bubbles: true }));
      assertEqual(app.collectData().repas, 'plat du jour [portion : une assiette]: 4.5U', 'Le repas cree doit pouvoir etre utilise');
      doc.getElementById('custom-food-name').value = 'plat du soir';
      doc.getElementById('custom-food-portion').value = 'un bol';
      doc.getElementById('custom-food-dose').value = '3';
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(select.value, stored[0].id, 'Creer un autre repas doit conserver le choix precedent');
      assertEqual(app.collectData().repas, 'plat du jour [portion : une assiette]: 4.5U', 'Creer un autre repas ne doit pas modifier la saisie');
      doc.getElementById('custom-food-name').value = 'brouillon';
      doc.getElementById('meal-custom-close').click();
      assertEqual(doc.getElementById('custom-food-form-home').contains(doc.getElementById('custom-food-form')), true, 'Fermer doit rendre le formulaire au mode manuel');
      create.click();
      assertEqual(doc.getElementById('custom-food-name').value, 'brouillon', 'Fermer doit conserver un brouillon');
      app.setMealMode('manual');
      app.editCustomFood(stored[0].id);
      doc.getElementById('custom-food-portion').value = 'portion modifiée';
      app.setMealMode('custom');
      app.confirm = () => false;
      create.click();
      assertEqual(creator.hidden, true, 'Refuser doit conserver la modification en cours');
      assertEqual(doc.getElementById('custom-food-portion').value, 'portion modifiée', 'Refuser ne doit pas effacer les modifications');
      app.confirm = () => true;
      create.click();
      assertEqual(creator.hidden, false, 'Confirmer doit ouvrir la creation');
      assertEqual(doc.getElementById('custom-food-name').value, '', 'La creation ne doit pas modifier le repas precedent');
      app.setMealMode('manual');
      assertEqual(doc.getElementById('custom-food-form-home').contains(doc.getElementById('custom-food-form')), true, 'Le changement de mode doit rendre le formulaire au mode manuel');
      app.clearCustomFoods();
      resetApp(app);
    });

    await runCase('Modèles de resucrage et sélection sans calcul d’insuline', async () => {
      resetApp(app);
      let stored = [];
      let updatedFields;
      app.fetchResucrages = async () => stored.map(item => ({ ...item }));
      app.saveResucrage = async data => {
        stored.push({ id: 'hypo-1', ...data });
        return { id: 'hypo-1' };
      };
      app.updateResucrage = async (id, data) => {
        updatedFields = data;
        stored = stored.map(item => item.id === id ? { ...item, ...data } : item);
      };
      app.deleteResucrage = async id => { stored = stored.filter(item => item.id !== id); };
      await app.loadResucrages();
      doc.getElementById('resucrage-name').value = 'Jus initial';
      assertEqual(doc.getElementById('resucrage-portion'), null, 'La creation ne doit plus demander de portion');
      await app.createResucrage({ preventDefault() {} });
      assertEqual(stored[0].portion, undefined, 'Le nouveau modele ne doit pas enregistrer de portion');
      doc.querySelector('#resucrage-items .modele-item-toggle').click();
      assertEqual(doc.getElementById('resucrage-edit-portion'), null, 'La modification ne doit plus demander de portion');
      doc.getElementById('resucrage-edit-name').value = 'Jus';
      await app.editResucrage({ preventDefault() {} }, 'hypo-1');
      assertEqual(stored[0].name, 'Jus', 'La modification doit etre enregistree');
      stored.push({ id: 'hypo-2', name: 'Banane initiale', portion: 'une banane' });
      await app.loadResucrages();
      Array.from(doc.querySelectorAll('#resucrage-items .modele-item-toggle')).find(button => button.textContent === 'Banane initiale').click();
      assertEqual(doc.getElementById('resucrage-edit-form').textContent.includes('une banane'), true, 'La portion historique doit rester visible');
      doc.getElementById('resucrage-edit-name').value = 'Banane';
      await app.editResucrage({ preventDefault() {} }, 'hypo-2');
      assertEqual(stored[1].portion, 'une banane', 'Modifier un ancien modele doit conserver sa portion');
      assertEqual(Object.keys(updatedFields).join(','), 'name', 'La mise a jour ne doit pas ecraser la portion historique');
      await app.loadResucrages();

      doc.querySelector('#meal-list input[type="text"]').value = 'pomme';
      doc.querySelector('#meal-list input[type="text"]').dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.getElementById('bonus').value = '+2';
      app.updateTotal();
      app.setMealMode('resucrage');
      const choice = id => doc.querySelector(`#resucrage-choices button[data-model-id="${id}"]`);
      const selectedRows = () => doc.querySelectorAll('#resucrage-selected li');
      assertEqual(choice('hypo-1').textContent, 'Jus', 'Un nouveau modele doit afficher seulement son nom');
      assertEqual(choice('hypo-2').textContent, 'Banane · une banane', 'La portion historique doit rester visible');
      app.confirm = () => false;
      choice('hypo-1').click();
      assertEqual(app.collectData().bonus, '+2', 'Annuler doit conserver le bolus');
      assertEqual(selectedRows().length, 0, 'Annuler ne doit pas ajouter de resucrage');
      app.confirm = () => true;
      choice('hypo-1').click();
      assertEqual(app.collectData().repas, 'Resucrage - Jus [portion : 1 unité]: 0U', 'Le resucrage et sa quantite doivent figurer dans le journal');
      assertEqual(doc.querySelector('#meal-list .meal-prepared-note'), null, 'Un resucrage ne doit pas recevoir le rappel des repas prepares');
      assertEqual(app.collectData().bonus, '', 'Le bolus precedent doit etre remplace');
      assertEqual(app.collectData().total_insuline, 0, 'Le resucrage ne doit pas calculer de dose');
      app.confirm = () => { throw new Error('Une nouvelle confirmation ne doit pas etre demandee'); };
      choice('hypo-1').click();
      choice('hypo-2').click();
      assertEqual(selectedRows().length, 2, 'Plusieurs resucrages doivent pouvoir etre selectionnes');
      assertEqual(selectedRows()[0].textContent.includes('Jus : 2'), true, 'Chaque clic doit ajouter une portion');
      assertEqual(selectedRows()[1].textContent.includes('Banane : 1'), true, 'Le second modele doit commencer a une portion');
      selectedRows()[0].querySelector('[data-action="plus"]').click();
      selectedRows()[0].querySelector('[data-action="minus"]').click();
      assertEqual(app.collectData().repas, 'Resucrage - Jus [portion : 2 unités]: 0U | Resucrage - Banane [portion : 1 × une banane]: 0U', 'Les quantites et les portions historiques doivent etre enregistrees');
      selectedRows()[1].querySelector('[data-action="minus"]').click();
      assertEqual(selectedRows().length, 1, 'Une quantite nulle doit retirer la ligne');
      assertEqual(app.collectData().repas.includes('Banane'), false, 'La ligne retiree ne doit pas etre enregistree');
      app.setMealMode('menu');
      assertEqual(doc.getElementById('meal-current-summary').textContent.includes('2 unités'), true, 'Le menu doit conserver la quantite');
      app.setMealMode('resucrage');
      assertEqual(selectedRows()[0].textContent.includes('Jus : 2'), true, 'La quantite doit rester visible au retour');
      assertEqual(app.collectData().total_insuline, 0, 'Plusieurs portions ne doivent pas calculer de dose');
      selectedRows()[0].querySelector('[data-action="minus"]').click();
      selectedRows()[0].querySelector('[data-action="minus"]').click();
      assertEqual(selectedRows().length, 0, 'La derniere portion retiree doit effacer son compteur');
      assertEqual(app.collectData().repas, '', 'Retirer toutes les portions ne doit laisser aucun repas');
      choice('hypo-1').click();
      choice('hypo-1').click();
      const saveEntry = app.saveEntry;
      let savedEntry;
      try {
        app.saveEntry = async data => { savedEntry = data; };
        doc.getElementById('glycemie').value = '120';
        await app.submitData();
        assertEqual(savedEntry.repas, 'Resucrage - Jus [portion : 2 unités]: 0U', 'La quantite doit etre envoyee dans le journal');
      } finally {
        app.saveEntry = saveEntry;
        app.clearRecentFoods();
      }

      app.setMealMode('manual');
      const mealName = doc.querySelector('#meal-list input[type="text"]');
      mealName.value = 'banane';
      mealName.dispatchEvent(new app.Event('input', { bubbles: true }));
      const mealGrams = doc.querySelector('#meal-list input[type="number"]');
      mealGrams.value = '100';
      mealGrams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(app.collectData().total_insuline, 0, 'Modifier un resucrage ne doit pas declencher de calcul automatique');
      app.setMealMode('resucrage');
      assertEqual(selectedRows().length, 0, 'Une ligne modifiee manuellement ne doit pas garder un compteur obsolete');
      app.confirm = () => false;
      choice('hypo-1').click();
      assertEqual(app.collectData().repas.includes('banane'), true, 'Refuser le remplacement doit conserver la modification manuelle');
      app.confirm = () => true;
      app.setMealMode('manual');
      Array.from(doc.querySelectorAll('#resucrage-items .modele-item-toggle')).find(button => button.textContent === 'Jus').click();
      doc.getElementById('resucrage-edit-name').value = 'Jus modifié';
      app.confirm = () => false;
      Array.from(doc.querySelectorAll('#resucrage-items .modele-item-toggle')).find(button => button.textContent === 'Jus').click();
      assertEqual(doc.getElementById('resucrage-edit-name').value, 'Jus modifié', 'Refuser doit conserver le modele ouvert et ses modifications');
      app.confirm = () => true;
      doc.getElementById('resucrage-name').value = 'Autre';
      await app.createResucrage({ preventDefault() {} });
      assertEqual(stored.length, 2, 'Creer un modele ne doit pas effacer des modifications en cours');
      assertEqual(doc.getElementById('resucrage-edit-name').value, 'Jus modifié', 'Les modifications doivent rester affichées');
      app.updateResucrage = async () => { throw new Error('test echec'); };
      await app.editResucrage({ preventDefault() {} }, 'hypo-1');
      assertEqual(doc.getElementById('resucrage-edit-name').value, 'Jus modifié', 'Un echec doit conserver les modifications');
      assertEqual(doc.getElementById('resucrage-status').textContent.includes('test echec'), true, 'Un echec doit etre signale');
      app.confirm = () => false;
      await app.removeResucrage('hypo-1');
      assertEqual(stored.length, 2, 'Annuler doit conserver le modele');
      app.confirm = () => true;
      await app.removeResucrage('hypo-1');
      assertEqual(stored.length, 1, 'Confirmer doit supprimer le modele');
      assertEqual(app.collectData().total_insuline, 0, 'Supprimer le modele ne doit pas modifier la saisie');
      app.fetchResucrages = async () => { throw Object.assign(new Error('test chargement'), { code: 'permission-denied' }); };
      await app.loadResucrages();
      assertEqual(doc.getElementById('resucrage-choice-status').textContent.includes('règles de sécurité'), true, 'Une erreur de permission doit expliquer quoi vérifier');
      assertEqual(doc.getElementById('resucrage-retry').hidden, false, 'Une erreur de chargement doit proposer une nouvelle tentative');
      assertEqual(doc.getElementById('resucrage-choice-retry').hidden, false, 'La nouvelle tentative doit aussi etre accessible depuis le choix rapide');
      app.clearResucrages();
      resetApp(app);
    });

    await runCase('Tri alphabétique des modèles dans Gérer', async () => {
      resetApp(app);
      let modelRows = [
        { id: 'z', nom: 'Zèbre', repas: [{ name: 'repas', grammes: '100', insulin: '2' }], bonus: '' },
        { id: 'e', nom: 'Éclair', repas: [{ name: 'repas', grammes: '100', insulin: '2' }], bonus: '' },
        { id: 'a', nom: 'abricot', repas: [{ name: 'repas', grammes: '100', insulin: '2' }], bonus: '' },
        { id: 'b', nom: 'Banane', repas: [{ name: 'repas', grammes: '100', insulin: '2' }], bonus: '' }
      ];
      const originalOrder = modelRows.map(item => item.id).join(',');
      app.fetchModeles = async () => modelRows;
      app.updateModele = async (id, data) => {
        modelRows = modelRows.map(item => item.id === id ? { ...item, ...data } : item);
      };
      await app.refreshModeles();
      const mealNames = () => Array.from(doc.querySelectorAll('#modele-items .modele-item-toggle')).map(button => button.textContent).join(',');
      assertEqual(mealNames(), 'abricot,Banane,Éclair,Zèbre', 'Les repas doivent etre classes par nom en francais');
      assertEqual(modelRows.map(item => item.id).join(','), originalOrder, 'Le tri ne doit pas modifier l’ordre des donnees chargees');
      app.openMealManagement();
      app.editModele('e');
      doc.getElementById('modele-name').value = 'Ananas';
      doc.getElementById('modele-name').dispatchEvent(new app.Event('input', { bubbles: true }));
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(mealNames(), 'abricot,Ananas,Banane,Zèbre', 'Renommer doit repositionner le repas');
      assertEqual(modelRows.find(item => item.id === 'e').nom, 'Ananas', 'Le tri doit conserver la bonne cible de modification');

      let resucrageRows = [
        { id: 'z', name: 'Zeste' }, { id: 'e', name: 'Éclair' },
        { id: 'a', name: 'abricot' }, { id: 'b', name: 'Banane' }
      ];
      app.fetchResucrages = async () => resucrageRows;
      app.updateResucrage = async (id, data) => {
        resucrageRows = resucrageRows.map(item => item.id === id ? { ...item, ...data } : item);
      };
      await app.loadResucrages();
      const resucrageNames = () => Array.from(doc.querySelectorAll('#resucrage-items .modele-item-toggle')).map(button => button.textContent).join(',');
      assertEqual(resucrageNames(), 'abricot,Banane,Éclair,Zeste', 'Les modeles de resucrage doivent etre classes par nom');
      assertEqual(Array.from(doc.querySelectorAll('#resucrage-choices button')).map(button => button.textContent).join(','), 'Zeste,Éclair,abricot,Banane', 'Le tri de gestion ne doit pas changer l’ordre du choix rapide');
      Array.from(doc.querySelectorAll('#resucrage-items .modele-item-toggle')).find(button => button.textContent === 'Éclair').click();
      doc.getElementById('resucrage-edit-name').value = 'Ananas';
      await app.editResucrage({ preventDefault() {} }, 'e');
      assertEqual(resucrageNames(), 'abricot,Ananas,Banane,Zeste', 'Renommer doit repositionner le resucrage');
      assertEqual(resucrageRows.find(item => item.id === 'e').name, 'Ananas', 'La modification doit cibler le bon modele');
      app.clearResucrages();
      app.closeMealManagement();
      resetApp(app);
    });

    await runCase('Modification des repas types calculés sans modifier la saisie en cours', async () => {
      resetApp(app);
      let stored = [
        { id: 'midi', nom: 'Midi', repas: [{ name: 'sushi', portion: '8 pièces', grammes: '', insulin: '4.5' }, { name: 'pomme', grammes: '100', insulin: '2' }], bonus: '+1' },
        { id: 'soir', nom: 'Soir', repas: [{ name: 'pain', grammes: '50', insulin: '2' }], bonus: '' }
      ];
      app.fetchModeles = async () => stored;
      app.updateModele = async (id, data) => { stored = stored.map(item => item.id === id ? { ...item, ...data } : item); };
      app.deleteModele = async id => { stored = stored.filter(item => item.id !== id); };
      await app.refreshModeles();
      app.setMealMode('manual');
      app.openMealManagement();
      const manager = doc.getElementById('modele-manager');
      assertEqual(manager.closest('#meal-management-view') !== null, true, 'La gestion doit etre dans la vue de gestion dediee');
      assertEqual(manager.closest('.quick-foods'), null, 'La gestion ne doit plus etre cachee dans Composer rapidement');
      assertEqual(manager.open, false, 'La liste doit etre repliee par defaut');
      manager.open = true;
      assertEqual(doc.querySelectorAll('#modele-items [aria-expanded="true"]').length, 0, 'Les repas doivent etre replies au depart');
      doc.querySelector('#modele-items [data-modele-id="midi"]').click();
      assertEqual(doc.querySelector('#modele-items [data-modele-id="midi"]').getAttribute('aria-expanded'), 'true', 'Le repas choisi doit se deplier');
      doc.querySelector('#modele-items [data-modele-id="soir"]').click();
      assertEqual(doc.querySelector('#modele-items [data-modele-id="midi"]').getAttribute('aria-expanded'), 'false', 'Ouvrir un autre repas doit replier le premier');
      assertEqual(doc.querySelector('#modele-items [data-modele-id="soir"]').getAttribute('aria-expanded'), 'true', 'Le second repas doit etre deplie');
      doc.querySelector('#modele-items [data-modele-id="midi"]').click();
      const edit = doc.querySelector('#modele-items button[aria-label="Modifier Midi"]');
      doc.querySelector('#meal-list input[type="text"]').value = 'repas en cours';
      doc.querySelector('#meal-list input[type="text"]').dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.getElementById('bonus').value = '+3';
      app.alert = () => {};
      edit.click();
      assertEqual(doc.getElementById('modele-editor').hidden, false, 'Modifier doit ouvrir le formulaire dans la gestion');
      assertEqual(doc.getElementById('modele-editor').parentElement.querySelector('[data-modele-id="midi"]') !== null, true, 'Le formulaire doit etre dans le repas deplie');
      assertEqual(doc.querySelector('#modele-items button[aria-label="Utiliser Midi"]'), null, 'Les autres actions du repas doivent etre masquees pendant la modification');
      assertEqual(doc.querySelectorAll('#modele-editor-meals .meal-item').length, 2, 'Le formulaire doit charger tous les aliments');
      assertEqual(doc.getElementById('modele-editor-bonus').value, '+1', 'Le bonus du repas type calculé doit etre charge');
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'repas en cours', 'Modifier ne doit pas remplacer la saisie courante');
      assertEqual(doc.getElementById('bonus').value, '+3', 'Modifier ne doit pas remplacer son bonus');
      const modelName = doc.getElementById('modele-name');
      assertEqual(modelName.disabled, false, 'Le nom du repas type calculé doit etre modifiable');
      modelName.value = '   ';
      modelName.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.confirm = () => false;
      doc.querySelector('#modele-items [data-modele-id="soir"]').click();
      assertEqual(doc.querySelector('#modele-items [data-modele-id="midi"]').getAttribute('aria-expanded'), 'true', 'Refuser le changement doit laisser le repas en cours ouvert');
      assertEqual(modelName.value, '   ', 'Refuser le changement doit conserver la saisie non enregistree');
      doc.querySelector('#modele-items [data-modele-id="midi"]').click();
      assertEqual(doc.getElementById('modele-editor').hidden, false, 'Refuser de replier doit conserver le formulaire');
      await app.refreshModeles();
      assertEqual(modelName.value, '   ', 'Un rechargement de la liste doit conserver le brouillon');
      assertEqual(doc.getElementById('modele-editor').parentElement.querySelector('[data-modele-id="midi"]') !== null, true, 'Le brouillon doit rester dans son repas apres rechargement');
      app.cancelModeleEditor();
      assertEqual(doc.getElementById('modele-editor').hidden, false, 'Modifier seulement le nom doit proteger contre une annulation involontaire');
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(doc.getElementById('modele-editor-status').textContent.includes('nom du repas type calculé'), true, 'Un nom vide doit etre refuse');
      assertEqual(stored[0].nom, 'Midi', 'Un nom invalide ne doit pas etre enregistre');
      app.confirm = () => true;
      doc.querySelector('#modele-items [data-modele-id="soir"]').click();
      assertEqual(doc.getElementById('modele-editor').hidden, true, 'Confirmer le changement doit fermer le formulaire');
      assertEqual(doc.querySelector('#modele-items [data-modele-id="soir"]').getAttribute('aria-expanded'), 'true', 'Confirmer doit ouvrir le nouveau repas');
      doc.querySelector('#modele-items [data-modele-id="midi"]').click();
      doc.querySelector('#modele-items button[aria-label="Modifier Midi"]').click();
      modelName.value = '  Midi spécial  ';
      modelName.dispatchEvent(new app.Event('input', { bubbles: true }));
      const insulin = doc.querySelector('#modele-editor-meals input[type="number"]:last-of-type');
      insulin.value = '6';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      const portion = doc.querySelector('#modele-editor-meals input[id^="meal-portion-"]');
      portion.value = '10 | pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(doc.getElementById('modele-editor-status').textContent.includes('portions'), true, 'Une portion invalide ne doit pas etre enregistree');
      portion.value = '10 pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '6', 'Modifier la portion ne doit pas recalculer la dose');
      const grams = doc.querySelectorAll('#modele-editor-meals .meal-item')[1].querySelector('input[type="number"]');
      grams.value = '160';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelectorAll('#modele-editor-meals .meal-item')[1].querySelector('input[type="number"]:last-of-type').value, '2', 'Un ancien nom ambigu doit conserver la dose enregistree');
      app.addModeleEditorMeal();
      let extra = doc.querySelector('#modele-editor-meals .meal-item:last-child');
      let extraDose = extra.querySelector('input[type="number"]:last-of-type');
      extraDose.value = '2';
      extraDose.dispatchEvent(new app.Event('input', { bubbles: true }));
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(doc.getElementById('modele-editor-status').textContent.includes('nom de chaque aliment'), true, 'Une ligne incomplete doit empecher l’enregistrement');
      extra.querySelector('button').click();
      assertEqual(doc.querySelectorAll('#modele-editor-meals .meal-item').length, 2, 'Un aliment du formulaire doit pouvoir etre retire');
      app.addModeleEditorMeal();
      extra = doc.querySelector('#modele-editor-meals .meal-item:last-child');
      const extraName = extra.querySelector('input[type="text"]');
      extraName.value = 'fromage';
      extraName.dispatchEvent(new app.Event('input', { bubbles: true }));
      extraDose = extra.querySelector('input[type="number"]:last-of-type');
      extraDose.value = '2';
      extraDose.dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.getElementById('modele-editor-bonus').value = '-1';
      doc.getElementById('modele-editor-bonus').dispatchEvent(new app.Event('input', { bubbles: true }));
      app.confirm = () => false;
      app.cancelModeleEditor();
      assertEqual(doc.getElementById('modele-editor').hidden, false, 'Refuser l’annulation doit conserver les modifications');
      app.updateModele = async () => { throw new Error('test mise à jour'); };
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(doc.getElementById('modele-editor-status').textContent.includes('Impossible de mettre à jour'), true, 'Une erreur de mise a jour doit etre signalee dans le formulaire');
      assertEqual(insulin.value, '6', 'Une erreur doit conserver les modifications dans le formulaire');
      assertEqual(modelName.value, '  Midi spécial  ', 'Une erreur doit conserver le nom saisi');
      app.updateModele = async (id, data) => { stored = stored.map(item => item.id === id ? { ...item, ...data } : item); };
      doc.getElementById('modele-form').requestSubmit();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(stored[0].nom, 'Midi spécial', 'Le nom modifie doit etre enregistre sans espaces superflus');
      assertEqual(stored[0].id, 'midi', 'Renommer doit conserver le meme repas type calculé');
      assertEqual(stored[0].repas[0].insulin, '6', 'La dose modifiee doit etre enregistree');
      assertEqual(stored[0].repas[0].portion, '10 pièces', 'La portion modifiee doit etre enregistree');
      assertEqual(stored[0].repas[1].name, 'pomme', 'Les autres aliments doivent etre conserves');
      assertEqual(stored[0].repas[1].insulin, '2', 'La dose de l’ancien nom doit etre conservee');
      assertEqual(stored[0].repas[2].name, 'fromage', 'Un aliment ajoute doit etre enregistre');
      assertEqual(stored[0].bonus, '-1', 'Le bonus modifie doit etre enregistre');
      assertEqual(doc.getElementById('modele-editor').hidden, true, 'Le formulaire doit se fermer apres enregistrement');
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'repas en cours', 'Enregistrer ne doit pas changer la saisie courante');
      app.confirm = () => false;
      doc.querySelector('#modele-items button[aria-label="Utiliser Midi spécial"]').click();
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'repas en cours', 'Refuser le remplacement doit conserver la saisie');
      app.confirm = () => true;
      doc.querySelector('#modele-items button[aria-label="Utiliser Midi spécial"]').click();
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 3, 'Utiliser doit charger le repas type calculé enregistre');
      assertEqual(doc.getElementById('bonus').value, '-1', 'Utiliser doit charger le bonus enregistre');
      app.editModele('midi');
      assertEqual(doc.getElementById('modele-name').value, 'Midi spécial', 'Le nouveau nom doit etre retrouve apres rechargement');
      await app.deleteSelectedModele('midi');
      assertEqual(stored.length, 1, 'La suppression doit retirer uniquement le repas type calculé choisi');
      assertEqual(doc.getElementById('modele-editor').hidden, true, 'Supprimer le repas type calculé doit fermer son formulaire');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '6', 'La suppression ne doit pas effacer le repas en cours');
      manager.open = false;
      resetApp(app);
    });

    await runCase('Enregistrer une variante comme nouveau repas type calculé', async () => {
      resetApp(app);
      let stored = [{
        id: 'original', nom: 'Déjeuner', bonus: '+1',
        repas: [
          { name: 'Pomme, chair et peau, crue', grammes: '100', insulin: '7', portion: '' },
          { name: 'plat maison', grammes: '', insulin: '4', portion: 'une portion' }
        ]
      }];
      const original = JSON.stringify(stored[0]);
      let saveCalls = 0, updateCalls = 0;
      app.fetchModeles = async () => stored;
      app.updateModele = async () => { updateCalls++; };
      app.saveModele = async () => { saveCalls++; throw new Error('test copie'); };
      await app.refreshModeles();
      const currentName = doc.querySelector('#meal-list input[type="text"]');
      currentName.value = 'repas en cours';
      currentName.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.openMealManagement();
      app.editModele('original');
      const name = doc.getElementById('modele-name');
      const copyButton = doc.getElementById('modele-editor-copy');
      const status = doc.getElementById('modele-editor-status');
      const event = { preventDefault() {} };
      await app.saveModeleEdits(event, true);
      assertEqual(status.textContent.includes('nom différent'), true, 'La variante doit avoir un nom different de l’original');
      assertEqual(saveCalls, 0, 'Un nom identique ne doit pas creer de modele');

      name.value = '  Déjeuner léger  ';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      const grams = doc.querySelector('#modele-editor-meals .meal-item input[type="number"]');
      grams.value = '160';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.getElementById('modele-editor-bonus-plus').click();
      app.addModeleEditorMeal();
      const extra = doc.querySelector('#modele-editor-meals .meal-item:last-child');
      const extraGrams = extra.querySelector('input[type="number"]');
      extraGrams.value = '40';
      extraGrams.dispatchEvent(new app.Event('input', { bubbles: true }));
      await app.saveModeleEdits(event, true);
      assertEqual(status.textContent.includes('nom de chaque aliment'), true, 'Une ligne incomplete doit aussi bloquer la copie');
      assertEqual(saveCalls, 0, 'Une variante invalide ne doit pas etre creee');
      extra.querySelector('.rm-btn').click();
      await app.saveModeleEdits(event, true);
      assertEqual(status.textContent.includes('Impossible d’enregistrer le nouveau'), true, 'Une erreur de creation doit etre visible');
      assertEqual(name.value, '  Déjeuner léger  ', 'Une erreur doit conserver le brouillon');
      assertEqual(JSON.stringify(stored[0]), original, 'Une erreur ne doit pas modifier l’original');

      let finishSave;
      const waitForSave = new Promise(resolve => { finishSave = resolve; });
      app.saveModele = async data => {
        saveCalls++;
        await waitForSave;
        stored = stored.concat({ id: 'copie', ...data });
      };
      copyButton.click();
      assertEqual(copyButton.disabled, true, 'La creation doit bloquer les clics multiples');
      await app.saveModeleEdits(event, true);
      assertEqual(saveCalls, 2, 'Une seconde creation ne doit pas demarrer pendant la sauvegarde');
      finishSave();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(stored.length, 2, 'La variante doit creer un nouveau modele');
      assertEqual(JSON.stringify(stored[0]), original, 'La variante ne doit pas modifier l’original');
      assertEqual(updateCalls, 0, 'La copie ne doit jamais mettre a jour l’original');
      assertEqual(stored[1].nom, 'Déjeuner léger', 'Le nom de la variante doit etre conserve sans espaces superflus');
      assertEqual(stored[1].repas[0].grammes, '160', 'La variante doit conserver la quantite modifiee');
      assertEqual(stored[1].repas[0].insulin, 2, 'La variante doit conserver la dose estimee modifiee');
      assertEqual(stored[1].repas[1].portion, 'une portion', 'La variante doit conserver les portions');
      assertEqual(stored[1].bonus, '2', 'La variante doit conserver le bolus modifie');
      assertEqual(doc.querySelectorAll('#modele-items .modele-item-toggle').length, 2, 'La liste doit afficher les deux modeles');
      assertEqual(doc.getElementById('modele-editor').hidden, true, 'Le formulaire doit se fermer apres creation');
      assertEqual(currentName.value, 'repas en cours', 'La copie ne doit pas modifier la saisie en cours');
      app.closeMealManagement();
      resetApp(app);
    });

    await runCase('Recherche Ciqual dans la gestion des repas types', async () => {
      resetApp(app);
      let stored = [{ id: 'test-ciqual', nom: 'Repas test', repas: [{ name: 'pomme', grammes: '100', insulin: '7' }], bonus: '' }];
      app.fetchModeles = async () => stored;
      app.updateModele = async (id, data) => { stored = [{ id, ...data }]; };
      await app.refreshModeles();
      const currentName = doc.querySelector('#meal-list input[type="text"]');
      currentName.value = 'repas en cours';
      currentName.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.openMealManagement();
      app.editModele('test-ciqual');
      const row = doc.querySelector('#modele-editor-meals .meal-item');
      const name = row.querySelector('input[type="text"]');
      const dose = row.querySelector('input[type="number"]:last-of-type');
      const suggestions = row.querySelector('.meal-food-suggestions');
      assertEqual(dose.value, '7', 'Ouvrir un ancien repas ne doit pas recalculer la dose');
      name.value = 'pomme';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      const appleName = 'Pomme, chair et peau, crue';
      const apple = Array.from(suggestions.querySelectorAll('button')).find(button => button.textContent === appleName);
      if (!apple || suggestions.hidden) throw new Error('La recherche doit proposer la pomme Ciqual dans la ligne.');
      assertEqual(dose.value, '7', 'La recherche seule ne doit pas attribuer une valeur');
      name.dispatchEvent(new app.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assertEqual(suggestions.hidden, true, 'Echap doit fermer les suggestions');
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      Array.from(suggestions.querySelectorAll('button')).find(button => button.textContent === appleName).click();
      assertEqual(name.value, appleName, 'La selection doit renseigner le nom Ciqual complet');
      assertEqual(row.querySelector('.carb-hint').textContent.includes('11.6g gluc./100g'), true, 'La valeur doit venir de Ciqual');
      assertEqual(dose.value, '1', 'La quantite existante doit utiliser la valeur selectionnee');

      app.addModeleEditorMeal();
      const added = doc.querySelector('#modele-editor-meals .meal-item:last-child');
      const addedName = added.querySelector('input[type="text"]');
      const addedDose = added.querySelector('input[type="number"]:last-of-type');
      const addedSuggestions = added.querySelector('.meal-food-suggestions');
      addedName.value = 'aliment introuvable xyz';
      addedName.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(addedSuggestions.hidden, true, 'Une recherche sans resultat ne doit rien selectionner');
      addedDose.value = '6';
      addedDose.dispatchEvent(new app.Event('input', { bubbles: true }));
      addedName.value = 'crepe sarasin';
      addedName.dispatchEvent(new app.Event('input', { bubbles: true }));
      const galette = Array.from(addedSuggestions.querySelectorAll('button')).find(button => button.textContent.startsWith('Galette de sarrasin, nature'));
      if (!galette) throw new Error('Les synonymes doivent fonctionner dans la gestion.');
      galette.click();
      assertEqual(addedDose.value, '', 'Une ancienne dose doit etre retiree si la nouvelle quantite est vide');
      const grams = added.querySelector('input[type="number"]');
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(addedDose.value, '4', 'La galette selectionnee doit utiliser sa valeur Ciqual');
      await app.saveModeleEdits({ preventDefault() {} });
      assertEqual(stored[0].repas[0].name, appleName, 'Le nom Ciqual doit etre enregistre dans le repas type');
      assertEqual(stored[0].repas[1].insulin, 4, 'La dose calculee doit etre enregistree');
      assertEqual(currentName.value, 'repas en cours', 'La gestion ne doit pas modifier la saisie en cours');
      app.closeMealManagement();
      resetApp(app);
    });

    await runCase('Composition rapide des aliments', () => {
      resetApp(app);
      const search = doc.getElementById('quick-food-search');
      search.value = 'pomme';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      const appleName = 'Pomme, chair et peau, crue';
      const apple = Array.from(doc.querySelectorAll('.quick-food-btn')).find(button => button.textContent === '+ ' + appleName);
      if (!apple) throw new Error('La recherche doit proposer la pomme.');
      apple.click();
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'La ligne vide doit etre reutilisee');
      const name = doc.querySelector('#meal-list input[type="text"]');
      const grams = doc.querySelector('#meal-list input[type="number"]');
      assertEqual(name.value, appleName, 'L’aliment choisi doit etre ajoute');
      if (!doc.querySelector('.carb-hint').textContent.includes('11.6g gluc./100g')) {
        throw new Error('La selection exacte de pomme ne doit pas utiliser les glucides de la pomme de terre.');
      }
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '1', 'La quantite doit utiliser le calcul existant');
      apple.click();
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 2, 'Ajouter un second aliment ne doit pas remplacer le premier');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '1', 'La dose existante doit rester intacte');
      search.value = 'aliment introuvable xyz';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      if (!doc.getElementById('quick-food-list').textContent.includes('Aucun aliment')) {
        throw new Error('Une recherche sans resultat doit permettre la saisie manuelle.');
      }
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
    });

    await runCase('Recherche locale Ciqual et galette de sarrasin', () => {
      resetApp(app);
      const search = doc.getElementById('quick-food-search');
      const galette = 'Galette de sarrasin, nature, souple (à garnir) préemballée';
      for (const query of ['crêpe de sarrasin', 'crepe sarasin', 'blé noir', 'sarrasin galette']) {
        search.value = query;
        search.dispatchEvent(new app.Event('input', { bubbles: true }));
        const found = Array.from(doc.querySelectorAll('#quick-food-list .quick-food-btn'))
          .some(button => button.textContent === '+ ' + galette);
        assertEqual(found, true, 'La recherche doit proposer la galette Ciqual pour ' + query);
      }
      const button = Array.from(doc.querySelectorAll('#quick-food-list .quick-food-btn'))
        .find(item => item.textContent === '+ ' + galette);
      button.click();
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, galette, 'La selection doit conserver le nom precis');
      assertEqual(doc.querySelector('.carb-hint').textContent.includes('30.5g gluc./100g'), true, 'La valeur Ciqual doit correspondre a la galette selectionnee');
      const grams = doc.querySelector('#meal-list input[type="number"]');
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '4', 'La valeur selectionnee doit alimenter le calcul existant');
      assertEqual(app.lookupCarbs('pomme'), null, 'Un ancien nom ambigu ne doit pas recevoir de valeur arbitraire');
      assertEqual(app.lookupCarbs('Galette de sarrasin, nature, souple'), null, 'Un nom Ciqual incomplet ne doit pas etre considere comme exact');
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      resetApp(app);
    });

    await runCase('Recherche et utilisation des repas types calculés', async () => {
      resetApp(app);
      let stored = [
        { id: 'midi', nom: 'Déjeuner pomme', repas: [{ name: 'pomme', grammes: '100', insulin: '2', portion: 'une pomme' }], bonus: '+1' },
        { id: 'soir', nom: 'Pomme', repas: [{ name: 'riz', grammes: '150', insulin: '4' }], bonus: '-1' },
        { id: 'invalid', nom: 'Pomme invalide', repas: [{ name: 'riz', insulin: 'incorrect' }] }
      ];
      app.fetchModeles = async () => stored;
      const search = doc.getElementById('quick-food-search');
      search.value = 'POMME';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      await app.refreshModeles();
      const results = () => Array.from(doc.querySelectorAll('#quick-food-list .quick-modele-btn'));
      assertEqual(results().length, 3, 'Les repas types calculés doivent apparaitre sans etre confondus avec les aliments');
      assertEqual(doc.querySelector('#quick-food-list .quick-food-btn:not(.quick-modele-btn)').textContent.toLowerCase().includes('pomme'), true, 'Les aliments doivent rester accessibles');
      assertEqual(results()[0].textContent, 'Repas type calculé : Déjeuner pomme', 'Le type doit etre visible dans le resultat');

      results()[2].click();
      assertEqual(doc.getElementById('quick-modele-status').textContent.includes('invalides'), true, 'Un repas type calculé invalide doit etre signale pres de la recherche');
      results()[0].click();
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'pomme', 'La selection doit charger les aliments');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '2', 'La dose enregistree doit etre conservee');
      assertEqual(doc.getElementById('bonus').value, '+1', 'Le bonus du repas type calculé doit etre charge');
      assertEqual(app.collectData().repas.includes('[portion : une pomme]'), true, 'La portion enregistree doit etre conservee');
      const grams = doc.querySelector('#meal-list input[type="number"]');
      grams.value = '300';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '2', 'Une dose par portion ne doit pas etre recalculee meme pour un aliment connu');
      assertEqual(doc.getElementById('quick-modele-status').textContent.includes('Vérifiez'), true, 'La verification des doses doit etre rappelee');
      app.confirm = () => false;
      results()[1].click();
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'pomme', 'Refuser le remplacement doit conserver le repas');
      assertEqual(doc.getElementById('bonus').value, '+1', 'Refuser le remplacement doit conserver le bonus');
      app.confirm = () => true;
      results()[1].click();
      assertEqual(doc.querySelector('#meal-list input[type="text"]').value, 'riz', 'Confirmer doit charger le repas choisi');
      assertEqual(doc.getElementById('bonus').value, '-1', 'Confirmer doit charger son bonus');

      search.value = 'dejeuner';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(results().length, 1, 'La recherche doit ignorer les accents');
      stored = [{ ...stored[0], nom: 'Repas renommé' }];
      await app.refreshModeles();
      assertEqual(results().length, 0, 'Un rechargement doit retirer les anciens noms');
      search.value = 'renomme';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(results().length, 1, 'Un repas renomme doit etre trouvable');
      stored = [];
      await app.refreshModeles();
      assertEqual(results().length, 0, 'Un repas supprime ne doit plus etre propose');

      let resolveFetch;
      app.fetchModeles = () => new Promise(resolve => { resolveFetch = resolve; });
      const pending = app.refreshModeles();
      assertEqual(doc.getElementById('quick-modele-status').textContent.includes('Chargement'), true, 'La recherche doit indiquer le chargement des repas types calculés');
      assertEqual(results().length, 0, 'Aucun ancien repas ne doit etre selectionnable pendant le chargement');
      resolveFetch(stored);
      await pending;
      app.fetchModeles = async () => { throw new Error('test recherche repas types calculés'); };
      try { await app.refreshModeles(); } catch (error) {
        assertEqual(error.message, 'test recherche repas types calculés', 'L’erreur de chargement doit remonter');
      }
      assertEqual(doc.getElementById('quick-modele-status').textContent.includes('Impossible'), true, 'Une erreur doit etre visible pres de la recherche');
      assertEqual(doc.getElementById('quick-modele-retry').hidden, false, 'La recherche doit proposer de reessayer');
      stored = [{ id: 'repas', nom: 'Repas renommé', repas: [{ name: 'riz', insulin: '4' }] }];
      app.fetchModeles = async () => stored;
      await app.retryModeles();
      assertEqual(results().length, 1, 'Reessayer doit actualiser les resultats');
      assertEqual(doc.getElementById('quick-modele-retry').hidden, true, 'Reessayer doit masquer le bouton apres succes');
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(results().length, 0, 'Les repas types calculés ne doivent pas encombrer les suggestions sans recherche');
      resetApp(app);
    });

    await runCase('Dictee de la recherche d’aliment', () => {
      resetApp(app);
      const original = app.SpeechRecognition;
      let recognition;
      app.SpeechRecognition = function () {
        recognition = this;
        this.start = () => {};
        this.stop = () => this.onend();
      };
      try {
        const search = doc.getElementById('quick-food-search');
        const mic = doc.getElementById('mic-quick-food');
        assertEqual(doc.querySelectorAll('#meal-list .mic-btn').length, 0, 'Les micros des lignes de repas doivent etre retires');
        search.value = 'ancienne recherche';
        mic.click();
        assertEqual(recognition.continuous, false, 'La recherche vocale doit utiliser une dictee courte');
        assertEqual(mic.classList.contains('recording'), true, 'La dictee en cours doit etre visible');
        assertEqual(mic.querySelector('use').getAttribute('href'), '#icon-stop', 'La dictee doit proposer l’arret');
        assertEqual(mic.getAttribute('aria-pressed'), 'true', 'L’etat de la dictee doit etre accessible');
        recognition.onresult({ resultIndex: 0, results: [[{ transcript: ' banane ' }]] });
        assertEqual(search.value, 'banane', 'La dictee doit remplacer la recherche precedente');
        if (!Array.from(doc.querySelectorAll('.quick-food-btn')).some(button => button.textContent === '+ Banane, chair sans peau, crue')) {
          throw new Error('La dictee doit actualiser les resultats de recherche.');
        }
        recognition.onerror({ error: 'not-allowed' });
        if (!doc.getElementById('quick-food-status').textContent.includes('not-allowed')) {
          throw new Error('Une erreur de dictee doit etre signalee.');
        }
        assertEqual(mic.classList.contains('recording'), false, 'Le micro doit revenir a son etat initial apres une erreur');
        assertEqual(mic.querySelector('use').getAttribute('href'), '#icon-mic', 'L’icone du micro doit revenir apres une erreur');
        assertEqual(mic.getAttribute('aria-pressed'), 'false', 'L’arret de la dictee doit etre accessible');
        mic.click();
        mic.click();
        assertEqual(mic.querySelector('use').getAttribute('href'), '#icon-mic', 'Arreter la dictee doit restaurer le micro');
        assertEqual(mic.getAttribute('aria-pressed'), 'false', 'La dictee arretee doit etre indiquee');
      } finally {
        app.SpeechRecognition = original;
        doc.getElementById('quick-food-search').value = '';
        app.renderQuickFoods();
      }
    });

    await runCase('Aliment personnalise et dose par portion', async () => {
      resetApp(app);
      let stored = [];
      app.fetchCustomFoods = async () => stored;
      app.persistCustomFood = async (id, food) => {
        stored = stored.filter(item => item.id !== id).concat({ id, ...food });
      };
      app.removeCustomFood = async id => { stored = stored.filter(item => item.id !== id); };
      await app.loadCustomFoods();
      doc.getElementById('custom-food-name').value = 'sushi bytel';
      doc.getElementById('custom-food-portion').value = 'une boîte de 8 pièces';
      doc.getElementById('custom-food-dose').value = '4.5';
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(stored.length, 1, 'L’aliment personnalise doit etre enregistre');
      assertEqual(stored[0].dose, 4.5, 'La dose personnelle doit etre conservee');
      await app.loadCustomFoods();
      assertEqual(doc.querySelector('#custom-food-items .custom-food-item span').textContent, 'sushi bytel', 'La liste doit afficher seulement le nom du repas');
      const suggestion = doc.querySelector('.quick-food-btn');
      assertEqual(suggestion.textContent, '+ sushi bytel', 'La suggestion doit afficher uniquement le nom');
      if (!suggestion.getAttribute('aria-label').includes('une boîte de 8 pièces')) {
        throw new Error('La portion doit rester accessible pour la suggestion.');
      }
      const search = doc.getElementById('quick-food-search');
      search.value = 'sushi';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      const custom = Array.from(doc.querySelectorAll('.quick-food-btn')).find(button => button.textContent.includes('sushi bytel'));
      if (!custom || custom.textContent !== '+ sushi bytel' || !custom.getAttribute('aria-label').includes('4.5 unités')) {
        throw new Error('Le resultat doit afficher le nom et conserver la dose dans son libelle accessible.');
      }
      custom.click();
      const name = doc.querySelector('#meal-list input[type="text"]');
      const grams = doc.querySelector('#meal-list input[type="number"]');
      const insulin = doc.querySelector('#meal-list input[type="number"]:last-of-type');
      const portion = doc.querySelector('#meal-list input[id^="meal-portion-"]');
      assertEqual(insulin.value, '4.5', 'La dose enregistree doit etre pre-remplie');
      assertEqual(portion.value, 'une boîte de 8 pièces', 'La portion ajoutee depuis la recherche doit etre editable');
      portion.value = 'une boîte de 10 pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '4.5', 'Modifier la portion ne doit pas recalculer la dose');
      assertEqual(app.collectData().repas.includes('[portion : une boîte de 10 pièces]'), true, 'Le journal doit recevoir la portion modifiee');
      assertEqual(stored[0].portion, 'une boîte de 8 pièces', 'La modification ne doit pas changer le repas enregistre');
      portion.value = '  ';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(portion.checkValidity(), false, 'La portion associee a la dose ne doit pas etre vide');
      portion.value = '10 | pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(portion.checkValidity(), false, 'Une portion contenant un separateur doit etre refusee');
      assertEqual(portion.parentElement.textContent.includes('Évitez'), true, 'La raison doit etre visible pres de la portion');
      let savedEntry = false, prompted = false;
      const originalSaveEntry = app.saveEntry, originalPrompt = app.prompt;
      app.saveEntry = async () => { savedEntry = true; };
      app.prompt = () => { prompted = true; return 'Repas'; };
      doc.getElementById('glycemie').value = '120';
      try {
        await app.submitData();
        await app.saveAsModele();
        assertEqual(savedEntry, false, 'Une portion invalide ne doit pas etre enregistree dans le journal');
        assertEqual(prompted, false, 'Une portion invalide ne doit pas etre enregistree comme repas type calculé');
      } finally {
        app.saveEntry = originalSaveEntry;
        app.prompt = originalPrompt;
      }
      portion.value = 'une boîte de 8 pièces';
      portion.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(portion.checkValidity(), true, 'Corriger la portion doit permettre l’enregistrement');
      grams.value = '200';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '4.5', 'Une dose par portion ne doit pas etre recalculee selon le poids');
      if (!app.collectData().repas.includes('[portion : une boîte de 8 pièces]')) {
        throw new Error('La portion doit figurer dans le recapitulatif et le journal.');
      }
      const savedMeal = app.collectData().repas;
      app.fetchEntries = async () => [{ date: '2026-01-03', heure: '12:00', repas: savedMeal }];
      await app.loadRecentFoods();
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelectorAll('.quick-food-btn').length, 1, 'Un aliment personnalise recent ne doit pas apparaitre en double');
      const report = doc.createElement('div');
      report.innerHTML = app.renderMealBlock('<b>aliment</b> [portion : <i>8 pieces</i>]: 2U', '', 2);
      assertEqual(report.querySelector('b, i'), null, 'Les noms et portions personnalises doivent rester du texte dans le bilan');
      assertEqual(report.querySelector('.meal-report-total').textContent.trim(), '2U Apidra', 'Le total doit preciser l’insuline Apidra');
      assertEqual(report.querySelector('.meal-report-total use').getAttribute('href'), '#icon-syringe', 'Le total doit afficher l’icone d’injection');
      report.innerHTML = app.renderMealBlock('aliment: 0U', '', 0);
      doc.body.appendChild(report);
      const zeroInsulin = report.querySelector('.meal-report-total');
      assertEqual(zeroInsulin.textContent.trim(), '0 U', 'Une dose nulle doit afficher 0 U');
      assertEqual(app.getComputedStyle(zeroInsulin).color, 'rgb(122, 127, 154)', 'Une dose nulle doit rester grise');
      report.remove();
      name.value = 'sushi';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '', 'Changer le nom doit retirer la dose de l’aliment personnalise');
      assertEqual(app.collectData().repas.includes('portion :'), false, 'Changer le nom doit retirer la portion personnalisee');
      name.value = 'sush';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '', 'Un nom incomplet ne doit pas produire de dose par correspondance approximative');
      resetApp(app);
      doc.querySelector('.quick-food-btn').click();
      let model;
      app.prompt = () => 'Repas sushi';
      app.alert = () => {};
      app.saveModele = async data => { model = data; };
      app.fetchModeles = async () => [{ id: 'sushi-model', ...model }];
      await app.saveAsModele();
      app.useModele('sushi-model');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '4.5', 'Le modele doit conserver la dose choisie');
      assertEqual(doc.querySelector('#meal-list input[id^="meal-portion-"]').value, 'une boîte de 8 pièces', 'Un repas type calculé doit rendre sa portion editable');
      if (!app.collectData().repas.includes('[portion : une boîte de 8 pièces]')) {
        throw new Error('Le modele doit conserver la portion associee a la dose.');
      }
      app.editCustomFood(stored[0].id);
      assertEqual(doc.getElementById('custom-food-portion').value, 'une boîte de 8 pièces', 'La portion doit rester visible dans le formulaire de modification');
      assertEqual(doc.getElementById('custom-food-dose').value, '4.5', 'La dose doit rester visible dans le formulaire de modification');
      doc.getElementById('custom-food-dose').value = '0';
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(stored[0].dose, 0, 'Une dose nulle doit pouvoir etre enregistree');
      await app.loadCustomFoods();
      assertEqual(doc.querySelector('.quick-food-btn').getAttribute('aria-label').includes('0 unités'), true, 'La modification doit persister au rechargement');
      await app.deleteCustomFood(stored[0].id);
      assertEqual(stored.length, 0, 'La suppression doit retirer l’aliment enregistre');
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.clearCustomFoods();
    });

    await runCase('Repas préparé historique portant un nom Ciqual', async () => {
      resetApp(app);
      let stored = [{ id: 'legacy', name: 'Pomme, chair et peau, crue', portion: 'une portion', dose: 4 }];
      app.fetchCustomFoods = async () => stored;
      app.persistCustomFood = async (id, food) => { stored = [{ id, ...food }]; };
      await app.loadCustomFoods();
      const search = doc.getElementById('quick-food-search');
      search.value = 'Pomme, chair et peau, crue';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      const buttons = Array.from(doc.querySelectorAll('#quick-food-list .quick-food-btn'));
      const custom = buttons.find(button => button.textContent.endsWith('(repas préparé)'));
      const ciqual = buttons.find(button => button.textContent.endsWith('(Ciqual)'));
      if (!custom || !ciqual) throw new Error('Les deux aliments doivent etre distingues dans la recherche.');
      custom.click();
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '4', 'Le repas prepare doit conserver sa dose');
      resetApp(app);
      ciqual.click();
      const grams = doc.querySelector('#meal-list input[type="number"]');
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '1', 'La selection Ciqual doit utiliser sa propre valeur');
      app.editCustomFood('legacy');
      doc.getElementById('custom-food-dose').value = '5';
      await app.saveCustomFood({ preventDefault() {} });
      assertEqual(stored[0].dose, 5, 'Le repas historique doit rester modifiable sans changer son nom');
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      app.clearCustomFoods();
      resetApp(app);
    });

    await runCase('Erreur de sauvegarde d’un aliment personnalise', async () => {
      app.fetchCustomFoods = async () => [];
      app.persistCustomFood = async () => { throw new Error('test'); };
      await app.loadCustomFoods();
      doc.getElementById('custom-food-name').value = 'aliment maison';
      doc.getElementById('custom-food-portion').value = 'une portion';
      doc.getElementById('custom-food-dose').value = '2';
      await app.saveCustomFood({ preventDefault() {} });
      if (!doc.getElementById('custom-food-status').textContent.includes('Impossible d’enregistrer')) {
        throw new Error('Une erreur de sauvegarde doit etre signalee.');
      }
      assertEqual(doc.querySelectorAll('#custom-food-items .custom-food-item').length, 0, 'Une sauvegarde echouee ne doit pas ajouter l’aliment');
      assertEqual(doc.getElementById('custom-food-name').value, 'aliment maison', 'Le formulaire doit etre conserve pour reessayer');
      app.fetchCustomFoods = async () => { throw new Error('test chargement'); };
      await app.loadCustomFoods();
      assertEqual(doc.getElementById('custom-food-save').disabled, true, 'La sauvegarde doit etre bloquee si le chargement echoue');
      assertEqual(doc.getElementById('custom-food-retry').hidden, false, 'Le chargement doit pouvoir etre relance');
      if (!doc.getElementById('custom-food-status').textContent.includes('Impossible de charger')) {
        throw new Error('Une erreur de chargement doit etre signalee.');
      }
      app.clearCustomFoods();
    });

    await runCase('Aliments recents du journal', async () => {
      app.clearRecentFoods();
      app.fetchEntries = async () => [
        { date: '2026-01-01', heure: '12:00', repas: 'riz blanc cuit (100g): 3U' },
        { date: '2026-01-02', heure: '12:00', repas: 'pomme (80g): 1U' }
      ];
      await app.loadRecentFoods();
      const buttons = doc.querySelectorAll('.quick-food-btn');
      assertEqual(buttons[0].textContent, '+ pomme', 'L’aliment le plus recent doit apparaitre en premier');
      assertEqual(buttons[1].textContent, '+ riz blanc cuit', 'Les quantites ne doivent pas figurer dans les suggestions');
      resetApp(app);
      buttons[0].click();
      assertEqual(doc.querySelector('#meal-list input[type="number"]').value, '', 'Une suggestion recente ne doit pas reutiliser la quantite');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '', 'Une suggestion recente ne doit pas reutiliser la dose');
      resetApp(app);
      app.rememberRecentFoods(['pain']);
      doc.querySelector('.quick-food-btn').click();
      const grams = doc.querySelector('#meal-list input[type="number"]');
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '', 'Un aliment recent sans correspondance exacte ne doit pas produire de dose automatique');
      const insulin = doc.querySelector('#meal-list input[type="number"]:last-of-type');
      insulin.value = '4';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      grams.value = '150';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(insulin.value, '4', 'Modifier la quantite d’un ancien nom inconnu doit conserver la dose saisie');
      assertEqual(doc.querySelector('.carb-hint').textContent.includes('Glucides inconnus'), true, 'Une valeur inconnue doit etre signalee');
    });

    await runCase('Enregistrement et reutilisation d’un repas rapide', async () => {
      resetApp(app);
      const search = doc.getElementById('quick-food-search');
      search.value = 'pomme';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
      const apple = Array.from(doc.querySelectorAll('.quick-food-btn')).find(button => button.textContent === '+ Pomme, chair et peau, crue');
      apple.click();
      const grams = doc.querySelector('#meal-list input[type="number"]');
      const insulin = doc.querySelector('#meal-list input[type="number"]:last-of-type');
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));
      insulin.value = '4';
      insulin.dispatchEvent(new app.Event('input', { bubbles: true }));
      let saved;
      app.prompt = () => 'Repas habituel';
      app.alert = () => {};
      app.saveModele = async model => { saved = model; };
      app.fetchModeles = async () => [{ id: 'test', ...saved }];
      await app.saveAsModele();
      assertEqual(saved.repas[0].insulin, '4', 'La dose modifiee doit etre enregistree dans le modele');
      app.useModele('test');
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '4', 'La dose enregistree ne doit pas etre recalculee au chargement');
      const restoredGrams = doc.querySelector('#meal-list input[type="number"]');
      restoredGrams.value = '160';
      restoredGrams.dispatchEvent(new app.Event('input', { bubbles: true }));
      assertEqual(doc.querySelector('#meal-list input[type="number"]:last-of-type').value, '2', 'Modifier la quantite d’un modele doit actualiser l’estimation');
      search.value = '';
      search.dispatchEvent(new app.Event('input', { bubbles: true }));
    });

    await runCase('Calcul des glucides, bolus et total', () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      assertEqual(doc.getElementById('insulin-ratio').textContent, '8 g/U', 'Le ratio utilise doit etre visible');
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();

      const name = doc.querySelector('#meal-list .meal-item input[type="text"]');
      const grams = doc.querySelector('#meal-list .meal-item input[type="number"]');
      name.value = 'Banane, chair sans peau, crue';
      name.dispatchEvent(new app.Event('input', { bubbles: true }));
      if (!doc.querySelector('#meal-list .carb-hint').textContent.includes('estimation')) {
        throw new Error('L’indication par aliment doit préciser qu’il s’agit d’une estimation.');
      }
      grams.value = '100';
      grams.dispatchEvent(new app.Event('input', { bubbles: true }));

      assertEqual(doc.querySelector('#meal-list .meal-item input[type="number"]:last-of-type').value, '2', 'La dose calculee pour 100g de banane est incorrecte');
      assertEqual(doc.getElementById('total-insulin').textContent, '2 U', 'Le total sans bonus est incorrect');

      doc.getElementById('bonus-minus').click();
      assertEqual(doc.getElementById('total-insulin').textContent, '1 U', 'Le malus n’est pas applique au total');
      assertEqual(app.collectData().total_insuline, 1, 'Le total enregistre ne correspond pas au total affiche');
    });

    await runCase('Conservation des lignes sans nom', async () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '120';
      const setField = (row, selector, value) => {
        const input = row.querySelector(selector);
        input.value = value;
        input.dispatchEvent(new app.Event('input', { bubbles: true }));
      };
      let row = doc.querySelector('#meal-list .meal-item');
      setField(row, 'input[type="text"]', '   ');
      setField(row, 'input[type="number"]', '80');
      setField(row, 'input[type="number"]:last-of-type', '4.5');
      app.addMeal();
      row = doc.querySelector('#meal-list .meal-item:last-child');
      setField(row, 'input[type="text"]', 'Pain fictif');
      setField(row, 'input[type="number"]:last-of-type', '2');
      app.addMeal();
      row = doc.querySelector('#meal-list .meal-item:last-child');
      setField(row, 'input[type="number"]', '20');
      app.addMeal();
      doc.getElementById('bonus').value = '+1';
      const expectedMeal = 'Aliment non renseigné (80g): 4.5U | Pain fictif: 2U | Aliment non renseigné (20g): 0U';
      const savedEntry = app.saveEntry;
      const fetchEntries = app.fetchEntries;
      const pdfLibrary = app.pdfMake;
      const period = doc.getElementById('report-period');
      const previousPeriod = period.value;
      let savedData, definition;
      try {
        app.saveEntry = async data => { savedData = data; };
        await app.submitData();
        assertEqual(savedData.repas, expectedMeal, 'Les lignes renseignees sans nom doivent etre conservees, mais pas la ligne vide');
        assertEqual(savedData.total_insuline, 7.5, 'Le total doit conserver les doses et le bonus');
        app.fetchEntries = async () => [savedData];
        period.value = '7';
        await app.loadReport();
        const mealNames = Array.from(doc.querySelectorAll('#entries-list .meal-report .meal-list .meal-row .meal-name')).map(element => element.textContent.trim());
        assertEqual(mealNames.slice(0, 3).join(' | '), 'Aliment non renseigné (80g) | Pain fictif | Aliment non renseigné (20g)', 'Le bilan doit afficher les lignes conservees');
        assertEqual(doc.querySelector('#entries-list .meal-report-total').textContent.trim(), '7.5U Apidra', 'Le bilan doit conserver le total enregistre');
        app.pdfMake = { createPdf: pdf => {
          definition = pdf;
          return mockReportPdf(pdf, async () => {});
        } };
        await app.exportReportPdf();
        if (!JSON.stringify(definition.content).includes('Aliment non renseigné (80g): 4.5U')) {
          throw new Error('Le PDF doit contenir la dose sans nom.');
        }
      } finally {
        app.saveEntry = savedEntry;
        app.fetchEntries = fetchEntries;
        app.pdfMake = pdfLibrary;
        period.value = previousPeriod;
        resetApp(app);
      }
    });

    await runCase('Activite et notes dans la meme etape', () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '123';
      doc.querySelector('.trend-btn[data-val="Stable"]').click();
      doc.getElementById('activite').value = 'Marche 30 min';
      doc.getElementById('notes').value = '<b>test</b>';
      doc.querySelector('#step-1 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'L’activite et les notes doivent suivre la glycemie');
      assertEqual(doc.querySelectorAll('#step-2 #activite, #step-2 #notes').length, 2, 'Activite et notes ne sont pas regroupees');
      doc.querySelector('#step-2 .step-next-btn').click();
      assertEqual(doc.querySelector('#step-3 #meal-list') !== null, true, 'Le repas doit suivre l’activite');
      doc.querySelector('#step-3 .step-next-btn').click();
      assertEqual(doc.querySelector('#step-4 #insuline-lente') !== null, true, 'L’insuline lente doit suivre le repas');
      doc.querySelector('#step-4 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le formulaire ne va pas directement a l’enregistrement');
      const summary = doc.getElementById('entry-summary');
      if (!summary.textContent.includes('123 mg/dL') || !summary.textContent.includes('Marche 30 min') || !summary.textContent.includes('<b>test</b>')) {
        throw new Error('Le récapitulatif doit présenter les valeurs saisies.');
      }
      assertEqual(summary.querySelector('b'), null, 'Les notes doivent rester du texte et ne pas etre interpretees comme du HTML');
      doc.querySelector('#step-5 .step-back-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 4 / 5', 'Retour doit revenir a l’insuline lente apres le parcours complet');
    });

    await runCase('Resume depuis activite et notes', async () => {
      resetApp(app);
      doc.getElementById('glycemie').value = '123';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.getElementById('activite').value = 'Marche 30 min';
      doc.getElementById('notes').value = 'Après le repas';
      assertEqual(doc.getElementById('activity-submit-btn').previousElementSibling.classList.contains('step-back-btn'), true, 'Enregistrer doit etre a cote de Retour');
      let savedData;
      let saveCalls = 0;
      app.saveEntry = async data => { saveCalls++; savedData = data; };
      doc.getElementById('activity-submit-btn').click();
      assertEqual(saveCalls, 0, 'Le raccourci ne doit pas enregistrer avant le resume');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le raccourci doit ouvrir le resume');
      if (!doc.getElementById('entry-summary').textContent.includes('Marche 30 min') ||
          !doc.getElementById('entry-summary').textContent.includes('Après le repas')) {
        throw new Error('Le resume doit inclure l’activite et la note.');
      }
      doc.querySelector('#step-5 .step-back-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'Retour doit revenir a l’activite');
      doc.querySelector('#step-2 .step-next-btn').click();
      const mealName = doc.querySelector('#meal-list input[type="text"]');
      mealName.value = 'banane';
      mealName.dispatchEvent(new app.Event('input', { bubbles: true }));
      doc.querySelector('#step-3 .step-back-btn').click();
      doc.getElementById('activity-submit-btn').click();
      if (!doc.getElementById('entry-summary').textContent.includes('banane')) {
        throw new Error('Le resume doit aussi montrer un repas saisi precedemment.');
      }
      await app.submitData();
      assertEqual(saveCalls, 1, 'Le bouton final doit enregistrer les donnees verifiees');
      assertEqual(savedData.glycemie, '123', 'La glycemie doit etre enregistree');
      assertEqual(savedData.activite, 'Marche 30 min', 'L’activite doit etre enregistree');
      assertEqual(savedData.notes, 'Après le repas', 'La note doit etre enregistree');
      if (!savedData.repas.includes('banane')) throw new Error('Le repas verifie doit etre conserve.');
      assertEqual(savedData.total_insuline, 0, 'Aucune dose rapide ne doit etre ajoutee');
      assertEqual(doc.getElementById('status-msg').classList.contains('ok'), true, 'La confirmation doit etre visible');
      resetApp(app);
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
      doc.getElementById('notes').value = 'Données à conserver';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      doc.querySelector('#step-4 .step-next-btn').click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Le recapitulatif doit etre accessible sans glycemie');
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une entree sans glycemie ne doit pas etre enregistree');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire doit revenir au champ glycémie invalide');
      assertEqual(doc.getElementById('notes').value, 'Données à conserver', 'Le retour doit conserver les autres donnees');

      glycemie.value = '10';
      app.goStep(5);
      await app.submitData();
      assertEqual(saveCalls, 0, 'Une glycemie hors limites ne doit pas etre enregistree');
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Une valeur hors limites doit ramener a l’etape 1');

      glycemie.value = '120';
      doc.querySelector('#step-1 .step-next-btn').click();
      doc.querySelector('#step-2 .step-next-btn').click();
      doc.querySelector('#step-3 .step-next-btn').click();
      doc.querySelector('#step-4 .step-next-btn').click();
      await app.submitData();
      assertEqual(saveCalls, 1, 'Une glycemie valide doit permettre l’enregistrement');
      assertEqual(savedData.glycemie, '120', 'La glycemie valide n’est pas incluse dans l’entree');
      assertEqual(savedData.notes, 'Données à conserver', 'Les donnees saisies avant correction doivent etre enregistrees');
    });

    await runCase('Date valide requise avant enregistrement', async () => {
      resetApp(app);
      const date = doc.getElementById('date');
      const originalSaveEntry = app.saveEntry;
      const originalReportValidity = date.reportValidity;
      const frameStyle = appFrame.style.cssText;
      let savedData;
      let reports = 0;
      app.saveEntry = async data => { savedData = data; };
      date.reportValidity = () => { reports++; return false; };
      appFrame.style.display = 'block';
      try {
        assertEqual(date.required, true, 'La date doit etre obligatoire');
        date.value = '';
        doc.getElementById('glycemie').value = '120';
        doc.getElementById('notes').value = 'Note conservée';
        doc.querySelector('#step-1 .step-next-btn').click();
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 2 / 5', 'La date vide ne doit pas bloquer la navigation');
        app.goStep(5);
        assertEqual(doc.getElementById('entry-summary').textContent.includes('Date non renseignée · Requise pour enregistrer'), true, 'Le recapitulatif doit signaler la date manquante');
        await app.submitData();
        assertEqual(savedData, undefined, 'Une date vide doit bloquer l’enregistrement');
        assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire doit revenir a la date');
        assertEqual(doc.activeElement, date, 'Le focus doit revenir sur la date');
        assertEqual(doc.getElementById('notes').value, 'Note conservée', 'Les autres donnees doivent etre conservees');
        date.value = '10000-01-01';
        app.goStep(5);
        assertEqual(doc.getElementById('entry-summary').textContent.includes('Date invalide'), true, 'Le recapitulatif doit signaler une date invalide');
        await app.submitData();
        assertEqual(savedData, undefined, 'Une date hors limites doit bloquer l’enregistrement');
        assertEqual(reports, 2, 'Les erreurs doivent etre signalees seulement a l’enregistrement');
        const validDate = dateKeyDaysAgo(app, 0);
        date.value = validDate;
        app.goStep(5);
        await app.submitData();
        assertEqual(savedData.date, validDate, 'La date corrigee doit etre enregistree');
        assertEqual(savedData.notes, 'Note conservée', 'Les autres donnees doivent rester intactes');
        assertEqual(app.renderReport([savedData], validDate, 7), true, 'La mesure datee doit apparaitre dans le bilan');
      } finally {
        app.saveEntry = originalSaveEntry;
        date.reportValidity = originalReportValidity;
        appFrame.style.cssText = frameStyle;
        resetApp(app);
      }
    });

    await runCase('Reinitialisation du formulaire', () => {
      app.goStep(5);
      const newEntry = doc.getElementById('new-entry-btn');
      assertEqual(newEntry.textContent, 'Nouvelle saisie', 'Le bouton doit proposer une nouvelle saisie');
      assertEqual(newEntry.previousElementSibling.id, 'submit-btn', 'Le bouton doit etre sous Enregistrer');
      doc.getElementById('bonus').value = '+2';
      app.confirm = () => false;
      newEntry.click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 5 / 5', 'Annuler doit conserver le recapitulatif');
      assertEqual(doc.getElementById('bonus').value, '+2', 'Annuler doit conserver la saisie');
      app.confirm = () => true;
      newEntry.click();
      assertEqual(doc.getElementById('wizard-label').textContent, 'Étape 1 / 5', 'Le formulaire ne revient pas a la premiere etape');
      assertEqual(doc.getElementById('bonus').value, '', 'Le bonus n’a pas ete efface');
      assertEqual(doc.querySelectorAll('#meal-list .meal-item').length, 1, 'La ligne de repas initiale n’a pas ete restauree');
      assertEqual(doc.querySelector('.trend-btn.active'), null, 'La tendance n’a pas ete effacee');
    });

    await runCase('Format de la date du bilan', () => {
      assertEqual(app.humanDateLabel('2026-12-18'), 'Vendredi 18/12/2026', 'Le format de date du bilan est incorrect');
      assertEqual(app.humanDateLabel('2026-01-05'), 'Lundi 05/01/2026', 'Le jour et le mois doivent avoir deux chiffres');
    });

    await runCase('Couleurs des glycemies selon les seuils du bilan', async () => {
      const today = dateKeyDaysAgo(app, 0);
      app.fetchEntries = async () => [
        { date: today, heure: '08:00', glycemie: 69 },
        { date: today, heure: '09:00', glycemie: 70 },
        { date: today, heure: '10:00', glycemie: 180 },
        { date: today, heure: '11:00', glycemie: 181 }
      ];
      await app.loadReport();
      const colorByClass = {
        'report-gly-low': 'rgb(214, 90, 90)',
        'report-gly-in-range': 'rgb(57, 152, 102)',
        'report-gly-high': 'rgb(217, 130, 43)'
      };
      for (const [value, className] of [[69, 'report-gly-low'], [70, 'report-gly-in-range'], [180, 'report-gly-in-range'], [181, 'report-gly-high']]) {
        const element = Array.from(doc.querySelectorAll('.report-glucose-value')).find(item => item.textContent === String(value));
        assertEqual(element.classList.contains(className), true, `La glycemie ${value} doit utiliser la bonne couleur`);
        assertEqual(app.getComputedStyle(element).color, colorByClass[className], `La couleur de la glycemie ${value} est incorrecte`);
      }
      const average = doc.getElementById('avg-gly');
      assertEqual(average.textContent, '125', 'La moyenne de contrôle est incorrecte');
      assertEqual(average.classList.contains('report-gly-in-range'), true, 'La moyenne doit aussi etre coloree selon sa valeur');

      for (const [value, className] of [[60, 'report-gly-low'], [200, 'report-gly-high']]) {
        app.fetchEntries = async () => [{ date: today, heure: '12:00', glycemie: value }];
        await app.loadReport();
        assertEqual(average.classList.contains(className), true, `La moyenne ${value} doit utiliser la bonne couleur`);
      }
    });

    await runCase('Notes et activites du bilan affichees comme texte', async () => {
      const fetchEntries = app.fetchEntries;
      const periodSelect = doc.getElementById('report-period');
      const previousPeriod = periodSelect.value;
      const activite = 'Marche <b>rapide</b> & "vélo"';
      const notes = 'Note </div><img><b>non HTML</b> & texte\nà conserver';
      try {
        periodSelect.value = '7';
        app.fetchEntries = async () => [
          { id: 'text', date: dateKeyDaysAgo(app, 0), heure: '09:00', glycemie: 120, activite, notes },
          { id: 'empty', date: dateKeyDaysAgo(app, 0), heure: '10:00', glycemie: 125 }
        ];
        await app.loadReport();
        const [entry, empty] = doc.querySelectorAll('#entries-list > div');
        const activityElement = entry.querySelector('.report-entry-activity');
        const noteElement = entry.querySelector('.report-entry-note');
        assertEqual(activityElement.textContent, ' ' + activite, 'L’activite doit etre conservee exactement comme du texte');
        assertEqual(noteElement.textContent, ' ' + notes, 'La note doit etre conservee exactement comme du texte');
        assertEqual(entry.querySelectorAll('b, img').length, 0, 'Le contenu saisi ne doit pas creer d’elements HTML');
        assertEqual(activityElement.querySelector('use').getAttribute('href'), '#icon-activity', 'L’icone de l’activite doit rester presente');
        assertEqual(noteElement.querySelector('use').getAttribute('href'), '#icon-note', 'L’icone de la note doit rester presente');
        assertEqual(empty.querySelector('.report-entry-activity, .report-entry-note'), null, 'Les champs absents ne doivent pas creer de blocs');
      } finally {
        app.fetchEntries = fetchEntries;
        periodSelect.value = previousPeriod;
      }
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
        { id: 'entry-today-1', date: todayKey, heure: '09:00', glycemie: 180, tendance: 'Hausse', repas: '', bonus: '', total_insuline: 0, notes: 'Note fictive' },
        { id: 'entry-today-empty', date: todayKey, heure: '13:00', glycemie: 0, tendance: '', repas: 'collation: 0U', bonus: '', total_insuline: 0 },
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
      assertEqual(doc.getElementById('day-title').textContent, todayKey.split('-').reverse().join('/'), 'Le bilan doit afficher la date du jour le plus recent sans nom de jour');
      assertEqual(doc.getElementById('day-subtitle').textContent, '2 entrees', 'Le bilan doit inclure les entrees sans glycemie pour la suppression par jour');
      assertEqual(doc.querySelector('#entries-list .meal-report-total').textContent.trim(), '0 U', 'Le bilan doit afficher 0 U pour une dose nulle');
      assertEqual(app.getComputedStyle(doc.querySelector('.report-entry-note')).color, 'rgb(155, 165, 189)', 'Les notes du bilan doivent rester lisibles');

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
      assertEqual(doc.getElementById('day-title').textContent, yesterdayKey.split('-').reverse().join('/'), 'La navigation vers le jour precedent ne fonctionne pas');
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
      assertEqual(doc.getElementById('day-title').textContent, todayKey.split('-').reverse().join('/'), 'Le bilan doit rester sur le jour consulte apres une suppression');
      assertEqual(doc.querySelector('#delete-day-btn use').getAttribute('href'), '#icon-trash', 'Le bouton de suppression de la journée doit contenir une corbeille');
      assertEqual(doc.querySelectorAll('#delete-day-btn .delete-day-arrow').length, 0, 'La flèche ne doit plus apparaitre');
      assertEqual(doc.getElementById('delete-day-btn').getAttribute('aria-label'), `Supprimer l’entrée du ${app.humanDateLabel(todayKey)}`, 'Le bouton discret doit conserver son libelle accessible');

      doc.getElementById('delete-day-btn').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      assertEqual(deletedDayIds.join(','), 'entry-today-empty', 'La suppression journaliere doit inclure toutes les entrees du jour');
      assertEqual(doc.getElementById('day-title').textContent, yesterdayKey.split('-').reverse().join('/'), 'Le bilan doit revenir au jour precedent apres suppression de toute la journee');
    });

    await runCase('Navigation du bilan sur petit ecran', async () => {
      const frameStyle = appFrame.style.cssText;
      const panel = doc.getElementById('tab-rapport');
      const panelStyle = panel.style.cssText;
      try {
        appFrame.style.display = 'block';
        appFrame.style.width = '320px';
        panel.style.display = 'block';
        app.fetchEntries = async () => [{ id: 'mobile', date: dateKeyDaysAgo(app, 0), heure: '12:00', glycemie: 120 }];
        await app.loadReport();
        const title = doc.getElementById('day-title');
        assertEqual(title.textContent, dateKeyDaysAgo(app, 0).split('-').reverse().join('/'), 'La date doit etre affichee sans nom de jour');
        assertEqual(title.scrollWidth <= title.clientWidth, true, 'La date complete ne doit pas etre coupee sur mobile');
        assertEqual(title.getBoundingClientRect().height <= parseFloat(app.getComputedStyle(title).lineHeight) + 1, true, 'La date doit tenir sur une ligne');
        for (const id of ['day-prev', 'day-next']) {
          const button = doc.getElementById(id);
          const rect = button.getBoundingClientRect();
          assertEqual(rect.width >= 44 && rect.height >= 44, true, 'Les boutons de navigation doivent avoir une zone tactile de 44 pixels');
          assertEqual(button.getAttribute('aria-label'), button.title, 'Les boutons doivent annoncer leur direction');
        }
        for (const id of ['report-period', 'report-export-btn']) {
          assertEqual(doc.getElementById(id).getBoundingClientRect().height >= 44, true, 'Les actions du bilan doivent etre faciles a toucher');
        }
        assertEqual(app.getComputedStyle(doc.querySelector('.swipe-hint')).color, 'rgb(155, 165, 189)', 'L’indication de glissement doit rester lisible');
      } finally {
        appFrame.style.cssText = frameStyle;
        panel.style.cssText = panelStyle;
      }
    });

    await runCase('Boutons du repas sur petit ecran', async () => {
      const frameStyle = appFrame.style.cssText;
      const panel = doc.getElementById('tab-saisie');
      const panelStyle = panel.style.cssText;
      const step = doc.getElementById('step-3');
      const stepStyle = step.style.cssText;
      const manager = doc.getElementById('modele-manager');
      const managerOpen = manager.open;
      try {
        appFrame.style.display = 'block';
        appFrame.style.width = '320px';
        appFrame.style.height = '667px';
        panel.style.display = 'block';
        step.style.display = 'block';
        app.setMealMode('menu');
        const preparedButton = doc.querySelector('#meal-mode-menu button[onclick*="custom"]');
        assertEqual(preparedButton.textContent, 'Repas préparé avec dose à estimer', 'Le choix doit decrire le repas prepare');
        assertEqual(preparedButton.scrollWidth <= preparedButton.clientWidth, true, 'Le nom du choix doit tenir sur petit ecran');
        assertEqual(doc.querySelector('label[for="custom-food-dose"]').textContent.includes('estimée'), true, 'La dose doit etre presentee comme une estimation');
        app.setMealMode('manual');
        const manageButton = doc.getElementById('meal-management-button');
        assertEqual(manageButton.getBoundingClientRect().height >= 44, true, 'Le bouton de gestion doit etre facile a toucher');
        app.openMealManagement();
        assertEqual(doc.getElementById('meal-management-back').getBoundingClientRect().height >= 44, true, 'Le retour de la gestion doit etre facile a toucher');
        for (const [selector, label] of [['#modele-manager summary', 'Gérer les repas types calculés'], ['#custom-food-manager summary', 'Gérer les repas avec dose à estimer']]) {
          const summary = doc.querySelector(selector);
          assertEqual(summary.textContent, label, 'La gestion doit etre clairement indiquee');
          assertEqual(summary.scrollWidth <= summary.clientWidth, true, 'Le libelle de gestion doit rester lisible sur mobile');
        }
        app.fetchModeles = async () => [{ id: 'mobile', nom: 'Repas habituel', repas: [{ name: 'pomme', grammes: '100', insulin: '2' }] }];
        await app.refreshModeles();
        manager.open = true;
        doc.querySelector('#modele-items [data-modele-id="mobile"]').click();
        const container = doc.querySelector('#modele-items').getBoundingClientRect();
        for (const button of doc.querySelectorAll('#modele-items button')) {
          const rect = button.getBoundingClientRect();
          assertEqual(rect.height >= 44, true, 'Les boutons de gestion doivent etre faciles a toucher');
          assertEqual(rect.left >= container.left - 1 && rect.right <= container.right + 1, true, 'Les boutons ne doivent pas depasser leur conteneur');
          assertEqual(button.scrollWidth <= button.clientWidth, true, 'Le texte des boutons doit tenir sur mobile');
        }
        app.confirm = () => true;
        app.editModele('mobile');
        const editor = doc.getElementById('modele-editor');
        assertEqual(editor.hidden, false, 'Le formulaire doit etre visible dans la gestion');
        assertEqual(editor.scrollWidth <= editor.clientWidth, true, 'Le formulaire ne doit pas deborder sur mobile');
      } finally {
        app.closeMealManagement(false);
        app.setMealMode('menu');
        manager.open = managerOpen;
        step.style.cssText = stepStyle;
        panel.style.cssText = panelStyle;
        appFrame.style.cssText = frameStyle;
      }
    });

    await runCase('Export PDF de toute la periode selectionnee', async () => {
      const today = dateKeyDaysAgo(app, 0);
      const sixDaysAgo = dateKeyDaysAgo(app, 6);
      const tenDaysAgo = dateKeyDaysAgo(app, 10);
      const future = dateKeyDaysAgo(app, -1);
      app.fetchEntries = async () => [
        { date: today, heure: '12:00', glycemie: 125, tendance: 'Stable', repas: 'pâtes (160g): 5U', bonus: '+1', total_insuline: 6, insuline_lente: 0, activite: 'marche', notes: 'Note accentuée' },
        { date: today, heure: '08:00', glycemie: 110, notes: 'Matinée' },
        { date: sixDaysAgo, heure: '08:00', glycemie: 0, notes: 'Mesure absente' },
        { date: tenDaysAgo, heure: '09:00', glycemie: 90, notes: 'Ancienne entrée' },
        { date: future, heure: '10:00', glycemie: 200, notes: 'Entrée future' }
      ];
      const period = doc.getElementById('report-period');
      const button = doc.getElementById('report-export-btn');
      const pdfLibrary = app.pdfMake;
      let documentDefinition, filename;
      app.pdfMake = { createPdf: definition => {
        documentDefinition = definition;
        return mockReportPdf(definition, async name => { filename = name; });
      } };
      try {
        period.value = '7';
        await app.loadReport();
        assertEqual(button.disabled, false, 'L’export doit etre disponible pour un bilan charge');
        const glucoseValue = Array.from(doc.querySelectorAll('.report-glucose-value')).find(element => element.textContent === '125');
        assertEqual(glucoseValue.parentElement.textContent.includes('Apidra'), false, 'Apidra ne doit plus etre affiche a cote de la glycemie');
        const insulinTotal = doc.querySelector('.meal-report-total');
        assertEqual(insulinTotal.textContent.trim(), '6U Apidra', 'La ligne Total doit reprendre la dose Apidra affichee auparavant a cote de la glycemie');
        assertEqual(app.getComputedStyle(insulinTotal).color, 'rgb(167, 139, 250)', 'La dose Apidra doit rester violette');
        const mealUnits = glucoseValue.parentElement.parentElement.querySelectorAll('.meal-unit');
        assertEqual(app.getComputedStyle(mealUnits[0]).color, app.getComputedStyle(insulinTotal).color, 'Les unites des aliments doivent etre violettes');
        assertEqual(app.getComputedStyle(mealUnits[1]).color, 'rgb(62, 207, 142)', 'Le bonus doit conserver sa couleur verte');
        await app.exportReportPdf();
        let content = JSON.stringify(documentDefinition.content);
        for (const value of ['125 mg/dL', 'pâtes (160g): 5U', '+1', '6 U', 'marche', 'Note accentuée', 'Mesure absente', 'valeur nulle ou non précisée']) {
          if (!content.includes(value)) throw new Error('Donnée manquante dans le PDF : ' + value);
        }
        if (!(content.indexOf('Mesure absente') < content.indexOf('Matinée') && content.indexOf('Matinée') < content.indexOf('Note accentuée'))) {
          throw new Error('Les journées et les mesures doivent suivre l’ordre chronologique.');
        }
        if (!content.includes(today.split('-').reverse().join('/') + '\\n12:00')) {
          throw new Error('La date et l’heure doivent accompagner chaque mesure, meme sur plusieurs pages.');
        }
        if (content.includes('Ancienne entrée') || content.includes('Entrée future')) {
          throw new Error('Le PDF ne doit inclure que les jours de la periode choisie.');
        }
        if (!content.includes('Non renseignée (valeur enregistrée : 0)')) throw new Error('Une glycémie absente ne doit pas devenir une mesure de 0 mg/dL.');
        if (!filename.includes(sixDaysAgo) || !filename.includes(today)) throw new Error('Le nom du PDF doit indiquer les limites de la periode.');
        period.value = '15';
        await app.loadReport();
        await app.exportReportPdf();
        content = JSON.stringify(documentDefinition.content);
        if (!content.includes('Ancienne entrée')) throw new Error('La periode de 15 jours doit inclure les entrees supplementaires.');
        period.value = '7';
        app.fetchEntries = async () => [];
        await app.loadReport();
        assertEqual(button.disabled, true, 'Un bilan vide ne doit pas proposer d’export');
      } finally {
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Coherence du total rapide entre bilan et PDF', async () => {
      const today = dateKeyDaysAgo(app, 0);
      app.fetchEntries = async () => [
        { date: today, heure: '08:00', repas: 'Pain: 2U', total_insuline: 5 },
        { date: today, heure: '09:00', repas: 'Pain: 2U', total_insuline: 0 },
        { date: today, heure: '10:00', repas: 'Pain: 2U' },
        { date: today, heure: '11:00', repas: 'Pain: 2U', total_insuline: '<invalide>' },
        { date: today, heure: '12:00', repas: 'Pain: 2U', total_insuline: '1,25' }
      ];
      const period = doc.getElementById('report-period');
      const previousPeriod = period.value;
      const pdfLibrary = app.pdfMake;
      let documentDefinition;
      app.pdfMake = { createPdf: definition => {
        documentDefinition = definition;
        return mockReportPdf(definition, async () => {});
      } };
      try {
        period.value = '7';
        await app.loadReport();
        const totals = Array.from(doc.querySelectorAll('#entries-list .meal-report-total'));
        const expected = ['5U Apidra', '0 U', 'Non renseignée', 'Valeur invalide : <invalide>', '1,25U Apidra'];
        assertEqual(totals.length, expected.length, 'Chaque repas doit afficher son total enregistre');
        expected.forEach((value, index) => assertEqual(totals[index].textContent.trim(), value, 'Total du bilan incorrect'));
        assertEqual(totals[3].querySelector('invalide'), null, 'Une valeur invalide ne doit pas etre interpretee comme du HTML');
        await app.exportReportPdf();
        const day = documentDefinition.content.find(item => item.id === 'report-day-' + today);
        const pdfTotals = day.stack.slice(1).map(entry => entry.stack[0].table.body[0][0].columns[2].stack[1].text);
        ['5 U', '0 U (valeur nulle ou non précisée)', 'Non renseignée', 'Valeur invalide : <invalide>', '1,25 U'].forEach((value, index) => {
          assertEqual(pdfTotals[index], value, 'Total du PDF incorrect');
        });
      } finally {
        period.value = previousPeriod;
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Export PDF et chargements concurrents', async () => {
      const period = doc.getElementById('report-period');
      const button = doc.getElementById('report-export-btn');
      const today = dateKeyDaysAgo(app, 0);
      let finishSlow;
      app.fetchEntries = () => new Promise(resolve => { finishSlow = resolve; });
      period.value = '7';
      const slow = app.loadReport();
      assertEqual(button.disabled, true, 'L’export doit etre bloque pendant le chargement');
      period.value = '90';
      app.fetchEntries = async () => [{ date: today, heure: '08:00', glycemie: 123 }];
      await app.loadReport();
      finishSlow([{ date: today, heure: '08:00', glycemie: 300 }]);
      await slow;
      assertEqual(doc.getElementById('avg-gly').textContent, '123', 'Une ancienne requete ne doit pas remplacer la periode courante');
      const pdfLibrary = app.pdfMake;
      let documentDefinition;
      app.pdfMake = { createPdf: definition => {
        documentDefinition = definition;
        return mockReportPdf(definition, async () => {});
      } };
      try {
        await app.exportReportPdf();
        if (!JSON.stringify(documentDefinition.content).includes('123 mg/dL')) throw new Error('Le PDF doit utiliser le bilan le plus recent.');
        period.value = '7';
        await app.exportReportPdf();
        if (!doc.getElementById('report-export-status').textContent.includes('Actualisez')) throw new Error('Un bilan perime ne doit pas etre exporte.');
      } finally {
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Pagination des journees du PDF', async () => {
      const emptyEntry = { heure: '08:00', glycemieSource: '120', tendance: '', repas: '', bonus: '', insulineSource: '', insulineLenteSource: '', activite: '', notes: '' };
      const data = {
        days: 7, firstDayKey: '2026-12-12', lastDayKey: '2026-12-18', average: 120, measurementCount: 2,
        reportDays: [
          { date: '2026-12-17', entries: [emptyEntry] },
          { date: '2026-12-18', entries: [emptyEntry] }
        ]
      };
      const pdfLibrary = app.pdfMake;
      app.pdfMake = { createPdf: definition => ({
        getStream: async () => {
          definition.content.filter(item => item.id && item.id.startsWith('report-day-')).forEach((group, index) => {
            assertEqual(group.stack[0].pageBreak, 'before', 'Chaque journee doit etre mesuree sur une page vierge');
            definition.pageBreakBefore({ id: group.id, pageNumbers: index === 0 ? [1] : [2, 3] });
          });
        }
      }) };
      try {
        const fitting = await app.measureReportDays(data);
        const groups = app.buildReportPdf(data, fitting).content.filter(item => item.id && item.id.startsWith('report-day-'));
        assertEqual(groups[0].unbreakable, true, 'Une journee qui tient sur une page doit rester groupee');
        assertEqual(groups[1].unbreakable, false, 'Une longue journee doit pouvoir continuer sur plusieurs pages');
      } finally {
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Pagination des entrees du PDF', async () => {
      const entry = { heure: '08:00', glycemieSource: '120', tendance: '', repas: '', bonus: '', insulineSource: '', insulineLenteSource: '', activite: '', notes: '' };
      const data = {
        days: 7, firstDayKey: '2026-12-12', lastDayKey: '2026-12-18', average: 120, measurementCount: 3,
        reportDays: [
          { date: '2026-12-17', entries: [entry] },
          { date: '2026-12-18', entries: [entry, entry] }
        ]
      };
      const pdfLibrary = app.pdfMake;
      app.pdfMake = { createPdf: definition => ({
        getStream: async () => {
          assertEqual(definition.content.length, 2, 'Seules les entrees des longues journees doivent etre mesurees');
          definition.content.forEach((group, index) => {
            assertEqual(group.stack[0].pageBreak, 'before', 'Chaque entree doit etre mesuree sur une page vierge');
            definition.pageBreakBefore({ id: group.id, pageNumbers: index === 0 ? [1] : [2, 3] });
          });
        }
      }) };
      try {
        const fittingDays = new Set(['2026-12-17']);
        const fittingEntries = await app.measureReportEntries(data, fittingDays);
        const groups = app.buildReportPdf(data, fittingDays, fittingEntries).content.filter(item => item.id && item.id.startsWith('report-day-'));
        assertEqual(groups[0].unbreakable, true, 'La journee courte doit rester groupee');
        assertEqual(groups[1].stack[1].unbreakable, true, 'Une entree qui tient sur une page doit rester groupee');
        assertEqual(groups[1].stack[2].unbreakable, false, 'Une entree plus longue doit pouvoir continuer sur plusieurs pages');
      } finally {
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Export PDF sans perte de caracteres', async () => {
      const period = doc.getElementById('report-period');
      period.value = '7';
      app.fetchEntries = async () => [{ date: dateKeyDaysAgo(app, 0), heure: '12:00', glycemie: 120, notes: 'Note 🍎' }];
      await app.loadReport();
      const pdfLibrary = app.pdfMake;
      let downloaded = false;
      app.pdfMake = { createPdf: definition => mockReportPdf(definition, async () => { downloaded = true; }, code => code !== 0x1f34e) };
      try {
        await app.exportReportPdf();
        assertEqual(downloaded, false, 'Le PDF ne doit pas masquer les caracteres non pris en charge');
        if (!doc.getElementById('report-export-status').textContent.includes('caractères non pris en charge')) {
          throw new Error('Les caracteres non pris en charge doivent etre signales.');
        }
      } finally {
        app.pdfMake = pdfLibrary;
      }
    });

    await runCase('Export PDF sans bibliotheque disponible', async () => {
      const pdfLibrary = app.pdfMake;
      try {
        app.pdfMake = undefined;
        await app.exportReportPdf();
        if (!doc.getElementById('report-export-status').textContent.includes('module PDF est indisponible')) {
          throw new Error('Une bibliotheque PDF indisponible doit etre signalee.');
        }
        assertEqual(doc.getElementById('report-export-btn').disabled, false, 'Une erreur doit permettre de reessayer');
      } finally {
        app.pdfMake = pdfLibrary;
      }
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
