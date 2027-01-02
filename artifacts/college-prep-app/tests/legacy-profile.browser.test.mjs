import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { after, before, test } from 'node:test';

const appUrl = 'http://127.0.0.1';
const storageKey = 'college-prep-local-v1';
const legacyProfile = {
  id: 'legacy-student',
  name: 'Legacy Student',
  grade: 'High school senior',
  gpa: '3.8',
  state: 'Pennsylvania',
  major: 'Biology',
  activities: 'Debate team',
  traits: 'Leadership',
};
const otherProfile = {
  id: 'other-student',
  name: 'Other Student',
  grade: 'High school junior',
  gpa: '3.2',
  state: 'Ohio',
  major: 'Engineering',
  activities: 'Robotics club',
  traits: 'Community service',
};
const incompleteProfile = { id: 'incomplete-student' };

let viteProcess;
let browserProcess;
let browserProfileDir;
let browserPort;
let appPort;
let page;

class DevToolsPage {
  constructor(webSocket) {
    this.webSocket = webSocket;
    this.nextId = 0;
    this.pending = new Map();
    webSocket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
  }

  async send(method, params = {}) {
    const id = ++this.nextId;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.webSocket.send(JSON.stringify({ id, method, params }));
    return result;
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description
          || result.exceptionDetails.text
          || 'Browser evaluation failed',
      );
    }
    return result.result.value;
  }

  close() {
    this.webSocket.close();
  }
}

async function findOpenPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitUntil(description, check, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`);
}

async function renderedText() {
  return page.evaluate('document.body.innerText');
}

async function waitForText(text) {
  try {
    await waitUntil(`the page to show "${text}"`, async () => (await renderedText()).includes(text));
  } catch (error) {
    const actual = (await renderedText()).slice(0, 1_500);
    throw new Error(`${error.message}\nVisible page text:\n${actual}`, { cause: error });
  }
}

async function stopProcessTree(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  await Promise.race([exited, delay(1_500)]);
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

async function navigateWithApp(linkTestId, expectedText) {
  await waitUntil(`the ${linkTestId} navigation link to be available`, async () => (
    await page.evaluate(`Boolean(document.querySelector('[data-testid="${linkTestId}"]'))`)
  ));
  await page.evaluate(`document.querySelector('[data-testid="${linkTestId}"]').click()`);
  await waitForText(expectedText);
}

async function clickButton(text) {
  await page.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')]
      .find(item => item.innerText.trim() === ${JSON.stringify(text)});
    if (!button) throw new Error('Could not find button: ' + ${JSON.stringify(text)});
    button.click();
  })()`);
}

