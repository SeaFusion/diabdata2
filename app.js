let selectedTrend='', meals=[], slowEnabled=false, chartGly=null, chartIns=null;
let reportDays=[], currentReportDayIndex=0, reportSwipeStartX=null, reportSwipeStartY=null;
const CARBS_PER_UNIT=8;

function switchTab(name, btn) {
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('tab-'+name).classList.add('active');
  document.getElementById('refresh-icon').classList.toggle('visible',name==='rapport');
  if (name==='rapport') loadReport();
}

function init() {
  const now=new Date();
  const yyyy=now.getFullYear(), mo=String(now.getMonth()+1).padStart(2,'0'), dd=String(now.getDate()).padStart(2,'0');
  document.getElementById('date').value=yyyy+'-'+mo+'-'+dd;
  const hh=String(now.getHours()).padStart(2,'0'), mm=String(now.getMinutes()).padStart(2,'0');
  document.getElementById('time').value=hh+':'+mm;
  document.getElementById('insulin-ratio').textContent=CARBS_PER_UNIT+' g/U';
  updateSlowTime(); addMeal();
  updateWizardProgress();
}

function updateSlowTime(){document.getElementById('slow-time-display').textContent=document.getElementById('time').value||'—'}
function toggleSlow(){slowEnabled=!slowEnabled;document.getElementById('slow-toggle').className='toggle'+(slowEnabled?' on':'');document.getElementById('slow-panel').className='slow-panel'+(slowEnabled?' visible':'')}
function selectTrend(btn){document.querySelectorAll('.trend-btn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');selectedTrend=btn.dataset.val}

function lookupCarbs(query){
  const q=query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  if(q.length<2) return null;
  const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  let match=FOODS_DB.find(([n])=>norm(n).startsWith(q));
  if(!match) match=FOODS_DB.find(([n])=>norm(n).includes(q));
  if(!match){
    const words=q.split(' ').filter(Boolean);
    match=FOODS_DB.find(([n])=>words.every(w=>norm(n).includes(w)));
  }
  return match||null;
}

function createMealRow(m){
  const d=document.createElement('div');
  d.className='meal-item';
  d.id='meal-row-'+m.id;

  const nameInput=document.createElement('input');
  nameInput.type='text'; nameInput.placeholder="Nom de l'aliment";
  nameInput.id='meal-name-'+m.id; nameInput.value=m.name;
  const carbHint=document.createElement('span');
  carbHint.className='carb-hint';

  let carbsPer100=null;
  function recalcInsulin(){
    const g=parseFloat(grmInput.value);
    if(carbsPer100!==null && g>0){
      const units=Math.round(carbsPer100*g/100/CARBS_PER_UNIT);
      insInput.value=units;
      updateMeal(m.id,'insulin',units);
      updateTotal();
    }
  }

  nameInput.oninput=()=>{
    updateMeal(m.id,'name',nameInput.value);
    const q=nameInput.value.trim();
    if(q.length>=2){
      const match=lookupCarbs(q);
      if(match){
        carbsPer100=match[1];
        const ins=Math.round(match[1]/CARBS_PER_UNIT*10)/10;
        carbHint.textContent='\uD83C\uDF3E '+match[1]+'g gluc./100g \u2192 estimation ~'+ins+' U';
        carbHint.style.color='var(--amber)';
        recalcInsulin();
      } else {
        carbsPer100=null;
        carbHint.textContent='glucides inconnus';
        carbHint.style.color='var(--hint)';
      }
    } else {carbsPer100=null;carbHint.textContent='';}
  };

  const grmLabel=document.createElement('label');
  grmLabel.textContent='Grammes';
  grmLabel.style.cssText='font-size:12px;color:var(--muted);font-weight:500;margin-top:6px';
  const grmInput=document.createElement('input');
  grmInput.type='number'; grmInput.placeholder='0'; grmInput.min='0'; grmInput.step='1';
  grmInput.id='meal-grm-'+m.id; grmInput.value=m.grammes||'';
  grmInput.oninput=()=>{updateMeal(m.id,'grammes',grmInput.value);recalcInsulin();};

  const insInput=document.createElement('input');
  insInput.type='number'; insInput.placeholder='0'; insInput.min='0'; insInput.step='1';
  insInput.id='meal-ins-'+m.id; insInput.value=m.insulin;
  insInput.style.textAlign='right';
  insInput.oninput=()=>{updateMeal(m.id,'insulin',insInput.value)};

  const micBtn=document.createElement('button');
  micBtn.className='mic-btn'; micBtn.id='mic-'+m.id; micBtn.title='Dicter';
  micBtn.textContent='🎤';
  micBtn.onclick=()=>startVoice(m.id);

  const rmBtn=document.createElement('button');
  rmBtn.className='rm-btn'; rmBtn.textContent='✕';
  rmBtn.onclick=()=>removeMeal(m.id);

  const insLabel=document.createElement('label');
  insLabel.textContent='Insuline (U)';
  insLabel.style.cssText='font-size:12px;color:var(--muted);font-weight:500;margin-top:6px';

  const nameWrapper=document.createElement('div');
  nameWrapper.style.cssText='display:flex;flex-direction:column;gap:2px;min-width:0';
  nameWrapper.appendChild(nameInput);
  nameWrapper.appendChild(carbHint);
  nameWrapper.appendChild(grmLabel);
  nameWrapper.appendChild(grmInput);
  nameWrapper.appendChild(insLabel);
  nameWrapper.appendChild(insInput);
  d.appendChild(nameWrapper);
  d.appendChild(micBtn); d.appendChild(rmBtn);
  return d;
}

