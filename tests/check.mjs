import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { calculate, workout } from '../public/fitness.js';

const host = '127.0.0.1';
const directory = await mkdtemp(join(tmpdir(), 'fitness-buddy-test-'));
let server;
let browser;
let socket;

async function availablePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, host, resolve);
  });
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitFor(action, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const value = await action();
      if (value) return value;
    } catch {}
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

const port = await availablePort();
const base = 'http://' + host + ':' + port;
const database = join(directory, 'account.sqlite');

async function startServer() {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: String(port), HOST: host, DATABASE_PATH: database, OPENAI_API_KEY: '', NODE_ENV: 'test' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitFor(async () => (await fetch(base + '/api/account')).ok, 'application server');
}

function client() {
  let cookie = '';
  return async (route, method = 'GET', body, version) => {
    const headers = { origin: base };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (version) headers['if-match'] = version;
    const response = await fetch(base + '/api/' + route, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = response.status === 204 ? null : await response.json();
    return { status: response.status, data, setCookie, version: response.headers.get('etag') };
  };
}

async function verifyApi() {
  const first = client();
  const second = client();
  const firstCredentials = { email: 'qa-first@example.com', password: 'Passphrase for QA 321' };
  const secondCredentials = { ...firstCredentials, email: 'qa-second@example.com' };
  const profile = {
    age: 30, sex: 'male', height: 180, weight: 80, goalWeight: 76,
    experience: 'beginner', goal: 'lose', frequency: 3, activity: 1.375, diet: 'Vegetarian',
  };
  const progress = [{ date: '2026-11-30', weight: 80, calories: 2200, protein: 145, workouts: 1 }];
  const conversations = [{ id: 'qa-conversation', title: 'Training', messages: [{ role: 'user', content: 'How do I get started?' }] }];

  assert.equal((await first('account')).data.user, null, 'Anonymous session starts empty');
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const hero = await fetch(base + '/hero.jpg', { method: 'HEAD' });
  assert.equal(hero.status, 200);
  assert.equal(hero.headers.get('content-type'), 'image/jpeg');
  const crossOrigin = await fetch(base + '/api/account', { headers: { origin: 'https://other.example' } });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await first('profile', 'PUT', { profile, consent: true })).status, 401);
  assert.equal((await first('chat', 'POST', { message: 'Hello', history: [], includeProfile: false })).status, 401);
  assert.ok((await first('register', 'POST', firstCredentials)).status >= 400, 'Account registration needs consent');
  const registration = await first('register', 'POST', { ...firstCredentials, accountConsent: true });
  assert.ok(registration.status < 300, JSON.stringify(registration.data));
  assert.equal(registration.data.user.email, firstCredentials.email);
  assert.match(registration.setCookie, /HttpOnly/i);
  assert.match(registration.setCookie, /SameSite=/i);
  assert.ok((await first('profile', 'PUT', { profile })).status >= 400);
  assert.ok((await first('profile', 'PUT', { profile: { ...profile, age: -10 }, consent: true })).status >= 400);
  for (const [route, body] of Object.entries({ profile, progress, conversations })) {
    const initialVersion = registration.data.versions[route];
    assert.match(initialVersion, /^"[a-f0-9]{64}"$/u);
    const result = await first(route, 'PUT', { [route]: body, consent: true }, initialVersion);
    assert.ok(result.status < 300, JSON.stringify(result.data));
    assert.notEqual(result.version, initialVersion);
    const stale = await first(route, 'PUT', { [route]: registration.data[route], consent: true }, initialVersion);
    assert.equal(stale.status, 412);
    const latest = (await first('account')).data;
    assert.equal(latest.versions[route], result.version);
    assert.deepEqual(latest[route], body);
  }

  const registerSecond = await second('register', 'POST', { ...secondCredentials, accountConsent: true });
  assert.ok(registerSecond.status < 300);
  const secondAccount = (await second('account')).data;
  assert.equal(secondAccount.profile, null);
  assert.deepEqual(secondAccount.progress, []);
  assert.deepEqual(secondAccount.conversations, []);

  const noKey = await first('chat', 'POST', { message: 'How much protein?', history: [], includeProfile: false });
  assert.equal(noKey.status, 503);
  assert.equal(typeof noKey.data.error, 'string');
  assert.ok((await first('logout', 'POST')).status < 300);
  assert.equal((await first('account')).data.user, null);
  assert.ok((await first('login', 'POST', { ...firstCredentials, password: 'Different password' })).status >= 400);

  await stop(server);
  await startServer();
  const loggedIn = await first('login', 'POST', firstCredentials);
  assert.ok(loggedIn.status < 300, JSON.stringify(loggedIn.data));
  assert.deepEqual(loggedIn.data.profile, profile);
  assert.deepEqual(loggedIn.data.progress, progress);
  assert.deepEqual(loggedIn.data.conversations, conversations);

  assert.ok((await first('account', 'DELETE', { password: 'Different password' })).status >= 400);
  assert.ok((await first('account', 'DELETE', { password: firstCredentials.password })).status < 300);
  assert.equal((await first('account')).data.user, null);
  assert.ok((await first('login', 'POST', firstCredentials)).status >= 400);
  console.log('API checks passed for account access, consent, stale-write rejection, database restart, account isolation, deletion and missing AI configuration.');
}