async function setLabeledField(labelText, value, selector = 'input, textarea') {
  await page.evaluate(`(() => {
    const label = [...document.querySelectorAll('label')]
      .find(item => item.textContent.trim().startsWith(${JSON.stringify(labelText)}));
    const field = label?.querySelector(${JSON.stringify(selector)});
    if (!field) throw new Error('Could not find field: ' + ${JSON.stringify(labelText)});
    const prototype = field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : field instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
    setter.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function chooseLegacyStudent() {
  await page.evaluate(`(() => {
    const select = document.querySelector('[aria-label="Choose a student for regional foundation matching"]');
    select.value = "${legacyProfile.id}";
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function assertScholarshipLocationPrompt() {
  await chooseLegacyStudent();
  await waitForText('Add a county or school district to a student profile');
  const noLocationStatus = await page.evaluate(
    'document.querySelectorAll(".directory-area-status.no-location").length',
  );
  assert.ok(noLocationStatus > 0, 'regional directories should request a location for the legacy profile');
}

before(async () => {
  appPort = await findOpenPort();
  viteProcess = spawn(process.execPath, [
    join(process.cwd(), 'node_modules/vite/bin/vite.js'),
    '--config',
    'vite.config.ts',
    '--host',
    '0.0.0.0',
  ], {
    env: { ...process.env, PORT: String(appPort), BASE_PATH: '/' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });

  let viteOutput = '';
  viteProcess.stdout.on('data', chunk => { viteOutput += chunk.toString(); });
  viteProcess.stderr.on('data', chunk => { viteOutput += chunk.toString(); });
  try {
    await waitUntil('the Vite server to start', async () => {
      if (viteProcess.exitCode !== null) throw new Error(`Vite exited early:\n${viteOutput}`);
      return (await fetch(`${appUrl}:${appPort}/`).catch(() => null))?.ok;
    });

    browserProfileDir = await mkdtemp(join(tmpdir(), 'college-prep-legacy-profile-'));
    browserProcess = spawn(process.env.CHROME_BIN || 'chromium', [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${browserProfileDir}`,
      'about:blank',
    ], { stdio: 'ignore', detached: true });

    const activePortFile = join(browserProfileDir, 'DevToolsActivePort');
    const activePort = await waitUntil('Chromium remote debugging to start', async () => {
      if (browserProcess.exitCode !== null) throw new Error('Chromium exited before opening DevTools');
      const contents = await readFile(activePortFile, 'utf8').catch(() => '');
      return contents ? Number(contents.split('\n')[0]) : undefined;
    });
    const targets = await waitUntil('Chromium to expose a page target', async () => {
      const response = await fetch(`http://127.0.0.1:${activePort}/json/list`).catch(() => null);
      return response?.ok ? response.json() : undefined;
    });
    const target = targets.find(item => item.type === 'page');
    assert.ok(target, 'Chromium should expose a page target');
    const webSocket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      webSocket.addEventListener('open', resolve, { once: true });
      webSocket.addEventListener('error', reject, { once: true });
    });
    page = new DevToolsPage(webSocket);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    const seedScript = `localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify({
      children: [incompleteProfile, legacyProfile, otherProfile],
      awards: [],
      tasks: [],
      materials: [],
    }))});`;
    const { identifier: seedScriptId } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: seedScript,
    });
    await page.send('Page.navigate', { url: `${appUrl}:${appPort}/` });
    await waitUntil('the app shell to render', async () => (
      await page.evaluate('Boolean(document.querySelector(".app-shell"))')
    ));

    await navigateWithApp('link-nav-children', 'Legacy Student');
    await waitForText('SCHOOL DISTRICT');
    const savedLegacyShapeNormalized = await waitUntil('the profile to be saved with empty location fields', async () => {
      const stored = await page.evaluate(
        `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children[0]`,
      );
      return stored.county === '' && stored.schoolDistrict === '' ? stored : undefined;
    });
    assert.equal(savedLegacyShapeNormalized.county, '');
    assert.equal(savedLegacyShapeNormalized.schoolDistrict, '');
    await navigateWithApp('link-nav-scholarships', 'Scholarships');
    await assertScholarshipLocationPrompt();
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedScriptId });
  } catch (error) {
    page?.close();
    await stopProcessTree(browserProcess);
    await stopProcessTree(viteProcess);
    throw new Error(`Browser test setup failed${viteOutput ? `\nVite output:\n${viteOutput}` : ''}`, { cause: error });
  }
});

after(async () => {
  page?.close();
  await stopProcessTree(browserProcess);
  await stopProcessTree(viteProcess);
  if (browserProfileDir) {
    await rm(browserProfileDir, { recursive: true, force: true }).catch(async () => {
      await delay(250);
      await rm(browserProfileDir, { recursive: true, force: true });
    });
  }
});

test('a saved profile without location fields works in student and scholarship views after reload', async () => {
  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the reloaded app shell to render', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));

  await navigateWithApp('link-nav-children', 'Legacy Student');
  await waitForText('SCHOOL DISTRICT');

  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await assertScholarshipLocationPrompt();
});

