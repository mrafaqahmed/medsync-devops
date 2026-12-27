'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app');
const { preopRisk, predictCancellationML, triage, buildChecklist } = require('../risk');

let server; let base;
test.before(async () => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('health exposes version and ML model', async () => {
  const body = await (await fetch(`${base}/health`)).json();
  assert.strictEqual(body.status, 'ok');
  assert.match(body.version, /App Version: v/);
  assert.strictEqual(body.model, 'MedSync-LogReg-v1.0');
});

test('metrics are Prometheus formatted', async () => {
  await fetch(`${base}/health`);
  const text = await (await fetch(`${base}/metrics`)).text();
  assert.match(text, /http_requests_total/);
  assert.match(text, /http_request_duration_seconds_bucket/);
});

test('create patient gets 10-step checklist and ML prediction', async () => {
  const r = await fetch(`${base}/api/patients`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Test', age: 50 }),
  });
  assert.strictEqual(r.status, 201);
  const body = await r.json();
  assert.strictEqual(body.tasks.length, 10);
  assert.strictEqual(body.mlPrediction.model, 'MedSync-LogReg-v1.0');
  assert.ok(body.mlPrediction.probabilityPct >= 0 && body.mlPrediction.probabilityPct <= 100);
});

test('validation rejects bad patient', async () => {
  const r = await fetch(`${base}/api/patients`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.strictEqual(r.status, 400);
});

test('anaesthetist assessment, coordinator OT confirm, and audit log work', async () => {
  const a = await fetch(`${base}/api/patients/1/assessment`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'CLEARED', asaClass: 'ASA II', notes: 'Cleared' }),
  });
  assert.strictEqual(a.status, 200);
  assert.strictEqual((await a.json()).assessment.status, 'CLEARED');

  const o = await fetch(`${base}/api/patients/1/ot-confirm`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmed: true }),
  });
  assert.strictEqual(o.status, 200);
  assert.strictEqual((await o.json()).otConfirmed, true);

  const logs = await (await fetch(`${base}/api/audit`)).json();
  assert.ok(logs.length >= 2);
});

test('risk, ML model, and triage logic', () => {
  const p = { age: 70, comorbidities: 3, procedure: 'cardiac', tasks: buildChecklist('cardiac') };
  assert.strictEqual(preopRisk(p), 100);
  const mlHigh = predictCancellationML(p);
  assert.strictEqual(mlHigh.tier, 'HIGH');
  p.tasks.forEach((t) => { t.done = true; });
  assert.strictEqual(preopRisk(p), 40);
  p.assessment = { status: 'CLEARED' };
  const mlLower = predictCancellationML(p);
  assert.ok(mlLower.probabilityPct < mlHigh.probabilityPct);
  assert.strictEqual(triage({ painLevel: 9, temperature: 37 }), 'RECALL_SURGEON');
  assert.strictEqual(triage({ painLevel: 2, temperature: 36.8 }), 'OK');
});
