let selectedTrend='', meals=[], slowEnabled=false, chartGly=null, chartIns=null;
let reportDays=[], currentReportDayIndex=0, reportSwipeStartX=null, reportSwipeStartY=null;
let reportLoadId=0, reportExportData=null;
const CARBS_PER_UNIT=8;
const compareFrenchNames=new Intl.Collator('fr',{sensitivity:'base',numeric:true}).compare;
const QUICK_FOOD_DEFAULTS=[
  'Pain blanc (par ex. : baguette, boule…)',
  'Riz blanc, cuit, sans sel ajouté',
  'Pâtes sèches, standard, cuites, sans sel ajouté',
  'Pomme de terre, cuite (aliment moyen)',
  'Banane, chair sans peau, crue',
  'Yaourt ou lait fermenté, nature'
];
let recentFoods=[], recentFoodsLoadId=0, lastMealId=0;
let customFoods=[], customFoodsLoadId=0, customFoodsReady=false, customFoodsBusy=false, editingCustomFoodId=null;
let resucrages=[], resucragesLoadId=0, resucragesReady=false, resucragesBusy=false;
let expandedResucrageId=null;
let mealMode='menu', mealPresetPrevious='';
let bolusOnlyDose=0;

const dialogQueue=[];
let activeDialog=null;

function showNextDialog(){
  if(activeDialog||!dialogQueue.length)return;
  activeDialog=dialogQueue.shift();
  const {options}=activeDialog;
  const dialog=document.getElementById('app-dialog');
  const input=document.getElementById('app-dialog-input');
  const cancel=document.getElementById('app-dialog-cancel');
  const confirmButton=document.getElementById('app-dialog-confirm');
  document.getElementById('app-dialog-title').textContent=options.title;
  document.getElementById('app-dialog-message').textContent=options.message;
  document.getElementById('app-dialog-input-field').hidden=!options.inputLabel;
  document.getElementById('app-dialog-input-label').textContent=options.inputLabel||'';
  input.value='';
  input.required=!!options.inputLabel;
  input.setCustomValidity('');
  input.placeholder=options.placeholder||'';
  cancel.hidden=!options.cancel;
  confirmButton.textContent=options.confirmLabel;
  confirmButton.classList.toggle('danger',!!options.danger);
  dialog.returnValue='';
  dialog.showModal();
  (options.inputLabel?input:options.cancel?cancel:confirmButton).focus();
}

function showAppDialog(options,callback){
  dialogQueue.push({options,callback});
  showNextDialog();
}

function confirmAction(message,onConfirm,options={},onCancel=()=>{}){
  showAppDialog({title:options.title||'Confirmation',message,cancel:true,
    confirmLabel:options.confirmLabel||'Confirmer',danger:options.danger},confirmed=>{
    if(confirmed)onConfirm();else onCancel();
  });
}

function promptAction(message,onConfirm){
  showAppDialog({title:'Enregistrer un repas type calculé',message:'Ce repas sera disponible pour vos prochaines saisies.',
    inputLabel:message,placeholder:'ex : Petit-déjeuner habituel',cancel:true,confirmLabel:'Enregistrer'},(confirmed,value)=>{
    if(confirmed&&value.trim())onConfirm(value);
  });
}

function showNotice(message,title='Information'){
  showAppDialog({title,message,cancel:false,confirmLabel:'Compris'},()=>{});
}

document.getElementById('app-dialog').addEventListener('close',event=>{
  const request=activeDialog;
  const confirmed=event.currentTarget.returnValue==='confirm';
  const value=document.getElementById('app-dialog-input').value;
  activeDialog=null;
  try{if(request)request.callback(confirmed,value)}
  finally{showNextDialog()}
});

document.getElementById('app-dialog').addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    event.preventDefault();
    event.currentTarget.close('cancel');
  }
});

document.getElementById('app-dialog-input').addEventListener('input',event=>event.currentTarget.setCustomValidity(''));
document.querySelector('#app-dialog form').addEventListener('submit',event=>{
  const input=document.getElementById('app-dialog-input');
  if(activeDialog&&activeDialog.options.inputLabel&&!input.value.trim()){
    event.preventDefault();
    input.setCustomValidity('Renseignez le nom du repas type calculé.');
    input.reportValidity();
  }
});

function normalizeFoodName(name){
  return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ');
}

function matchesFoodSearch(name,query,aliases=''){
  const normalizeSearch=text=>normalizeFoodName(text).replace(/\bsarasin\b/g,'sarrasin');
  const text=normalizeSearch(name+' '+aliases);
  const terms=normalizeSearch(query).split(' ').filter(word=>!['de','du','des','au','aux','le','la','les'].includes(word));
  return terms.length?terms.every(word=>text.includes(word)):text.includes(normalizeSearch(query));
}

function searchCiqualFoods(query){
  const q=normalizeFoodName(query);
  const rank=name=>{
    const normalized=normalizeFoodName(name);
    return normalized===q||normalized.startsWith(q+',')?0:
      normalized.startsWith(q)?1:normalized.includes(q)?2:3;
  };
  return CIQUAL_FOODS.filter(([name,,aliases])=>matchesFoodSearch(name,q,aliases))
    .sort((a,b)=>rank(a[0])-rank(b[0]));
}

function switchTab(name, btn) {
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('tab-'+name).classList.add('active');
  document.getElementById('refresh-icon').classList.toggle('visible',name==='rapport');
  document.getElementById('reset-icon').classList.toggle('visible',name==='saisie');
  if (name==='rapport') loadReport();
}

function init() {
  const now=new Date();
  const yyyy=now.getFullYear(), mo=String(now.getMonth()+1).padStart(2,'0'), dd=String(now.getDate()).padStart(2,'0');
  document.getElementById('date').value=yyyy+'-'+mo+'-'+dd;
  const hh=String(now.getHours()).padStart(2,'0'), mm=String(now.getMinutes()).padStart(2,'0');
  document.getElementById('time').value=hh+':'+mm;
  document.getElementById('insulin-ratio').textContent=CARBS_PER_UNIT+' g/U';
  updateSlowTime(); addMeal(); renderQuickFoods();
  updateWizardProgress();
}

function updateSlowTime(){document.getElementById('slow-time-display').textContent=document.getElementById('time').value||'—'}
function toggleSlow(){slowEnabled=!slowEnabled;document.getElementById('slow-toggle').className='toggle'+(slowEnabled?' on':'');document.getElementById('slow-panel').className='slow-panel'+(slowEnabled?' visible':'')}
function selectTrend(btn){document.querySelectorAll('.trend-btn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');selectedTrend=btn.dataset.val}

function lookupCarbs(query){
  const q=normalizeFoodName(query);
  if(q.length<2) return null;
  return CIQUAL_FOODS.find(([name])=>normalizeFoodName(name)===q)||null;
}

function rememberRecentFoods(names){
  names.forEach(name=>{
    const trimmed=name.trim();
    if(!trimmed)return;
    recentFoods=recentFoods.filter(item=>item.toLowerCase()!==trimmed.toLowerCase());
    recentFoods.unshift(trimmed);
  });
  recentFoods=recentFoods.slice(0,6);
  renderQuickFoods();
}

async function loadRecentFoods(){
  const loadId=++recentFoodsLoadId;
  const status=document.getElementById('quick-food-status');
  status.textContent='Chargement des aliments récents…';
  try{
    const rows=await fetchEntries();
    if(loadId!==recentFoodsLoadId)return;
    const names=rows.slice().sort((a,b)=>{
      const aKey=normalizeDateKey(a.date||a.Date)+' '+normalizeTime(a.heure||a.Heure);
      const bKey=normalizeDateKey(b.date||b.Date)+' '+normalizeTime(b.heure||b.Heure);
      return bKey.localeCompare(aKey);
    }).flatMap(row=>parseMealText(row.repas||row.Repas).map(item=>item.name.replace(/\s*\(\s*[\d.,]+\s*g\s*\)$/i,'').replace(/\s*\[portion : [^\]]+\]$/i,'').trim()));
    const existing=recentFoods.slice();
    recentFoods=[];
    rememberRecentFoods(names.reverse().concat(existing.reverse()));
    status.textContent='';
  }catch(error){
    if(loadId!==recentFoodsLoadId)return;
    console.error('Chargement des aliments récents impossible :',error);
    status.textContent='Impossible de charger les aliments récents.';
  }
}

function clearRecentFoods(){
  recentFoodsLoadId++;
  recentFoods=[];
  document.getElementById('quick-food-status').textContent='';
  renderQuickFoods();
}

function renderQuickFoods(){
  const query=normalizeFoodName(document.getElementById('quick-food-search').value);
  const list=document.getElementById('quick-food-list');
  const label=document.getElementById('quick-food-label');
  const entries=query
    ? customFoods.filter(food=>matchesFoodSearch(food.name,query)).map(food=>({name:food.name,custom:food}))
      .concat(searchCiqualFoods(query).map(([name])=>({name,custom:null})))
    : customFoods.map(food=>({name:food.name,custom:food})).concat(
      (recentFoods.length?recentFoods:QUICK_FOOD_DEFAULTS).map(name=>({
        name,custom:customFoods.find(food=>normalizeFoodName(food.name)===normalizeFoodName(name))||null
      })));
  const seen=new Set();
  const foods=entries.filter(({name,custom})=>{
    const key=(custom?'custom:':'ciqual:')+normalizeFoodName(name);
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  }).slice(0,query?8:undefined);
  const matchingModeles=query&&modelesLoadState==='ready'
    ? modeles.filter(modele=>typeof modele.nom==='string'&&normalizeFoodName(modele.nom).includes(query))
    : [];
  const modeleStatus=document.getElementById('quick-modele-status');
  const modeleRetry=document.getElementById('quick-modele-retry');
  modeleStatus.textContent=query&&modelesLoadState==='loading'?'Chargement des repas types calculés…':
    query&&modelesLoadState==='error'?'Impossible de rechercher les repas types calculés. Réessayez.':'';
  modeleRetry.hidden=!query||modelesLoadState!=='error';
  modeleRetry.disabled=modelesBusy;
  label.textContent=query?'Résultats':customFoods.length?'Vos aliments et suggestions':recentFoods.length?'Récemment dans votre journal':'Suggestions';
  list.textContent='';
  matchingModeles.forEach(modele=>{
    const button=document.createElement('button');
    button.type='button';
    button.className='quick-food-btn quick-modele-btn';
    button.textContent='Repas type calculé : '+modele.nom;
    button.setAttribute('aria-label','Utiliser le repas type calculé '+modele.nom);
    button.disabled=modelesBusy;
    button.onclick=()=>useModele(modele.id,'quick-modele-status');
    list.appendChild(button);
  });
  foods.forEach(({name,custom})=>{
    const collision=custom?!!lookupCarbs(name):customFoods.some(food=>normalizeFoodName(food.name)===normalizeFoodName(name));
    const button=document.createElement('button');
    button.type='button';
    button.className='quick-food-btn';
    button.textContent='+ '+name+(collision?(custom?' (repas préparé)':' (Ciqual)'):'');
    button.setAttribute('aria-label',custom?`Ajouter ${name}, repas préparé, ${custom.portion}, ${custom.dose} unités`:'Ajouter '+name+(collision?' (Ciqual)':''));
    button.onclick=()=>addQuickFood(name,custom);
    list.appendChild(button);
  });
  if(!foods.length&&!matchingModeles.length){
    list.textContent=modelesLoadState==='ready'
      ? 'Aucun aliment ou repas type calculé trouvé. Vous pouvez le saisir ou enregistrer un repas préparé avec dose à estimer.'
      : 'Aucun aliment trouvé.';
  }
}

function addQuickFood(name,custom,focus=true){
  let meal=meals.find(m=>!m.name.trim()&&!m.grammes&&m.insulin==='');
  if(!meal){
    addMeal();
    meal=meals[meals.length-1];
  }
  const nameInput=document.getElementById('meal-name-'+meal.id);
  nameInput.value=name;
  nameInput.dispatchEvent(new Event('input',{bubbles:true}));
  if(custom){
    meal.portion=custom.portion;
    const row=document.getElementById('meal-row-'+meal.id);
    const insulin=document.getElementById('meal-ins-'+meal.id);
    insulin.value=custom.dose;
    insulin.dispatchEvent(new Event('input',{bubbles:true}));
    row.replaceWith(createMealRow(meal));
    if(focus)document.getElementById('meal-ins-'+meal.id).focus();
  }else{
    if(focus)document.getElementById('meal-grm-'+meal.id).focus();
  }
}

function openCustomFoodCreator(){
  if(mealMode!=='custom'||!customFoodsReady||customFoodsBusy)return;
  const loadId=customFoodsLoadId;
  const open=()=>{
    if(mealMode!=='custom'||!customFoodsReady||customFoodsBusy||loadId!==customFoodsLoadId){
      document.getElementById('meal-preset-status').textContent='Les repas préparés ne sont plus disponibles. Réessayez.';
      return;
    }
    if(editingCustomFoodId!==null)resetCustomFoodForm();
    document.getElementById('meal-custom-form-slot').appendChild(document.getElementById('custom-food-form'));
    document.getElementById('meal-custom-status-slot').appendChild(document.getElementById('custom-food-status'));
    document.getElementById('custom-food-status').textContent='';
    document.getElementById('meal-custom-creator').hidden=false;
    document.getElementById('meal-custom-create').hidden=true;
    document.getElementById('custom-food-name').focus();
  };
  if(editingCustomFoodId!==null)return confirmAction('Les modifications non enregistrées du repas préparé seront perdues.',open,
    {title:'Abandonner les modifications ?',confirmLabel:'Abandonner',danger:true});
  open();
}

function closeCustomFoodCreator(restoreFocus=true){
  const creator=document.getElementById('meal-custom-creator');
  if(creator.hidden)return;
  document.getElementById('custom-food-form-home').appendChild(document.getElementById('custom-food-form'));
  document.getElementById('custom-food-status-home').appendChild(document.getElementById('custom-food-status'));
  creator.hidden=true;
  const button=document.getElementById('meal-custom-create');
  button.hidden=mealMode!=='custom';
  if(restoreFocus&&!button.hidden)button.focus();
}

function prefillCustomFood(){
  const manager=document.getElementById('custom-food-manager');
  const name=document.getElementById('custom-food-name');
  if(manager.open&&document.getElementById('meal-custom-creator').hidden&&!editingCustomFoodId&&!name.value.trim()){
    name.value=document.getElementById('quick-food-search').value.trim();
  }
}