test('an incomplete saved profile does not hide a valid student and stays safe after reload', async () => {
  await navigateWithApp('link-nav-children', legacyProfile.name);
  const cards = await page.evaluate(
    ' [...document.querySelectorAll(".children-grid .child-card")].map(card => card.innerText)',
  );
  assert.equal(cards.length, 3, 'all saved profile records should be handled');
  assert.ok(cards.some(text => text.includes('Unnamed student')), 'the incomplete record should display a safe fallback name');
  assert.ok(cards.some(text => text.includes(legacyProfile.name)), 'the valid profile should remain visible');
  assert.ok(cards.some(text => text.includes(otherProfile.name)), 'the other valid profile should remain visible');

  const normalizedIncompleteProfile = await waitUntil('the incomplete profile to be normalized in storage', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(incompleteProfile.id)})`,
    );
    return stored?.name === 'Unnamed student' ? stored : undefined;
  });
  assert.equal(normalizedIncompleteProfile.grade, '');
  assert.equal(normalizedIncompleteProfile.county, '');
  assert.equal(normalizedIncompleteProfile.schoolDistrict, '');

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app shell to render after reloading incomplete profile data', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-children', 'Unnamed student');
  await waitForText(legacyProfile.name);

  const reloadedCards = await page.evaluate(
    ' [...document.querySelectorAll(".children-grid .child-card")].map(card => card.innerText)',
  );
  assert.equal(reloadedCards.length, 3, 'all profiles should still render after reload');
  assert.ok(reloadedCards.some(text => text.includes('Unnamed student')));
  assert.ok(reloadedCards.some(text => text.includes(legacyProfile.name)));
  assert.ok(reloadedCards.some(text => text.includes(otherProfile.name)));
});

test('editing one student leaves the other profile unchanged before and after reload', async () => {
  await navigateWithApp('link-nav-children', legacyProfile.name);
  await page.evaluate(`document.querySelector('[aria-label="Edit ${legacyProfile.name}"]').click()`);
  await waitForText('Edit student profile');

  const initialFormValues = await page.evaluate(`(() => {
    const fields = [...document.querySelectorAll('.student-editor label')];
    const findValue = (labelText) => fields
      .find(label => label.textContent.trim().startsWith(labelText))
      ?.querySelector('input, textarea')?.value;
    return {
      name: findValue('Name or nickname'),
      grade: findValue('Current grade'),
      gpa: findValue('GPA'),
      state: findValue('State'),
      major: findValue('Intended major'),
      activities: findValue('Activities'),
      traits: findValue('Eligibility traits'),
      county: findValue('County (optional)'),
      schoolDistrict: findValue('School district (optional)'),
    };
  })()`);
  assert.equal(initialFormValues.name, legacyProfile.name);
  assert.equal(initialFormValues.grade, legacyProfile.grade);
  assert.equal(initialFormValues.gpa, legacyProfile.gpa);
  assert.equal(initialFormValues.state, legacyProfile.state);
  assert.equal(initialFormValues.major, legacyProfile.major);
  assert.equal(initialFormValues.activities, legacyProfile.activities);
  assert.equal(initialFormValues.traits, legacyProfile.traits);
  assert.equal(initialFormValues.county, '');
  assert.equal(initialFormValues.schoolDistrict, '');

  await page.evaluate(`(() => {
    const input = [...document.querySelectorAll('.student-editor label')]
      .find(label => label.textContent.trim().startsWith('GPA'))
      .querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '4.0');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.evaluate(`document.querySelector('.student-editor button[type="submit"]').click()`);

  const savedProfile = await waitUntil('the edited profile to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(legacyProfile.id)})`,
    );
    return stored?.gpa === '4.0' ? stored : undefined;
  });
  assert.deepEqual(
    Object.fromEntries(Object.keys(legacyProfile).map(key => [key, savedProfile[key]])),
    { ...legacyProfile, gpa: '4.0' },
  );
  assert.equal(savedProfile.county, '');
  assert.equal(savedProfile.schoolDistrict, '');

  const otherProfileBeforeReload = await page.evaluate(
    `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(otherProfile.id)})`,
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(otherProfile).map(key => [key, otherProfileBeforeReload[key]])),
    otherProfile,
    'saving the edited student should not change the other student',
  );

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the edited profile to load after reload', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await waitForText(legacyProfile.name);
  const profileCardText = await page.evaluate('document.querySelector(".children-grid")?.innerText || ""');
  assert.match(profileCardText, /4\.0/);
  assert.ok(profileCardText.includes(legacyProfile.grade));
  assert.ok(profileCardText.includes(legacyProfile.state));
  assert.ok(profileCardText.includes(legacyProfile.major));
  assert.ok(profileCardText.includes(legacyProfile.activities));
  assert.ok(profileCardText.includes(legacyProfile.traits));
  const reloadedProfile = await page.evaluate(
    `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(legacyProfile.id)})`,
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(legacyProfile).map(key => [key, reloadedProfile[key]])),
    { ...legacyProfile, gpa: '4.0' },
  );
  assert.equal(reloadedProfile.county, '');
  assert.equal(reloadedProfile.schoolDistrict, '');

  const otherProfileAfterReload = await page.evaluate(
    `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(otherProfile.id)})`,
  );
  assert.deepEqual(
    Object.fromEntries(Object.keys(otherProfile).map(key => [key, otherProfileAfterReload[key]])),
    otherProfile,
    'the other student should remain unchanged after reload',
  );
  const reloadedCards = await page.evaluate('document.querySelector(".children-grid")?.innerText || ""');
  assert.ok(reloadedCards.includes(otherProfile.name));
  assert.ok(reloadedCards.includes(otherProfile.grade));
  assert.match(reloadedCards, /3\.2/);
});

