'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app');
const { preopRisk, triage, buildChecklist } = require('../risk');

let server; let base;
test.before(async () => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('health exposes version', async () => {
  const body = await (await fetch(`${base}/health`)).json();
  assert.strictEqual(body.status, 'ok');
  assert.match(body.version, /App Version: v/);
});

test('metrics are Prometheus formatted', async () => {
  await fetch(`${base}/health`);
  const text = await (await fetch(`${base}/metrics`)).text();
  assert.match(text, /http_requests_total/);
  assert.match(text, /http_request_duration_seconds_bucket/);
});

test('create patient gets 10-step checklist', async () => {
  const r = await fetch(`${base}/api/patients`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Test', age: 50 }),
  });
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await r.json()).tasks.length, 10);
});

test('validation rejects bad patient', async () => {
  const r = await fetch(`${base}/api/patients`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.strictEqual(r.status, 400);
});

test('risk and triage logic', () => {
  const p = { age: 70, comorbidities: 3, tasks: buildChecklist('general') };
  assert.strictEqual(preopRisk(p), 100);
  p.tasks.forEach((t) => { t.done = true; });
  assert.strictEqual(preopRisk(p), 40);
  assert.strictEqual(triage({ painLevel: 9, temperature: 37 }), 'RECALL_SURGEON');
  assert.strictEqual(triage({ painLevel: 2, temperature: 36.8 }), 'OK');
});
