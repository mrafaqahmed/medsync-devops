'use strict';

const PROCEDURES = {
  general: ['Registration verified', 'Surgeon consent signed', 'Blood group & crossmatch', 'Blood donor arranged',
    'Lab reports uploaded', 'ECG / chest X-ray', 'Anaesthetist assessment', 'Fasting instructions confirmed',
    'Medication review', 'OT list confirmed'],
};

function buildChecklist(procedure) {
  const steps = PROCEDURES[procedure] || PROCEDURES.general;
  return steps.map((title, i) => ({ id: i + 1, title, done: false }));
}

// Simple explainable pre-op cancellation risk score (0-100).
function preopRisk(patient) {
  const total = patient.tasks.length;
  const done = patient.tasks.filter((t) => t.done).length;
  let score = Math.round(((total - done) / total) * 60);
  if (patient.age >= 65) score += 20;
  if (patient.comorbidities >= 2) score += 20;
  return Math.min(score, 100);
}

// Post-discharge triage from daily check-in: recall surgeon if risky.
function triage({ painLevel, temperature }) {
  if (temperature >= 38.5 || painLevel >= 8) return 'RECALL_SURGEON';
  if (temperature >= 37.8 || painLevel >= 6) return 'WATCH';
  return 'OK';
}

module.exports = { buildChecklist, preopRisk, triage };
