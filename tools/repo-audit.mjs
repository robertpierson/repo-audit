// Audit your own GitHub repos for copy-paste and abandoned ones.
// Read-only: prints suggestions, never deletes anything.
// Usage: node tools/repo-audit.mjs [--stale-days 180]
//        node tools/repo-audit.mjs --selftest
// Needs the gh CLI, logged in (gh auth login).

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const run = promisify(execFile);
const DAY_MS = 24 * 60 * 60 * 1000;

async function gh(args) {
  const { stdout } = await run('gh', ['api', ...args], { maxBuffer: 50 * 1024 * 1024 });
  return JSON.parse(stdout);
}

// Owned, non-archived repos plus the tree SHA of each default branch.
// Equal tree SHA = byte-identical content, so it catches copy-pastes cheaply.
export async function fetchRepos() {
  const list = await gh(['--paginate', 'user/repos?affiliation=owner&per_page=100']);
  const repos = [];
  for (const r of list) {
    let treeSha = null;
    if (r.size > 0) {
      const branch = await gh([`repos/${r.full_name}/branches/${r.default_branch}`]);
      treeSha = branch.commit.commit.tree.sha;
    }
    repos.push({
      name: r.name,
      fullName: r.full_name,
      archived: r.archived,
      fork: r.fork,
      size: r.size,
      stars: r.stargazers_count,
      pushedAt: Date.parse(r.pushed_at),
      treeSha,
    });
  }
  return repos;
}

// Pure logic: returns one entry per repo with reasons and a suggest flag.
export function classify(repos, { staleDays = 180, now = Date.now() } = {}) {
  const active = repos.filter((r) => !r.archived);

  // Group by identical content. Keeper = most recently pushed in each group.
  const groups = new Map();
  for (const r of active) {
    if (!r.treeSha) continue;
    if (!groups.has(r.treeSha)) groups.set(r.treeSha, []);
    groups.get(r.treeSha).push(r);
  }
  const dupOf = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => b.pushedAt - a.pushedAt);
    for (const r of group.slice(1)) dupOf.set(r.name, group[0].name);
  }

  return active.map((r) => {
    const reasons = [];
    const stale = now - r.pushedAt > staleDays * DAY_MS;
    if (r.size === 0) reasons.push('empty repo');
    if (dupOf.has(r.name)) reasons.push(`same code as ${dupOf.get(r.name)}`);
    if (stale) reasons.push(`no push in ${staleDays}+ days`);
    if (r.fork) reasons.push('fork');
    const suggest = dupOf.has(r.name) || r.size === 0 || (stale && r.stars === 0);
    return { name: r.name, reasons, suggest };
  }).filter((r) => r.reasons.length > 0)
    .sort((a, b) => Number(b.suggest) - Number(a.suggest) || a.name.localeCompare(b.name));
}

function selfTest() {
  const now = Date.parse('2026-12-29T00:00:00Z');
  const old = Date.parse('2026-01-01T00:00:00Z');
  const fresh = Date.parse('2026-12-01T00:00:00Z');
  const repos = [
    { name: 'a', archived: false, fork: false, size: 5, stars: 0, pushedAt: fresh, treeSha: 'X' },
    { name: 'b-copy', archived: false, fork: false, size: 5, stars: 0, pushedAt: old, treeSha: 'X' },
    { name: 'solo-old', archived: false, fork: false, size: 5, stars: 0, pushedAt: old, treeSha: 'Y' },
    { name: 'solo-old-starred', archived: false, fork: false, size: 5, stars: 3, pushedAt: old, treeSha: 'Z' },
    { name: 'fresh-unique', archived: false, fork: false, size: 5, stars: 0, pushedAt: fresh, treeSha: 'W' },
    { name: 'arch', archived: true, fork: false, size: 5, stars: 0, pushedAt: old, treeSha: 'X' },
  ];
  const out = classify(repos, { now });
  const byName = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(byName['a'], undefined, 'keeper of a clean group is not flagged');
  assert.equal(byName['b-copy'].suggest, true, 'older copy is suggested');
  assert.deepEqual(byName['b-copy'].reasons, ['same code as a', 'no push in 180+ days']);
  assert.equal(byName['solo-old'].suggest, true, 'stale, no stars is suggested');
  assert.equal(byName['solo-old-starred'].suggest, false, 'starred stale repo is kept');
  assert.equal(byName['fresh-unique'], undefined, 'fresh unique repo is not flagged');
  assert.equal(byName['arch'], undefined, 'archived repos are ignored');
  console.log('selftest ok');
}

async function main() {
  const i = process.argv.indexOf('--stale-days');
  const staleDays = i > -1 ? Number(process.argv[i + 1]) : 180;
  const repos = await fetchRepos();
  const results = classify(repos, { staleDays });
  const suggested = results.filter((r) => r.suggest);
  console.log(`Scanned ${repos.length} repos. ${results.length} flagged, ${suggested.length} suggested for deletion.\n`);
  for (const r of results) {
    console.log(`${r.suggest ? 'SUGGEST' : 'review '}  ${r.name.padEnd(36)} ${r.reasons.join('; ')}`);
  }
  if (suggested.length) {
    console.log('\nTo delete one yourself (irreversible), run: gh repo delete <owner>/<name> --yes');
  }
}

if (process.argv.includes('--selftest')) {
  selfTest();
} else if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