function verifyFitness() {
  const inputs = { age: 30, sex: 'male', height: 180, weight: 80, activity: 1.375, goal: 'maintain' };
  const estimate = calculate(inputs);
  assert.equal(estimate.bmr, 1780);
  assert.equal(estimate.maintenance, 2448);
  assert.equal(estimate.protein, 144);
  assert.ok(Math.abs(estimate.fat - 68) < 0.01);
  assert.equal(estimate.carbs, 315);
  assert.ok(Math.abs(estimate.fiber - 34.272) < 0.01);
  assert.equal(calculate({ ...inputs, sex: 'female' }).bmr, 1614);
  assert.equal(calculate({ ...inputs, goal: 'lose' }).target, 2204);
  assert.equal(calculate({ ...inputs, goal: 'gain' }).target, 2644);
  assert.equal(calculate({ ...inputs, weight: 55, goal: 'lose' }).target, null);
  assert.throws(() => calculate({ ...inputs, age: 16 }));
  const beginner = workout('strength', 'beginner', 'gym', 2);
  const advanced = workout('strength', 'advanced', 'gym', 2);
  assert.equal(beginner.sessions[0][1][0].sets, 2);
  assert.equal(advanced.sessions[0][1][0].sets, 4);
  assert.equal(beginner.sessions[0][1][0].reps, '8–10');
  assert.equal(advanced.sessions[0][1][0].reps, '3–6');
  assert.equal(workout('full', 'intermediate', 'body', 3).sessions[0][1][0].name, 'Chair squat');
  assert.equal(workout('full', 'intermediate', 'dumbbell', 3).sessions[0][1][0].name, 'Goblet squat');
  console.log('Fitness calculations and experience and equipment variations passed known-value checks.');
}

async function verifyCoachTransport() {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'transport-test-key';
  try {
    const { askCoach } = await import('../coach.mjs');
    const requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url, authorization: options.headers.Authorization, payload: JSON.parse(options.body) });
      return Response.json({
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Contract test response.' }] }],
      });
    };
    const body = { message: 'How can I build a consistent habit?', history: [], includeProfile: false };
    const profile = { diet: 'private fixture data' };
    assert.deepEqual(await askCoach(body, profile), { reply: 'Contract test response.' });
    assert.equal(requests[0].url, 'https://api.openai.com/v1/responses');
    assert.equal(requests[0].authorization, 'Bearer transport-test-key');
    assert.equal(requests[0].payload.store, false);
    assert.equal(JSON.stringify(requests[0].payload).includes(profile.diet), false);
    await askCoach({ ...body, includeProfile: true }, profile);
    assert.equal(requests[1].payload.instructions.includes(profile.diet), false);
    assert.equal(requests[1].payload.input[0].role, 'user');
    assert.match(requests[1].payload.input[0].content, /private fixture data/);
    globalThis.fetch = async () => { throw new Error('Simulated transport failure'); };
    await assert.rejects(askCoach(body, profile), { status: 502 });
    console.log('OpenAI transport contract checks passed for opt-in profile sharing, credentials, response parsing and network failure.');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  }
}

