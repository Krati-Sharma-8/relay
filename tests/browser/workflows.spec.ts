import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { fixture, newStep, templates, type Graph, type Run } from '../../src/graph';

const clone = (index = 1): Graph => ({ ...structuredClone(templates[index].graph), id: crypto.randomUUID() });
const capture = (page: Page, name: string) => process.env.RELAY_CAPTURE ? page.screenshot({ path: `docs/screenshots/${name}.png`, animations: 'disabled', fullPage: true }) : undefined;
const selectNode = (page: Page, type: string) => page.locator('.canvas-card').filter({ has: page.getByText(type, { exact: true }) }).last().click();
const destination = (page: Page, label: string) => page.locator('.receipt').filter({ has: page.getByRole('heading', { name: label, exact: true }) });
async function enterOwner(page: Page) {
  await page.getByRole('button', { name: /Guest.*Open test workspace/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open test workspace' }).click();
  await expect(page.getByText('Owner workspace opened')).toBeVisible();
}
async function owner(request: APIRequestContext) {
  expect((await request.get('/api/session')).ok()).toBeTruthy();
  expect((await request.post('/api/session', { data: {} })).ok()).toBeTruthy();
}
async function publish(request: APIRequestContext, graph: Graph) {
  const response = await request.post(`/api/workflows/${graph.id}/publish`, { data: { graph } });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).version as number;
}
async function waitRun(request: APIRequestContext, id: string) {
  let run: Run;
  await expect.poll(async () => {
    run = await (await request.get(`/api/runs/${id}`)).json();
    return run.state;
  }).not.toBe('running');
  return run!;
}
async function execute(request: APIRequestContext, graph: Graph, mode: 'preview' | 'live', notes = fixture) {
  const response = await request.post('/api/runs', { data: { graph, mode, workflow: graph.id, input: { 'notes.notes': notes } } });
  expect(response.status(), await response.text()).toBe(202);
  return waitRun(request, (await response.json()).id);
}

test('clean-session flagship walkthrough, save, reopen, publish, run, history and notes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'My workflows' })).toBeVisible();
  await expect(page.getByText('3 fixture runs left today')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await capture(page, 'workspace');
  await page.getByRole('button', { name: 'Try meeting follow-up' }).click();
  await expect(page.locator('.canvas-card')).toHaveCount(7);
  await selectNode(page, 'AI recap');
  await expect(page.getByRole('textbox', { name: 'Instructions' })).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(6);
  await capture(page, 'builder');
  await page.getByRole('button', { name: 'Close step settings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByRole('textbox', { name: 'Meeting notes · notes' }).fill(fixture.replace('Friday', 'Monday'));
  await page.getByRole('button', { name: 'Run preview' }).click();
  for (const label of ['Team updates','Gmail · draft','Relay Notes']) await expect(destination(page, label)).toContainText('launch on Monday');
  await expect(destination(page, 'Gmail · draft')).toContainText('stakeholders@example.com');
  await capture(page, 'destination-preview');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /Meeting follow-up Draft/ }).click();
  await expect(page.locator('.canvas-card')).toHaveCount(7);
  await page.getByRole('button', { name: 'Back to workflows' }).click();
  await enterOwner(page);
  await page.getByRole('button', { name: /Meeting follow-up Draft/ }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Published version 1')).toBeVisible();
  await page.getByRole('button', { name: 'Run form' }).click();
  await page.getByRole('button', { name: 'Run published version' }).click();
  await expect(destination(page, 'Relay Notes').getByRole('button', { name: 'Open saved note' })).toBeVisible();
  await destination(page, 'Relay Notes').getByRole('button', { name: 'Open saved note' }).click();
  await expect(page.getByRole('heading', { name: 'Meeting recap', exact: true })).toBeVisible();
  await expect(page.locator('.note-detail')).toContainText('launch on Friday');
  await page.getByRole('button', { name: 'Run history', exact: true }).click();
  await expect(page.locator('.table-row')).toHaveCount(2);
  await page.locator('.table-row').filter({ hasText: 'Published v1' }).click();
  await expect(page.getByRole('dialog')).toContainText('Published v1');
});

test('builds a branch and join from blank, connects with the keyboard and persists edits', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByRole('textbox', { name: 'Workflow name' }).fill('Custom join');
  await page.getByRole('button', { name: 'Add Form input' }).click();
  await page.getByLabel('Step name').fill('Team source');
  await page.getByRole('textbox', { name: 'Starting text', exact: true }).fill('Project Atlas');
  await page.getByRole('button', { name: 'Add Format text' }).click();
  await page.getByLabel('Step name').fill('Left branch');
  const mapping = page.getByRole('combobox', { name: 'Connect to body' });
  await mapping.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(mapping).not.toHaveValue('');
  await page.getByLabel('Format string').fill('Left {{body}}');
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.getByLabel('Step name').fill('Right branch');
  await page.getByRole('combobox', { name: 'Connect to body' }).selectOption({ label: 'Team source · notes' });
  await page.getByLabel('Format string').fill('Right {{body}}');
  await page.getByRole('button', { name: 'Add Format text' }).click();
  await page.getByLabel('Step name').fill('Join both');
  await page.getByLabel('Field names').fill('left,right');
  await page.getByRole('combobox', { name: 'Connect to left' }).selectOption({ label: 'Left branch · Text' });
  await page.getByRole('combobox', { name: 'Connect to right' }).selectOption({ label: 'Right branch · Text' });
  await page.getByLabel('Format string').fill('{{left}} + {{right}}');
  await page.getByRole('button', { name: 'Add Save note' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Add Show result' }).click();
  await page.getByRole('combobox', { name: 'Connect to Body' }).selectOption({ label: 'Join both · Text' });
  await selectNode(page, 'Team source');
  await page.getByLabel('Field names').fill('project');
  await page.getByRole('button', { name: 'Close step settings' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.reload();
  await page.getByRole('button', { name: /Custom join Draft/ }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(5);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByRole('textbox', { name: 'Team source · project' }).fill('Project Willow');
  await page.getByRole('button', { name: 'Run preview' }).click();
  await expect(destination(page, 'Run form')).toContainText('Left Project Willow + Right Project Willow');
});

test('mobile step list, full-width settings and preview stay in the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('combobox', { name: 'Workspace navigation' })).toBeVisible();
  await capture(page, 'mobile-workspace');
  await page.getByRole('button', { name: 'Try meeting follow-up' }).click();
  await page.getByRole('list', { name: 'Workflow steps' }).getByRole('button', { name: /^AI recap/ }).click();
  await expect(page.getByRole('region', { name: 'Step settings' })).toBeVisible();
  await expect(page.getByLabel('Instructions')).toBeInViewport();
  await capture(page, 'mobile-settings');
  await page.getByRole('button', { name: 'Close step settings' }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByRole('button', { name: 'Run preview' }).click();
  await expect(destination(page, 'Relay Notes')).toContainText('Decisions');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('fan-out shares one AI step, preserves published versions, and previews write nothing', async ({ request }) => {
  await owner(request);
  const graph = clone();
  graph.nodes.push(newStep('append', 0, 0, 'append'));
  graph.edges.push({ id: 'to-row', source: 'recap', output: 'text', target: 'append', input: 'summary' });
  expect(await publish(request, graph)).toBe(1);
  const preview = await execute(request, graph, 'preview');
  expect(preview.steps.filter(step => step.receipt?.mode === 'Preview · zero writes')).toHaveLength(4);
  expect(await (await request.get('/api/notes')).json()).toEqual([]);
  const friday = await execute(request, graph, 'live');
  const monday = await execute(request, graph, 'live', fixture.replace('Friday','Monday'));
  expect(friday.version).toBe(1);
  expect(monday.steps.filter(step => step.receipt?.mode === 'Deterministic fixture output')).toHaveLength(1);
  for (const node of ['discord','mail','note','append']) {
    expect(friday.steps.find(s => s.node === node)?.output?.text).toContain('Friday');
    expect(monday.steps.find(s => s.node === node)?.output?.text).toContain('Monday');
  }
  graph.nodes.find(node => node.id === 'recap')!.config.preset = 'Refine';
  graph.nodes = graph.nodes.filter(node => node.id !== 'mail');
  graph.edges = graph.edges.filter(edge => edge.target !== 'mail');
  const same = await execute(request, graph, 'live');
  expect(same.steps.find(s => s.node === 'mail')?.state).toBe('completed');
  expect(same.steps.find(s => s.node === 'recap')?.output?.text).toContain('Decisions');
  expect(await publish(request, graph)).toBe(2);
  const changed = await execute(request, graph, 'live');
  expect(changed.version).toBe(2);
  expect(changed.steps.some(s => s.node === 'mail')).toBe(false);
  expect(changed.steps.find(s => s.node === 'recap')?.output?.text).toBe(fixture);
});

test('partial Gmail failure and retry preserve successful branches; uncertain write needs a destination check', async ({ page }) => {
  await page.goto('/');
  await enterOwner(page);
  const request = page.request;
  const graph = clone();
  expect(await publish(request, graph)).toBe(1);
  await request.put('/api/connections/gmail', { data: { fixture: 'reject' } });
  const failed = await execute(request, graph, 'live');
  expect(failed.state).toBe('partial');
  expect(failed.steps.find(s => s.node === 'discord')?.state).toBe('completed');
  expect(failed.steps.find(s => s.node === 'note')?.state).toBe('completed');
  const notes = await (await request.get('/api/notes')).json();
  await page.getByRole('button', { name: 'Run history', exact: true }).click();
  await page.locator('.table-row').filter({ hasText: 'Partial failure' }).click();
  await expect(page.getByRole('dialog')).toContainText('Gmail fixture rejected');
  await capture(page, 'partial-failure');
  await request.put('/api/connections/gmail', { data: { fixture: 'success' } });
  await page.getByRole('dialog').getByRole('button', { name: 'Retry step' }).click();
  await expect(page.getByRole('dialog').getByText('Partial failure')).toHaveCount(0);
  const retried = await waitRun(request, failed.id);
  expect(retried.state).toBe('completed');
  for (const id of ['recap','discord','note']) expect(retried.steps.find(s => s.node === id)).toEqual(failed.steps.find(s => s.node === id));
  expect(await (await request.get('/api/notes')).json()).toEqual(notes);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await request.put('/api/connections/gmail', { data: { fixture: 'unknown' } });
  const ambiguous = await execute(request, graph, 'live');
  expect(ambiguous.state).toBe('unknown');
  await page.getByRole('button', { name: 'Run history', exact: true }).click();
  await page.locator('.table-row').filter({ hasText: 'Delivery unknown' }).click();
  const retry = page.getByRole('dialog').getByRole('button', { name: 'Retry step' });
  await expect(retry).toBeDisabled();
  expect((await request.post(`/api/runs/${ambiguous.id}/retry/mail`, { data: { confirmed: false } })).status()).toBe(400);
  await page.getByLabel('I checked the destination and want to retry.').check();
  await expect(retry).toBeEnabled();
});

test('public restrictions, atomic visitor budget and private run/note isolation', async ({ request, playwright }) => {
  const graph = clone();
  const visitor = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:4173' });
  try {
    await visitor.get('/api/session');
    expect((await visitor.post('/api/runs', { data: { graph, mode: 'live', workflow: graph.id, input: {} } })).status()).toBe(403);
    expect((await visitor.get('/api/connections')).status()).toBe(403);
    expect((await visitor.get('/api/notes')).status()).toBe(403);
    const tooLong = await visitor.post('/api/runs', { data: { graph, mode: 'preview', input: { 'notes.notes': 'x'.repeat(12001) } } });
    expect(tooLong.status()).toBe(400);
    expect(await tooLong.text()).toContain('12,000');
    await execute(visitor, graph, 'preview'); await execute(visitor, graph, 'preview');
    const start = () => visitor.post('/api/runs', { data: { graph, mode: 'preview', input: { 'notes.notes': fixture } } });
    const responses = await Promise.all([start(), start()]);
    expect(responses.map(response => response.status()).sort()).toEqual([202, 429]);
    expect(await responses.find(response => response.status() === 429)!.text()).toContain('UTC');
    await waitRun(visitor, (await responses.find(response => response.status() === 202)!.json()).id);
    await owner(request);
    await publish(request, graph);
    const run = await execute(request, graph, 'live');
    const noteId = run.steps.find(s => s.node === 'note')?.receipt?.note;
    expect((await visitor.get(`/api/runs/${run.id}`)).status()).toBe(404);
    await owner(visitor);
    expect((await visitor.get(`/api/notes/${noteId}`)).status()).toBe(404);
    expect(await (await visitor.get('/api/notes')).json()).toEqual([]);
  } finally { await visitor.dispose(); }
});

test('server-side controlled cron dedupes ticks, keeps a published snapshot and skips empty rows', async ({ request }) => {
  await owner(request);
  const workflow = clone(2);
  const emptyWorkflow = clone(2);
  emptyWorkflow.nodes.find(node => node.type === 'rows')!.config.fixture = 'empty';
  await publish(request, workflow); await publish(request, emptyWorkflow);
  const schedule = { days: [1], time: '09:00', zone: 'Asia/Kolkata', active: true };
  const save = (graph: Graph, active: boolean) => request.put(`/api/workflows/${graph.id}/schedule`, { data: { ...schedule, active } });
  expect((await save(workflow, true)).status()).toBe(200);
  expect((await save(emptyWorkflow, true)).status()).toBe(200);
  const tick = (time: string) => request.get(`/cdn-cgi/local/scheduled?time=${new Date(time).getTime()}`);
  workflow.nodes.find(node => node.type === 'ai')!.config.preset = 'Refine';
  await tick('2026-12-07T03:29:00Z');
  expect(await (await request.get('/api/runs')).json()).toHaveLength(0);
  expect((await tick('2026-12-07T03:30:00Z')).ok()).toBeTruthy();
  expect((await tick('2026-12-07T03:30:00Z')).ok()).toBeTruthy();
  let runs = await (await request.get('/api/runs')).json();
  expect(runs).toHaveLength(2);
  const done = await waitRun(request, runs.find((r: Run) => r.workflow === workflow.id).id);
  const skipped = await waitRun(request, runs.find((r: Run) => r.workflow === emptyWorkflow.id).id);
  expect(done.version).toBe(1);
  expect(done.steps.find(s => s.node === 'digest')?.output?.text).toContain('Updates');
  expect(done.steps.find(s => s.node === 'discord')?.receipt?.reference).toBe('fixture-discord');
  expect(skipped.state).toBe('skipped');
  expect(skipped.steps.find(s => s.node === 'discord')?.state).toBe('skipped');
  await save(workflow, false);
  emptyWorkflow.nodes.find(node => node.type === 'rows')!.config.fixture = '';
  emptyWorkflow.nodes.push(newStep('gmail', 0, 0, 'mail'));
  emptyWorkflow.edges.push({ id: 'to-mail', source: 'digest', output: 'text', target: 'mail', input: 'body' });
  expect(await publish(request, emptyWorkflow)).toBe(2);
  await request.put('/api/connections/gmail', { data: { fixture: 'reject' } });
  await tick('2026-12-14T03:30:00Z');
  const afterRejection = await (await request.get('/api/runs')).json();
  const partial = await waitRun(request, afterRejection.find((r: Run) => r.workflow === emptyWorkflow.id && r.version === 2).id);
  expect(partial.steps.find(s => s.node === 'mail')?.state).toBe('failed');
  expect(partial.steps.find(s => s.node === 'discord')?.state).toBe('completed');
  await request.put('/api/connections/gmail', { data: { fixture: 'success' } });
  expect((await (await request.get('/api/runs')).json()).filter((r: Run) => r.workflow === workflow.id)).toHaveLength(1);
  await save(workflow, true);
  await tick('2026-12-21T03:30:00Z');
  runs = await (await request.get('/api/runs')).json();
  expect(runs.filter((r: Run) => r.workflow === workflow.id)).toHaveLength(2);
});

test('signed-in draft and template storage survives a new browser session and stays scoped', async ({ request, playwright }) => {
  const signIn = async (context: APIRequestContext) => {
    await context.get('/api/session');
    expect((await context.post('/api/session', { data: { token: 'relay-test-account' } })).ok()).toBeTruthy();
  };
  await signIn(request);
  const graph = clone(0);
  graph.name = 'Cross-device draft';
  expect((await request.put(`/api/workflows/${graph.id}/draft`, { data: { graph } })).ok()).toBeTruthy();
  const template = clone(0);
  template.name = 'My saved template';
  expect((await request.put(`/api/workflows/${template.id}/draft`, { data: { graph: template, template: true } })).ok()).toBeTruthy();
  const otherDevice = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:4173' });
  try {
    await otherDevice.get('/api/session');
    expect((await otherDevice.get('/api/workflows')).status()).toBe(403);
    await owner(otherDevice);
    expect(await (await otherDevice.get('/api/workflows')).json()).toEqual([]);
    await signIn(otherDevice);
    const saved = await (await otherDevice.get('/api/workflows')).json();
    expect(saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ graph, template: false }), expect.objectContaining({ graph: template, template: true }),
    ]));
  } finally { await otherDevice.dispose(); }
});
