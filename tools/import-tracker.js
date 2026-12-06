#!/usr/bin/env node
'use strict';
// node tools/import-tracker.js <tracker.html> <project folder> [--repo <git folder>]

const fs = require('fs');
const path = require('path');
const P = require('../core/plan');
const { fromTrackerHtml, mergeKept } = require('../core/importer');

const [, , htmlPath, outDir, ...rest] = process.argv;
if (!htmlPath || !outDir) {
  console.error('usage: node tools/import-tracker.js <tracker.html> <project folder> [--repo <git folder>]');
  process.exit(2);
}
const repoArg = rest[0] === '--repo' ? rest[1] : undefined;
const out = path.resolve(outDir);
const repo = repoArg ? (path.relative(out, path.resolve(repoArg)) || '.').split(path.sep).join('/') : undefined;
const imported = fromTrackerHtml(fs.readFileSync(htmlPath, 'utf8'), { repo });
const missingDays = imported.missingDays;
// keep estimates, links, timings and code-backed change notes from the board
const plan = mergeKept(P.exists(out) ? P.load(out) : null, imported.plan);
P.save(out, plan);
const st = P.stats(plan);
console.log(`Imported "${plan.title}" into ${P.planPath(out)}`);
console.log(`  ${plan.categories.length} kinds of work, ${plan.tasks.length} tasks (${st.done} done), ${plan.milestones.length} releases, ${plan.changes.length} change notes, ${plan.waiting.length} waiting, ${plan.decisions.length} decisions, ${plan.notes.length} reference notes, ${plan.tasks.filter(t => t.estimate).length} estimates kept`);
if (missingDays.length) console.log(`  not found on the map (days default to 1): ${missingDays.join(', ')}`);
