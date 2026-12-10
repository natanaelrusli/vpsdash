#!/usr/bin/env node
// Cut a release: bump the version, commit, and create an annotated git tag (vX.Y.Z).
//   node scripts/release.js <patch|minor|major|X.Y.Z> [--push] [--dry-run]
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const args = process.argv.slice(2);
const bump = args.find((a) => !a.startsWith('--'));
const push = args.includes('--push'), dry = args.includes('--dry-run');
const die = (m) => { console.error('release: ' + m); process.exit(1); };

if (!bump) die('usage: release.js <patch|minor|major|X.Y.Z> [--push] [--dry-run]');
const pkgPath = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const cur = pkg.version.split('.').map(Number);
let next;
if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump;
else if (bump === 'major') next = `${cur[0] + 1}.0.0`;
else if (bump === 'minor') next = `${cur[0]}.${cur[1] + 1}.0`;
else if (bump === 'patch') next = `${cur[0]}.${cur[1]}.${cur[2] + 1}`;
else die(`unknown bump "${bump}"`);
const tag = 'v' + next;

if (git('status', '--porcelain')) die('working tree has uncommitted changes — commit or stash first');
if (git('tag', '--list', tag)) die(`tag ${tag} already exists`);
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') console.warn(`warning: releasing from "${branch}", not main`);

console.log(`${pkg.version} -> ${next}  (${tag}) on ${branch}`);
if (dry) process.exit(0);

pkg.version = next;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
const webPkg = path.join(ROOT, 'web/package.json');
if (fs.existsSync(webPkg)) { const w = JSON.parse(fs.readFileSync(webPkg, 'utf8')); w.version = next; fs.writeFileSync(webPkg, JSON.stringify(w, null, 2) + '\n'); }
git('add', 'package.json', 'web/package.json');
git('commit', '-m', `Release ${tag}`);
git('tag', '-a', tag, '-m', `vpsdash ${tag}`);
console.log(`created commit and tag ${tag}`);
if (push) { git('push', 'origin', branch); git('push', 'origin', tag); console.log('pushed'); }
else console.log(`next: git push origin ${branch} && git push origin ${tag}   (or re-run with --push)`);
console.log('then rebuild + restart to show the new version: (cd web && npm run build) && sudo systemctl restart vpsdash');