function resetCustomFoodForm(){
  editingCustomFoodId=null;
  document.getElementById('custom-food-form').reset();
  document.getElementById('custom-food-name').disabled=false;
  document.getElementById('custom-food-save').textContent='Enregistrer le repas';
  document.getElementById('custom-food-cancel').hidden=true;
}

function renderCustomFoodManager(){
  const list=document.getElementById('custom-food-items');
  list.textContent='';
  customFoods.forEach(food=>{
    const item=document.createElement('div');
    item.className='custom-food-item';
    const label=document.createElement('span');
    label.textContent=food.name;
    const edit=document.createElement('button');
    edit.type='button';edit.className='modele-btn';edit.textContent='Modifier';
    edit.disabled=customFoodsBusy||!customFoodsReady;
    edit.setAttribute('aria-label','Modifier '+food.name);
    edit.onclick=()=>editCustomFood(food.id);
    const remove=document.createElement('button');
    remove.type='button';remove.className='modele-btn';remove.textContent='Supprimer';
    remove.disabled=customFoodsBusy||!customFoodsReady;
    remove.setAttribute('aria-label','Supprimer '+food.name);
    remove.onclick=()=>deleteCustomFood(food.id);
    item.append(label,edit,remove);
    list.appendChild(item);
  });
}

function setCustomFoodsBusy(busy){
  customFoodsBusy=busy;
  document.getElementById('meal-custom-create').disabled=busy||!customFoodsReady;
  document.getElementById('meal-custom-close').disabled=busy;
  document.getElementById('custom-food-save').disabled=busy||!customFoodsReady;
  document.getElementById('custom-food-name').disabled=busy||editingCustomFoodId!==null;
  document.getElementById('custom-food-portion').disabled=busy;
  document.getElementById('custom-food-dose').disabled=busy;
  document.getElementById('custom-food-cancel').disabled=busy;
  renderCustomFoodManager();
}

function clearCustomFoods(){
  customFoodsLoadId++;
  customFoods=[];
  customFoodsReady=false;
  customFoodsBusy=false;
  closeCustomFoodCreator(false);
  resetCustomFoodForm();
  setCustomFoodsBusy(false);
  document.getElementById('custom-food-retry').hidden=true;
  document.getElementById('custom-food-status').textContent='';
  renderCustomFoodManager();
  renderQuickFoods();
  if(mealMode==='custom')renderMealPresetChoices();
}

async function loadCustomFoods(){
  const loadId=++customFoodsLoadId;
  const status=document.getElementById('custom-food-status');
  customFoodsReady=false;
  customFoods=[];
  resetCustomFoodForm();
  setCustomFoodsBusy(false);
  renderQuickFoods();
  document.getElementById('custom-food-retry').hidden=true;
  status.textContent='Chargement des repas préparés…';
  if(mealMode==='custom')renderMealPresetChoices();
  try{
    const foods=await fetchCustomFoods();
    if(loadId!==customFoodsLoadId)return;
    const seen=new Set();
    foods.forEach(food=>{
      if(typeof food.id!=='string'||typeof food.name!=='string'||food.name.trim().length<2||
         /[|:\[\]]/.test(food.name)||
         typeof food.portion!=='string'||!food.portion.trim()||/[|\[\]]/.test(food.portion)||
         typeof food.dose!=='number'||!Number.isFinite(food.dose)||food.dose<0||seen.has(normalizeFoodName(food.name))){
        throw new Error('Données de repas préparé invalides ou en double.');
      }
      seen.add(normalizeFoodName(food.name));
    });
    customFoods=foods;
    customFoodsReady=true;
    setCustomFoodsBusy(false);
    status.textContent='';
    renderCustomFoodManager();
    renderQuickFoods();
    if(mealMode==='custom')renderMealPresetChoices();
  }catch(error){
    if(loadId!==customFoodsLoadId)return;
    console.error('Chargement des repas préparés impossible :',error);
    status.textContent='Impossible de charger les repas préparés : '+error.message;
    document.getElementById('custom-food-retry').hidden=false;
    if(mealMode==='custom')renderMealPresetChoices();
  }
}

async function saveCustomFood(event){
  event.preventDefault();
  const status=document.getElementById('custom-food-status');
  if(!customFoodsReady||customFoodsBusy){
    status.textContent='Chargez vos repas préparés avant de les modifier.';
    return;
  }
  const name=document.getElementById('custom-food-name').value.trim().replace(/\s+/g,' ');
  const portion=document.getElementById('custom-food-portion').value.trim();
  const doseInput=document.getElementById('custom-food-dose');
  const dose=Number(doseInput.value);
  const key=normalizeFoodName(name);
  if(name.length<2||!portion||/[|:\[\]]/.test(name)||/[|\[\]]/.test(portion)||doseInput.value===''||!Number.isFinite(dose)||dose<0){
    status.textContent='Renseignez un nom, une portion et une dose positive ou nulle. Évitez | [ ] et « : » dans le nom.';
    return;
  }
  const editedFood=customFoods.find(food=>food.id===editingCustomFoodId);
  if((lookupCarbs(name)&&(!editedFood||normalizeFoodName(editedFood.name)!==key))||
     customFoods.some(food=>normalizeFoodName(food.name)===key&&food.id!==editingCustomFoodId)){
    status.textContent='Ce nom existe déjà. Choisissez un autre nom ou modifiez le repas préparé existant.';
    return;
  }
  const food={name,portion,dose};
  const loadId=customFoodsLoadId;
  setCustomFoodsBusy(true);
  status.textContent='Enregistrement en cours…';
  try{
    const id=editingCustomFoodId||encodeURIComponent(key);
    await persistCustomFood(id,food);
    if(loadId!==customFoodsLoadId)return;
    customFoods=customFoods.filter(item=>item.id!==id).concat({id,...food});
    resetCustomFoodForm();
    renderCustomFoodManager();
    renderQuickFoods();
    if(mealMode==='custom'&&!document.getElementById('meal-custom-creator').hidden){
      renderMealPresetChoices(true);
      status.textContent='Repas préparé enregistré. Sélectionnez-le dans la liste pour l’utiliser.';
    }else{
      status.textContent='Repas préparé enregistré.';
    }
  }catch(error){
    if(loadId!==customFoodsLoadId)return;
    console.error('Enregistrement de l’aliment impossible :',error);
    status.textContent='Impossible d’enregistrer le repas : '+error.message;
  }finally{
    if(loadId===customFoodsLoadId)setCustomFoodsBusy(false);
  }
}

function editCustomFood(id){
  const food=customFoods.find(item=>item.id===id);
  if(!food||!customFoodsReady||customFoodsBusy)return;
  const edit=()=>{
    if(!customFoodsReady||customFoodsBusy||!customFoods.includes(food)){
      document.getElementById('custom-food-status').textContent='Ce repas préparé n’est plus disponible. Réessayez.';
      return;
    }
    editingCustomFoodId=id;
    document.getElementById('custom-food-name').value=food.name;
    document.getElementById('custom-food-name').disabled=true;
    document.getElementById('custom-food-portion').value=food.portion;
    document.getElementById('custom-food-dose').value=food.dose;
    document.getElementById('custom-food-save').textContent='Enregistrer les modifications';
    document.getElementById('custom-food-cancel').hidden=false;
    document.getElementById('custom-food-portion').focus();
  };
  if(!document.getElementById('meal-management-view').hidden&&
     !document.getElementById('meal-custom-creator').hidden&&
     ['custom-food-name','custom-food-portion','custom-food-dose'].some(field=>document.getElementById(field).value.trim())){
    return confirmAction('Le brouillon du repas préparé sera remplacé.',edit,
      {title:'Abandonner le brouillon ?',confirmLabel:'Abandonner',danger:true});
  }
  edit();
}

function deleteCustomFood(id){
  const food=customFoods.find(item=>item.id===id);
  if(!food||!customFoodsReady||customFoodsBusy)return;
  const loadId=customFoodsLoadId;
  return confirmAction('Supprimer le repas préparé « '+food.name+' » ?',async()=>{
    if(loadId!==customFoodsLoadId||!customFoodsReady||customFoodsBusy){
      document.getElementById('custom-food-status').textContent='La liste a changé. Réessayez la suppression.';
      return;
    }
    const status=document.getElementById('custom-food-status');
    setCustomFoodsBusy(true);
    try{
      await removeCustomFood(id);
      if(loadId!==customFoodsLoadId)return;
      customFoods=customFoods.filter(item=>item.id!==id);
      if(editingCustomFoodId===id)resetCustomFoodForm();
      renderCustomFoodManager();
      renderQuickFoods();
      status.textContent='Repas préparé supprimé.';
    }catch(error){
      if(loadId!==customFoodsLoadId)return;
      console.error('Suppression de l’aliment impossible :',error);
      status.textContent='Impossible de supprimer le repas : '+error.message;
    }finally{
      if(loadId===customFoodsLoadId)setCustomFoodsBusy(false);
    }
  },{title:'Supprimer le repas',confirmLabel:'Supprimer',danger:true});
}

function validResucrage(name,portion){
  return typeof name==='string'&&name.trim().length>0&&name.length<=80&&
    !/[|:\[\]\r\n]/.test(name)&&(portion===undefined||
      (typeof portion==='string'&&portion.trim().length>0&&portion.length<=100&&!/[|\[\]\r\n]/.test(portion)));
}

function resucrageErrorMessage(error){
  return error.code==='permission-denied'
    ? 'Accès Firestore refusé. Vérifiez les règles de sécurité pour vos modèles de resucrage. ('+error.message+')'
    : error.message;
}

function renderResucrageChoices(){
  const choices=document.getElementById('resucrage-choices');
  choices.textContent='';
  if(resucragesReady)resucrages.forEach(item=>{
    const button=document.createElement('button');
    button.type='button';
    button.className='modele-btn';
    button.dataset.modelId=item.id;
    button.textContent=item.name+(item.portion?' · '+item.portion:'');
    button.disabled=resucragesBusy;
    button.onclick=()=>addResucrage(item.id);
    choices.appendChild(button);
  });
  document.getElementById('resucrage-choice-status').textContent=!resucragesReady
    ? document.getElementById('resucrage-status').textContent||'Modèles de resucrage non chargés.'
    : !resucrages.length?'Aucun modèle. Créez-en un dans « Gérer ».':'';
  renderResucrageSelected();
}

function isCountedResucrage(meal){
  return meal.resucrage===true&&typeof meal.resucrageModelId==='string'&&
    Number.isSafeInteger(meal.resucrageCount)&&meal.resucrageCount>0;
}

function renderResucrageSelected(focusId,focusAction){
  const list=document.getElementById('resucrage-selected');
  list.textContent='';
  meals.filter(isCountedResucrage).forEach(meal=>{
    const row=document.createElement('li');
    row.dataset.mealId=meal.id;
    const label=document.createElement('div');
    label.className='resucrage-selected-label';
    const count=document.createElement('strong');
    count.textContent=meal.resucrageName+' : '+meal.resucrageCount;
    label.appendChild(count);
    if(meal.resucragePortion){
      const portion=document.createElement('small');
      portion.textContent='Portion enregistrée : '+meal.resucragePortion;
      label.appendChild(portion);
    }
    const minus=document.createElement('button');
    minus.type='button';minus.className='modele-btn resucrage-count-btn';minus.textContent='−';
    minus.dataset.action='minus';
    minus.setAttribute('aria-label','Retirer une unité de '+meal.resucrageName);
    minus.onclick=()=>changeResucrageCount(meal.id,-1);
    const plus=document.createElement('button');
    plus.type='button';plus.className='modele-btn resucrage-count-btn';plus.textContent='+';
    plus.dataset.action='plus';
    plus.setAttribute('aria-label','Ajouter une unité de '+meal.resucrageName);
    plus.onclick=()=>changeResucrageCount(meal.id,1);
    row.append(label,minus,plus);
    list.appendChild(row);
    if(meal.id===focusId&&focusAction)row.querySelector('[data-action="'+focusAction+'"]').focus();
  });
}

function renderResucrageManager(){
  const list=document.getElementById('resucrage-items');
  list.textContent='';
  document.getElementById('resucrage-create').disabled=!resucragesReady||resucragesBusy;
  document.getElementById('resucrage-name').disabled=resucragesBusy;
  resucrages.slice().sort((a,b)=>compareFrenchNames(a.name,b.name)).forEach(item=>{
    const container=document.createElement('div');
    container.className='modele-item';
    const toggle=document.createElement('button');
    toggle.type='button';
    toggle.className='modele-item-toggle';
    toggle.textContent=item.name;
    toggle.disabled=resucragesBusy;
    toggle.setAttribute('aria-expanded',String(expandedResucrageId===item.id));
    toggle.onclick=()=>toggleResucrage(item.id);
    container.appendChild(toggle);
    if(expandedResucrageId===item.id){
      container.classList.add('is-expanded');
      const form=document.createElement('form');
      form.id='resucrage-edit-form';
      const nameLabel=document.createElement('label');
      nameLabel.htmlFor='resucrage-edit-name';
      nameLabel.textContent='Nom du resucrage';
      const name=document.createElement('input');
      name.id=nameLabel.htmlFor;name.type='text';name.required=true;name.maxLength=80;name.value=item.name;name.disabled=resucragesBusy;
      if(item.portion){
        const portion=document.createElement('p');
        portion.className='hint';
        portion.textContent='Portion enregistrée : '+item.portion;
        form.appendChild(portion);
      }
      const actions=document.createElement('div');
      actions.className='custom-food-actions';
      const save=document.createElement('button');
      save.type='submit';save.className='modele-btn';save.textContent='Enregistrer';save.disabled=resucragesBusy;
      const remove=document.createElement('button');
      remove.type='button';remove.className='modele-btn';remove.textContent='Supprimer';remove.disabled=resucragesBusy;
      remove.onclick=()=>removeResucrage(item.id);
      actions.append(save,remove);
      form.prepend(nameLabel,name);
      form.appendChild(actions);
      form.onsubmit=event=>editResucrage(event,item.id);
      container.appendChild(form);
    }
    list.appendChild(container);
  });
  renderResucrageChoices();
}

function resucrageEditDirty(){
  const current=resucrages.find(item=>item.id===expandedResucrageId);
  const form=document.getElementById('resucrage-edit-form');
  return !!(current&&form&&form.elements['resucrage-edit-name'].value!==current.name);
}

function toggleResucrage(id){
  const apply=()=>{
    if(!resucragesReady||resucragesBusy||!resucrages.some(item=>item.id===id))return;
    expandedResucrageId=expandedResucrageId===id?null:id;
    renderResucrageManager();
  };
  if(resucrageEditDirty())return confirmAction('Les modifications non enregistrées seront perdues.',apply,
    {title:'Abandonner les modifications ?',confirmLabel:'Abandonner',danger:true});
  apply();
}

