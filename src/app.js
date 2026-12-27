'use strict';
const express = require('express');
const client = require('prom-client');
const VERSION = require('./version');
const { PROCEDURES, ML_MODEL, buildChecklist, preopRisk, predictCancellationML, triage } = require('./risk');

function createApp() {
  const app = express();
  app.use(express.json());

  const register = new client.Registry();
  client.collectDefaultMetrics({ register });
  const httpTotal = new client.Counter({
    name: 'http_requests_total', help: 'Total HTTP requests',
    labelNames: ['method', 'route', 'status'], registers: [register],
  });
  const httpLatency = new client.Histogram({
    name: 'http_request_duration_seconds', help: 'HTTP request latency',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5], registers: [register],
  });
  const triageTotal = new client.Counter({
    name: 'medsync_triage_total', help: 'Triage outcomes', labelNames: ['result'], registers: [register],
  });

  app.use((req, res, next) => {
    const end = httpLatency.startTimer();
    res.on('finish', () => {
      const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
      const labels = { method: req.method, route, status: res.statusCode };
      httpTotal.inc(labels);
      end(labels);
    });
    next();
  });

  // In-memory store (MVP). Replace with MongoDB in the next iteration.
  const patients = [];
  const auditLogs = [];
  let nextId = 1;

  const logAudit = (role, actor, action, target) => {
    auditLogs.unshift({ id: auditLogs.length + 1, at: new Date().toISOString(), role, actor, action, target });
    if (auditLogs.length > 100) auditLogs.pop();
  };

  const seed = (name, procedure, age, comorbidities, doneIds = []) => {
    const tasks = buildChecklist(procedure);
    doneIds.forEach((id) => {
      const t = tasks.find((x) => x.id === id);
      if (t) t.done = true;
    });
    patients.push({
      id: nextId++,
      name,
      procedure,
      age,
      comorbidities,
      tasks,
      checkins: [],
      assessment: { status: 'PENDING', asaClass: age >= 65 ? 'ASA III' : 'ASA II', notes: '', updatedAt: null },
      otConfirmed: false,
      attendanceConfirmed: false,
    });
  };

  seed('Qamar Ali', 'cardiac', 67, 2, [1, 2]);
  seed('Sara Khan', 'laparoscopic', 41, 0, [1, 2, 3, 4, 5, 6, 8]);
  seed('Bilal Ahmed', 'orthopedic', 58, 1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  patients[2].assessment = { status: 'CLEARED', asaClass: 'ASA II', notes: 'Fit for regional anaesthesia.', updatedAt: new Date().toISOString() };
  patients[2].otConfirmed = true;
  patients[2].attendanceConfirmed = true;

  logAudit('System', 'MedSync Engine', 'Initialized 3 sample perioperative cases & Logistic Regression ML model', 'Cluster');

  const view = (p) => ({
    ...p,
    risk: preopRisk(p),
    mlPrediction: predictCancellationML(p),
  });

  app.get('/health', (req, res) => res.json({ status: 'ok', version: VERSION, build: process.env.BUILD_SHA || 'local', model: ML_MODEL.name }));
  app.get('/metrics', async (req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  app.get('/api/model-info', (req, res) => res.json({ model: ML_MODEL, procedures: Object.keys(PROCEDURES), templates: PROCEDURES }));
  app.get('/api/audit', (req, res) => res.json(auditLogs));

  app.get('/api/patients', (req, res) => res.json(patients.map(view)));

  app.post('/api/patients', (req, res) => {
    const { name, procedure = 'general', age, comorbidities = 0 } = req.body || {};
    if (!name || !Number.isInteger(age)) return res.status(400).json({ error: 'name and integer age required' });
    const p = {
      id: nextId++,
      name,
      procedure,
      age,
      comorbidities,
      tasks: buildChecklist(procedure),
      checkins: [],
      assessment: { status: 'PENDING', asaClass: age >= 65 ? 'ASA III' : 'ASA II', notes: '', updatedAt: null },
      otConfirmed: false,
      attendanceConfirmed: false,
    };
    patients.push(p);
    logAudit('Surgeon', 'Dr. Usama', `Listed new ${procedure} case with 10-step plan`, p.name);
    return res.status(201).json(view(p));
  });

  app.patch('/api/patients/:id/tasks/:taskId', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    const t = p && p.tasks.find((x) => x.id === Number(req.params.taskId));
    if (!t) return res.status(404).json({ error: 'not found' });
    t.done = req.body && req.body.done !== undefined ? Boolean(req.body.done) : !t.done;
    const actor = (req.body && req.body.actor) || 'Clinical Staff';
    logAudit('Checklist', actor, `${t.done ? 'Verified' : 'Unchecked'} step #${t.id}: ${t.title}`, p.name);
    return res.json(view(p));
  });

  // Anaesthetist (Dr. Maham): Clear or defer surgical fitness
  app.patch('/api/patients/:id/assessment', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'not found' });
    const { status, asaClass, notes = '' } = req.body || {};
    if (!['PENDING', 'CLEARED', 'DEFERRED'].includes(status)) {
      return res.status(400).json({ error: 'status must be PENDING, CLEARED, or DEFERRED' });
    }
    p.assessment = { status, asaClass: asaClass || p.assessment.asaClass, notes, updatedAt: new Date().toISOString() };
    const step7 = p.tasks.find((t) => t.id === 7);
    if (step7) step7.done = status === 'CLEARED';
    logAudit('Anaesthetist', 'Dr. Maham', `Marked fitness ${status} (${p.assessment.asaClass})`, p.name);
    return res.json(view(p));
  });

  // Pre-op Coordinator (Zeeshan): Confirm OT list slot
  app.patch('/api/patients/:id/ot-confirm', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'not found' });
    p.otConfirmed = req.body && req.body.confirmed !== undefined ? Boolean(req.body.confirmed) : !p.otConfirmed;
    const step10 = p.tasks.find((t) => t.id === 10);
    if (step10) step10.done = p.otConfirmed;
    logAudit('Coordinator', 'Zeeshan', p.otConfirmed ? 'Confirmed OT slot on surgical schedule' : 'Removed OT confirmation', p.name);
    return res.json(view(p));
  });

  // Patient Portal (Qamar): Confirm surgical attendance
  app.patch('/api/patients/:id/attendance', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'not found' });
    p.attendanceConfirmed = req.body && req.body.confirmed !== undefined ? Boolean(req.body.confirmed) : !p.attendanceConfirmed;
    logAudit('Patient', p.name, p.attendanceConfirmed ? 'Confirmed surgical attendance via portal' : 'Withdrew attendance confirmation', p.name);
    return res.json(view(p));
  });

  app.post('/api/patients/:id/checkin', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'not found' });
    const { painLevel, temperature } = req.body || {};
    if (typeof painLevel !== 'number' || typeof temperature !== 'number') {
      return res.status(400).json({ error: 'painLevel and temperature (numbers) required' });
    }
    const result = triage({ painLevel, temperature });
    p.checkins.push({ painLevel, temperature, result, at: new Date().toISOString() });
    triageTotal.inc({ result });
    logAudit('AI Triage', p.name, `Home check-in (Pain ${painLevel}/10, ${temperature}°C) -> ${result}`, p.name);
    return res.json({ result });
  });

  // Deliberate failure endpoint to demo 5xx alerting.
  app.get('/api/simulate-error', (req, res) => res.status(500).json({ error: 'simulated failure' }));

  app.use(express.static(require('path').join(__dirname, 'public')));
  return app;
}

module.exports = { createApp };
