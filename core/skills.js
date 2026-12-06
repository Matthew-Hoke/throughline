'use strict';
// The skills the board uses while it runs (skills/<name>/). A prompt gets the skill's stable rules
// (SKILL.md without its frontmatter and its "How this skill is updated" section) plus the rule line of
// every knowledge note marked `status: adopted`. Experimenting and retired notes stay in the lab.
// Read fresh on every call, so an edit or a promotion counts from the next prompt on.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'skills');
const BRAIN = path.join(__dirname, '..', 'brain', 'rules'); // rules that never change: matt.md for all, <skill>.md per skill

// The Rule: lines of brain/rules/matt.md and brain/rules/<skill>.md (the skill name without an -experimental
// or other suffix). Sent first, never tested, never retired. Missing files: no fixed rules, no error.
function fixedRules(name, brain = BRAIN) {
  const base = String(name).replace(/-(experimental|exp|lab|candidate).*$/, '');
  const out = [];
  for (const f of ['matt.md', `${base}.md`]) {
    let t; try { t = fs.readFileSync(path.join(brain, f), 'utf8'); } catch { continue; }
    for (const m of t.matchAll(/^Rule:\s*(.+)$/gm)) out.push(`- ${m[1].trim()}`);
  }
  return out;
}
const MIN_CHARS = 200; // shorter than this is a broken or empty file: the board uses its built-in rules

function load(name, root = ROOT, opts = {}) {
  const dir = path.join(root, name);
  let md;
  try { md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'); } catch { return null; }
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'skill.json'), 'utf8')); } catch { /* version unknown */ }
  const body = md.replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/\n## How this skill is updated\n[\s\S]*?(?=\n## |$)/, '\n')
    .trim();
  const adopted = [];
  const kd = path.join(dir, 'knowledge');
  if (fs.existsSync(kd)) {
    for (const f of fs.readdirSync(kd).sort()) {
      if (!f.endsWith('.md')) continue;
      const t = fs.readFileSync(path.join(kd, f), 'utf8');
      if (!/^status:\s*adopted/m.test(t)) continue;
      const rule = /^Rule:\s*(.+)$/m.exec(t);
      if (rule) adopted.push(`- ${rule[1].trim()}`);
    }
  }
  // a copy that sends untested notes says so (skill.json notesHeading)
  const heading = typeof meta.notesHeading === 'string' && meta.notesHeading.trim() ? meta.notesHeading.trim().slice(0, 80) : 'Adopted from tested notes';
  const fixed = fixedRules(name, opts.brain);
  const text = (fixed.length ? `## Rules that never change\n${fixed.join('\n')}\n\n` : '') + body + (adopted.length ? `\n\n## ${heading}\n${adopted.join('\n')}` : '');
  if (text.length < MIN_CHARS) return null;
  return { name: meta.name || name, version: meta.version ?? '?', text, adopted: adopted.length, fixed: fixed.length };
}

// Which copy of a skill the board uses. skills/active.json maps a skill name to the folder to use in its
// place (for example an experimental copy). No file, no entry, or a folder that is not there: the skill itself.
function active(name, root = ROOT) {
  // one run can name the copy itself (tools/ab-breakdown.js compares two copies this way)
  const forced = process.env.THROUGHLINE_SKILL_COPY;
  if (forced && /^[a-z0-9-]+$/.test(forced) && (forced === name || forced.startsWith(`${name}-`)) && fs.existsSync(path.join(root, forced, 'SKILL.md'))) return forced;
  try {
    const to = JSON.parse(fs.readFileSync(path.join(root, 'active.json'), 'utf8'))[name];
    if (typeof to === 'string' && /^[a-z0-9-]+$/.test(to) && fs.existsSync(path.join(root, to, 'SKILL.md'))) return to;
  } catch { /* no switch file */ }
  return name;
}

module.exports = { load, active, fixedRules, ROOT, BRAIN };