test('editing a student keeps their checklist and saved material attached after reload', async () => {
  const studentName = 'Checklist Test Student';
  const awardName = 'Checklist Preservation Test Award';
  const checklistText = 'Prepare a portfolio';
  const materialTitle = 'Portfolio reference notes';

  await navigateWithApp('link-nav-children', 'Children');
  await clickButton('Add child');
  await waitForText('Add a student');
  await setLabeledField('Name or nickname', studentName);
  await setLabeledField('Current grade', 'High school senior');
  await page.evaluate(`document.querySelector('.student-editor button[type="submit"]').click()`);

  const student = await waitUntil('the new student profile to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.name === ${JSON.stringify(studentName)})`,
    );
    return stored?.id ? stored : undefined;
  });

  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await clickButton('Add award');
  await waitForText('Add an award');
  await setLabeledField('Award name', awardName);
  await setLabeledField('Application checklist template', checklistText);
  await page.evaluate(`document.querySelector('form:not(.student-editor) button[type="submit"]').click()`);

  const award = await waitUntil('the award and its generated checklist to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}))`,
    );
    const savedAward = stored.awards.find(item => item.name === awardName);
    const task = stored.tasks.find(item => item.awardId === savedAward?.id && item.childId === student.id);
    return savedAward && task?.text === checklistText ? { award: savedAward, task } : undefined;
  });

  await navigateWithApp('link-nav-materials', 'Materials');
  await clickButton('Save material');
  await waitForText('Save a material');
  await setLabeledField('Student', student.id, 'select');
  await setLabeledField('Title', materialTitle);
  await setLabeledField('Text', "Notes kept for the student's portfolio.");
  await page.evaluate(`document.querySelector('form:not(.student-editor) button[type="submit"]').click()`);

  const material = await waitUntil('the saved material to be attached to the student', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).materials.find(item => item.title === ${JSON.stringify(materialTitle)})`,
    );
    return stored?.childId === student.id ? stored : undefined;
  });

  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`document.querySelector('[data-testid="card-award-${award.award.id}"] .award-main').click()`);
  await waitForText(checklistText);
  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('.task-row')]
      .find(item => [...item.querySelectorAll('select option')].some(option => option.value === ${JSON.stringify(material.id)}));
    const select = row?.querySelector('select');
    if (!select) throw new Error('Could not find the checklist item for the new student');
    select.value = ${JSON.stringify(material.id)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitUntil('the material to be linked to the checklist item', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks.find(item => item.id === ${JSON.stringify(award.task.id)})`,
    );
    return stored?.materialId === material.id ? stored : undefined;
  });

  await navigateWithApp('link-nav-children', 'Children');
  await page.evaluate(`document.querySelector('[aria-label="Edit ${studentName}"]').click()`);
  await waitForText('Edit student profile');
  await setLabeledField('GPA', '4.0');
  await page.evaluate(`document.querySelector('.student-editor button[type="submit"]').click()`);

  const editedProfile = await waitUntil('the edited student profile to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).children.find(child => child.id === ${JSON.stringify(student.id)})`,
    );
    return stored?.gpa === '4.0' ? stored : undefined;
  });
  assert.equal(editedProfile.id, student.id);

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app to reload after the profile edit', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`document.querySelector('[data-testid="card-award-${award.award.id}"] .award-main').click()`);
  await waitForText(checklistText);

  const reloadedChecklistAndMaterial = await page.evaluate(`(() => {
    const stored = JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}));
    const task = stored.tasks.find(item => item.id === ${JSON.stringify(award.task.id)});
    const row = [...document.querySelectorAll('.task-row')]
      .find(item => [...item.querySelectorAll('select option')].some(option => option.value === ${JSON.stringify(material.id)}));
    return {
      task,
      attachedMaterialVisible: row?.innerText.includes(${JSON.stringify(materialTitle)}) || false,
      materialOptionAvailable: [...(row?.querySelectorAll('select option') || [])]
        .some(option => option.value === ${JSON.stringify(material.id)} && option.textContent === ${JSON.stringify(materialTitle)}),
    };
  })()`);
  assert.equal(reloadedChecklistAndMaterial.task.childId, student.id);
  assert.equal(reloadedChecklistAndMaterial.task.materialId, material.id);
  assert.equal(reloadedChecklistAndMaterial.attachedMaterialVisible, true);
  assert.equal(reloadedChecklistAndMaterial.materialOptionAvailable, true);

  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('.task-row')]
      .find(item => [...item.querySelectorAll('select option')].some(option => option.value === ${JSON.stringify(material.id)}));
    row.querySelector('button.checkbox').click();
  })()`);
  await waitUntil('the checklist item to remain interactive after reload', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks.find(item => item.id === ${JSON.stringify(award.task.id)})`,
    );
    return stored?.done === true ? stored : undefined;
  });

  await navigateWithApp('link-nav-materials', 'Materials');
  await waitForText(materialTitle);
  const reloadedMaterial = await page.evaluate(
    `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).materials.find(item => item.id === ${JSON.stringify(material.id)})`,
  );
  assert.equal(reloadedMaterial.childId, student.id);
  assert.equal(reloadedMaterial.text, "Notes kept for the student's portfolio.");
});

