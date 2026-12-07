import {activity,goals,levels,sources,calculate,programs,equipment,workout,foods} from './fitness.js';

const app = document.querySelector('#app');
const emptyAccount = {user:null,profile:null,progress:[],conversations:[],aiConfigured:false};
let account = emptyAccount;
let accountProblem = '';
let accountLoading = true;
let estimate = null;
let workoutSettings = null;
let currentRoute = '';
let threadId = null;
let temporary = [];
let coachBusy = false;
let coachDraft = '';
let coachProblem = '';
const saving = new Set();
let memory = false;
let includeProfile = false;
let authMode = 'login';
const defaultProfile = {activity:1.55,experience:'beginner',goal:'maintain',frequency:3};
const routes = {home:'Home',coach:'AI Coach',calculator:'Fitness Calculator',workouts:'Workouts',nutrition:'Nutrition',dashboard:'Dashboard',profile:'Profile',about:'About'};
const rounded = value => Number.isFinite(value) ? new Intl.NumberFormat().format(Math.round(value)) : '—';
const safe = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const today = () => new Date().toLocaleDateString('sv-SE');
const sorted = rows => [...rows].sort((a,b) => a.date.localeCompare(b.date));
const stat = (label,value,unit='') => `<article class="stat"><span>${label}</span><strong>${value}</strong><small>${unit}</small></article>`;
const panel = (title,content) => `<section class="panel"><h2>${title}</h2>${content}</section>`;
const link = (route,label,primary=false) => `<a class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" href="#${route}">${label}</a>`;
const source = (key,label) => `<a href="${sources[key]}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const page = (title,description,content) => `<div class="page"><header class="page-heading"><h1 tabindex="-1">${title}</h1><p>${description}</p></header>${content}</div>`;
const select = (name,label,choices,current,required=true) => `<label>${label}<select name="${name}" ${required?'required':''}>${Object.entries(choices).map(([value,text])=>`<option value="${safe(value)}" ${String(current ?? '')===value?'selected':''}>${safe(text)}</option>`).join('')}</select></label>`;
const number = (name,label,value,min,max,step=1,required=true) => `<label>${label}<input name="${name}" type="number" value="${safe(value)}" min="${min}" max="${max}" step="${step}" ${required?'required':''}></label>`;
const checkbox = (name,label,checked=false,required=false) => `<label class="check"><input name="${name}" type="checkbox" ${checked?'checked':''} ${required?'required':''}> <span>${label}</span></label>`;
const button = (label,primary=true) => `<button class="btn ${primary?'btn-primary':'btn-secondary'}">${label}</button>`;
const action = (id,label) => `<button type="button" class="btn btn-secondary" data-action="${id}">${label}</button>`;
const form = (id,content,label) => `<form id="${id}">${content}<div class="actions">${button(label)}</div><p class="form-status" role="status"></p></form>`;
const sexOptions = {'':'Select formula setting',male:'Male equation',female:'Female equation'};

async function api(path, method='GET', body) {
  const owner = account;
  const version = method === 'PUT' ? owner.versions?.[path] : null;
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type','application/json');
  if (version) headers.set('If-Match',version);
  const response = await fetch('/api/'+path, {
    method,
    headers,
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  if (version && response.status === 412 && account === owner) {
    const fresh = await api('account');
    if (account === owner) {
      if (fresh.user?.email !== owner.user?.email) setAccount(fresh);
      else {
        if (path === 'conversations') {
          for (const thread of temporary) {
            const previous = owner.conversations.find(item=>item.id===thread.id);
            const latest = fresh.conversations.find(item=>item.id===thread.id);
            if (!latest || JSON.stringify(previous) === JSON.stringify(latest)) continue;
            const id = crypto.randomUUID();
            if (threadId === thread.id) threadId = id;
            thread.id = id;
          }
        }
        owner[path] = fresh[path];
        owner.versions[path] = fresh.versions[path];
      }
      render();
    }
    throw new Error('This data changed in another session. Review the latest values and try again.');
  }
  if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
  const nextVersion = response.headers.get('ETag');
  if (version && nextVersion && account === owner) owner.versions[path] = nextVersion;
  return data;
}
async function save(field, value, consent=true) {
  if (saving.has(field)) throw new Error('A save is already in progress. Try again in a moment.');
  const owner = account;
  saving.add(field);
  try {
    const result = await api(field,'PUT',{[field]:value,consent});
    if (account !== owner) throw new Error('Your session changed. Refresh the page and try again.');
    owner[field] = result[field];
  } finally {
    saving.delete(field);
  }
}
function setAccount(next) {
  account = next;
  estimate = null;
  workoutSettings = null;
  threadId = null;
  temporary = [];
  coachProblem = '';
  coachDraft = '';
  memory = false;
  includeProfile = false;
}
const measurements = (p, requireSex=true) => `<div class="form-grid">
  ${number('age','Age (years)',p.age,18,100)}
  ${select('sex','Sex for energy equation',sexOptions,p.sex,requireSex)}
  ${number('height','Height (cm)',p.height,100,250,.1)}
  ${number('weight','Current weight (kg)',p.weight,30,350,.1)}
  ${select('activity','Activity level',activity,p.activity)}
  ${select('goal','Primary goal',goals,p.goal)}