function clearResucrages(){
  resucragesLoadId++;
  resucrages=[];resucragesReady=false;resucragesBusy=false;
  expandedResucrageId=null;
  document.getElementById('resucrage-create-form').reset();
  document.getElementById('resucrage-status').textContent='';
  document.getElementById('resucrage-retry').hidden=true;
  document.getElementById('resucrage-choice-retry').hidden=true;
  renderResucrageManager();
}

async function loadResucrages(){
  const loadId=++resucragesLoadId;
  resucragesReady=false;resucragesBusy=false;resucrages=[];expandedResucrageId=null;
  document.getElementById('resucrage-status').textContent='Chargement des modèles de resucrage…';
  document.getElementById('resucrage-retry').hidden=true;
  document.getElementById('resucrage-choice-retry').hidden=true;
  renderResucrageManager();
  try{
    const items=await fetchResucrages();
    if(loadId!==resucragesLoadId)return;
    if(!Array.isArray(items)||items.some(item=>!item||typeof item.id!=='string'||!item.id||!validResucrage(item.name,item.portion))||
       new Set(items.map(item=>item.id)).size!==items.length)throw new Error('Données de resucrage invalides.');
    resucrages=items;resucragesReady=true;
    document.getElementById('resucrage-status').textContent=items.length?'':'Aucun modèle de resucrage enregistré.';
  }catch(error){
    if(loadId!==resucragesLoadId)return;
    console.error('Chargement des modèles de resucrage impossible :',error);
    document.getElementById('resucrage-status').textContent='Impossible de charger les modèles : '+resucrageErrorMessage(error);
    document.getElementById('resucrage-retry').hidden=false;
    document.getElementById('resucrage-choice-retry').hidden=false;
  }
  renderResucrageManager();
}

function setResucragesBusy(busy){
  resucragesBusy=busy;
  document.getElementById('resucrage-create').disabled=busy||!resucragesReady;
  document.getElementById('resucrage-name').disabled=busy;
  document.querySelectorAll('#resucrage-items button, #resucrage-edit-form input').forEach(element=>element.disabled=busy);
  document.querySelectorAll('#resucrage-choices button').forEach(element=>element.disabled=busy||!resucragesReady);
}

async function writeResucrage(id,name){
  const status=document.getElementById('resucrage-status');
  name=name.trim();
  if(!validResucrage(name)){
    status.textContent='Renseignez un nom. Évitez | [ ] et « : » dans le nom.';
    return;
  }
  if(!resucragesReady||resucragesBusy){status.textContent='Chargez les modèles avant de les modifier.';return}
  const loadId=resucragesLoadId;
  const form=document.getElementById('resucrage-edit-form');
  setResucragesBusy(true);
  status.textContent='Enregistrement en cours…';
  try{
    if(id){
      if(!resucrages.some(item=>item.id===id))throw new Error('Ce modèle n’est plus disponible.');
      await updateResucrage(id,{name});
      if(loadId!==resucragesLoadId)return;
      resucrages=resucrages.map(item=>item.id===id?{...item,name}:item);
    }else{
      const saved=await saveResucrage({name});
      if(loadId!==resucragesLoadId)return;
      resucrages.push({id:saved.id,name});
      document.getElementById('resucrage-create-form').reset();
    }
    expandedResucrageId=null;
    status.textContent='Modèle de resucrage enregistré.';
  }catch(error){
    if(loadId!==resucragesLoadId)return;
    console.error('Enregistrement du modèle de resucrage impossible :',error);
    status.textContent='Impossible d’enregistrer le modèle : '+resucrageErrorMessage(error);
  }finally{
    if(loadId===resucragesLoadId){
      setResucragesBusy(false);
      if(!form||!expandedResucrageId)renderResucrageManager();
    }
  }
}

function createResucrage(event){
  event.preventDefault();
  if(resucrageEditDirty()){
    document.getElementById('resucrage-status').textContent='Enregistrez ou abandonnez les modifications du modèle ouvert avant d’en créer un autre.';
    return;
  }
  return writeResucrage(null,document.getElementById('resucrage-name').value);
}

function editResucrage(event,id){
  event.preventDefault();
  return writeResucrage(id,document.getElementById('resucrage-edit-name').value);
}

function removeResucrage(id){
  const item=resucrages.find(entry=>entry.id===id);
  if(!item||!resucragesReady||resucragesBusy)return;
  const loadId=resucragesLoadId;
  return confirmAction('Supprimer le modèle de resucrage « '+item.name+' » ?',async()=>{
    if(loadId!==resucragesLoadId||!resucragesReady||resucragesBusy||!resucrages.includes(item)){
      document.getElementById('resucrage-status').textContent='La liste a changé. Réessayez la suppression.';
      return;
    }
    setResucragesBusy(true);
    try{
      await deleteResucrage(id);
      if(loadId!==resucragesLoadId)return;
      resucrages=resucrages.filter(entry=>entry.id!==id);
      expandedResucrageId=null;
      document.getElementById('resucrage-status').textContent='Modèle de resucrage supprimé.';
    }catch(error){
      if(loadId!==resucragesLoadId)return;
      console.error('Suppression du modèle de resucrage impossible :',error);
      document.getElementById('resucrage-status').textContent='Impossible de supprimer le modèle : '+resucrageErrorMessage(error);
    }finally{
      if(loadId===resucragesLoadId){
        setResucragesBusy(false);
        if(!expandedResucrageId)renderResucrageManager();
      }
    }
  },{title:'Supprimer le modèle',confirmLabel:'Supprimer',danger:true});
}

function hasOtherResucrageData(){
  return meals.some(meal=>!isCountedResucrage(meal)&&(meal.name.trim()||meal.grammes||meal.insulin!==''))||
    document.getElementById('bonus').value.trim()!=='';
}

function formatResucragePortion(count,portion){
  return portion?count+' × '+portion:count+' unité'+(count>1?'s':'');
}

function addResucrage(id){
  const item=resucrages.find(entry=>entry.id===id);
  if(!item||!resucragesReady||resucragesBusy)return;
  const loadId=resucragesLoadId;
  const apply=()=>{
    if(loadId!==resucragesLoadId||!resucragesReady||resucragesBusy||!resucrages.includes(item)||mealMode!=='resucrage'){
      document.getElementById('resucrage-choice-status').textContent='Ce modèle n’est plus disponible. Réessayez.';
      return;
    }
    if(hasOtherResucrageData()){
      meals=[];document.getElementById('meal-list').textContent='';
      document.getElementById('bonus').value='';
    }
    meals.filter(meal=>!isCountedResucrage(meal)&&!meal.name.trim()&&!meal.grammes&&meal.insulin==='').forEach(meal=>{
      document.getElementById('meal-row-'+meal.id).remove();
      meals=meals.filter(entry=>entry!==meal);
    });
    let meal=meals.find(entry=>isCountedResucrage(entry)&&entry.resucrageModelId===item.id&&
      entry.resucrageName===item.name&&entry.resucragePortion===(item.portion||''));
    if(!meal){
      const portion=item.portion||'';
      meal={id:nextMealId(),name:'Resucrage - '+item.name,portion:formatResucragePortion(1,portion),grammes:'',insulin:'0',
        resucrage:true,resucrageModelId:item.id,resucrageName:item.name,resucragePortion:portion,resucrageCount:1};
      meals.push(meal);
      document.getElementById('meal-list').appendChild(createMealRow(meal));
      updateTotal();
      renderResucrageSelected();
    }else{
      changeResucrageCount(meal.id,1,false);
    }
  };
  if(hasOtherResucrageData())return confirmAction('Le repas et le bolus / malus actuellement saisis seront remplacés.',apply,
    {title:'Remplacer la saisie ?',confirmLabel:'Remplacer'});
  apply();
}

function changeResucrageCount(id,delta,restoreFocus=true){
  const meal=meals.find(entry=>entry.id===id&&isCountedResucrage(entry));
  if(!meal||![-1,1].includes(delta))return;
  const count=meal.resucrageCount+delta;
  if(!Number.isSafeInteger(count)){
    document.getElementById('resucrage-choice-status').textContent='La quantité maximale est atteinte.';
    return;
  }
  if(count===0){
    meals=meals.filter(entry=>entry!==meal);
    document.getElementById('meal-row-'+meal.id).remove();
    if(!meals.length)addMeal();
    updateTotal();
    renderResucrageSelected();
    const button=Array.from(document.querySelectorAll('#resucrage-choices button')).find(entry=>entry.dataset.modelId===meal.resucrageModelId);
    if(button)button.focus();
    return;
  }
  meal.resucrageCount=count;
  meal.portion=formatResucragePortion(count,meal.resucragePortion);
  const row=document.getElementById('meal-row-'+meal.id);
  row.replaceWith(createMealRow(meal));
  updateTotal();
  renderResucrageSelected(restoreFocus?id:null,delta>0?'plus':'minus');
}

function nextMealId(){
  lastMealId=Math.max(Date.now(),lastMealId+1);
  return lastMealId;
}

function createMealRow(m,onUpdate=updateMeal,onRemove=removeMeal,requirePortion=true,searchFoods=false){
  const d=document.createElement('div');
  d.className='meal-item';
  d.id='meal-row-'+m.id;

  const nameInput=document.createElement('input');
  nameInput.type='text'; nameInput.placeholder="Nom de l'aliment";
  nameInput.id='meal-name-'+m.id; nameInput.value=m.name;
  const carbHint=document.createElement('span');
  carbHint.className='carb-hint';
  const foodSuggestions=document.createElement('div');
  foodSuggestions.className='meal-food-suggestions';
  foodSuggestions.id='meal-suggestions-'+m.id;
  foodSuggestions.setAttribute('role','group');
  foodSuggestions.setAttribute('aria-label','Suggestions d’aliments Ciqual');
  foodSuggestions.hidden=true;
  if(searchFoods){
    nameInput.setAttribute('aria-controls',foodSuggestions.id);
    nameInput.autocomplete='off';
  }
  let portionFields=null;

  function renderFoodSuggestions(){
    foodSuggestions.textContent='';
    const query=nameInput.value.trim();
    if(!searchFoods||query.length<2||lookupCarbs(query)){
      foodSuggestions.hidden=true;
      return;
    }
    const matches=searchCiqualFoods(query).slice(0,8);
    foodSuggestions.hidden=!matches.length;
    matches.forEach(([name])=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='meal-food-option';
      button.textContent=name;
      button.onclick=()=>{
        if(!(parseFloat(grmInput.value)>0)){
          insInput.value='';
          onUpdate(m.id,'insulin','');
        }
        nameInput.value=name;
        nameInput.dispatchEvent(new Event('input',{bubbles:true}));
        grmInput.focus();
      };
      foodSuggestions.appendChild(button);
    });
  }

  let carbsPer100=null;
  function recalcInsulin(){
    if(m.resucrage||nameInput.dataset.customFoodName)return;
    const g=parseFloat(grmInput.value);
    if(carbsPer100!==null && g>0){
      const units=Math.round(carbsPer100*g/100/CARBS_PER_UNIT);
      insInput.value=units;
      onUpdate(m.id,'insulin',units);
    }
  }

  function refreshCarbInfo(recalculate){
    if(m.resucrage){
      carbHint.textContent='Aucune dose d’insuline calculée automatiquement';
      carbHint.style.color='var(--amber)';
      return;
    }
    const q=nameInput.value.trim();
    if(q.length>=2){
      const match=lookupCarbs(q);
      if(match){
        carbsPer100=match[1];
        const ins=Math.round(match[1]/CARBS_PER_UNIT*10)/10;
        carbHint.textContent='\uD83C\uDF3E '+match[1]+'g gluc./100g \u2192 estimation ~'+ins+' U';
        carbHint.style.color='var(--amber)';
        if(recalculate)recalcInsulin();
      } else {
        carbsPer100=null;
        carbHint.textContent='Glucides inconnus : choisissez un aliment dans la recherche et vérifiez la dose.';
        carbHint.style.color='';
      }
    } else {carbsPer100=null;carbHint.textContent='';}
  }
  nameInput.oninput=()=>{
    const changingCustom=nameInput.dataset.customFoodName&&nameInput.value!==nameInput.dataset.customFoodName;
    if(changingCustom){
      delete nameInput.dataset.customFoodName;
      delete m.portion;
      if(portionFields)portionFields.remove();
      insInput.value='';
      onUpdate(m.id,'insulin','');
    }
    onUpdate(m.id,'name',nameInput.value);
    refreshCarbInfo(!changingCustom);
    renderFoodSuggestions();
  };
  if(searchFoods){
    nameInput.addEventListener('focus',()=>{
      if(!nameInput.dataset.customFoodName)renderFoodSuggestions();
    });
    nameInput.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!foodSuggestions.hidden){
        event.preventDefault();
        foodSuggestions.hidden=true;
      }
    });
    d.addEventListener('focusout',event=>{
      if(event.relatedTarget!==nameInput&&!foodSuggestions.contains(event.relatedTarget))foodSuggestions.hidden=true;
    });
  }

  const grmLabel=document.createElement('label');
  grmLabel.textContent='Grammes';
  grmLabel.style.marginTop='6px';
  const grmInput=document.createElement('input');
  grmInput.type='number'; grmInput.placeholder='0'; grmInput.min='0'; grmInput.step='1';
  grmInput.id='meal-grm-'+m.id; grmInput.value=m.grammes||'';
  grmLabel.htmlFor=grmInput.id;
  grmInput.oninput=()=>{onUpdate(m.id,'grammes',grmInput.value);recalcInsulin();};

  const insInput=document.createElement('input');
  insInput.type='number'; insInput.placeholder='0'; insInput.min='0'; insInput.step='any';
  insInput.id='meal-ins-'+m.id; insInput.value=m.insulin;
  insInput.style.textAlign='right';
  insInput.oninput=()=>{onUpdate(m.id,'insulin',insInput.value)};

  const rmBtn=document.createElement('button');
  rmBtn.type='button';rmBtn.className='rm-btn'; rmBtn.textContent='✕';
  rmBtn.setAttribute('aria-label','Retirer cet aliment');
  rmBtn.onclick=()=>onRemove(m.id);

  const insLabel=document.createElement('label');
  insLabel.textContent='Insuline (U)';
  insLabel.style.marginTop='6px';
  insLabel.htmlFor=insInput.id;

  const nameWrapper=document.createElement('div');
  nameWrapper.style.cssText='display:flex;flex-direction:column;gap:2px;min-width:0';
  nameWrapper.appendChild(nameInput);
  nameWrapper.appendChild(carbHint);
  if(searchFoods)nameWrapper.appendChild(foodSuggestions);
  if(m.portion){
    portionFields=document.createElement('div');
    const portionLabel=document.createElement('label');
    portionLabel.textContent='Portion';
    portionLabel.htmlFor='meal-portion-'+m.id;
    const portionInput=document.createElement('input');
    portionInput.type='text';portionInput.id=portionLabel.htmlFor;portionInput.value=m.portion;
    const portionStatus=document.createElement('span');
    portionStatus.className='hint';
    portionStatus.setAttribute('role','status');
    function validatePortion(){
      const message=requirePortion&&!portionInput.value.trim()?'Renseignez la portion associée à la dose.':
        /[|\[\]]/.test(portionInput.value)?'Évitez | [ ] dans les portions.':'';
      portionInput.setCustomValidity(message);
      portionStatus.textContent=message;
    }
    portionInput.oninput=()=>{validatePortion();onUpdate(m.id,'portion',portionInput.value)};
    validatePortion();
    portionFields.append(portionLabel,portionInput);
    if(!m.resucrage){
      const portionNote=document.createElement('p');
      portionNote.id='meal-portion-note-'+m.id;
      portionNote.className='insulin-estimate-note meal-prepared-note';
      portionNote.textContent='Modifier la portion ne recalcule pas la dose d’insuline. Vérifiez la portion et la dose.';
      portionInput.setAttribute('aria-describedby',portionNote.id);
      portionFields.appendChild(portionNote);
    }
    portionFields.appendChild(portionStatus);
    nameWrapper.appendChild(portionFields);
  }
  nameWrapper.appendChild(grmLabel);
  nameWrapper.appendChild(grmInput);
  nameWrapper.appendChild(insLabel);
  nameWrapper.appendChild(insInput);
  d.appendChild(nameWrapper);
  d.appendChild(rmBtn);
  if(m.name)refreshCarbInfo(false);
  if(m.portion){
    nameInput.dataset.customFoodName=m.name;
    carbHint.textContent=m.resucrage?'Aucune dose d’insuline calculée automatiquement':'Dose enregistrée à vérifier (non adaptée au poids)';
    carbHint.style.color='var(--amber)';
  }
  return d;
}

