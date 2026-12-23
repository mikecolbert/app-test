#!/usr/bin/env node
// Packages the app for deployment. It needs only Node.js.
//
//   node scrum/scripts/package.js
//
// It copies the app's own files into a clean "deploy" folder and leaves out
// everything that belongs to the kit or to development: the scrum folder,
// the Claude Code files, hidden files, and anything that looks like a secret.
// Deploy the contents of the "deploy" folder, not the project folder.
//
// This suits apps that run as plain files, such as a static web site. An app
// with its own build step (for example "npm run build") should deploy the
// output of that build instead.

const fs = require('fs');
const path = require('path');
const board = require('./board.js');

const DEPLOY_DIR = path.join(board.PROJECT_DIR, 'deploy');

// Top-level names that are never part of the deployed app.
const LEFT_OUT_AT_TOP = ['scrum', 'deploy', 'CLAUDE.md', 'README.md', 'node_modules'];
// Files that must never be published, wherever they are.
const NEVER_PUBLISH = /\.(pem|key|p12|pfx|db|db-wal|db-shm|sqlite|sqlite3|log|local-copy)$|^(id_rsa|id_ed25519|Thumbs\.db|desktop\.ini)$|^ai-product-team-kit.*\.zip$/i;

const copied = [];
const leftOut = [];

// Copy one folder into the deploy folder, file by file.
function copyFolder(fromDir, toDir, isTopLevel) {
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const fromPath = path.join(fromDir, entry.name);
    const shownPath = path.relative(board.PROJECT_DIR, fromPath).replace(/\\/g, '/');

    // Hidden files and folders (.git, .claude, .env, .gitignore, ...) are never published.
    const hidden = entry.name.startsWith('.');
    const kitFile = isTopLevel && LEFT_OUT_AT_TOP.includes(entry.name);
    const unsafe = entry.isFile() && NEVER_PUBLISH.test(entry.name);
    if (hidden || kitFile || unsafe || entry.name === 'node_modules') {
      leftOut.push(shownPath + (entry.isDirectory() ? '/' : ''));
      continue;
    }

    if (entry.isDirectory()) {
      copyFolder(fromPath, path.join(toDir, entry.name), false);
    } else if (entry.isFile()) {
      fs.mkdirSync(toDir, { recursive: true });
      fs.copyFileSync(fromPath, path.join(toDir, entry.name));
      copied.push(shownPath);
    }
  }
}

// Start from an empty deploy folder, so files deleted from the app do not linger.
fs.rmSync(DEPLOY_DIR, { recursive: true, force: true });
copyFolder(board.PROJECT_DIR, DEPLOY_DIR, true);

if (copied.length === 0) {
  console.log('There are no app files to package yet.');
  process.exit(0);
}

console.log(`Packaged ${copied.length} file${copied.length === 1 ? '' : 's'} into the "deploy" folder:`);
for (const file of copied) console.log(`  ${file}`);
console.log('');
console.log(`Left out (${leftOut.length}): ${leftOut.join(', ')}`);
console.log('');
console.log('Deploy the contents of the "deploy" folder. It is rebuilt each time this runs,');
console.log('and Git ignores it, so make changes in the project folder, not in "deploy".');