let modeles=[];

async function refreshModeles(){
  modeles=await fetchModeles();
  document.getElementById('modele-select').innerHTML='<option value="">— Choisir un modèle —</option>'+
    modeles.map((m,i)=>`<option value="${i}">${m.nom}</option>`).join('');
}

function applyModele(){
  const i=document.getElementById('modele-select').value;
  if(i==='')return;
  const modele=modeles[i];
  meals=[];
  document.getElementById('meal-list').innerHTML='';
  (modele.repas||[]).forEach((r,k)=>{
    const m={id:Date.now()+k,name:r.name,grammes:r.grammes||'',insulin:r.insulin??''};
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

async function saveAsModele(){
  const filled=meals.filter(m=>m.name);
  if(!filled.length){alert('Ajoutez au moins un aliment avant d\'enregistrer un modèle.');return}
  const nom=prompt('Nom du modèle (ex : Petit-déjeuner habituel) :');
  if(!nom||!nom.trim())return;
  try{
    await saveModele({nom:nom.trim(),repas:filled.map(m=>({name:m.name,grammes:m.grammes||'',insulin:m.insulin??''})),bonus:document.getElementById('bonus').value.trim()});
    await refreshModeles();
    alert('Modèle enregistré.');
  }catch(e){alert('Erreur : '+e.message)}
}

async function updateSelectedModele(){
  const i=document.getElementById('modele-select').value;
  if(i==='')return;
  const filled=meals.filter(m=>m.name);
  if(!filled.length){alert('Ajoutez au moins un aliment avant de mettre à jour le modèle.');return}
  if(!confirm('Remplacer le modèle « '+modeles[i].nom+' » par les repas actuels ?'))return;
  try{
    await updateModele(modeles[i].id,{repas:filled.map(m=>({name:m.name,grammes:m.grammes||'',insulin:m.insulin??''})),bonus:document.getElementById('bonus').value.trim()});
    await refreshModeles();
    document.getElementById('modele-select').value=i;
    alert('Modèle mis à jour.');
  }catch(e){alert('Erreur : '+e.message)}
}

async function deleteSelectedModele(){
  const i=document.getElementById('modele-select').value;
  if(i==='')return;
  if(!confirm('Supprimer le modèle « '+modeles[i].nom+' » ?'))return;
  try{
    await deleteModele(modeles[i].id);
    await refreshModeles();
  }catch(e){alert('Erreur : '+e.message)}
}

function addMeal(){
  const m={id:Date.now(),name:'',grammes:'',insulin:''};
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

function updateMeal(id,field,val){const m=meals.find(m=>m.id===id);if(m)m[field]=val;updateTotal()}

function updateTotal(){
  const s=meals.reduce((a,m)=>a+(parseFloat(m.insulin)||0),0);
  const b=parseFloat(document.getElementById('bonus').value.replace(',','.'))||0;
  document.getElementById('total-insulin').textContent=(Math.round((s+b)*10)/10)+' U';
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
    repas: meals.filter(m=>m.name).map(m=>`${m.name}${m.grammes?' ('+m.grammes+'g)':''}: ${m.insulin||0}U`).join(' | '),
    bonus: bonusRaw,
    total_insuline: Math.round((s+b)*10)/10,
    insuline_lente: lente,
    activite: document.getElementById('activite').value,
    notes: document.getElementById('notes').value
  };
}

function renderEntrySummary(){
  const data=collectData();
  const glycemie=data.glycemie?`${data.glycemie} mg/dL`:'Non renseignée';
  const lente=slowEnabled
    ? (document.getElementById('insuline-lente').value?`${data.insuline_lente} U`:'Dose non renseignée')
    : 'Non déclarée';
  const rows=[
    ['Date & heure',[data.date,data.heure].filter(Boolean).join(' ')||'Non renseignées'],
    ['Glycémie',`${glycemie}${data.tendance?' · '+data.tendance:''}`],
    ['Repas',data.repas||'Aucun repas saisi'],
    ['Insuline rapide',data.total_insuline+' U'],
    ['Bonus / malus',data.bonus||'Aucun'],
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

function validateGlycemie(){
  const glycemie=document.getElementById('glycemie');
  if(!glycemie.validity.valid){
    goStep(1);
    glycemie.focus();
    glycemie.reportValidity();
    return false;
  }
  return true;
}

async function submitData(){
  if(!validateGlycemie()) return;
  const btn=document.getElementById('submit-btn');btn.disabled=true;btn.textContent='⏳ Envoi en cours…';
  try{
    await saveEntry(collectData());
    showStatus('ok','✓ Données enregistrées !');btn.textContent='✓ Envoyé !';
    setTimeout(()=>{btn.textContent='↗ Enregistrer';btn.disabled=false},3000);
  }catch(e){showStatus('err','✕ Erreur d\'enregistrement : '+e.message);btn.textContent='↗ Enregistrer';btn.disabled=false}
}

function showStatus(type,msg){const el=document.getElementById('status-msg');el.className='status '+type;el.textContent=msg}

function resetForm(){
  if(!confirm('Réinitialiser le formulaire ?'))return;
  meals=[];selectedTrend='';slowEnabled=false;
  document.getElementById('slow-toggle').className='toggle';
  document.getElementById('slow-panel').className='slow-panel';
  ['glycemie','bonus','activite','notes','insuline-lente'].forEach(id=>document.getElementById(id).value='');
  document.querySelectorAll('.trend-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('status-msg').className='status';
  document.getElementById('meal-list').innerHTML='';
  updateTotal();addMeal();
  const now=new Date();const yyyy=now.getFullYear(),mo=String(now.getMonth()+1).padStart(2,'0'),dd=String(now.getDate()).padStart(2,'0');
  document.getElementById('date').value=yyyy+'-'+mo+'-'+dd;
  const hh=String(now.getHours()).padStart(2,'0'),mm=String(now.getMinutes()).padStart(2,'0');
  document.getElementById('time').value=hh+':'+mm;updateSlowTime();
  goStep(1);
}

/* === RAPPORT === */
function getReportPeriodDays(){
  const days=Number(document.getElementById('report-period').value);
  if(![7,15,30,90].includes(days)) throw new Error('Période de bilan invalide.');
  return days;
}

async function loadReport(preferredDate){
  document.getElementById('report-loading').style.display='block';
  document.getElementById('report-content').style.display='none';
  document.getElementById('report-error').style.display='none';
  document.getElementById('avg-gly').textContent='—';
  try{
    const periodDays=getReportPeriodDays();
    const rows=await fetchEntries();
    if(!rows.length){showReportErr('Aucune donnée enregistrée.');return}
    if(!renderReport(rows,preferredDate,periodDays)){
      showReportErr(`Aucune entrée sur les ${periodDays} derniers jours.`);
    }
  }catch(e){showReportErr('Impossible de charger : '+e.message)}
}

function showReportErr(msg){
  document.getElementById('report-loading').style.display='none';
  const el=document.getElementById('report-error');el.className='status err';el.textContent='✕ '+msg;el.style.display='block';
}

async function deleteReportEntry(entry, button){
  if(!entry.id){
    showReportErr('Impossible de supprimer cette entrée : identifiant manquant.');
    return;
  }
  if(!confirm(`Supprimer l’entrée du ${humanDateLabel(entry.dateKey)} à ${entry.heure||'—'} ? Cette action est irréversible.`))return;
  button.disabled=true;
  try{
    await deleteEntry(entry.id);
    await loadReport(entry.dateKey);
  }catch(e){
    button.disabled=false;
    showReportErr('Suppression impossible : '+e.message);
  }
}

async function deleteReportDay(day, button){
  const entries=day.allEntries||[];
  if(!entries.length||entries.some(entry=>!entry.id)){
    showReportErr('Impossible de supprimer cette journée : identifiant manquant.');
    return;
  }
  const label=humanDateLabel(day.date);
  if(!confirm(`Supprimer les ${entries.length} entrée${entries.length>1?'s':''} du ${label} ? Cette action est irréversible.`))return;
  button.disabled=true;
  try{
    await deleteEntries(entries.map(entry=>entry.id));
    await loadReport(day.date);
  }catch(e){
    button.disabled=false;
    showReportErr('Suppression impossible : '+e.message);
  }
}

function trendColor(t){
  if(t==='Forte Baisse'||t==='Forte Hausse')return'#f76f6f';
  if(t==='Baisse'||t==='Hausse')return'#f7b24f';
  if(t==='Stable')return'#3ecf8e';
  return'#7a7f9a';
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

function renderMealBlock(repas, rawBonus, totalInsuline){
  const meals=parseMealText(repas);
  const bonusLabel=rawBonus?formatBonusMalus(rawBonus):'';
  const bonusVal=rawBonus?(parseFloat(String(rawBonus).replace(',','.'))||0):0;
  if(!meals.length&&!bonusLabel) return '';
  if(!meals.length&&bonusLabel){
    return `
      <div class="meal-report">
        <div class="meal-list">
          <div class="meal-row" style="border-color:${bonusVal>0?'rgba(62,207,142,.25)':'rgba(247,111,111,.25)'}">
            <span class="meal-name" style="color:var(--muted)">${bonusVal>0?'Bonus':'Malus'}</span>
            <span class="meal-unit" style="color:${bonusVal>0?'var(--green)':'var(--red)'}">${bonusLabel}</span>
          </div>
        </div>
      </div>
    `;
  }
  const total=meals.reduce((a,m)=>a+(m.units||0),0);
  const grandTotal=Math.round((total+bonusVal)*10)/10;

  const lines=meals.map(m=>`
    <div class="meal-row">
      <span class="meal-name">${m.name}</span>
      <span class="meal-unit">${m.units===null?'-- U':(Math.round(m.units*10)/10)+' U'}</span>
    </div>
  `).join('');

  const bonusRow=bonusLabel?`
    <div class="meal-row" style="border-color:${bonusVal>0?'rgba(62,207,142,.25)':'rgba(247,111,111,.25)'}">
      <span class="meal-name" style="color:var(--muted)">${bonusVal>0?'Bonus':'Malus'}</span>
      <span class="meal-unit" style="color:${bonusVal>0?'var(--green)':'var(--red)'}">${bonusLabel}</span>
    </div>
  `:
    '';

  return `
    <div class="meal-report">
      <div class="meal-report-hd">
        <span>Repas detaille</span>
      </div>
      <div class="meal-list">${lines}${bonusRow}
        <div class="meal-row">
          <span class="meal-name">Total</span>
          <span class="meal-report-total">${Math.round((totalInsuline||0)*10)/10} U</span>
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
  return n>0?`+${txt} bonus`:`-${txt} malus`;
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
  dayTitle.textContent=humanDateLabel(day.date);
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
    const bonusVal=parseFloat(String(r.bonus||'').replace(',','.'))||0;
    const mealItems=parseMealText(r.repas);
    const mealSum=mealItems.reduce((a,m)=>a+(m.units||0),0);
    const computedIns=Math.round((mealSum+bonusVal)*10)/10;
    const displayIns=computedIns>0?computedIns:(r.insuline>0?r.insuline:0);
    const hasIns=displayIns>0;
    const insStr=hasIns?(displayIns+'U'):'—';
    const lentStr=r.insuline_lente>0?r.insuline_lente+'U':'';
    const arrows={'Forte Baisse':'↓↓','Baisse':'↓','Stable':'↑','Hausse':'↑','Forte Hausse':'↑↑'}[r.tendance]||'';
    div.innerHTML=`
      <div class="report-entry-header">
        <span style="font-family:'DM Mono',monospace;font-size:13px;color:var(--muted)">${r.heure||'--:--'}</span>
        <button type="button" class="entry-delete-btn" aria-label="Supprimer cette entrée" title="Supprimer cette entrée"${r.id?'':' disabled'}>🗑︎</button>
      </div>
      <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:.35rem">
        <span style="font-family:'DM Mono',monospace;font-size:28px;font-weight:600;color:var(--text)">${r.glycemie||'—'}</span>
        <span style="font-size:12px;color:var(--muted)">mg/dL</span>
        ${arrows?`<span${r.tendance==='Stable'?' class="trend-arrow-stable"':''} role="img" aria-label="${r.tendance}" title="${r.tendance}" style="font-size:24px;font-weight:600;color:${trendColor(r.tendance)}">${arrows}</span>`:''}
        <span style="margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;font-size:13px;line-height:1.5;color:var(--purple);white-space:nowrap">
          <span>💉 ${insStr}&#8239;Apidra</span>
          ${lentStr?`<span>🌙 ${lentStr}&#8239;Toujeo</span>`:''}
        </span>
      </div>
      ${renderMealBlock(r.repas,r.bonus,r.insuline)}
      ${r.activite?`<div style="font-size:12px;color:var(--muted);margin-bottom:.25rem">🏃 ${r.activite}</div>`:''}
      ${r.notes?`<div style="font-size:12px;color:var(--hint);font-style:italic">📝 ${r.notes}</div>`:''}
    `;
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
    tendance:String(r['Tendance']||r['tendance']||''),
    insuline:parseFloat(r['Total insuline (U)']||r['total_insuline']||r['Total insuline']||0),
    bonus:String(r['Bonus/Malus']||r['bonus']||''),
    insuline_lente:parseFloat(r['Insuline lente (U)']||r['insuline_lente']||0),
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
  document.getElementById('avg-gly').textContent=avg;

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

  document.getElementById('report-loading').style.display='none';
  document.getElementById('report-content').style.display='block';
  return true;
}

let activeRecognition = null;

function startVoiceField(fieldId, btnId){
  if(!('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)){
    alert('Reconnaissance vocale non supportée. Utilisez Chrome ou Edge.');
    return;
  }
  const btn=document.getElementById(btnId);
  const field=document.getElementById(fieldId);
  if(activeRecognition){activeRecognition.stop();activeRecognition=null;return;}
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  const rec=new SR();
  rec.lang='fr-FR';
  rec.continuous=true;
  rec.interimResults=true;
  activeRecognition=rec;
  btn.classList.add('recording');btn.textContent='⏹';
  const base=field.value;
  rec.onresult=e=>{
    let interim='', final='';
    for(let i=e.resultIndex;i<e.results.length;i++){
      if(e.results[i].isFinal) final+=e.results[i][0].transcript;
      else interim+=e.results[i][0].transcript;
    }
    field.value=base+(base&&(final||interim)?' ':'')+final+interim;
  };
  rec.onerror=e=>{btn.classList.remove('recording');btn.textContent='🎤';activeRecognition=null};
  rec.onend=()=>{btn.classList.remove('recording');btn.textContent='🎤';activeRecognition=null};
  rec.start();
}

function startVoice(id){
  if(!('webkitSpeechRecognition' in window || 'SpeechRecognition' in window)){
    alert('Reconnaissance vocale non supportée sur ce navigateur. Utilisez Chrome ou Edge.');
    return;
  }
  const btn=document.getElementById('mic-'+id);
  // Stop if already recording this mic
  if(activeRecognition){activeRecognition.stop();activeRecognition=null;return;}
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  const rec=new SR();
  rec.lang='fr-FR';
  rec.continuous=false;
  rec.interimResults=false;
  activeRecognition=rec;
  btn.classList.add('recording');
  btn.textContent='⏹';
  rec.onresult=e=>{
    const text=e.results[0][0].transcript;
    const inp=document.getElementById('meal-name-'+id);
    inp.value=text;
    inp.dispatchEvent(new Event('input'));
  };
  rec.onerror=e=>{
    console.error('Speech error',e.error);
    btn.classList.remove('recording');btn.textContent='🎤';activeRecognition=null;
  };
  rec.onend=()=>{
    btn.classList.remove('recording');btn.textContent='🎤';activeRecognition=null;
  };
  rec.start();
}

let currentStep=1;
const TOTAL_STEPS=5;

function goStep(n){
  if(currentStep===1&&n>1&&!validateGlycemie()) return;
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