let modeles=[], modelesLoadState='loading', modelesBusy=false;
let expandedModeleId=null, editingModeleId=null, modeleEditorMeals=[], modeleEditorDirty=false;

function renderModeleManager(){
  const list=document.getElementById('modele-items');
  const status=document.getElementById('modele-status');
  const retry=document.getElementById('modele-retry');
  const editor=document.getElementById('modele-editor');
  document.getElementById('modele-editor-home').appendChild(editor);
  list.textContent='';
  retry.hidden=modelesLoadState!=='error';
  retry.disabled=modelesBusy;
  if(modelesLoadState==='loading')status.textContent='Chargement des repas types calculés…';
  else if(modelesLoadState==='error')status.textContent='Impossible de charger les repas types calculés. Réessayez.';
  else status.textContent=modeles.length?'':'Aucun repas type calculé enregistré.';
  if(modelesLoadState==='ready')modeles.slice().sort((a,b)=>compareFrenchNames(a.nom,b.nom)).forEach(modele=>{
    const item=document.createElement('div');
    item.className='modele-item';
    if(expandedModeleId===modele.id)item.classList.add('is-expanded');
    const name=document.createElement('button');
    name.type='button';name.className='modele-item-toggle';
    name.textContent=modele.nom;
    name.dataset.modeleId=modele.id;
    name.disabled=modelesBusy;
    name.setAttribute('aria-expanded',String(expandedModeleId===modele.id));
    name.onclick=()=>toggleModele(modele.id);
    item.appendChild(name);
    if(expandedModeleId===modele.id){
      if(editingModeleId===modele.id){
        item.appendChild(editor);
      }else{
        const actions=document.createElement('div');
        actions.className='modele-item-actions';
        const use=document.createElement('button');
        use.type='button';use.className='modele-btn';use.textContent='Utiliser';
        use.disabled=modelesBusy;
        use.setAttribute('aria-label','Utiliser '+modele.nom);
        use.onclick=()=>useModele(modele.id);
        const edit=document.createElement('button');
        edit.type='button';edit.className='modele-btn';edit.textContent='Modifier';
        edit.disabled=modelesBusy;
        edit.setAttribute('aria-label','Modifier '+modele.nom);
        edit.onclick=()=>editModele(modele.id);
        const remove=document.createElement('button');
        remove.type='button';remove.className='modele-btn';remove.textContent='Supprimer';
        remove.disabled=modelesBusy;
        remove.setAttribute('aria-label','Supprimer '+modele.nom);
        remove.onclick=()=>deleteSelectedModele(modele.id);
        actions.append(use,edit,remove);
        item.appendChild(actions);
      }
    }
    list.appendChild(item);
  });
  document.getElementById('modele-editor-fields').disabled=modelesBusy;
  const editorSaveDisabled=modelesBusy||modelesLoadState!=='ready'||!modeles.some(modele=>modele.id===editingModeleId);
  document.querySelector('#modele-form button[type="submit"]').disabled=editorSaveDisabled;
  document.getElementById('modele-editor-copy').disabled=editorSaveDisabled;
  document.getElementById('modele-save-new').disabled=modelesBusy;
  renderQuickFoods();
}

function resetModeleEditor(){
  editingModeleId=null;
  modeleEditorMeals=[];
  modeleEditorDirty=false;
  document.getElementById('modele-form').reset();
  document.getElementById('modele-editor-meals').textContent='';
  document.getElementById('modele-editor-status').textContent='';
  document.getElementById('modele-editor').hidden=true;
  renderBonusCounter('editor');
}

function cancelModeleEditor(){
  const cancel=()=>{resetModeleEditor();renderModeleManager()};
  if(modeleEditorDirty)return confirmAction('Les modifications non enregistrées seront perdues.',cancel,
    {title:'Abandonner les modifications ?',confirmLabel:'Abandonner',danger:true});
  cancel();
}

function toggleModele(id){
  if(modelesBusy||modelesLoadState!=='ready')return;
  const toggle=()=>{
    if(modelesBusy||modelesLoadState!=='ready'||!modeles.some(modele=>modele.id===id)){
      document.getElementById('modele-status').textContent='Ce repas type calculé n’est plus disponible. Réessayez.';
      return;
    }
    if(editingModeleId)resetModeleEditor();
    expandedModeleId=expandedModeleId===id?null:id;
    renderModeleManager();
    const button=Array.from(document.querySelectorAll('.modele-item-toggle')).find(item=>item.dataset.modeleId===id);
    if(button)button.focus();
  };
  if(modeleEditorDirty)return confirmAction('Les modifications non enregistrées seront perdues.',toggle,
    {title:'Abandonner les modifications ?',confirmLabel:'Abandonner',danger:true});
  toggle();
}

function markModeleEditorDirty(){modeleEditorDirty=true}

function updateModeleEditorMeal(id,field,value){
  const meal=modeleEditorMeals.find(item=>item.id===id);
  if(meal){meal[field]=value;markModeleEditorDirty()}
  renderBonusCounter('editor');
}

function removeModeleEditorMeal(id){
  modeleEditorMeals=modeleEditorMeals.filter(item=>item.id!==id);
  const row=document.getElementById('meal-row-'+id);
  if(row)row.remove();
  markModeleEditorDirty();
  renderBonusCounter('editor');
}

function appendModeleEditorMeal(meal){
  modeleEditorMeals.push(meal);
  document.getElementById('modele-editor-meals').appendChild(createMealRow(meal,updateModeleEditorMeal,removeModeleEditorMeal,false,true));
  renderBonusCounter('editor');
}

function addModeleEditorMeal(){
  appendModeleEditorMeal({id:nextMealId(),name:'',grammes:'',insulin:'',portion:''});
  markModeleEditorDirty();
}

async function refreshModeles(){
  modelesLoadState='loading';
  renderModeleManager();
  if(mealMode==='modele')renderMealPresetChoices();
  try{
    modeles=await fetchModeles();
    modelesLoadState='ready';
  }catch(error){
    modelesLoadState='error';
    renderModeleManager();
    if(mealMode==='modele')renderMealPresetChoices();
    throw error;
  }
  if(expandedModeleId&&!modeles.some(modele=>modele.id===expandedModeleId)&&!editingModeleId)expandedModeleId=null;
  renderModeleManager();
  if(editingModeleId&&!modeles.some(modele=>modele.id===editingModeleId)){
    document.getElementById('modele-editor-status').textContent='Ce repas type calculé n’est plus disponible. Les modifications restent affichées.';
  }
  if(mealMode==='modele')renderMealPresetChoices();
}

async function retryModeles(){
  try{await refreshModeles()}
  catch(error){console.error('Chargement des repas types calculés impossible :',error)}
}

function editModele(id){
  const modele=modeles.find(item=>item.id===id);
  if(!modele||modelesBusy||modelesLoadState!=='ready')return;
  if(editingModeleId===id)return;
  if(!isValidModele(modele)){
    document.getElementById('modele-status').textContent='Ce repas type calculé contient des données invalides.';
    return;
  }
  const edit=()=>{
    if(modelesBusy||modelesLoadState!=='ready'||!modeles.includes(modele)){
      document.getElementById('modele-status').textContent='Ce repas type calculé n’est plus disponible. Réessayez.';
      return;
    }
    resetModeleEditor();
    editingModeleId=id;
    expandedModeleId=id;
    document.getElementById('modele-name').value=modele.nom;
    document.getElementById('modele-editor-bonus').value=modele.bonus||'';
    modele.repas.forEach(r=>appendModeleEditorMeal({
      id:nextMealId(),name:r.name,grammes:r.grammes??'',insulin:r.insulin??'',portion:r.portion||''
    }));
    document.getElementById('modele-editor').hidden=false;
    renderModeleManager();
    document.querySelector('#modele-editor-meals input[type="text"]').focus();
  };
  if(modeleEditorDirty)return confirmAction('Les modifications non enregistrées seront perdues.',edit,
    {title:'Abandonner les modifications ?',confirmLabel:'Abandonner',danger:true});
  edit();
}

function useModele(id,statusId='modele-status'){
  const modele=modeles.find(item=>item.id===id);
  if(!modele||modelesBusy||modelesLoadState!=='ready')return;
  if(!isValidModele(modele)){
    document.getElementById(statusId).textContent='Ce repas type calculé contient des données invalides.';
    return;
  }
  const use=()=>{
    if(modelesBusy||modelesLoadState!=='ready'||!modeles.includes(modele)){
      document.getElementById(statusId).textContent='Ce repas type calculé n’est plus disponible. Réessayez.';
      return;
    }
    applyModeleData(modele);
    const message='Repas type calculé chargé dans la saisie ci-dessous. Vérifiez les quantités et les doses.';
    if(!document.getElementById('meal-management-view').hidden){
      closeMealManagement(false);
      if(!document.getElementById('tab-saisie').classList.contains('active')){
        switchTab('saisie',document.getElementById('tab-saisie-button'));
      }
      goStep(3);
      editCurrentMeal();
      document.getElementById('quick-modele-status').textContent=message;
    }else{
      document.getElementById(statusId).textContent=message;
    }
  };
  if(hasMealData())return confirmAction('Le repas et son bolus / malus actuellement saisis seront remplacés.',use,
    {title:'Remplacer le repas ?',confirmLabel:'Remplacer'});
  use();
}

function applyModeleData(modele){
  meals=[];
  document.getElementById('meal-list').innerHTML='';
  (modele.repas||[]).forEach(r=>{
    const m={id:nextMealId(),name:r.name,grammes:r.grammes||'',insulin:r.insulin??'',portion:r.portion||''};
    meals.push(m);
    const row=createMealRow(m);
    document.getElementById('meal-list').appendChild(row);
    const ins=document.getElementById('meal-ins-'+m.id);
    ins.value=r.insulin??'';
    updateMeal(m.id,'insulin',r.insulin??'');
  });
  if(!meals.length)addMeal();
  document.getElementById('bonus').value=modele.bonus||'';
  updateTotal();
}

function hasMealData(){
  return meals.some(m=>m.name.trim()||m.grammes||m.insulin!=='')||
    document.getElementById('bonus').value.trim()!=='';
}

function renderMealPresetSummary(){
  const entered=meals.filter(m=>m.name.trim()||m.grammes||m.insulin!=='');
  const list=document.getElementById('meal-preset-summary');
  list.textContent='';
  entered.forEach(m=>{
    const item=document.createElement('li');
    const portion=m.portion?' · '+m.portion:'';
    const weight=m.grammes?' · '+m.grammes+' g':'';
    const dose=m.insulin===''||m.insulin==null?'dose non renseignée':m.insulin+' U';
    item.textContent=(m.name.trim()||'Aliment non renseigné')+portion+weight+' · '+dose;
    list.appendChild(item);
  });
  if(!entered.length){
    const item=document.createElement('li');
    item.textContent='Aucun aliment saisi';
    list.appendChild(item);
  }
  document.getElementById('meal-preset-details').hidden=!hasMealData();
  document.getElementById('meal-prepared-dose-note').hidden=!entered.some(m=>m.portion&&!m.resucrage);
  const names=entered.map(m=>(m.name.trim()||'aliment non renseigné')+(isCountedResucrage(m)?' · '+m.portion:'')).join(', ');
  const bonus=document.getElementById('bonus').value.trim();
  document.getElementById('meal-current-summary').textContent=hasMealData()
    ? 'Saisie conservée : '+[names,bonus?'bolus / malus '+bonus:''].filter(Boolean).join(' · ')
    : '';
}

function openMealManagement(){
  if(!document.getElementById('meal-management-view').hidden)return;
  if(!document.getElementById('meal-custom-creator').hidden){
    document.getElementById('custom-food-form-home').appendChild(document.getElementById('custom-food-form'));
    document.getElementById('custom-food-status-home').appendChild(document.getElementById('custom-food-status'));
  }
  document.getElementById('main-view').hidden=true;
  document.getElementById('meal-management-view').hidden=false;
  document.getElementById('meal-management-button').setAttribute('aria-expanded','true');
  document.getElementById('meal-management-back').focus();
}