async function findBrowser() {
  const candidates = [
    process.env.FITNESS_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ];
  for (const candidate of candidates.filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error('Set FITNESS_BROWSER to a Chromium-based browser executable.');
}

async function verifyBrowser() {
  const debugPort = await availablePort();
  browser = spawn(await findBrowser(), [
    '--headless', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=' + debugPort, '--user-data-dir=' + join(directory, 'browser'), 'about:blank',
  ], { stdio: ['ignore', 'ignore', process.env.FITNESS_BROWSER_DEBUG ? 'inherit' : 'ignore'] });
  const tab = await waitFor(async () => {
    const response = await fetch('http://' + host + ':' + debugPort + '/json/list');
    return (await response.json()).find(target => target.type === 'page');
  }, 'Chromium debugging connection');
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await once(socket, 'open');
  const pending = new Map();
  let commandId = 0;
  const errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++commandId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(response.exceptionDetails, undefined, JSON.stringify(response.exceptionDetails));
    return response.result.value;
  };
  await send('Runtime.enable');
  await send('Page.navigate', { url: base });
  await waitFor(() => evaluate('document.readyState === "complete"'), 'home page');
  const routes = ['home', 'coach', 'calculator', 'workouts', 'nutrition', 'dashboard', 'profile', 'about'];
  const headings = [
    'Your body.', 'AI Coach', 'Fitness Calculator', 'Workout Planner',
    'Nutrition Center', 'Progress Dashboard', 'Sign in', 'Your Fitness Buddy',
  ];
  const open = async (route, heading = headings[routes.indexOf(route)]) => {
    await evaluate('location.hash = ' + JSON.stringify('#' + route));
    await waitFor(() => evaluate(`[...document.querySelectorAll('main h1, main h2')].some(node =>
      node.getClientRects().length && node.textContent.includes(${JSON.stringify(heading)}))`), route + ' heading');
  };
  for (const width of [1280, 768, 390, 320]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
    for (const route of routes) {
      await open(route);
      const page = await evaluate(`({
        heading: [...document.querySelectorAll('main h1, main h2')].find(node => node.getClientRects().length)?.textContent,
        scrollWidth: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth
      })`);
      assert.ok(page.heading?.trim(), route + ' should have a visible heading');
      assert.ok(page.scrollWidth <= page.viewport + 2, route + ' overflows at width ' + width + ': ' + JSON.stringify(page));
    }
  }
  await open('home');
  await evaluate('document.querySelector(".hero-actions [href=\\\"#coach\\\"]").click()');
  await waitFor(() => evaluate('location.hash === "#coach" && document.querySelector("main h1").textContent.includes("AI Coach")'), 'hero coach action');
  await evaluate('document.querySelector(".main-nav [href=\\\"#home\\\"]").click()');
  await waitFor(() => evaluate('location.hash === "#home" && document.querySelector(".hero-actions")'), 'main navigation home');
  await evaluate('document.querySelector(".hero-actions .btn-primary").click()');
  await waitFor(() => evaluate('location.hash === "#calculator" && document.querySelector("#calculate")'), 'hero calculator action');
  await open('calculator');
  await evaluate(`(() => {
    const form = document.querySelector('#calculate');
    const values = {age:30, sex:'male', height:180, weight:80, activity:1.375, goal:'maintain'};
    for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
    form.requestSubmit();
  })()`);
  const targets = await waitFor(() => evaluate(`document.querySelector('#calculator-result').textContent.includes('2,448') &&
    document.querySelector('#calculator-result').textContent.includes('1,780')`), 'known browser calculator result');
  assert.equal(targets, true);
  await evaluate('document.querySelector(".skip-link").click()');
  assert.equal(await evaluate('document.activeElement.id'), 'app');
  assert.equal(await evaluate('location.hash'), '#calculator');

  await open('workouts');
  await evaluate(`(() => {
    const form = document.querySelector('#workout');
    form.elements.namedItem('program').value = 'strength';
    form.elements.namedItem('level').value = 'advanced';
    form.elements.namedItem('gear').value = 'gym';
    form.requestSubmit();
  })()`);
  await waitFor(() => evaluate(`document.querySelector('main table').textContent.includes('4 × 3–6') &&
    document.querySelector('main table').textContent.includes('Barbell squat')`), 'advanced workout update');

  await open('nutrition');
  await evaluate(`(() => {
    const selector = document.querySelector('#food-filter select');
    selector.value = 'vegan';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(() => evaluate(`document.querySelector('#food-results').textContent.includes('Lentils') &&
    !document.querySelector('#food-results').textContent.includes('Chicken breast')`), 'plant-based food filter');

  const submit = (selector, values) => evaluate(`(() => {
    const form = document.querySelector(${JSON.stringify(selector)});
    for (const [name, value] of Object.entries(${JSON.stringify(values)})) {
      const input = form.elements.namedItem(name);
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
    }
    form.requestSubmit();
  })()`);
  const hasText = (selector, text) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`);
  const credentials = { email: 'qa-ui@example.com', password: 'Passphrase for UI verification 321' };
  await open('profile');
  await evaluate('document.querySelector("[data-action=toggle-auth]").click()');
  await submit('#auth', { ...credentials, accountConsent: true });
  await waitFor(() => hasText('#page-status', 'Account created'), 'browser registration');
  await submit('#profile', {
    age: 30, sex: 'male', height: 180, weight: 80, activity: 1.375,
    goal: 'lose', goalWeight: 76, diet: 'Vegetarian', consent: true,
  });
  await waitFor(() => hasText('#page-status', 'Profile saved'), 'profile submission');

  await open('dashboard');
  assert.ok(await hasText('.stats', '76'));
  await submit('#progress', { weight: 79, calories: 2150, protein: 140, workouts: 1, consent: true });
  await waitFor(() => hasText('#page-status', 'Daily entry saved'), 'daily entry submission');
  assert.ok(await hasText('main tbody', '2150'));
  await send('Page.reload');
  await waitFor(() => hasText('main tbody', '2150'), 'progress persistence after browser reload');
  await open('nutrition');
  assert.ok(await hasText('main', '2,150'));

  await open('coach');
  assert.equal(await evaluate('document.querySelector("#chat button").disabled'), true);
  assert.ok(await hasText('main', 'OpenAI API key'));
  await evaluate('document.querySelector("[data-action=prompt-0]").click()');
  assert.equal(await evaluate('document.querySelector("#chat textarea").value'), 'How much protein do I need daily?');

  await open('profile', 'Fitness Profile');
  await evaluate('document.querySelector("[data-action=logout]").click()');
  await waitFor(() => hasText('main h1', 'Sign in'), 'logout');
  await submit('#auth', credentials);
  await waitFor(() => hasText('#page-status', 'Signed in'), 'browser login');
  assert.equal(await evaluate('document.querySelector("#profile [name=diet]").value'), 'Vegetarian');
  await evaluate('window.confirm = () => true');
  await submit('#delete-account', { password: credentials.password });
  await waitFor(() => hasText('main h1', 'Sign in'), 'account deletion');
  await submit('#auth', credentials);
  await waitFor(() => hasText('.form-status', 'Email or password is incorrect'), 'deleted account login rejection');
  assert.deepEqual(errors.map(error => error.exception?.description || error.text), []);
  console.log('Browser checks passed for desktop, tablet and mobile routes, the calculator, workout planner, food filtering, account registration, profile, progress reload, coach configuration, logout, login and deletion.');
}

try {
  verifyFitness();
  await verifyCoachTransport();
  await startServer();
  await verifyApi();
  if (!process.argv.includes('--api-only')) await verifyBrowser();
} finally {
  socket?.close();
  await stop(browser);
  await stop(server);
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
