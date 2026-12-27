'use strict';

const PROCEDURES = {
  general: [
    'Registration verified', 'Surgeon consent signed', 'Blood group & crossmatch', 'Blood donor arranged',
    'Lab reports uploaded', 'ECG / chest X-ray', 'Anaesthetist assessment', 'Fasting instructions confirmed',
    'Medication review', 'OT list confirmed',
  ],
  laparoscopic: [
    'Registration verified', 'Laparoscopic consent signed', 'Blood group & crossmatch', 'Blood donor arranged',
    'CBC & LFT lab reports uploaded', 'Abdominal ultrasound / ECG', 'Anaesthetist assessment', 'Fasting instructions confirmed',
    'Anticoagulant medication review', 'OT list confirmed',
  ],
  orthopedic: [
    'Registration verified', 'Orthopedic implant consent signed', 'Blood group & crossmatch', 'Blood donor arranged',
    'Pre-op labs & HbA1c uploaded', 'Joint X-ray & ECG verified', 'Anaesthetist assessment', 'Fasting instructions confirmed',
    'Antibiotic prophylaxis review', 'OT list confirmed',
  ],
  cardiac: [
    'Registration verified', 'High-risk surgical consent signed', 'Blood group & crossmatch (4 units)', 'Blood donor arranged',
    'Coagulation & cardiac labs uploaded', 'Echo, ECG & chest X-ray', 'Anaesthetist assessment', 'Fasting instructions confirmed',
    'Beta-blocker / medication review', 'OT list confirmed',
  ],
};

// Explainable Logistic Regression model weights for surgical cancellation prediction
// P(cancel) = 1 / (1 + exp(-(bias + sum(w_i * x_i))))
const ML_MODEL = {
  name: 'MedSync-LogReg-v1.0',
  type: 'Explainable Logistic Regression (Binary Classifier)',
  privacy: '100% On-Premise / Zero External API Calls',
  bias: -2.45,
  weights: {
    incompleteRatio: 3.60,       // fraction of 10 readiness tasks incomplete (0..1)
    missingCriticalLabs: 0.95,   // labs or ECG/imaging missing (tasks 5 or 6)
    missingBloodPrep: 0.80,      // blood crossmatch or donor missing (tasks 3 or 4)
    ageFactor: 0.85,             // normalized age risk (age >= 65 -> 1, 50-64 -> 0.4, else 0)
    comorbidityFactor: 0.55,     // per comorbidity (capped at 3)
    anaesthesiaUnchecked: 0.65,  // anaesthetist assessment not cleared
    highComplexityProc: 0.45,    // cardiac / orthopedic complexity
  },
  thresholds: {
    highRisk: 0.70,
    watchRisk: 0.35,
    triageRecallPain: 8,
    triageRecallTemp: 38.5,
  },
};

function sigmoid(z) {
  return 1 / (1 + Math.exp(-z));
}

function buildChecklist(procedure) {
  const steps = PROCEDURES[procedure] || PROCEDURES.general;
  return steps.map((title, i) => ({ id: i + 1, title, done: false }));
}

// Baseline weighted readiness score (0-100).
function preopRisk(patient) {
  const total = patient.tasks.length;
  const done = patient.tasks.filter((t) => t.done).length;
  let score = Math.round(((total - done) / total) * 60);
  if (patient.age >= 65) score += 20;
  if (patient.comorbidities >= 2) score += 20;
  return Math.min(score, 100);
}

// Explainable Logistic Regression cancellation probability & clinical factor breakdown.
function predictCancellationML(patient) {
  const w = ML_MODEL.weights;
  const total = patient.tasks.length || 10;
  const done = patient.tasks.filter((t) => t.done).length;
  const incompleteRatio = (total - done) / total;
  const missingCriticalLabs = (!patient.tasks[4]?.done || !patient.tasks[5]?.done) ? 1 : 0;
  const missingBloodPrep = (!patient.tasks[2]?.done || !patient.tasks[3]?.done) ? 1 : 0;
  const ageFactor = patient.age >= 65 ? 1 : patient.age >= 50 ? 0.4 : 0;
  const comorbidityFactor = Math.min(patient.comorbidities || 0, 3);
  const anaesthesiaUnchecked = patient.assessment?.status === 'CLEARED' ? 0 : 1;
  const highComplexityProc = ['cardiac', 'orthopedic'].includes(patient.procedure) ? 1 : 0;

  const contributions = [
    { feature: 'Incomplete Readiness Tasks', value: +(w.incompleteRatio * incompleteRatio).toFixed(2), active: incompleteRatio > 0 },
    { feature: 'Missing Lab / ECG Reports', value: +(w.missingCriticalLabs * missingCriticalLabs).toFixed(2), active: missingCriticalLabs > 0 },
    { feature: 'Blood Crossmatch / Donor Pending', value: +(w.missingBloodPrep * missingBloodPrep).toFixed(2), active: missingBloodPrep > 0 },
    { feature: 'Age Risk Factor', value: +(w.ageFactor * ageFactor).toFixed(2), active: ageFactor > 0 },
    { feature: 'Comorbidity Burden', value: +(w.comorbidityFactor * comorbidityFactor).toFixed(2), active: comorbidityFactor > 0 },
    { feature: 'Anaesthetist Clearance Pending', value: +(w.anaesthesiaUnchecked * anaesthesiaUnchecked).toFixed(2), active: anaesthesiaUnchecked > 0 },
    { feature: 'Procedure Complexity', value: +(w.highComplexityProc * highComplexityProc).toFixed(2), active: highComplexityProc > 0 },
  ];

  const logit = ML_MODEL.bias + contributions.reduce((s, c) => s + c.value, 0);
  const prob = sigmoid(logit);
  const probabilityPct = Math.round(prob * 100);

  let tier = 'LOW';
  let escalation = 'CLEARED';
  if (patient.assessment?.status === 'DEFERRED' || prob >= ML_MODEL.thresholds.highRisk) {
    tier = 'HIGH';
    escalation = '12h CRITICAL';
  } else if (prob >= ML_MODEL.thresholds.watchRisk) {
    tier = 'MEDIUM';
    escalation = done >= 6 ? '24h ALERT' : '72h REMINDER';
  }

  const topFactors = contributions
    .filter((c) => c.active)
    .sort((a, b) => b.value - a.value)
    .slice(0, 3);

  return {
    model: ML_MODEL.name,
    probabilityPct,
    tier,
    escalation,
    topFactors,
  };
}

// Post-discharge triage from daily check-in: recall surgeon if risky.
function triage({ painLevel, temperature }) {
  if (temperature >= 38.5 || painLevel >= 8) return 'RECALL_SURGEON';
  if (temperature >= 37.8 || painLevel >= 6) return 'WATCH';
  return 'OK';
}

module.exports = { PROCEDURES, ML_MODEL, buildChecklist, preopRisk, predictCancellationML, triage };