function closeMealManagement(restoreFocus=true){
  if(document.getElementById('meal-management-view').hidden)return;
  if(!document.getElementById('meal-custom-creator').hidden){
    document.getElementById('meal-custom-form-slot').appendChild(document.getElementById('custom-food-form'));
    document.getElementById('meal-custom-status-slot').appendChild(document.getElementById('custom-food-status'));
  }
  document.getElementById('meal-management-view').hidden=true;
  document.getElementById('main-view').hidden=false;
  document.getElementById('meal-management-button').setAttribute('aria-expanded','false');
  if(restoreFocus)document.getElementById('meal-management-button').focus();
}

function toggleMealManagement(){
  if(document.getElementById('meal-management-view').hidden)openMealManagement();
  else closeMealManagement();
}

function setMealMode(mode){
  if(mode!=='custom')closeCustomFoodCreator(false);
  mealMode=mode;
  document.getElementById('meal-mode-menu').hidden=mode!=='menu';
  document.getElementById('meal-manual').hidden=mode!=='manual';
  document.getElementById('meal-preset').hidden=mode!=='modele'&&mode!=='custom';
  document.getElementById('meal-bolus-only').hidden=mode!=='bolus';
  document.getElementById('meal-resucrage').hidden=mode!=='resucrage';
  if(mode==='resucrage')renderResucrageChoices();
  renderMealPresetSummary();
  if(mode==='modele'||mode==='custom'){
    mealPresetPrevious='';
    renderMealPresetChoices();
  }
}

function startBolusOnly(){
  const apply=()=>{
    meals=[];
    document.getElementById('meal-list').innerHTML='';
    addMeal();
    bolusOnlyDose=0;
    setMealMode('bolus');
    updateBolusOnly();
    document.getElementById('bolus-only-plus').focus();
  };
  if(hasMealData())return confirmAction('Le repas et le bolus / malus actuellement saisis seront remplacés. Le bolus seul commencera à 0 U.',apply,
    {title:'Saisir un bolus seul ?',confirmLabel:'Continuer'});
  apply();
}

function updateBolusOnly(){
  document.getElementById('bolus-only').textContent=bolusOnlyDose+' U';
  document.getElementById('bolus-only-minus').disabled=bolusOnlyDose===0;
  document.getElementById('bolus-only-plus').disabled=bolusOnlyDose===Number.MAX_SAFE_INTEGER;
  document.getElementById('bonus').value=String(bolusOnlyDose);
  updateTotal();
  document.getElementById('bolus-only-total').textContent=document.getElementById('total-insulin').textContent;
  renderMealPresetSummary();
}

function changeBolusOnly(delta){
  if(mealMode!=='bolus'||![1,-1].includes(delta))return;
  const next=bolusOnlyDose+delta;
  if(!Number.isSafeInteger(next)||next<0)return;
  bolusOnlyDose=next;
  updateBolusOnly();
}

function editCurrentMeal(){
  setMealMode('manual');
  const heading=document.getElementById('meal-list-heading');
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:'start'});
}

function renderMealPresetChoices(preserveSelection=false){
  const select=document.getElementById('meal-preset-select');
  const label=document.getElementById('meal-preset-label');
  const status=document.getElementById('meal-preset-status');
  const retry=document.getElementById('meal-preset-retry');
  const isModel=mealMode==='modele';
  const items=isModel?modeles:customFoods;
  const ready=isModel?modelesLoadState==='ready':customFoodsReady;
  const failed=isModel?modelesLoadState==='error':!document.getElementById('custom-food-retry').hidden;
  const create=document.getElementById('meal-custom-create');
  create.hidden=isModel||!document.getElementById('meal-custom-creator').hidden;
  create.disabled=!customFoodsReady||customFoodsBusy;
  label.textContent=isModel?'Choisir un repas type calculé':'Choisir un repas préparé';
  select.textContent='';
  const placeholder=document.createElement('option');
  placeholder.value='';
  placeholder.textContent=isModel?'— Choisir un repas type calculé —':'— Choisir un repas —';
  select.appendChild(placeholder);
  if(ready)items.forEach(item=>{
    const option=document.createElement('option');
    option.value=item.id;
    option.textContent=isModel?item.nom:item.name;
    select.appendChild(option);
  });
  select.disabled=!ready||!items.length;
  mealPresetPrevious=preserveSelection&&items.some(item=>item.id===mealPresetPrevious)?mealPresetPrevious:'';
  select.value=mealPresetPrevious;
  status.textContent=failed?'Chargement impossible. Réessayez.'
    : !ready?'Chargement en cours…'
    : !items.length?(isModel?'Aucun repas type calculé enregistré. Créez-en un dans « Gérer ».':'Aucun repas préparé enregistré. Utilisez « Créer un repas préparé ».')
    : '';
  retry.hidden=!failed;
}

async function retryMealPreset(){
  if(mealMode==='custom'){
    await loadCustomFoods();
  }else if(mealMode==='modele'){
    try{await refreshModeles()}
    catch(error){console.error('Chargement des repas types calculés impossible :',error)}
  }
}

function validPresetNumber(value){
  if(value==null||value==='')return true;
  if(typeof value!=='string'&&typeof value!=='number')return false;
  const input=document.createElement('input');
  input.type='number';input.min='0';input.step='any';input.value=String(value);
  return input.value!==''&&input.validity.valid&&Number.isFinite(Number(value));
}

function isValidModele(modele){
  return Array.isArray(modele.repas)&&modele.repas.length>0&&modele.repas.every(r=>
    r&&typeof r.name==='string'&&r.name.trim()&&
    (r.portion==null||typeof r.portion==='string')&&
    [r.grammes,r.insulin].every(validPresetNumber)
  );
}

function selectMealPreset(){
  const select=document.getElementById('meal-preset-select');
  const id=select.value;
  if(!id){select.value=mealPresetPrevious;return}
  const item=(mealMode==='modele'?modeles:customFoods).find(entry=>entry.id===id);
  if(!item){
    document.getElementById('meal-preset-status').textContent='Ce choix n’est plus disponible. Revenez au menu et réessayez.';
    select.value=mealPresetPrevious;
    return;
  }
  if(mealMode==='modele'&&!isValidModele(item)){
    document.getElementById('meal-preset-status').textContent='Ce repas type calculé contient des données invalides et ne peut pas être chargé.';
    select.value=mealPresetPrevious;
    return;
  }
  const selectedMode=mealMode;
  const apply=()=>{
    const items=selectedMode==='modele'?modeles:customFoods;
    const ready=selectedMode==='modele'?modelesLoadState==='ready'&&!modelesBusy:customFoodsReady&&!customFoodsBusy;
    if(mealMode!==selectedMode||!ready||!items.includes(item)){
      select.value=mealPresetPrevious;
      document.getElementById('meal-preset-status').textContent='Ce choix n’est plus disponible. Réessayez.';
      return;
    }
    if(selectedMode==='modele'){
      applyModeleData(item);
    }else{
      meals=[];
      document.getElementById('meal-list').textContent='';
      document.getElementById('bonus').value='';
      addMeal();
      addQuickFood(item.name,item,false);
    }
    mealPresetPrevious=id;
    document.getElementById('meal-preset-status').textContent='';
    updateTotal();
    renderMealPresetSummary();
  };
  if(hasMealData())return confirmAction('Le repas et son bolus / malus actuellement saisis seront remplacés.',apply,
    {title:'Remplacer le repas ?',confirmLabel:'Remplacer'},()=>{select.value=mealPresetPrevious});
  apply();
}

function saveAsModele(){
  if(modelesBusy)return;
  if(!validateCurrentBonus())return;
  const filled=meals.filter(m=>m.name);
  if(!filled.length){showNotice('Ajoutez au moins un aliment avant d’enregistrer un repas type calculé.');return}
  if(!validateMealPortions())return;
  return promptAction('Nom du repas type calculé',async nom=>{
    if(modelesBusy){showNotice('Une opération sur les repas types calculés est déjà en cours. Réessayez.');return}
    modelesBusy=true;
    renderModeleManager();
    try{
      await saveModele({nom:nom.trim(),repas:filled.map(m=>({name:m.name,grammes:m.grammes||'',insulin:m.insulin??'',portion:m.portion||''})),bonus:document.getElementById('bonus').value.trim()});
    }catch(error){
      showNotice('Impossible d’enregistrer le repas type calculé : '+error.message,'Enregistrement impossible');
      return;
    }finally{
      modelesBusy=false;
      renderModeleManager();
    }
    try{
      await refreshModeles();
      showNotice('Repas type calculé enregistré.','Enregistrement réussi');
    }catch(error){
      showNotice('Repas type calculé enregistré, mais impossible de recharger la liste : '+error.message,'Chargement impossible');
    }
  });
}

async function saveModeleEdits(event,asNew=false){
  event.preventDefault();
  const modele=modeles.find(item=>item.id===editingModeleId);
  if(!modele||modelesBusy||modelesLoadState!=='ready')return;
  const status=document.getElementById('modele-editor-status');
  const nom=document.getElementById('modele-name').value.trim();
  if(!nom){
    status.textContent='Renseignez le nom du repas type calculé.';
    return;
  }
  if(asNew&&normalizeFoodName(nom)===normalizeFoodName(modele.nom)){
    status.textContent='Donnez au nouveau modèle un nom différent de l’original.';
    return;
  }
  const filled=modeleEditorMeals.filter(m=>m.name.trim());
  if(!filled.length){
    status.textContent='Ajoutez au moins un aliment avant d’enregistrer le repas type calculé.';
    return;
  }
  if(modeleEditorMeals.some(m=>!m.name.trim()&&(m.grammes||m.insulin!==''))){
    status.textContent='Renseignez le nom de chaque aliment ou retirez sa ligne avant d’enregistrer le repas type calculé.';
    return;
  }
  if(modeleEditorMeals.some(m=>/[|\[\]]/.test(m.portion||''))){
    status.textContent='Évitez | [ ] dans les portions.';
    return;
  }
  for(const input of document.querySelectorAll('#modele-editor-meals input[type="number"]')){
    if(!input.checkValidity()){input.reportValidity();return}
  }
  if(!bonusState(document.getElementById('modele-editor-bonus').value,modeleEditorMeals).valid){
    renderBonusCounter('editor');
    return;
  }
  const data={
    nom,
    repas:filled.map(m=>({name:m.name,grammes:m.grammes||'',insulin:m.insulin??'',portion:m.portion||''})),
    bonus:document.getElementById('modele-editor-bonus').value.trim()
  };
  modelesBusy=true;
  renderModeleManager();
  let saveError=null;
  try{
    if(asNew)await saveModele(data);
    else await updateModele(modele.id,data);
  }catch(error){
    saveError=error;
  }finally{
    modelesBusy=false;
    renderModeleManager();
  }
  if(saveError){
    console.error(asNew?'Enregistrement du nouveau repas type calculé impossible :':'Mise à jour du repas type calculé impossible :',saveError);
    status.textContent=(asNew?'Impossible d’enregistrer le nouveau repas type calculé : ':'Impossible de mettre à jour le repas type calculé : ')+saveError.message;
    return;
  }
  resetModeleEditor();
  try{
    await refreshModeles();
    document.getElementById('modele-status').textContent=asNew?'Nouveau repas type calculé enregistré.':'Repas type calculé mis à jour.';
  }catch(error){
    document.getElementById('modele-status').textContent=(asNew?'Nouveau repas type calculé enregistré':'Repas type calculé mis à jour')+', mais impossible de recharger la liste : '+error.message;
  }
}

function deleteSelectedModele(id){
  const modele=modeles.find(item=>item.id===id);
  if(!modele||modelesBusy||modelesLoadState!=='ready')return;
  const warning=editingModeleId===id&&modeleEditorDirty?' Les modifications non enregistrées seront perdues.':'';
  return confirmAction('Supprimer le repas type calculé « '+modele.nom+' » ?'+warning,async()=>{
    if(modelesBusy||modelesLoadState!=='ready'||!modeles.includes(modele)){
      document.getElementById('modele-status').textContent='Ce repas type calculé n’est plus disponible. Réessayez.';
      return;
    }
    modelesBusy=true;
    renderModeleManager();
    try{
      await deleteModele(modele.id);
    }catch(error){
      showNotice('Impossible de supprimer le repas type calculé : '+error.message,'Suppression impossible');
      return;
    }finally{
      modelesBusy=false;
      renderModeleManager();
    }
    if(editingModeleId===id)resetModeleEditor();
    if(expandedModeleId===id)expandedModeleId=null;
    try{await refreshModeles()}
    catch(error){showNotice('Repas type calculé supprimé, mais impossible de recharger la liste : '+error.message,'Chargement impossible')}
  },{title:'Supprimer le repas type calculé',confirmLabel:'Supprimer',danger:true});
}

function addMeal(){
  const m={id:nextMealId(),name:'',grammes:'',insulin:''};
  meals.push(m);
  document.getElementById('meal-list').appendChild(createMealRow(m));
  updateTotal();
}

function removeMeal(id){
  meals=meals.filter(m=>m.id!==id);
  const row=document.getElementById('meal-row-'+id);
  if(row)row.remove();
  updateTotal();
}

function renderMeals(){
  const c=document.getElementById('meal-list');c.innerHTML='';
  meals.forEach(m=>c.appendChild(createMealRow(m)));
}

function updateMeal(id,field,val){
  const m=meals.find(m=>m.id===id);
  if(m){
    if(isCountedResucrage(m)&&m[field]!==val){
      delete m.resucrageModelId;
      delete m.resucrageName;
      delete m.resucragePortion;
      delete m.resucrageCount;
    }
    m[field]=val;
  }
  updateTotal();
}

function decimalUnits(value){
  const raw=String(value??'').trim().replace(',','.');
  if(!raw)return {units:0n,scale:0};
  const match=raw.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i);
  if(!match||raw.length>1000||!Number.isFinite(Number(raw))||Math.abs(Number(raw))>=Number.MAX_SAFE_INTEGER)return null;
  const fraction=match[3]??match[4]??'';
  const exponent=Number(match[5]||0);
  if(!Number.isSafeInteger(exponent)||Math.abs(exponent)>1000)return null;
  let units=BigInt((match[2]||'0')+fraction);
  let scale=fraction.length-exponent;
  if(scale<0){units*=10n**BigInt(-scale);scale=0}
  if(match[1]==='-')units=-units;
  return {units,scale};
}

function formatDecimalUnits(amount){
  const negative=amount.units<0n;
  let digits=(negative?-amount.units:amount.units).toString().padStart(amount.scale+1,'0');
  if(amount.scale){
    const split=digits.length-amount.scale;
    const fraction=digits.slice(split).replace(/0+$/,'');
    digits=digits.slice(0,split)+(fraction?'.'+fraction:'');
  }
  return (negative?'-':'')+digits;
}