test('an incomplete saved award does not hide a valid award and stays safe after reload', async () => {
  const validAward = {
    id: 'valid-award-after-damaged-entry',
    name: 'Valid Award After Damaged Entry',
    sponsor: 'Reliable Sponsor',
    amount: '2500',
    verification: 'unverified',
    scamFlags: [],
  };
  const incompleteAward = {
    id: 'incomplete-award-record',
    name: 'Incomplete Award Record',
    amount: { value: 500 },
    states: 42,
    deadline: ['not', 'a', 'date'],
    scamFlags: ['A valid flag', null],
  };
  await page.evaluate(`(() => {
    const stored = JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}));
    stored.awards = ${JSON.stringify([incompleteAward, validAward])};
    localStorage.setItem(${JSON.stringify(storageKey)}, JSON.stringify(stored));
  })()`);
  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app shell to render with a damaged award record', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');

  const normalizedAward = await waitUntil('the incomplete award to be safely normalized', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).awards.find(award => award.id === 'incomplete-award-record')`,
    );
    return stored?.amount === '' && stored?.states === '' ? stored : undefined;
  });
  assert.equal(normalizedAward.scamFlags.length, 1);
  assert.equal(normalizedAward.scamFlags[0], 'A valid flag');

  const visibleAwards = await page.evaluate(`(() => ({
    valid: document.querySelector('[data-testid="card-award-valid-award-after-damaged-entry"]')?.innerText || '',
    incomplete: document.querySelector('[data-testid="card-award-incomplete-award-record"]')?.innerText || '',
  }))()`);
  assert.ok(visibleAwards.valid.includes(validAward.name), 'the intact award should remain visible');
  assert.ok(visibleAwards.valid.includes('$2,500'));
  assert.ok(visibleAwards.incomplete.includes(incompleteAward.name), 'the incomplete award should render safely');

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app shell to render after reloading damaged award data', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  const reloadedAwards = await page.evaluate(`(() => ({
    valid: document.querySelector('[data-testid="card-award-valid-award-after-damaged-entry"]')?.innerText || '',
    incomplete: document.querySelector('[data-testid="card-award-incomplete-award-record"]')?.innerText || '',
    normalized: JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}))
      .awards.find(award => award.id === 'incomplete-award-record'),
  }))()`);
  assert.ok(reloadedAwards.valid.includes(validAward.name), 'the intact award should remain visible after reload');
  assert.ok(reloadedAwards.incomplete.includes(incompleteAward.name), 'the incomplete award should remain safely rendered after reload');
  assert.equal(reloadedAwards.normalized.amount, '');
  assert.equal(reloadedAwards.normalized.states, '');
  assert.deepEqual(reloadedAwards.normalized.scamFlags, ['A valid flag']);
});

test('an incomplete saved checklist item does not block a valid item or award details', async () => {
  const award = {
    id: 'award-with-incomplete-checklist',
    name: 'Award With Incomplete Checklist',
    sponsor: 'Reliable Sponsor',
    amount: '1200',
    verification: 'unverified',
    scamFlags: [],
  };
  const validTask = {
    id: 'valid-checklist-item',
    awardId: award.id,
    childId: legacyProfile.id,
    text: 'Request a transcript',
    done: false,
  };
  await page.evaluate(`(() => {
    const stored = JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}));
    stored.awards = ${JSON.stringify([award])};
    stored.tasks = ${JSON.stringify([
      {
        awardId: award.id,
        childId: legacyProfile.id,
        text: { unexpected: 'object value' },
        done: 'not a boolean',
      },
      validTask,
    ])};
    localStorage.setItem(${JSON.stringify(storageKey)}, JSON.stringify(stored));
  })()`);
  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app shell to render with an incomplete checklist item', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`document.querySelector('[data-testid="card-award-${award.id}"] .award-main').click()`);
  await waitForText(validTask.text);

  const normalizedTasks = await waitUntil('the incomplete task to be safely normalized', async () => {
    const tasks = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks`,
    );
    return tasks.length === 2 && tasks.some(task => task.text === '' && task.done === false)
      ? tasks
      : undefined;
  });
  const normalizedIncompleteTask = normalizedTasks.find(task => task.text === '');
  assert.ok(normalizedIncompleteTask.id, 'the incomplete checklist item should receive a stable ID');
  assert.ok(
    await page.evaluate(`(() => {
      const row = [...document.querySelectorAll('.task-row')]
        .find(item => item.innerText.includes(${JSON.stringify(validTask.text)}));
      return Boolean(row && row.querySelector('button.checkbox'));
    })()`),
    'the valid checklist item should remain interactive',
  );

  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('.task-row')]
      .find(item => item.innerText.includes(${JSON.stringify(validTask.text)}));
    row.querySelector('button.checkbox').click();
  })()`);
  await waitUntil('the valid checklist item to be marked complete', async () => {
    const task = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks.find(item => item.id === ${JSON.stringify(validTask.id)})`,
    );
    return task?.done === true ? task : undefined;
  });

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app shell to render after reloading checklist data', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`document.querySelector('[data-testid="card-award-${award.id}"] .award-main').click()`);
  await waitForText(validTask.text);
  const reloadedChecklist = await page.evaluate(`(() => {
    const tasks = JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks;
    const row = [...document.querySelectorAll('.task-row')]
      .find(item => item.innerText.includes(${JSON.stringify(validTask.text)}));
    return {
      task: tasks.find(item => item.id === ${JSON.stringify(validTask.id)}),
      checkboxChecked: row?.querySelector('button.checkbox')?.classList.contains('checked') || false,
      incompleteTask: tasks.find(item => item.id === ${JSON.stringify(normalizedIncompleteTask.id)}),
    };
  })()`);
  assert.equal(reloadedChecklist.task.done, true);
  assert.equal(reloadedChecklist.checkboxChecked, true);
  assert.equal(reloadedChecklist.incompleteTask.text, '');
  assert.equal(reloadedChecklist.incompleteTask.done, false);
});

