'use strict';
const express = require('express');
const client = require('prom-client');
const VERSION = require('./version');
const { buildChecklist, preopRisk, triage } = require('./risk');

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
  let nextId = 1;
  const seed = (name, procedure, age, comorbidities) => {
    patients.push({ id: nextId++, name, procedure, age, comorbidities, tasks: buildChecklist(procedure), checkins: [] });
  };
  seed('Qamar Ali', 'general', 67, 2);
  seed('Sara Khan', 'general', 41, 0);

  const view = (p) => ({ ...p, risk: preopRisk(p) });

  app.get('/health', (req, res) => res.json({ status: 'ok', version: VERSION, build: process.env.BUILD_SHA || 'local' }));
  app.get('/metrics', async (req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  app.get('/api/patients', (req, res) => res.json(patients.map(view)));

  app.post('/api/patients', (req, res) => {
    const { name, procedure = 'general', age, comorbidities = 0 } = req.body || {};
    if (!name || !Number.isInteger(age)) return res.status(400).json({ error: 'name and integer age required' });
    const p = { id: nextId++, name, procedure, age, comorbidities, tasks: buildChecklist(procedure), checkins: [] };
    patients.push(p);
    return res.status(201).json(view(p));
  });

  app.patch('/api/patients/:id/tasks/:taskId', (req, res) => {
    const p = patients.find((x) => x.id === Number(req.params.id));
    const t = p && p.tasks.find((x) => x.id === Number(req.params.taskId));
    if (!t) return res.status(404).json({ error: 'not found' });
    t.done = req.body && req.body.done !== undefined ? Boolean(req.body.done) : !t.done;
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
    return res.json({ result });
  });

  // Deliberate failure endpoint to demo 5xx alerting.
  app.get('/api/simulate-error', (req, res) => res.status(500).json({ error: 'simulated failure' }));

  app.use(express.static(require('path').join(__dirname, 'public')));
  return app;
}

module.exports = { createApp };