function bonusState(raw,entries){
  const correction=decimalUnits(raw);
  if(!correction)return {valid:false,reason:'invalid-bonus'};
  const doses=entries.map(meal=>decimalUnits(meal.insulin));
  if(doses.some(dose=>!dose||dose.units<0n))return {valid:false,reason:'invalid-dose',correction};
  const scale=Math.max(correction.scale,...doses.map(dose=>dose.scale));
  const scaled=amount=>amount.units*10n**BigInt(scale-amount.scale);
  const total=doses.reduce((sum,dose)=>sum+scaled(dose),scaled(correction));
  return {valid:total>=0n,reason:total<0n?'negative-total':'',correction};
}

function nextMealBonus(raw,delta){
  const amount=decimalUnits(raw);
  if(!amount)return null;
  const next={units:amount.units+BigInt(delta)*10n**BigInt(amount.scale),scale:amount.scale};
  const formatted=formatDecimalUnits(next);
  return decimalUnits(formatted)?formatted:null;
}

function renderBonusCounter(kind){
  const editor=kind==='editor';
  const input=document.getElementById(editor?'modele-editor-bonus':'bonus');
  const entries=editor?modeleEditorMeals:meals;
  const raw=input.value.trim();
  const state=bonusState(raw,entries);
  const nextMinus=nextMealBonus(raw,-1);
  const nextPlus=nextMealBonus(raw,1);
  const canDecrease=nextMinus!==null&&bonusState(nextMinus,entries).valid;
  const canIncrease=nextPlus!==null&&state.reason!=='invalid-bonus'&&state.reason!=='invalid-dose';
  const fractional=state.correction&&state.correction.units%10n**BigInt(state.correction.scale)!==0n;
  const message=state.reason==='invalid-bonus'?'Bolus / malus invalide : réinitialisez-le pour le corriger.':
    state.reason==='invalid-dose'?'Vérifiez les doses des aliments.':
    state.reason==='negative-total'?'Le total d’insuline ne peut pas être négatif. Ajustez le bolus / malus ou les doses.':'';
  const ids=editor?['modele-editor-bonus']:['bonus','meal-preset-bonus'];
  ids.forEach(id=>{
    const output=document.getElementById(id==='meal-preset-bonus'?id:id+'-output');
    const displayed=raw&&state.correction&&state.correction.units>0n&&!raw.startsWith('+')?'+'+raw:raw||'0';
    output.textContent=displayed+' U';
    document.getElementById(id+'-minus').disabled=!canDecrease;
    document.getElementById(id+'-plus').disabled=!canIncrease;
    document.getElementById(id+'-status').textContent=message;
    document.getElementById(id+'-reset').hidden=state.reason!=='invalid-bonus'&&!fractional;
  });
  return state;
}

function changeMealBonus(kind,delta){
  if(!['current','editor'].includes(kind)||![1,-1].includes(delta))return;
  const input=document.getElementById(kind==='editor'?'modele-editor-bonus':'bonus');
  const entries=kind==='editor'?modeleEditorMeals:meals;
  const current=bonusState(input.value,entries);
  const next=nextMealBonus(input.value,delta);
  if(next===null||current.reason==='invalid-bonus'||current.reason==='invalid-dose')return;
  if(delta<0&&!bonusState(next,entries).valid)return;
  input.value=next;
  if(kind==='editor'){markModeleEditorDirty();renderBonusCounter('editor')}
  else{updateTotal();renderMealPresetSummary()}
}

function resetMealBonus(kind){
  if(!['current','editor'].includes(kind))return;
  document.getElementById(kind==='editor'?'modele-editor-bonus':'bonus').value='0';
  if(kind==='editor'){markModeleEditorDirty();renderBonusCounter('editor')}
  else{updateTotal();renderMealPresetSummary()}
}

function validateCurrentBonus(){
  const state=renderBonusCounter('current');
  if(state.valid)return true;
  showNotice('Vérifiez le bolus / malus et les doses : le total d’insuline doit être valide et ne peut pas être négatif.','Vérification nécessaire');
  return false;
}

function updateTotal(){
  const s=meals.reduce((a,m)=>a+(parseFloat(m.insulin)||0),0);
  const b=parseFloat(document.getElementById('bonus').value.replace(',','.'))||0;
  const state=renderBonusCounter('current');
  const total=state.reason==='invalid-bonus'||state.reason==='invalid-dose'?'—':(Math.round((s+b)*10)/10)+' U';
  document.getElementById('total-insulin').textContent=total;
  document.getElementById('meal-preset-total').textContent=total;
}

function collectData(){
  const s=meals.reduce((a,m)=>a+(parseFloat(m.insulin)||0),0);
  const bonusRaw=document.getElementById('bonus').value.trim();
  const b=parseFloat(bonusRaw.replace(',','.'))||0;
  const lente = slowEnabled ? (parseFloat(document.getElementById('insuline-lente').value)||0) : 0;
  return{
    date: document.getElementById('date').value,
    heure: document.getElementById('time').value,
    glycemie: document.getElementById('glycemie').value,
    tendance: selectedTrend,
    repas: meals.filter(m=>m.name.trim()||m.grammes||m.insulin!=='').map(m=>`${m.name.trim()?m.name:'Aliment non renseigné'}${m.portion?' [portion : '+m.portion+']':''}${m.grammes?' ('+m.grammes+'g)':''}: ${m.insulin||0}U`).join(' | '),
    bonus: bonusRaw,
    total_insuline: Math.round((s+b)*10)/10,
    insuline_lente: lente,
    activite: document.getElementById('activite').value,
    notes: document.getElementById('notes').value
  };
}

function renderEntrySummary(){
  const data=collectData();
  const dateInput=document.getElementById('date');
  const date=data.date
    ? `${data.date}${dateInput.validity.valid?'':' · Date invalide'}`
    : 'Date non renseignée · Requise pour enregistrer';
  const glucoseInput=document.getElementById('glycemie');
  const glycemie=data.glycemie
    ? `${data.glycemie} mg/dL${glucoseInput.validity.valid?'':' · Valeur invalide'}`
    : 'Non renseignée · Requise pour enregistrer';
  const lente=slowEnabled
    ? (document.getElementById('insuline-lente').value?`${data.insuline_lente} U`:'Dose non renseignée')
    : 'Non déclarée';
  const rows=[
    ['Date & heure',[date,data.heure].filter(Boolean).join(' ')],
    ['Glycémie',`${glycemie}${data.tendance?' · '+data.tendance:''}`],
    ['Repas',data.repas||'Aucun repas saisi'],
    ['Insuline rapide',data.total_insuline+' U'],
    ['Bolus / malus',data.bonus||'Aucun'],
    ['Insuline lente',lente],
    ['Activité',data.activite||'Aucune activité saisie'],
    ['Notes',data.notes||'Aucune note']
  ];
  const summary=document.getElementById('entry-summary');
  summary.textContent='';
  rows.forEach(([label,value])=>{
    const row=document.createElement('div');
    row.className='entry-summary-row';
    const term=document.createElement('dt');
    term.textContent=label;
    const description=document.createElement('dd');
    description.textContent=value;
    row.appendChild(term);
    row.appendChild(description);
    summary.appendChild(row);
  });
}

function validateEntryField(id){
  const field=document.getElementById(id);
  if(!field.validity.valid){
    goStep(1);
    field.focus();
    field.reportValidity();
    return false;
  }
  return true;
}

function validateMealPortions(){
  const invalid=Array.from(document.querySelectorAll('#meal-list input[id^="meal-portion-"]')).find(input=>!input.checkValidity());
  if(!invalid)return true;
  setMealMode('manual');
  goStep(3);
  invalid.focus();
  invalid.reportValidity();
  return false;
}

let saveInProgress=false, saveFeedbackTimer=null;

function setSaveButtons(disabled,text){
  ['quick-submit-btn','activity-submit-btn','submit-btn'].forEach(id=>{
    const button=document.getElementById(id);
    button.disabled=disabled;
    button.textContent=text==='↗ Enregistrer'&&id!=='submit-btn'?text+' *':text;
  });
}

async function submitData(){
  if(saveInProgress||!validateEntryField('date')||!validateEntryField('glycemie')||!validateCurrentBonus()||!validateMealPortions()) return;
  const data=collectData();
  const mealNames=meals.map(m=>m.name);
  saveInProgress=true;
  document.getElementById('new-entry-btn').disabled=true;
  clearTimeout(saveFeedbackTimer);
  document.getElementById('status-msg').className='status';
  setSaveButtons(true,'⏳ Envoi en cours…');
  try{
    await saveEntry(data);
    rememberRecentFoods(mealNames);
    showStatus('ok','✓ Données enregistrées !');
    setSaveButtons(true,'✓ Envoyé !');
    saveFeedbackTimer=setTimeout(()=>setSaveButtons(false,'↗ Enregistrer'),3000);
  }catch(e){
    showStatus('err','✕ Erreur d\'enregistrement : '+e.message);
    setSaveButtons(false,'↗ Enregistrer');
  }finally{
    saveInProgress=false;
    document.getElementById('new-entry-btn').disabled=false;
  }
}

function showStatus(type,msg){const el=document.getElementById('status-msg');el.className='status '+type;el.textContent=msg}

function resetForm(){
  return confirmAction('Toutes les informations saisies dans le formulaire seront effacées.',()=>{
    closeMealManagement(false);
    meals=[];selectedTrend='';slowEnabled=false;
    resetModeleEditor();
    expandedModeleId=null;
    renderModeleManager();
    document.getElementById('slow-toggle').className='toggle';
    document.getElementById('slow-panel').className='slow-panel';
    ['glycemie','bonus','activite','notes','insuline-lente'].forEach(id=>document.getElementById(id).value='');
    document.querySelectorAll('.trend-btn').forEach(b=>b.classList.remove('active'));
    document.getElementById('status-msg').className='status';
    clearTimeout(saveFeedbackTimer);
    if(!saveInProgress)setSaveButtons(false,'↗ Enregistrer');
    document.getElementById('meal-list').innerHTML='';
    updateTotal();addMeal();
    setMealMode('menu');
    const now=new Date();const yyyy=now.getFullYear(),mo=String(now.getMonth()+1).padStart(2,'0'),dd=String(now.getDate()).padStart(2,'0');
    document.getElementById('date').value=yyyy+'-'+mo+'-'+dd;
    const hh=String(now.getHours()).padStart(2,'0'),mm=String(now.getMinutes()).padStart(2,'0');
    document.getElementById('time').value=hh+':'+mm;updateSlowTime();
    goStep(1);
  },{title:'Réinitialiser le formulaire ?',confirmLabel:'Réinitialiser',danger:true});
}

/* === RAPPORT === */
function getReportPeriodDays(){
  const days=Number(document.getElementById('report-period').value);
  if(![7,15,30,90].includes(days)) throw new Error('Période de bilan invalide.');
  return days;
}

async function loadReport(preferredDate){
  const loadId=++reportLoadId;
  reportExportData=null;
  document.getElementById('report-export-btn').disabled=true;
  document.getElementById('report-export-status').textContent='';
  document.getElementById('report-export-status').classList.remove('export-error');
  document.getElementById('report-loading').style.display='block';
  document.getElementById('report-content').style.display='none';
  document.getElementById('report-error').style.display='none';
  document.getElementById('avg-gly').textContent='—';
  try{
    const periodDays=getReportPeriodDays();
    const rows=await fetchEntries();
    if(loadId!==reportLoadId)return;
    if(!rows.length){showReportErr('Aucune donnée enregistrée.');return}
    if(!renderReport(rows,preferredDate,periodDays)){
      showReportErr(`Aucune entrée sur les ${periodDays} derniers jours.`);
    }
  }catch(e){if(loadId===reportLoadId)showReportErr('Impossible de charger : '+e.message)}
}

function showReportErr(msg){
  document.getElementById('report-loading').style.display='none';
  const el=document.getElementById('report-error');el.className='status err';el.textContent='✕ '+msg;el.style.display='block';
}

function deleteReportEntry(entry, button){
  if(!entry.id){
    showReportErr('Impossible de supprimer cette entrée : identifiant manquant.');
    return;
  }
  return confirmAction(`Supprimer l’entrée du ${humanDateLabel(entry.dateKey)} à ${entry.heure||'—'} ? Cette action est irréversible.`,async()=>{
    button.disabled=true;
    try{
      await deleteEntry(entry.id);
      await loadReport(entry.dateKey);
    }catch(e){
      button.disabled=false;
      showReportErr('Suppression impossible : '+e.message);
    }
  },{title:'Supprimer cette entrée ?',confirmLabel:'Supprimer',danger:true});
}

function deleteReportDay(day, button){
  const entries=day.allEntries||[];
  if(!entries.length||entries.some(entry=>!entry.id)){
    showReportErr('Impossible de supprimer cette journée : identifiant manquant.');
    return;
  }
  const label=humanDateLabel(day.date);
  return confirmAction(`Supprimer les ${entries.length} entrée${entries.length>1?'s':''} du ${label} ? Cette action est irréversible.`,async()=>{
    button.disabled=true;
    try{
      await deleteEntries(entries.map(entry=>entry.id));
      await loadReport(day.date);
    }catch(e){
      button.disabled=false;
      showReportErr('Suppression impossible : '+e.message);
    }
  },{title:'Supprimer cette journée ?',confirmLabel:'Supprimer',danger:true});
}

function trendColor(t){
  if(t==='Forte Baisse'||t==='Forte Hausse')return'#f76f6f';
  if(t==='Baisse'||t==='Hausse')return'#f7b24f';
  if(t==='Stable')return'#3ecf8e';
  return'#7a7f9a';
}

function reportGlycemiaClass(value){
  const glucose=Number(value);
  if(!Number.isFinite(glucose)||glucose<=0)return'';
  if(glucose<70)return'report-gly-low';
  if(glucose<=180)return'report-gly-in-range';
  return'report-gly-high';
}

function trendPill(t){
  if(!t)return'—';
  const cls={Stable:'pill-s',Baisse:'pill-b',Hausse:'pill-h','Forte Baisse':'pill-sb','Forte Hausse':'pill-sh'}[t]||'';
  return`<span class="pill ${cls}">${t}</span>`;
}