test('qualified scholarships can be earmarked per student and filtered as application needed', async () => {
  const awardName = 'Application Needed Match Test';
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await clickButton('Add award');
  await waitForText('Add an award');
  await setLabeledField('Award name', awardName);
  await setLabeledField('Eligible states', 'PA');
  await setLabeledField('Eligible grades', 'High school senior');
  await setLabeledField('Minimum GPA', '3.5');
  await setLabeledField('Eligible majors', 'Biology');
  await setLabeledField('Eligibility traits', 'Leadership');
  await page.evaluate(`document.querySelector('form:not(.student-editor) button[type="submit"]').click()`);

  const award = await waitUntil('the matching test scholarship to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).awards.find(item => item.name === ${JSON.stringify(awardName)})`,
    );
    return stored?.id ? stored : undefined;
  });

  await page.evaluate(`document.querySelector('[data-testid="card-award-${award.id}"] .award-main').click()`);
  await waitForText('Add to application to-do list');
  const eligibilityActions = await page.evaluate(`({
    qualified: Boolean(document.querySelector('[data-testid="checkbox-application-list-${award.id}-${legacyProfile.id}"]')),
    mismatched: Boolean(document.querySelector('[data-testid="checkbox-application-list-${award.id}-${otherProfile.id}"]')),
  })`);
  assert.equal(eligibilityActions.qualified, true);
  assert.equal(eligibilityActions.mismatched, false, 'a non-qualifying profile must not get an application-needed action');

  await page.evaluate(`document.querySelector('[data-testid="checkbox-application-list-${award.id}-${legacyProfile.id}"]').click()`);
  const markedAward = await waitUntil('the application-needed marker to be stored for the qualified student', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).awards.find(item => item.id === ${JSON.stringify(award.id)})`,
    );
    return stored?.applicationNeededFor?.includes(legacyProfile.id) ? stored : undefined;
  });
  assert.deepEqual(markedAward.applicationNeededFor, [legacyProfile.id]);

  await page.evaluate(`(() => {
    const select = document.querySelector('[aria-label="Filter awards"]');
    select.value = 'application-needed';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitForText('Application needed · Legacy Student');
  assert.equal(await page.evaluate(`document.querySelectorAll('[data-testid^="card-award-"]').length`), 1);

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the app to reload with the application-needed marker', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`(() => {
    const select = document.querySelector('[aria-label="Filter awards"]');
    select.value = 'application-needed';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitForText('Application needed · Legacy Student');
  assert.equal(await page.evaluate(`document.querySelectorAll('[data-testid^="card-award-"]').length`), 1, 'the filter should restore the saved application-needed list after reload');

  await navigateWithApp('link-nav-apply-list', 'Application to-do list');
  await waitForText(awardName);
  const applicationTaskInput = `[data-testid="input-application-task-${award.id}-${legacyProfile.id}"]`;
  const applicationTaskButton = `[data-testid="button-add-application-task-${award.id}-${legacyProfile.id}"]`;
  await page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(applicationTaskInput)});
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Request a recommendation');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.evaluate(`document.querySelector(${JSON.stringify(applicationTaskButton)}).click()`);
  const savedApplicationTask = await waitUntil('the application checklist step to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks.find(task => task.awardId === ${JSON.stringify(award.id)} && task.childId === ${JSON.stringify(legacyProfile.id)} && task.text === 'Request a recommendation')`,
    );
    return stored?.id ? stored : undefined;
  });
  await page.evaluate(`document.querySelector('[data-testid="checkbox-application-task-${savedApplicationTask.id}"]').click()`);
  await waitUntil('the application checklist completion to be saved', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).tasks.find(task => task.id === ${JSON.stringify(savedApplicationTask.id)})`,
    );
    return stored?.done === true ? stored : undefined;
  });

  await page.send('Page.reload', { ignoreCache: true });
  await waitUntil('the application list to reload from saved workspace data', async () => (
    await page.evaluate('Boolean(document.querySelector(".app-shell"))')
  ));
  await navigateWithApp('link-nav-apply-list', 'Application to-do list');
  await waitForText('Request a recommendation');
  assert.equal(await page.evaluate(`document.querySelector('[data-testid="checkbox-application-task-${savedApplicationTask.id}"]').checked`), true);
  await page.evaluate(`document.querySelector('[data-testid="checkbox-remove-application-${award.id}-${legacyProfile.id}"]').click()`);
  await waitUntil('the scholarship to be removed from the application list', async () => {
    const stored = await page.evaluate(
      `JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})).awards.find(item => item.id === ${JSON.stringify(award.id)})`,
    );
    return !stored?.applicationNeededFor?.includes(legacyProfile.id) ? stored : undefined;
  });

  await navigateWithApp('link-nav-scholarships', 'Scholarships');
  await page.evaluate(`(() => {
    const child = document.querySelector('[aria-label="Filter by child"]');
    child.value = ${JSON.stringify(otherProfile.id)};
    child.dispatchEvent(new Event('change', { bubbles: true }));
    const status = document.querySelector('[aria-label="Filter awards"]');
    status.value = 'all';
    status.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-testid="card-award-${award.id}"]'))`), false, 'a selected profile that does not qualify should not see the scholarship');
});