</div>`;
function numericFields(data,names) {
  return Object.fromEntries(names.map(name => [name, data.get(name) === '' ? null : Number(data.get(name))]));
}
function calculatedProfile() {
  try {return account.profile ? calculate(account.profile) : null;}
  catch {return null;}
}
const currentTargets = () => estimate?.result ?? calculatedProfile();
function macroDisplay(result) {
  if (!result) return '';
  if (result.reason) return `<p class="notice">${safe(result.reason)}</p>`;
  const parts = [['Protein',result.protein,4,'#58d8ff'],['Carbohydrates',result.carbs,4,'#647fff'],['Fat',result.fat,9,'#9c8cff']];
  return `<div class="macro-bar" aria-hidden="true">${parts.map(([,g,k,c])=>`<span style="width:${g*k/result.target*100}%;background:${c}"></span>`).join('')}</div>
  <div class="stats">${parts.map(([name,g])=>stat(name,rounded(g),'g / day')).join('')}${stat('Fiber',rounded(result.fiber),'g / day')}</div>`;
}
function calculator() {
  const p = estimate?.input ?? {...defaultProfile,...account.profile};
  const result = estimate?.result;
  return page('Fitness Calculator','Estimate daily energy needs and set a starting point for your macros.',`<div class="grid grid-2">
  ${panel('Your inputs',form('calculate',measurements(p)+`<div class="form-grid">
    ${select('proteinRatio','Protein per kg',{'1.6':'1.6 g/kg','1.8':'1.8 g/kg','2':'2.0 g/kg','2.2':'2.2 g/kg'},p.proteinRatio ?? 1.8)}
    ${select('fatRatio','Target fat share',{'.2':'20%','0.25':'25%','0.3':'30%'},p.fatRatio === .2 ? '.2' : p.fatRatio ?? .25)}
  </div>`,'Calculate targets'))}
  ${panel('Daily targets',`<div id="calculator-result" aria-live="polite">${calculatorResults(result)}</div>`)}
  </div>${panel('How it works',`<p>The Mifflin–St Jeor equation estimates resting energy (shown as BMR). Multiplying it by your activity factor estimates maintenance (TDEE). The activity factors are approximate.</p><p>Weight-loss targets reduce estimated maintenance by up to 10% or 300 kcal, whichever is smaller, with additional screening for low weight and low energy intake. Weight gain adds up to 8% or 250 kcal. These adjustments are starting points for generally healthy adults. Pregnancy, eating disorder recovery and medical diets require individualized guidance.</p><p>Protein uses 1.6–2.2 g/kg. Fat aims for 20–30% of calories with at least 0.6 g/kg when compatible. Carbohydrates use the remaining energy. Fiber uses 14 g per 1,000 kcal.</p><p>${source('energy','Mifflin et al.')} · ${source('protein','Morton et al.')} · ${source('fiber','Dietary Reference Intakes')}</p>`)}`);
}
function calculatorResults(result) {
  if (!result) return '<p class="muted">Enter your measurements and select Calculate targets.</p>';
  return `<div class="stats">${stat('Goal target',rounded(result.target),'kcal / day')}${stat('BMR',rounded(result.bmr),'kcal / day')}${stat('Maintenance · TDEE',rounded(result.maintenance),'kcal / day')}${stat('Weight loss',rounded(result.loss),'kcal / day')}${stat('Weight gain',rounded(result.gain),'kcal / day')}</div>
    ${result.loss === null ? '<p class="muted">A weight-loss target is unavailable for these inputs.</p>' : ''}
    ${macroDisplay(result)}<div class="actions">${link('nutrition','View nutrition dashboard')}</div>`;
}
function workouts() {
  const p = account.profile ?? defaultProfile;
  const settings = workoutSettings ?? {program:'full',level:p.experience,gear:'dumbbell',days:Math.max(1,p.frequency)};
  const plan = workout(settings.program,settings.level,settings.gear,settings.days);
  const choices = Object.fromEntries(Object.entries(programs).map(([key,[name]])=>[key,name]));
  return page('Workout Planner','Choose a training split and see what to do in each session.',
    panel('Build your plan',form('workout',`<div class="form-grid">${select('program','Program',choices,settings.program)}${select('level','Experience',levels,settings.level)}${select('gear','Equipment',equipment,settings.gear)}${number('days','Available days per week',settings.days,1,7)}</div>`,'Update plan'))+
    panel('Weekly schedule',`${plan.weeks.map((week,index)=>`<h3>Week ${index+1}</h3><ol class="schedule">${week.map(name=>`<li>${name}</li>`).join('')}</ol>`).join('')}<p>Repeat this schedule in order. Leave at least a day between hard sessions for the same muscles.</p>`)+
    plan.sessions.map(([name,exercises]) => panel(name,`<div class="table-wrap"><table><thead><tr><th>Exercise</th><th>Muscles</th><th>Sets × reps</th><th>Rest</th><th>Technique</th></tr></thead><tbody>${exercises.map(e=>`<tr><th scope="row">${e.name}</th><td>${e.muscles}</td><td>${e.sets} × ${e.reps}</td><td>${e.rest}</td><td>${e.instructions}</td></tr>`).join('')}</tbody></table></div>`)).join('')+
    panel('Progression and recovery',`<p>Start with a load that leaves roughly two or three reps in reserve. Once you hit the top of the rep range in every set with steady technique, add a small amount of resistance or choose a slightly harder bodyweight variation. Reduce volume when fatigue limits technique or recovery.</p><p>${source('training','ACSM resistance training position stand')}</p>`));
}
function nutrition() {
  const target = currentTargets();
  const log = account.progress.find(row=>row.date===today());
  return page('Nutrition Center','Plan meals around your energy and protein goals, and record what you eat.',
    panel('Daily nutrition dashboard',`<div class="stats">${stat('Calorie target',rounded(target?.target),'kcal / day')}${stat('Calories logged today',rounded(log?.calories),'kcal')}${stat('Protein logged today',rounded(log?.protein),'g')}</div>${macroDisplay(target)}<div class="actions">${link('calculator','Calculate targets')}${link('dashboard','Log intake')}</div>`)+
    `<div class="grid grid-2">${panel('Plan a meal',`<p>Start with a protein source, add vegetables or fruit, and include a serving of grains or another starchy food. Use fats such as olive oil or nuts to suit your energy needs.</p><p>Try lentils with brown rice and roasted vegetables, or salmon with potatoes and greens.</p>`)}${panel('Adjust for your goal',`<p>For fat loss, start with a modest reduction you can sustain. For muscle gain, pair progressive resistance training with adequate protein and energy. Check weight trends and training performance over several weeks before changing your target.</p>`)}</div>`+
    panel('Protein-rich foods',`<form id="food-filter">${select('diet','Filter by diet',{all:'All foods',vegetarian:'Vegetarian',vegan:'Plant-based'},'all')}</form><div id="food-results">${foodTable('all')}</div><p class="muted">Values are approximate and vary by brand, portion and preparation. ${source('food','USDA FoodData Central')}</p>`));
}
function foodTable(filter) {
  const rows = foods.filter(([, , , , type]) => filter === 'all' || type === 'vegan' || (filter==='vegetarian' && type==='vegetarian'));
  return `<div class="table-wrap"><table><thead><tr><th>Food</th><th>Portion</th><th>Energy</th><th>Protein</th></tr></thead><tbody>${rows.map(([name,portion,kcal,g])=>`<tr><th scope="row">${name}</th><td>${portion}</td><td>${kcal} kcal</td><td>${g} g</td></tr>`).join('')}</tbody></table></div>`;
}
function signedOut(message) {
  return panel('Your account',`<p>${message}</p><div class="actions">${link('profile','Sign in or create an account',true)}</div>`);
}
function weightChart(allRows,range) {
  const rows = allRows.filter(row=>row.weight !== null).slice(-range);
  if (!rows.length) return '<p class="muted">Log a weigh-in to see your trend.</p>';
  const min = Math.min(...rows.map(row=>row.weight))-.5;
  const max = Math.max(...rows.map(row=>row.weight))+.5;
  const time = date=>Date.parse(date)/86400000;
  const first = time(rows[0].date);
  const span = time(rows.at(-1).date)-first;
  const points = rows.map(row=>[span ? 4+(time(row.date)-first)/span*92 : 50,36-(row.weight-min)/(max-min)*32]);
  return `<svg class="trend-chart" viewBox="0 0 100 40" role="img" aria-label="Weight history from ${rows[0].date} to ${rows.at(-1).date}">
  <path d="M4 10H96 M4 20H96 M4 30H96" class="chart-grid" vector-effect="non-scaling-stroke"/>
  <polyline points="${points.map(p=>p.join(',')).join(' ')}" vector-effect="non-scaling-stroke"/>
  ${points.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="1"><title>${rows[i].date}: ${rows[i].weight} kg</title></circle>`).join('')}</svg>
  <div class="chart-labels"><span>${rows[0].date} · ${rows[0].weight} kg</span><span>${rows.at(-1).date} · ${rows.at(-1).weight} kg</span></div>`;
}
function dashboard() {
  if (!account.user) return page('Progress Dashboard','Track weight, nutrition, and workouts over time.',signedOut('Sign in to save and review your progress.'));
  const rows = sorted(account.progress);
  const latest = rows.filter(r=>r.weight!==null).at(-1);
  const log = rows.find(row=>row.date===today());
  const week = new Date();
  week.setDate(week.getDate()-6);
  const sessions = rows.filter(row=>row.date>=week.toLocaleDateString('sv-SE') && row.date<=today()).reduce((sum,row)=>sum+row.workouts,0);
  const target = currentTargets();
  return page('Progress Dashboard','Log daily totals and review your weight trend.',`<div class="stats">
  ${stat('Current weight',safe(latest?.weight ?? account.profile?.weight ?? '—'),'kg')}
  ${stat('Goal weight',safe(account.profile?.goalWeight ?? '—'),'kg')}
  ${stat('Daily calorie target',rounded(target?.target),'kcal')}
  ${stat('Protein today',rounded(log?.protein),'g')}
  ${stat('Workout consistency',account.profile?.frequency ? sessions+' / '+account.profile.frequency : sessions,'sessions · last 7 days')}
  </div><div class="grid grid-2">${panel('Add or update a daily entry',form('progress',`<div class="form-grid">
    <label>Date<input name="date" type="date" value="${today()}" max="${today()}" required></label>
    ${number('weight','Weight (kg)',log?.weight,30,350,.1,false)}
    ${number('calories','Calories eaten',log?.calories,0,12000,1,false)}
    ${number('protein','Protein eaten (g)',log?.protein,0,800,1,false)}
    ${number('workouts','Workouts completed',log?.workouts ?? 0,0,10)}
  </div>${checkbox('consent','I agree to store this daily entry in my account.',false,true)}`,'Save entry'))}
  ${panel('Weight trend',`<form id="chart-range">${select('range','Weigh-ins to show',{7:'Last 7',30:'Last 30',365:'Last 365'},30)}</form><div id="weight-chart">${weightChart(rows,30)}</div>`)}
  </div>${panel('Daily history',rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Weight</th><th>Calories</th><th>Protein</th><th>Workouts</th><th>Action</th></tr></thead><tbody>${[...rows].reverse().map(r=>`<tr><th scope="row">${r.date}</th><td>${r.weight??'—'}</td><td>${r.calories??'—'}</td><td>${r.protein??'—'}</td><td>${r.workouts}</td><td><button type="button" class="btn btn-secondary" data-action="remove-entry" data-date="${r.date}" aria-label="Delete entry for ${r.date}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Your saved entries will appear here.</p>')}<p id="page-status" role="status"></p>`);
}
function profile() {
  if (!account.user) {
    const registering = authMode === 'register';
    return page(registering?'Create an account':'Sign in','Save your fitness profile, progress and optional chat history.',panel(registering?'Account details':'Welcome back',
    form('auth',`<div class="form-grid"><label>Email<input required name="email" type="email" autocomplete="email" maxlength="254"></label>
    <label>Password<input required name="password" type="password" autocomplete="${registering?'new-password':'current-password'}" ${registering?'minlength="12"':''} maxlength="128"></label></div>
    ${registering?'<p>Use at least 12 characters.</p>'+checkbox('accountConsent','I agree to store my email and a password hash to create an account.',false,true):''}`,registering?'Create account':'Sign in')+action('toggle-auth',registering?'I already have an account':'Create an account')));
  }
  const p = {...defaultProfile,...account.profile};
  return page('Fitness Profile','Update your preferences and choose what to store.',panel('Your fitness details',
    form('profile',measurements(p,false)+`<div class="form-grid">
    ${number('goalWeight','Goal weight (kg, optional)',p.goalWeight,30,350,.1,false)}
    ${select('experience','Training experience',levels,p.experience)}
    ${number('frequency','Training days per week',p.frequency,0,7)}
    <label>Dietary preferences (optional)<input name="diet" maxlength="200" value="${safe(p.diet)}"></label></div>
    ${checkbox('consent','I agree to store this profile in my account.',false,true)}`,'Save profile'))+
    panel('Privacy and account',`<p>Signed in as ${safe(account.user.email)}. Your profile is shared with the AI coach only when you enable it in chat. Saved chat is optional. Use the controls below to remove stored fitness data or delete your entire account.</p>
    <div class="actions">${action('logout','Sign out')}${action('clear-profile','Delete profile')}${action('clear-progress','Delete progress')}${action('clear-chats','Delete saved conversations')}</div>
    ${form('delete-account','<label>Confirm password to permanently delete your account<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label>','Delete account')}
    <p id="page-status" role="status"></p>`));
}
const prompts = ['How much protein do I need daily?','Create a workout plan for building muscle.','What is progressive overload?','How can I reduce body fat while maintaining muscle?'];
function activeThread() {
  return [...temporary,...account.conversations].find(item=>item.id===threadId);
}
async function saveThread(thread) {
  await save('conversations',[thread,...account.conversations.filter(item=>item.id!==thread.id)]);
  temporary = temporary.filter(item=>item.id!==thread.id);
}
function coach() {
  const thread = activeThread();
  const messages = thread?.messages ?? [];
  const threads = [...temporary,...account.conversations.filter(saved=>!temporary.some(t=>t.id===saved.id))];
  const history = threads.length ? select('thread','Conversations',{'':'New conversation',...Object.fromEntries(threads.map(t=>[t.id,t.title]))},threadId,false) : '';
  const ready = account.aiConfigured && account.user;
  const locked = coachBusy || saving.has('conversations');
  const shareOptions = account.user ? checkbox('memory','Save new replies to my account.',memory)+checkbox('includeProfile','Share my saved profile with the AI coach.',includeProfile) : '';
  const saveControl = account.user && temporary.includes(thread) ? action('save-thread','Save conversation') : '';
  return page('AI Coach','Ask about workouts, nutrition, recovery, and building sustainable habits.',`<div class="coach-layout">
    ${panel('Manage conversations',`${history || shareOptions ? `<form id="coach-settings"><fieldset ${locked?'disabled':''}><legend>Conversation settings</legend>${history}${shareOptions}</fieldset></form>` : ''}
    <fieldset class="actions" aria-label="Conversation actions" ${locked?'disabled':''}>${action('new-thread','New conversation')}${saveControl}${thread ? action('delete-thread','Delete conversation') : ''}</fieldset>
    <p class="muted">Messages you send are processed by OpenAI. Avoid sharing identifying information or medical records.</p>`)}
    ${panel('Conversation',`<div class="chat-log" role="log" aria-label="Conversation messages">
    ${messages.map(m=>`<article class="message ${m.role}"><strong>${m.role==='user'?'You':'Fitness Buddy'}</strong><div>${safe(m.content)}</div></article>`).join('')}
    ${messages.length ? '' : '<p class="muted">Start with a question or choose a suggestion.</p>'}
    ${coachBusy?'<p class="muted">Fitness Buddy is typing…</p>':''}</div>
    ${account.aiConfigured ? '' : '<p class="notice">The AI coach is unavailable until the server is configured with an OpenAI API key.</p>'}
    ${account.user ? '' : '<div class="actions">'+link('profile','Sign in to chat')+'</div>'}
    <div class="actions prompt-list">${prompts.map((q,i)=>action('prompt-'+i,q)).join('')}</div>
    <form id="chat"><label>Your message<textarea name="message" rows="3" maxlength="2000" required>${safe(coachDraft)}</textarea></label><div class="actions"><button class="btn btn-primary" ${ready && !locked?'':'disabled'}>Send</button></div>
    <p class="form-status error" role="status">${safe(coachProblem)}</p></form>`)}
  </div>`);
}
const pages = {calculator,workouts,nutrition,dashboard,profile,coach};
function route() {
  const name = location.hash.slice(1) || 'home';
  return Object.hasOwn(routes,name) ? name : 'home';
}
function render(focus=false) {
  const active = document.activeElement;
  const restoreComposer = currentRoute === 'coach' && route() === 'coach' && active?.matches('#chat textarea');
  currentRoute = route();
  document.title = currentRoute==='home' ? 'Your Fitness Buddy' : routes[currentRoute]+' | Your Fitness Buddy';
  document.querySelectorAll('header a[href^="#"]').forEach(a=>{
    if (a.getAttribute('href')==='#'+currentRoute) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  app.innerHTML = '';
  if (accountLoading && ['profile','dashboard','coach'].includes(currentRoute)) {
    app.innerHTML = page(routes[currentRoute],'', '<p role="status">Loading account…</p>');
  } else if (accountProblem && ['profile','dashboard','coach'].includes(currentRoute)) {
    app.innerHTML = page(routes[currentRoute],'',panel('Account unavailable',`<p role="alert">${safe(accountProblem)}</p>${action('retry-account','Try again')}`));
  } else if (pages[currentRoute]) app.innerHTML = pages[currentRoute]();
  else app.append(document.getElementById(currentRoute+'-template').content.cloneNode(true));
  if (focus) {
    const title = app.querySelector('h1');
    title?.setAttribute('tabindex','-1');
    title?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  if (currentRoute === 'coach') {
    const log = app.querySelector('.chat-log');
    if (log) log.scrollTop = log.scrollHeight;
    if (restoreComposer) {
      const input = app.querySelector('#chat textarea');
      input?.focus({preventScroll:true});
      input?.setSelectionRange(active.selectionStart,active.selectionEnd);
    }
  }
}
function status(text) {
  const target = document.querySelector('#page-status') ?? app.querySelector('.form-status');
  if (target) target.textContent = text;
}
function rerender(expected, message='') {
  if (currentRoute !== expected) return;
  render();
  if (message) status(message);
}
async function loadAccount() {
  accountLoading = true;
  render();
  try {
    setAccount(await api('account'));
    accountProblem = '';
  } catch (error) { accountProblem = error.message; }
  finally {accountLoading = false; render();}
}
async function sendChat(data) {
  if (coachBusy || saving.has('conversations') || !account.user || !account.aiConfigured) return;
  const message = String(data.get('message')).trim();
  if (!message) throw new Error('Enter a message.');
  const previous = activeThread();
  const saved = memory;
  const context = includeProfile;
  const owner = account;
  const id = previous?.id ?? crypto.randomUUID();
  const title = previous?.title ?? message.slice(0,60);
  const history = previous?.messages ?? [];
  if (history.length >= 40) throw new Error('Start a new conversation to continue.');
  const pending = {id,title,messages:[...history,{role:'user',content:message}]};
  const before = temporary;
  temporary = [pending,...temporary.filter(t=>t.id!==id)];
  threadId = id;
  coachBusy = true;
  coachDraft = '';
  coachProblem = '';
  rerender('coach');
  app.querySelector('#chat textarea')?.focus({preventScroll:true});
  try {
    const {reply} = await api('chat','POST',{message,history:history.slice(-12),includeProfile:context});
    if (account !== owner) return;
    pending.messages.push({role:'assistant',content:reply});
    if (saved) {
      try {
        await saveThread(pending);
      } catch (error) {if (account === owner) coachProblem = 'Reply received. Saving failed: '+error.message;}
    }
  } catch (error) {
    if (account === owner) {
      temporary = before;
      threadId = previous?.id ?? null;
      if (coachDraft) coachProblem = `Message failed: ${message}. ${error.message}`;
      else {
        coachDraft = message;
        coachProblem = error.message;
      }
    }
  } finally {
    coachBusy = false;
    rerender('coach');
  }
}
const submissions = {
  calculate(data) {
    const input = {...numericFields(data,['age','height','weight','activity','proteinRatio','fatRatio']),sex:data.get('sex'),goal:data.get('goal')};
    estimate = {input,result:calculate(input)};
    document.querySelector('#calculator-result').innerHTML = calculatorResults(estimate.result);
  },
  workout(data) {
    workoutSettings = {...Object.fromEntries(data),days:Number(data.get('days'))};
    render();
    app.querySelector('.schedule')?.scrollIntoView({block:'nearest'});
  },
  async auth(data) {
    const mode = authMode;
    setAccount(await api(mode,'POST',{email:data.get('email'),password:data.get('password'),accountConsent:data.has('accountConsent')}));
    rerender('profile',mode === 'register'?'Account created.':'Signed in.');
  },
  async profile(data) {
    const profile = {
      ...numericFields(data,['age','height','weight','activity','goalWeight','frequency']),
      sex:data.get('sex'),goal:data.get('goal'),experience:data.get('experience'),diet:data.get('diet').trim()
    };
    await save('profile',profile,data.has('consent'));
    estimate = null;
    workoutSettings = null;
    rerender('profile','Profile saved.');
  },
  async progress(data) {
    const entry = {...numericFields(data,['weight','calories','protein','workouts']),date:data.get('date')};
    if (entry.weight===null && entry.calories===null && entry.protein===null && !entry.workouts) throw new Error('Enter a weight, nutrition total or workout count.');
    const progress = sorted([...account.progress.filter(r=>r.date!==entry.date),entry]);
    await save('progress',progress,data.has('consent'));
    rerender('dashboard','Daily entry saved.');
  },
  async 'delete-account'(data) {
    if (!confirm('Permanently delete your account and all saved data?')) return;
    await api('account','DELETE',{password:data.get('password')});
    setAccount({...emptyAccount,aiConfigured:account.aiConfigured});
    rerender('profile','Account deleted.');
  },
  chat:sendChat
};
app.addEventListener('submit',async event=>{
  event.preventDefault();
  const submitted = event.target;
  const submittedRoute = currentRoute;
  const handle = submissions[submitted.id];
  if (!handle) return;
  const control = submitted.querySelector('button:not([type="button"])');
  if (control?.disabled) return;
  const feedback = submitted.querySelector('.form-status');
  if (feedback) feedback.textContent = '';
  if (control) control.disabled = true;
  try {await handle(new FormData(submitted));}
  catch (error) {
    if (feedback?.isConnected) feedback.textContent = error.message;
    else if (currentRoute === submittedRoute) status(error.message);
  }
  finally {if (control) control.disabled = false;}
});
app.addEventListener('input',event=>{
  if (event.target.matches('#chat textarea')) coachDraft = event.target.value;
});
app.addEventListener('change',event=>{
  const input = event.target;
  const formId = input.form?.id;
  if (formId === 'food-filter') document.querySelector('#food-results').innerHTML = foodTable(input.value);
  if (formId === 'chart-range') document.querySelector('#weight-chart').innerHTML = weightChart(sorted(account.progress),Number(input.value));
  if (formId === 'progress' && input.name==='date') {
    const entry = account.progress.find(row=>row.date===input.value);
    for (const name of ['weight','calories','protein','workouts']) input.form.elements[name].value = entry?.[name] ?? (name==='workouts'?0:'');
  }
  if (formId === 'coach-settings') {
    if (input.name==='memory') memory = input.checked;
    if (input.name==='includeProfile') includeProfile = input.checked;
    if (input.name==='thread') {
      threadId = input.value || null;
      memory = account.conversations.some(t=>t.id===threadId);
      coachDraft = '';
      coachProblem = '';
      render();
    }
  }
});
const commands = {
  'retry-account':loadAccount,
  'toggle-auth'() {authMode = authMode==='login'?'register':'login'; render(true);},
  async logout() {
    await api('logout','POST');
    setAccount({...emptyAccount,aiConfigured:account.aiConfigured});
    rerender('profile','Signed out.');
  },
  async 'clear-profile'() {
    if (!confirm('Delete your saved fitness profile?')) return;
    await save('profile',null);
    estimate = null;
    workoutSettings = null;
    rerender('profile','Profile deleted.');
  },
  async 'clear-progress'() {
    if (!confirm('Delete all saved progress entries?')) return;
    await save('progress',[]);
    rerender('profile','Progress deleted.');
  },
  async 'clear-chats'() {
    if (coachBusy) throw new Error('Wait for the coach to finish before deleting conversations.');
    if (!confirm('Delete all saved conversations?')) return;
    await save('conversations',[]);
    temporary = [];
    threadId = null;
    rerender('profile','Conversations deleted.');
  },
  async 'remove-entry'(control) {
    if (!confirm('Delete the progress entry for this date?')) return;
    const progress = account.progress.filter(r=>r.date!==control.dataset.date);
    await save('progress',progress);
    rerender('dashboard','Entry deleted.');
  },
  'new-thread'() {
    if (coachBusy || saving.has('conversations')) return;
    threadId = null;
    memory = false;
    coachDraft = '';
    coachProblem = '';
    render();
    app.querySelector('#chat textarea').focus();
  },
  async 'save-thread'() {
    if (coachBusy || saving.has('conversations')) return;
    const thread = activeThread();
    if (!temporary.includes(thread) || !confirm('Save this conversation to your account?')) return;
    const savingThread = saveThread(thread);
    rerender('coach');
    try {
      await savingThread;
      if (threadId === thread.id) {
        memory = true;
        coachProblem = '';
      }
    } finally {rerender('coach');}
    if (currentRoute === 'coach' && threadId === thread.id) status('Conversation saved.');
  },
  async 'delete-thread'() {
    if (coachBusy || saving.has('conversations') || !threadId || !confirm('Delete this conversation?')) return;
    const deletedId = threadId;
    if (account.conversations.some(t=>t.id===deletedId)) {
      const conversations = account.conversations.filter(t=>t.id!==deletedId);
      const removing = save('conversations',conversations);
      rerender('coach');
      try {await removing;}
      finally {rerender('coach');}
    }
    temporary = temporary.filter(t=>t.id!==deletedId);
    if (currentRoute === 'coach' && threadId === deletedId) commands['new-thread']();
  }
};
app.addEventListener('click',async event=>{
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  const command = control.dataset.action;
  if (command.startsWith('prompt-')) {
    coachDraft = prompts[Number(command.slice(7))];
    const input = app.querySelector('#chat textarea');
    input.value = coachDraft;
    input.focus();
    return;
  }
  if (!commands[command]) return;
  const clickedRoute = currentRoute;
  control.disabled = true;
  try {await commands[command](control);}
  catch (error) {if (currentRoute === clickedRoute) status(error.message);}
  finally {control.disabled = false;}
});
document.querySelector('.skip-link')?.addEventListener('click',event=>{
  event.preventDefault();
  app.setAttribute('tabindex','-1');
  app.focus();
});
window.addEventListener('hashchange',()=>render(true));
loadAccount();