function formatDate(date, heure){
  if(!date)return'—';
  let d=String(date).trim();
  let h=String(heure||'').trim();

  // Nettoyer date longue JS ex: "Sun May 17 2026 00:00:00 GMT+0200..."
  if(d.match(/^[A-Z][a-z]{2} [A-Z]/)){
    try{
      const dt=new Date(d);
      if(!isNaN(dt)){
        // Utiliser la date locale pour éviter le décalage UTC
        const yyyy=dt.getFullYear();
        const mm=String(dt.getMonth()+1).padStart(2,'0');
        const dd=String(dt.getDate()).padStart(2,'0');
        d=yyyy+'-'+mm+'-'+dd;
      }
    }catch(e){}
  }

  // Nettoyer heure longue JS ex: "Sat Dec 30 1899 12:00:00 GMT+..."
  if(h.match(/^[A-Z][a-z]{2} [A-Z]/)||h.match(/^[A-Z][a-z]{2,} \d/)){
    try{
      const dt=new Date(h);
      if(!isNaN(dt)){
        const hh=String(dt.getHours()).padStart(2,'0');
        const mm=String(dt.getMinutes()).padStart(2,'0');
        h=hh+':'+mm;
      }
    }catch(e){h='';}
  }

  // Garder seulement HH:MM si h contient plus
  if(h.length>5) h=h.slice(0,5);

  return d+(h?' '+h:'');
}

function normalizeDateKey(rawDate){
  if(!rawDate) return '';
  let d=String(rawDate).trim();
  if(!d) return '';

  if(d.match(/^\d{4}-\d{2}-\d{2}$/)) return d;
  if(d.match(/^\d{2}\/\d{2}\/\d{4}$/)){
    const p=d.split('/');
    return `${p[2]}-${p[1]}-${p[0]}`;
  }
  if(d.match(/^\d{4}\/\d{2}\/\d{2}$/)) return d.replaceAll('/','-');

  try{
    const dt=new Date(d);
    if(!isNaN(dt)){
      const yyyy=dt.getFullYear();
      const mm=String(dt.getMonth()+1).padStart(2,'0');
      const dd=String(dt.getDate()).padStart(2,'0');
      return `${yyyy}-${mm}-${dd}`;
    }
  }catch(e){}
  return '';
}

function localDateKey(date){
  const yyyy=date.getFullYear();
  const mm=String(date.getMonth()+1).padStart(2,'0');
  const dd=String(date.getDate()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeTime(rawTime){
  if(!rawTime) return '';
  let t=String(rawTime).trim();
  if(!t) return '';
  if(t.match(/^\d{2}:\d{2}/)) return t.slice(0,5);
  try{
    const dt=new Date(t);
    if(!isNaN(dt)) return `${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`;
  }catch(e){}
  return '';
}

function humanDateLabel(dateKey){
  if(!dateKey) return '—';
  const [y,m,d]=dateKey.split('-').map(n=>parseInt(n,10));
  const dt=new Date(y,m-1,d);
  const wd=['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'][dt.getDay()];
  return `${wd} ${String(d).padStart(2,'0')}/${String(m).padStart(2,'0')}/${y}`;
}

function parseMealText(repas){
  if(!repas) return [];
  return String(repas)
    .split('|')
    .map(x=>x.trim())
    .filter(Boolean)
    .map(item=>{
      const m=item.match(/^(.*?)(?::\s*([-+]?\d+(?:[\.,]\d+)?)\s*U?)?$/i);
      if(!m) return {name:item, units:null};
      const name=(m[1]||'').trim()||item;
      const rawUnits=(m[2]||'').replace(',','.').trim();
      const units=rawUnits?parseFloat(rawUnits):null;
      return {name, units:isNaN(units)?null:units};
    });
}

function reportIcon(name){
  return `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
}

function renderMealBlock(repas, rawBonus, totalInsuline){
  const meals=parseMealText(repas);
  const bonusLabel=rawBonus?formatBonusMalus(rawBonus):'';
  const bonusVal=rawBonus?(parseFloat(String(rawBonus).replace(',','.'))||0):0;
  const insulinSource=String(totalInsuline??'').trim();
  const insulinValue=insulinSource?Number(insulinSource.replace(',','.')):null;
  const invalidInsulin=insulinSource&&!Number.isFinite(insulinValue);
  if(!meals.length&&!bonusLabel&&(!insulinSource||insulinValue===0)) return '';

  const lines=meals.map(m=>`
    <div class="meal-row">
      <span class="meal-name">${m.name.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))}</span>
      <span class="meal-unit">${m.units===null?'-- U':(Math.round(m.units*10)/10)+' U'}</span>
    </div>
  `).join('');

  const bonusRow=bonusLabel?`
    <div class="meal-row" style="border-color:${bonusVal>0?'rgba(62,207,142,.25)':'rgba(247,111,111,.25)'}">
      <span class="meal-name" style="color:var(--muted)">${bonusVal>0?'Bolus':'Malus'}</span>
      <span class="meal-unit" style="color:${bonusVal>0?'var(--green)':'var(--red)'}">${bonusLabel}</span>
    </div>
  `:
    '';
  const zeroInsulin=insulinValue===0;
  const escapedInsulin=insulinSource.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const insulinLabel=!insulinSource?'Non renseignée'
    : invalidInsulin?`Valeur invalide : ${escapedInsulin}`
    : zeroInsulin?'0 U'
    : `${reportIcon('syringe')} ${escapedInsulin}U&#8239;Apidra`;

  return `
    <div class="meal-report">
      <div class="meal-report-hd">
        <span>${meals.length||bonusLabel?'Repas detaille':'Insuline'}</span>
      </div>
      <div class="meal-list">${lines}${bonusRow}
        <div class="meal-row">
          <span class="meal-name">Total</span>
          <span class="meal-report-total${zeroInsulin?' zero-insulin':''}">${insulinLabel}</span>
        </div>
      </div>
    </div>
  `;
}

function formatBonusMalus(rawBonus){
  const raw=String(rawBonus||'').trim();
  if(!raw) return '';

  const n=parseFloat(raw.replace(',','.'));
  if(isNaN(n)||n===0) return '';

  const val=Math.round(Math.abs(n)*10)/10;
  const txt=String(val);
  return n>0?`+${txt} bolus`:`-${txt} malus`;
}

function changeReportDay(step){
  if(!reportDays.length) return;
  const next=currentReportDayIndex+step;
  if(next<0||next>=reportDays.length) return;
  currentReportDayIndex=next;
  renderReportDay();
}

function setupReportSwipe(){
  const list=document.getElementById('entries-list');
  if(!list||list.dataset.swipeBound==='1') return;
  list.dataset.swipeBound='1';

  list.addEventListener('touchstart',e=>{
    if(!e.touches||!e.touches.length) return;
    reportSwipeStartX=e.touches[0].clientX;
    reportSwipeStartY=e.touches[0].clientY;
  },{passive:true});

  list.addEventListener('touchend',e=>{
    if(reportSwipeStartX===null||!e.changedTouches||!e.changedTouches.length) return;
    const deltaX=e.changedTouches[0].clientX-reportSwipeStartX;
    const deltaY=e.changedTouches[0].clientY-reportSwipeStartY;
    reportSwipeStartX=null;
    reportSwipeStartY=null;
    if(Math.abs(deltaX)<50) return;
    if(Math.abs(deltaY)>Math.abs(deltaX)*0.6) return;
    if(deltaX<0) changeReportDay(1);
    else changeReportDay(-1);
  },{passive:true});
}

function renderReportDay(){
  const list=document.getElementById('entries-list');
  const dayTitle=document.getElementById('day-title');
  const daySubtitle=document.getElementById('day-subtitle');
  const prevBtn=document.getElementById('day-prev');
  const nextBtn=document.getElementById('day-next');
  const deleteDayBtn=document.getElementById('delete-day-btn');

  list.innerHTML='';
  if(!reportDays.length){
    dayTitle.textContent='—';
    daySubtitle.textContent='0 entree';
    prevBtn.disabled=true;
    nextBtn.disabled=true;
    deleteDayBtn.disabled=true;
    deleteDayBtn.setAttribute('aria-label','Supprimer la journée');
    deleteDayBtn.title='Supprimer la journée';
    return;
  }

  const day=reportDays[currentReportDayIndex];
  dayTitle.textContent=day.date.split('-').reverse().join('/');
  daySubtitle.textContent=`${day.entries.length} ${day.entries.length>1?'entrees':'entree'}`;
  prevBtn.disabled=currentReportDayIndex===0;
  nextBtn.disabled=currentReportDayIndex===reportDays.length-1;
  deleteDayBtn.disabled=day.allEntries.some(entry=>!entry.id);
  const dayDeleteLabel=day.allEntries.length===1
    ? `Supprimer l’entrée du ${humanDateLabel(day.date)}`
    : `Supprimer les ${day.allEntries.length} entrées du ${humanDateLabel(day.date)}`;
  deleteDayBtn.setAttribute('aria-label',dayDeleteLabel);
  deleteDayBtn.title=dayDeleteLabel;
  deleteDayBtn.onclick=()=>deleteReportDay(day,deleteDayBtn);

  day.entries.forEach((r,i)=>{
    const div=document.createElement('div');
    div.style.cssText='border-bottom:1px solid var(--border);padding:.85rem 0;'+(i===day.entries.length-1?'border-bottom:none;':'');
    const lentStr=r.insuline_lente>0?r.insuline_lente+'U':'';
    const arrows={'Forte Baisse':'↓↓','Baisse':'↓','Stable':'↑','Hausse':'↑','Forte Hausse':'↑↑'}[r.tendance]||'';
    div.innerHTML=`
      <div class="report-entry-header">
        <span style="font-family:'DM Mono',monospace;font-size:13px;color:var(--muted)">${r.heure||'--:--'}</span>
        <button type="button" class="entry-delete-btn" aria-label="Supprimer cette entrée" title="Supprimer cette entrée"${r.id?'':' disabled'}>${reportIcon('trash')}</button>
      </div>
      <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:.35rem">
        <span class="report-glucose-value ${reportGlycemiaClass(r.glycemie)}" style="font-family:'DM Mono',monospace;font-size:28px;font-weight:600">${r.glycemie||'—'}</span>
        <span style="font-size:12px;color:var(--muted)">mg/dL</span>
        ${arrows?`<span${r.tendance==='Stable'?' class="trend-arrow-stable"':''} role="img" aria-label="${r.tendance}" title="${r.tendance}" style="font-size:24px;font-weight:600;color:${trendColor(r.tendance)}">${arrows}</span>`:''}
        ${lentStr?`<span style="margin-left:auto;font-size:13px;line-height:1.5;color:var(--purple);white-space:nowrap">${reportIcon('moon')} ${lentStr}&#8239;Toujeo</span>`:''}
      </div>
      ${renderMealBlock(r.repas,r.bonus,r.insulineSource)}
      ${r.activite?`<div class="report-entry-activity" style="font-size:12px;color:var(--muted);margin-bottom:.25rem">${reportIcon('activity')}</div>`:''}
      ${r.notes?`<div class="report-entry-note">${reportIcon('note')}</div>`:''}
    `;
    if(r.activite)div.querySelector('.report-entry-activity').append(' ',r.activite);
    if(r.notes)div.querySelector('.report-entry-note').append(' ',r.notes);
    const deleteEntryBtn=div.querySelector('.entry-delete-btn');
    const entryDeleteLabel=`Supprimer l’entrée du ${humanDateLabel(r.dateKey)} à ${r.heure||'heure inconnue'}`;
    deleteEntryBtn.setAttribute('aria-label',entryDeleteLabel);
    deleteEntryBtn.title=entryDeleteLabel;
    deleteEntryBtn.addEventListener('click',event=>deleteReportEntry(r,event.currentTarget));
    list.appendChild(div);
  });

  list.classList.remove('swipe-anim');
  void list.offsetWidth;
  list.classList.add('swipe-anim');
}

function renderReport(rows,preferredDate,periodDays){
  const today=new Date();
  today.setHours(0,0,0,0);
  const firstDay=new Date(today);
  firstDay.setDate(firstDay.getDate()-periodDays+1);
  const firstDayKey=localDateKey(firstDay);
  const lastDayKey=localDateKey(today);
  const data=rows.map(r=>({
    id:String(r.id||''),
    date:String(r['Date']||r['date']||''),
    heure:String(r['Heure']||r['heure']||''),
    glycemie:parseFloat(r['Glycémie (mg/dL)']||r['glycemie']||r['Glycemie']||0),
    glycemieSource:String(r['Glycémie (mg/dL)']??r['glycemie']??r['Glycemie']??''),
    tendance:String(r['Tendance']||r['tendance']||''),
    insulineSource:String(r['Total insuline (U)']??r['total_insuline']??r['Total insuline']??''),
    bonus:String(r['Bolus/Malus']||r['bonus']||r['Bonus/Malus']||''),
    insuline_lente:parseFloat(r['Insuline lente (U)']||r['insuline_lente']||0),
    insulineLenteSource:String(r['Insuline lente (U)']??r['insuline_lente']??''),
    activite:String(r['Activité']||r['activite']||''),
    repas:String(r['Repas']||r['repas']||''),
    notes:String(r['Notes']||r['notes']||'')
  })).map(r=>({
    ...r,
    dateKey:normalizeDateKey(r.date),
    heure:normalizeTime(r.heure)
  })).filter(r=>r.dateKey&&r.dateKey>=firstDayKey&&r.dateKey<=lastDayKey);
  if(!data.length)return false;

  const gv=data.map(r=>r.glycemie).filter(v=>v>0);
  const avg=gv.length?Math.round(gv.reduce((a,b)=>a+b,0)/gv.length):'—';
  const averageElement=document.getElementById('avg-gly');
  averageElement.textContent=avg;
  averageElement.classList.remove('report-gly-low','report-gly-in-range','report-gly-high');
  const averageClass=reportGlycemiaClass(avg);
  if(averageClass)averageElement.classList.add(averageClass);

  const grouped={};
  data.forEach(r=>{
    if(!grouped[r.dateKey]) grouped[r.dateKey]=[];
    grouped[r.dateKey].push(r);
  });

  reportDays=Object.keys(grouped).sort().map(d=>({
    date:d,
    entries:grouped[d].sort((a,b)=>a.heure.localeCompare(b.heure)),
    allEntries:grouped[d]
  }));
  currentReportDayIndex=preferredDate?reportDays.findIndex(day=>day.date===preferredDate):-1;
  if(currentReportDayIndex<0)currentReportDayIndex=Math.max(0,reportDays.length-1);
  renderReportDay();
  setupReportSwipe();

  reportExportData={days:periodDays,firstDayKey,lastDayKey,average:avg,measurementCount:gv.length,reportDays};
  document.getElementById('report-export-btn').disabled=false;
  document.getElementById('report-loading').style.display='none';
  document.getElementById('report-content').style.display='block';
  return true;
}

function buildReportPdf(data,daysFittingOnPage=new Set(),entriesFittingOnPage=new Set()){
  const content=[
    {
      table:{widths:['*'],body:[[{stack:[
        {text:'DIAB’DATA',style:'brand'},
        {text:'Journal des glycémies',style:'title'},
        {text:`Bilan des ${data.days} derniers jours`,style:'subtitle'},
        {text:`Du ${humanDateLabel(data.firstDayKey)} au ${humanDateLabel(data.lastDayKey)}`,style:'period'}
      ],fillColor:'#244c5d'}]]},
      layout:{hLineWidth:()=>0,vLineWidth:()=>0,paddingLeft:()=>18,paddingRight:()=>18,paddingTop:()=>15,paddingBottom:()=>15},
      margin:[0,0,0,16]
    },
    {text:'EN UN COUP D’ŒIL',style:'eyebrow',margin:[0,0,0,7]},
    {
      table:{widths:['*','*','*'],body:[[
        {stack:[{text:'MOYENNE SAISIE',style:'statLabel'},{text:data.average==='—'?'Non disponible':data.average+' mg/dL',style:'statValue'}]},
        {stack:[{text:'MESURES',style:'statLabel'},{text:String(data.measurementCount),style:'statValue'}]},
        {stack:[{text:'JOURS AVEC ENTRÉES',style:'statLabel'},{text:String(data.reportDays.length),style:'statValue'}]}
      ]]},
      layout:{hLineWidth:()=>0,vLineWidth:()=>0,fillColor:()=> '#eef5f7',paddingLeft:()=>12,paddingRight:()=>12,paddingTop:()=>10,paddingBottom:()=>10}
    },
    {text:'Moyenne des mesures enregistrées dans le journal, non une moyenne continue du capteur.',style:'note'},
    {text:'Détail des journées',style:'section'}
  ];
  const field=(label,value)=>({text:[{text:label+'  ',bold:true,color:'#36596a'},value],lineHeight:1.2});
  const dose=value=>{
    if(!value.trim())return 'Non renseignée';
    return Number(value.replace(',','.'))===0?value+' U (valeur nulle ou non précisée)':value+' U';
  };
  const rapidDose=value=>{
    const raw=value.trim();
    return raw&&!Number.isFinite(Number(raw.replace(',','.')))?'Valeur invalide : '+raw:dose(value);
  };
  data.reportDays.forEach(day=>{
    const dayContent=[{
      table:{widths:['*','auto'],body:[[
        {text:humanDateLabel(day.date),style:'day'},
        {text:`${day.entries.length} entrée${day.entries.length>1?'s':''}`,style:'dayCount'}
      ]]},
      layout:{hLineWidth:()=>0,vLineWidth:()=>0,fillColor:()=> '#dcecef',paddingLeft:()=>11,paddingRight:()=>11,paddingTop:()=>8,paddingBottom:()=>8},
      margin:[0,13,0,7],headlineLevel:1
    }];
    day.entries.forEach((entry,index)=>{
      const glucose=entry.glycemieSource.trim();
      const glucoseLabel=!glucose?'Non renseignée':Number(glucose.replace(',','.'))===0?'Non renseignée (valeur enregistrée : '+glucose+')':glucose+' mg/dL';
      const rows=[[
        {columns:[
          {width:'22%',stack:[
            {text:'DATE / HEURE',style:'cardLabel'},
            {text:day.date.split('-').reverse().join('/')+'\n'+(entry.heure||'Heure non renseignée'),style:'cardValue'}
          ]},
          {width:'36%',stack:[{text:'GLYCÉMIE',style:'cardLabel'},{text:glucoseLabel,style:'glucoseValue'}]},
          {width:'*',stack:[{text:'INSULINE RAPIDE TOTALE',style:'cardLabel'},{text:rapidDose(entry.insulineSource),style:'cardValue'}]}
        ],columnGap:10}
      ]];
      if(entry.tendance.trim())rows.push([field('Tendance',entry.tendance)]);
      if(entry.repas.trim())rows.push([field('Repas',entry.repas.split('|').map(item=>item.trim()).join('\n'))]);
      if(entry.bonus.trim())rows.push([field('Bolus / malus',entry.bonus)]);
      rows.push([field('Insuline lente',dose(entry.insulineLenteSource))]);
      if(entry.activite.trim())rows.push([field('Activité',entry.activite)]);
      if(entry.notes.trim())rows.push([field('Notes',entry.notes)]);
      const card={
        table:{headerRows:1,widths:['*'],body:rows},
        layout:{
          hLineWidth:(i,node)=>i===0||i===node.table.body.length ? .7 : 0,
          vLineWidth:()=>.7,
          hLineColor:()=> '#d6e3e7',
          vLineColor:()=> '#d6e3e7',
          fillColor:i=>i===0?'#f2f7f9':'#ffffff',
          paddingLeft:()=>11,paddingRight:()=>11,paddingTop:()=>5,paddingBottom:()=>5
        },
        margin:[0,0,0,8]
      };
      const entryKey=day.date+'-'+index;
      dayContent.push({id:'report-entry-'+entryKey,stack:[card],unbreakable:entriesFittingOnPage.has(entryKey)});
    });
    content.push({id:'report-day-'+day.date,stack:dayContent,unbreakable:daysFittingOnPage.has(day.date)});
  });
  return {
    info:{title:'Journal des glycémies'},
    pageSize:'A4',
    pageMargins:[42,42,42,50],
    footer:(currentPage,pageCount)=>({columns:[
      {text:'DIAB’DATA  ·  Journal des glycémies',color:'#708895'},
      {text:`${currentPage} / ${pageCount}`,alignment:'right',color:'#708895'}
    ],fontSize:8,margin:[42,12,42,0]}),
    defaultStyle:{font:'Roboto',fontSize:10,color:'#1f2937',lineHeight:1.15},
    styles:{
      brand:{fontSize:9,bold:true,color:'#a6d9df',characterSpacing:1,margin:[0,0,0,7]},
      title:{fontSize:21,bold:true,color:'#ffffff',margin:[0,0,0,5]},
      subtitle:{fontSize:12,bold:true,color:'#e6f4f4',margin:[0,0,0,4]},
      period:{fontSize:9,color:'#d4e9ec'},
      eyebrow:{fontSize:9,bold:true,color:'#526f7c',characterSpacing:.6},
      statLabel:{fontSize:8,bold:true,color:'#526f7c',margin:[0,0,0,5]},
      statValue:{fontSize:14,bold:true,color:'#244c5d'},
      note:{fontSize:9,color:'#526272',margin:[0,7,0,8]},
      section:{fontSize:15,bold:true,color:'#244c5d',margin:[0,8,0,0]},
      day:{fontSize:11,bold:true,color:'#244c5d'},
      dayCount:{fontSize:9,color:'#526f7c',alignment:'right'},
      cardLabel:{fontSize:8,bold:true,color:'#647e8a',margin:[0,0,0,4]},
      cardValue:{fontSize:10,bold:true,color:'#243e4a'},
      glucoseValue:{fontSize:13,bold:true,color:'#244c5d'}
    },
    pageBreakBefore:(node,nodes)=>node.headlineLevel===1&&nodes.getFollowingNodesOnPage().length===0,
    content
  };
}

async function measureReportGroups(definition,groups,prefix){
  const measured=new Set(), fitting=new Set();
  if(!groups.length)return fitting;
  // Measure on an empty page so oversized content can still span pages.
  groups.forEach(group=>{group.stack[0].pageBreak='before'});
  definition.pageBreakBefore=node=>{
    if(node.id&&node.id.startsWith(prefix)){
      const key=node.id.slice(prefix.length);
      measured.add(key);
      if(node.pageNumbers.length===1)fitting.add(key);
    }
    return false;
  };
  await pdfMake.createPdf(definition).getStream();
  if(measured.size!==groups.length)throw new Error('Impossible de vérifier la pagination du PDF.');
  return fitting;
}

async function measureReportDays(data){
  const definition=buildReportPdf(data);
  const groups=definition.content.filter(item=>item.id&&item.id.startsWith('report-day-'));
  return measureReportGroups(definition,groups,'report-day-');
}

async function measureReportEntries(data,daysFittingOnPage){
  const definition=buildReportPdf(data);
  const groups=definition.content
    .filter(item=>item.id&&item.id.startsWith('report-day-')&&!daysFittingOnPage.has(item.id.slice('report-day-'.length)))
    .flatMap(day=>day.stack.filter(item=>item.id&&item.id.startsWith('report-entry-')));
  definition.content=groups;
  return measureReportGroups(definition,groups,'report-entry-');
}

function assertReportExportCurrent(data){
  if(!data||reportExportData!==data||data.days!==getReportPeriodDays()||data.lastDayKey!==localDateKey(new Date())){
    throw new Error('Actualisez le bilan avant de l’exporter.');
  }
}

async function createReportPdf(data){
  assertReportExportCurrent(data);
  if(typeof pdfMake==='undefined')throw new Error('Le module PDF est indisponible. Vérifiez votre connexion puis rechargez la page.');
  const daysFittingOnPage=await measureReportDays(data);
  const entriesFittingOnPage=await measureReportEntries(data,daysFittingOnPage);
  const pdf=pdfMake.createPdf(buildReportPdf(data,daysFittingOnPage,entriesFittingOnPage));
  const stream=await pdf.getStream();
  // pdfmake's embedded font otherwise silently drops unsupported characters.
  const font=stream._font&&stream._font.font;
  if(!font||typeof font.hasGlyphForCodePoint!=='function')throw new Error('Impossible de vérifier les caractères du PDF.');
  const fields=['heure','glycemieSource','tendance','repas','bonus','insulineSource','insulineLenteSource','activite','notes'];
  const unsupported=data.reportDays.some(day=>day.entries.some(entry=>
    fields.some(key=>Array.from(entry[key]).some(char=>!'\n\r\t'.includes(char)&&!font.hasGlyphForCodePoint(char.codePointAt(0))))
  ));
  if(unsupported)throw new Error('Certaines données contiennent des caractères non pris en charge (par exemple des émojis). Le PDF n’a pas été enregistré afin de ne pas masquer ces informations.');
  const filename=`bilan-glycemies-${data.firstDayKey}-au-${data.lastDayKey}.pdf`;
  assertReportExportCurrent(data);
  return {pdf,filename};
}

function setReportExportBusy(busy){
  document.getElementById('report-export-btn').disabled=busy;
}

function reportExportError(error){
  console.error('Export PDF impossible :',error);
  const status=document.getElementById('report-export-status');
  status.classList.add('export-error');
  status.textContent='Impossible de générer le PDF : '+(error.message||String(error));
}

async function exportReportPdf(){
  const status=document.getElementById('report-export-status');
  const data=reportExportData;
  status.textContent='';
  status.classList.remove('export-error');
  try{
    setReportExportBusy(true);
    status.textContent='Préparation du PDF…';
    const {pdf,filename}=await createReportPdf(data);
    await pdf.download(filename);
    if(reportExportData===data)status.textContent='PDF généré. Vérifiez le téléchargement et son contenu avant de le partager.';
  }catch(error){
    if(reportExportData===data)reportExportError(error);
  }finally{
    if(reportExportData===data&&data)setReportExportBusy(false);
  }
}

let activeRecognition = null;

function setVoiceRecording(button,recording){
  button.classList.toggle('recording',recording);
  button.setAttribute('aria-pressed',String(recording));
  button.querySelector('use').setAttribute('href',recording?'#icon-stop':'#icon-mic');
}

function startVoiceField(fieldId, btnId, search=false){
  if(!('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)){
    showNotice('Reconnaissance vocale non supportée. Utilisez Chrome ou Edge.','Dictée indisponible');
    return;
  }
  const btn=document.getElementById(btnId);
  const field=document.getElementById(fieldId);
  if(activeRecognition){activeRecognition.stop();return;}
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  const rec=new SR();
  rec.lang='fr-FR';
  rec.continuous=!search;
  rec.interimResults=!search;
  activeRecognition=rec;
  setVoiceRecording(btn,true);
  const base=field.value;
  rec.onresult=e=>{
    if(search){
      field.value=e.results[e.resultIndex][0].transcript.trim();
      field.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    let interim='', final='';
    for(let i=e.resultIndex;i<e.results.length;i++){
      if(e.results[i].isFinal) final+=e.results[i][0].transcript;
      else interim+=e.results[i][0].transcript;
    }
    field.value=base+(base&&(final||interim)?' ':'')+final+interim;
  };
  rec.onerror=e=>{
    console.error('Speech error',e.error);
    if(search&&e.error!=='aborted')document.getElementById('quick-food-status').textContent='Dictée indisponible : '+e.error;
    setVoiceRecording(btn,false);
    if(activeRecognition===rec)activeRecognition=null;
  };
  rec.onend=()=>{
    setVoiceRecording(btn,false);
    if(activeRecognition===rec)activeRecognition=null;
  };
  if(search)document.getElementById('quick-food-status').textContent='';
  try{rec.start()}
  catch(error){
    setVoiceRecording(btn,false);
    if(activeRecognition===rec)activeRecognition=null;
    console.error('Impossible de démarrer la dictée :',error);
    if(search)document.getElementById('quick-food-status').textContent='Impossible de démarrer la dictée : '+error.message;
    else showNotice('Impossible de démarrer la dictée : '+error.message,'Dictée indisponible');
  }
}

let currentStep=1, summaryReturnStep=4;
const TOTAL_STEPS=5;

function openSummary(){
  goStep(5);
}

function goBackFromSummary(){goStep(summaryReturnStep)}

function goStep(n){
  if(((currentStep===3&&n>3)||n===5)&&!validateCurrentBonus())return;
  if(n===5&&currentStep!==5){
    summaryReturnStep=currentStep;
    document.getElementById('status-msg').className='status';
  }
  document.getElementById('step-'+currentStep).classList.remove('active');
  currentStep=n;
  document.getElementById('step-'+currentStep).classList.add('active');
  updateWizardProgress();
  if(n===5) renderEntrySummary();
  window.scrollTo({top:0,behavior:'smooth'});
}

function updateWizardProgress(){
  const dots=document.getElementById('wizard-dots');
  if(!dots) return;
  dots.innerHTML='';
  for(let i=1;i<=TOTAL_STEPS;i++){
    const dot=document.createElement('div');
    dot.className='wizard-step-dot'+(i<currentStep?' done':i===currentStep?' active':'');
    dots.appendChild(dot);
  }
  const lbl=document.getElementById('wizard-label');
  if(lbl) lbl.textContent='Étape '+currentStep+' / '+TOTAL_STEPS;
}

init();
