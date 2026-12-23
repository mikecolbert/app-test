#!/usr/bin/env node
// Git and GitHub commands for the AI product team kit. It needs only Node.js and Git.
//
// The Product Owner runs these, so that every project uses Git the same way:
//   - "main" holds the work the student has reviewed and released.
//   - "develop" holds the work in progress. Every finished story is one commit on it.
//   - Each sprint ends with a tag (sprint-01, ...) and a pull request from develop to main.
//
//   node scrum/scripts/git.js status
//   node scrum/scripts/git.js identity "Student Name" "student@example.edu"
//   node scrum/scripts/git.js setup https://github.com/owner/repository
//       Works on an empty repository, one that already has a README, or one you cloned first.
//   node scrum/scripts/git.js story US-003          Commit a finished story
//   node scrum/scripts/git.js save "Sprint 2 planned"   Commit anything else (planning, retrospective)
//   node scrum/scripts/git.js undo US-005 "Why"     Take a rejected story's code back out
//   node scrum/scripts/git.js release               After a sprint is closed: tag it and prepare the release
//
// This script never force-pushes and never rewrites history.
// If the project is not a Git repository yet, "story", "save", and "release" do nothing.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const board = require('./board.js');

const GITIGNORE_TEMPLATE = path.join(__dirname, 'gitignore-template.txt');
// Lines that must be in .gitignore even if the student brought their own file.
const REQUIRED_IGNORES = ['.env', 'node_modules/', 'board-status.js', 'deploy/', '.claude/settings.local.json'];
// Files the kit manages. Undoing a story's code leaves these as they are.
const KIT_PATHS = ['scrum', '.claude', 'CLAUDE.md', 'README.md', '.gitignore'];

// An error whose message explains what the student or Product Owner should do.
class RuleError extends Error {}

function fail(message) {
  throw new RuleError(message);
}

// ---- Running Git ----

// Run a git command in the project folder. Returns { ok, out, err }.
// execFile passes each argument separately, so text such as a commit
// message can never be mistaken for part of the command.
function git(args, timeoutMs = 30000) {
  try {
    const out = execFileSync('git', args, {
      cwd: board.PROJECT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      // Never stop to ask for a password in a terminal nobody is watching.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, out: out.trim(), err: '' };
  } catch (error) {
    if (error.code === 'ENOENT') fail('Git is not installed. Install it from https://git-scm.com and try again.');
    return { ok: false, out: String(error.stdout || '').trim(), err: String(error.stderr || error.message).trim() };
  }
}

// Run a git command that is expected to work, and stop with its message if it does not.
function mustGit(args, timeoutMs) {
  const result = git(args, timeoutMs);
  if (!result.ok) fail(`Git reported a problem running "git ${args.join(' ')}":\n${result.err}`);
  return result.out;
}

// True when this project folder is itself the top of a Git repository.
function isRepository() {
  const top = git(['rev-parse', '--show-toplevel']);
  if (!top.ok) return false;
  return fs.realpathSync(top.out) === fs.realpathSync(board.PROJECT_DIR);
}

function hasCommits() {
  return git(['rev-parse', '--verify', '--quiet', 'HEAD']).ok;
}

function currentBranch() {
  return git(['symbolic-ref', '--short', 'HEAD']).out;
}

function remoteUrl() {
  return git(['remote', 'get-url', 'origin']).out;
}

function branchExists(name) {
  return git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).ok;
}

// Turn the GitHub address into "owner/repository", or return null for another host.
function githubRepository(url) {
  const match = String(url).match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

// Two addresses can point at the same repository while being written differently,
// for example with or without ".git" on the end, or in the https or the git@ form.
function sameRepository(first, second) {
  const tidy = (url) => githubRepository(url) || String(url).trim().replace(/\/+$/, '').replace(/\.git$/, '');
  return tidy(first).toLowerCase() === tidy(second).toLowerCase();
}

// Send commits to GitHub. A failed push is reported but never stops the work:
// the commit is safe on this computer and goes up with the next push.
function push(refs) {
  if (!remoteUrl()) return;
  const result = git(['push', '-u', 'origin', ...refs], 120000);
  if (result.ok) {
    console.log(`Pushed to GitHub: ${refs.join(', ')}.`);
  } else {
    console.log('Could not push to GitHub (offline or not signed in). The commit is saved on this computer');
    console.log('and will be sent with the next successful push. Git said:');
    console.log(`  ${result.err.split('\n').slice(-2).join('\n  ')}`);
  }
}

// ---- Checking for secrets before a commit ----

const SECRET_FILE_NAMES = /(^|\/)(\.env(\..+)?|id_rsa|id_ed25519|.+\.(pem|key|p12|pfx))$/i;
const SECRET_PATTERNS = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['an API key', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['a password or secret written into the code', /\b(password|passwd|secret|api[_-]?key|access[_-]?token)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
];

// Look through the files about to be committed. Returns a list of findings.
function findSecrets() {
  const staged = mustGit(['diff', '--cached', '--name-only', '--diff-filter=AM']).split('\n').filter(Boolean);
  const findings = [];
  for (const file of staged) {
    if (file === 'scrum/scripts/git.js') continue; // this file contains the patterns themselves
    if (SECRET_FILE_NAMES.test(file) && !/\.env\.example$/i.test(file)) {
      findings.push(`${file}: this kind of file usually holds secrets and should not be committed.`);
      continue;
    }
    const filePath = path.join(board.PROJECT_DIR, file);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size > 1024 * 1024) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      // A line marked "not a secret" has been checked by a person and is skipped.
      if (/not a secret/i.test(line)) return;
      for (const [description, pattern] of SECRET_PATTERNS) {
        if (pattern.test(line)) findings.push(`${file} line ${index + 1}: looks like ${description}.`);
      }
    });
  }
  return findings;
}

// Commit every change in the project. Returns false when there was nothing to commit.
function commitAll(message, body) {
  mustGit(['add', '-A']);
  if (git(['diff', '--cached', '--quiet']).ok) return false; // nothing staged

  const findings = findSecrets();
  if (findings.length > 0) {
    mustGit(['reset', '-q']); // take everything back out of the commit
    fail(
      'Nothing was committed, because these files may contain secrets:\n' +
        findings.map((finding) => `  - ${finding}`).join('\n') +
        '\nMove real secrets into a .env file (which Git ignores). If a line is only a placeholder,\n' +
        'add a comment containing the words "not a secret" to that line.'
    );
  }
  const args = ['commit', '-q', '-m', message];
  if (body) args.push('-m', body);
  mustGit(args);
  console.log(`Committed: ${message}`);
  return true;
}

// Make sure .gitignore exists and protects the essentials, before anything is committed.
function ensureGitignore() {
  const target = path.join(board.PROJECT_DIR, '.gitignore');
  if (!fs.existsSync(target)) {
    fs.copyFileSync(GITIGNORE_TEMPLATE, target);
    console.log('Created .gitignore from the kit template.');
    return;
  }
  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/).map((line) => line.trim());
  const missing = REQUIRED_IGNORES.filter((entry) => !lines.includes(entry));
  if (missing.length > 0) {
    fs.appendFileSync(target, `\n# Added by the AI product team kit\n${missing.join('\n')}\n`);
    console.log(`Added to .gitignore: ${missing.join(', ')}.`);
  }
}

// Turn the project folder into a Git repository whose first branch is "main".
function createRepository() {
  mustGit(['init', '-q']);
  mustGit(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  console.log('Created a Git repository in this folder.');
}

function requireDevelop() {
  const branch = currentBranch();
  if (branch !== 'develop') {
    fail(`The project is on the "${branch}" branch. The team commits on "develop". Run: git checkout develop`);
  }
}

// ---- The commands ----

function showStatus() {
  if (!isRepository()) {
    console.log('Git is not set up for this project yet. Use /setup-repo with the address of a GitHub repository.');
    return;
  }
  const changes = mustGit(['status', '--porcelain']).split('\n').filter(Boolean).length;
  console.log(`Branch: ${currentBranch()}`);
  console.log(`GitHub: ${remoteUrl() || 'not connected'}`);
  console.log(`Uncommitted changes: ${changes} file${changes === 1 ? '' : 's'}`);
  const unpushed = git(['rev-list', '--count', '@{upstream}..HEAD']);
  if (unpushed.ok) console.log(`Commits not yet on GitHub: ${unpushed.out}`);
}

// Record who is making the commits, for this project only.
function setIdentity(name, email) {
  if (!name || !email || !/^[^@\s]+@[^@\s]+$/.test(email)) fail('Give a name and an email address, for example: identity "Sam Lee" "sam@example.edu"');
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.ok && !isRepository()) fail(`This folder is inside another Git repository (${top.out}). Move the project folder out of it first.`);
  if (!isRepository()) createRepository();
  mustGit(['config', 'user.name', name]);
  mustGit(['config', 'user.email', email]);
  console.log(`Commits in this project will be made as ${name} <${email}>.`);
}

// The GitHub repository already has files (usually a README). Start this project's
// history from them, so the README and anything else on GitHub is kept.
function adoptRemoteFiles(remoteHeads) {
  if (!/refs\/heads\/main$/m.test(remoteHeads)) {
    fail('The GitHub repository has files but no "main" branch. Rename its default branch to main (Settings > Branches) and run setup again.');
  }
  mustGit(['fetch', '-q', 'origin', 'main'], 120000);
  // Point "main" at GitHub's commit without touching any file in this folder.
  mustGit(['update-ref', 'refs/heads/main', 'refs/remotes/origin/main']);
  mustGit(['reset', '-q']);

  const kept = [];
  for (const file of mustGit(['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean)) {
    const localPath = path.join(board.PROJECT_DIR, file);
    const fromGitHub = execFileSync('git', ['show', `HEAD:${file}`], { cwd: board.PROJECT_DIR, maxBuffer: 64 * 1024 * 1024 });

    if (!fs.existsSync(localPath)) {
      // Only on GitHub: bring it into this folder.
      mustGit(['checkout', 'HEAD', '--', file]);
      kept.push(file);
    } else if (file === '.gitignore') {
      // In both places: keep GitHub's lines and add the kit's lines that are missing.
      const githubLines = fromGitHub.toString('utf8').split(/\r?\n/);
      const extra = fs.readFileSync(localPath, 'utf8').split(/\r?\n/).filter((line) => line.trim() && !githubLines.includes(line));
      fs.writeFileSync(localPath, `${githubLines.join('\n').trimEnd()}\n\n# Added by the AI product team kit\n${extra.join('\n')}\n`);
      kept.push('.gitignore (combined with the kit template)');
    } else if (!fs.readFileSync(localPath).equals(fromGitHub)) {
      // In both places and different: GitHub's version wins, and the local one is kept beside it.
      fs.renameSync(localPath, `${localPath}.local-copy`);
      mustGit(['checkout', 'HEAD', '--', file]);
      kept.push(`${file} (your local version was saved as ${file}.local-copy)`);
    }
  }
  console.log(`Kept the files already on GitHub: ${kept.join(', ') || 'none'}.`);
}

function setup(url) {
  if (!url || url.startsWith('-')) fail('Give the address of the GitHub repository, for example: setup https://github.com/owner/repository');

  // 1. Make this folder a repository whose first branch is "main".
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.ok && !isRepository()) {
    fail(`This folder is inside another Git repository (${top.out}). Move the project folder out of it first.`);
  }
  if (!isRepository()) createRepository();
  if (!git(['config', 'user.name']).out || !git(['config', 'user.email']).out) {
    fail(
      'Git does not know who is making the commits. Ask the student for their name and the email address\n' +
        'on their GitHub account, then run: node scrum/scripts/git.js identity "Their Name" "their@email"\n' +
        'Then run setup again.'
    );
  }

  // 2. Protect secrets before anything is committed.
  ensureGitignore();

  // 3. Connect to GitHub and check that the connection works.
  const existing = remoteUrl();
  if (existing && !sameRepository(existing, url)) fail(`This project is already connected to ${existing}. It was not changed.`);
  if (!existing) mustGit(['remote', 'add', 'origin', url]);

  const remote = git(['ls-remote', '--heads', 'origin'], 60000);
  if (!remote.ok) {
    if (!existing) git(['remote', 'remove', 'origin']); // so setup can be run again with a corrected address
    fail(
      `Could not reach ${url}. Git said:\n  ${remote.err.split('\n').slice(-2).join('\n  ')}\n\n` +
        'Check that the address is right and that the repository exists. If it does, this computer is not signed in to GitHub.\n' +
        'To sign in, open a terminal in VS Code (Terminal > New Terminal) and run:  git ls-remote ' + url + '\n' +
        'and follow the sign-in window or prompts. (With the GitHub CLI installed, "gh auth login" also works.)\n' +
        'Then run setup again. Nothing has been pushed.'
    );
  }

  // 4. Make the first commit, unless this project already has commits.
  if (!hasCommits()) {
    // A repository created on GitHub with a README already has a first commit. Build on top of it.
    if (remote.out) adoptRemoteFiles(remote.out);
    commitAll(remote.out ? 'Add the AI product team kit' : 'Set up the project with the AI product team kit');
    if (!hasCommits()) fail('There was nothing to commit.');
  } else if (!branchExists('develop') && currentBranch() === 'main') {
    // The repository was cloned first (for example with GitHub Desktop) and the kit
    // was added to the folder afterwards. Save the kit before "develop" is created.
    commitAll('Add the AI product team kit');
  }

  // 5. Create "develop" beside "main", work on it, and push both.
  if (!branchExists('main')) fail(`This repository has no "main" branch (it is on "${currentBranch()}"). Rename the branch to main first.`);
  if (!branchExists('develop')) mustGit(['branch', 'develop', 'main']);
  mustGit(['checkout', '-q', 'develop']);
  push(['main', 'develop']);
  console.log('Git is ready. "main" holds released work. The team commits each finished story to "develop".');
}

function commitStory(id) {
  if (!isRepository()) return console.log('Git is not set up for this project, so nothing was committed.');
  requireDevelop();
  const story = board.loadStories().find((candidate) => candidate.id === String(id).toUpperCase());
  if (!story) fail(`There is no story with the id ${id}.`);
  if (story.status !== 'done') fail(`${story.id} is not done yet (its status is "${story.status}"). A story is committed when it reaches Done.`);

  const message = `${story.id}: ${story.title} (${story.points || '?'} pts)`;
  const body = `QA & Accessibility: ${story.qa_signoff}. Security: ${story.security_signoff}. Sprint ${story.sprint || '-'}.`;
  if (!commitAll(message, body)) return console.log('There were no changes to commit.');
  push(['develop']);
}

function save(message) {
  if (!isRepository()) return console.log('Git is not set up for this project, so nothing was committed.');
  if (!message) fail('Give the commit a short message, for example: save "Sprint 2 planned"');
  requireDevelop();
  if (!commitAll(message)) return console.log('There were no changes to commit.');
  push(['develop']);
}

// Take a story's code back out of develop, by adding a new commit that reverses it.
// The story and sprint files are left alone: they record what happened.
function undoStory(id, reason) {
  if (!isRepository()) return console.log('Git is not set up for this project, so there is nothing to undo.');
  requireDevelop();
  const storyId = String(id).toUpperCase();
  if (!/^US-\d+$/.test(storyId)) fail('Name the story to undo, for example: undo US-005 "Rejected at the sprint review"');

  // Save any pending changes first (such as the rejection itself), so nothing is lost.
  commitAll(`${storyId}: returned to the product backlog`);

  const storyCommit = mustGit(['log', '--format=%H %s']).split('\n').find((line) => line.split(' ')[1] === `${storyId}:` && !line.includes('returned to the product backlog'));
  const hash = storyCommit ? storyCommit.split(' ')[0] : '';
  if (!hash) fail(`No commit was found for ${storyId}, so there is no code to take out.`);

  // Build the reverse of that commit for application code only. The kit's own
  // files (stories, sprints, pages) are left out: they record what happened.
  const codeOnly = ['.', ...KIT_PATHS.map((kitPath) => `:(exclude)${kitPath}`)];
  const reversePatch = execFileSync('git', ['diff', '--binary', hash, `${hash}^`, '--', ...codeOnly], {
    cwd: board.PROJECT_DIR,
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (reversePatch.length === 0) {
    return console.log(`The commit for ${storyId} changed no application code, so there was nothing to take out.`);
  }
  try {
    execFileSync('git', ['apply', '--index', '--3way', '-'], { cwd: board.PROJECT_DIR, input: reversePatch, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (error) {
    // Later work was built on top of this story. Everything was committed a moment
    // ago, so resetting puts the project back exactly as it was.
    mustGit(['reset', '-q', '--hard', 'HEAD']);
    fail(
      `The code for ${storyId} could not be taken out cleanly, because later work was built on top of it.\n` +
        'Nothing was changed. The story stays in the code and can be fixed in the next sprint.'
    );
  }
  mustGit(['commit', '-q', '-m', `Undo ${storyId}: its code was taken out`, '-m', reason || 'Rejected at the sprint review.']);
  console.log(`The code for ${storyId} was taken out of develop with a new commit. The history still shows the original work.`);
  push(['develop']);
}

// The README is the public front page of the repository. A sprint that delivered
// something cannot be released until the README has been updated to describe it.
function requireCurrentReadme(sprint) {
  const readme = path.join(board.PROJECT_DIR, 'README.md');
  if (!fs.existsSync(readme)) fail('There is no README.md. Write one that describes the app before releasing.');
  if (sprint.completedPoints === 0) return; // nothing new was delivered

  const tag = `sprint-${String(sprint.number).padStart(2, '0')}`;
  if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) return; // already released

  // Compare with the README as it was at the previous release (or at the very first commit).
  const previousTag = `sprint-${String(sprint.number - 1).padStart(2, '0')}`;
  const hasPreviousTag = git(['rev-parse', '--verify', '--quiet', `refs/tags/${previousTag}`]).ok;
  const base = hasPreviousTag ? previousTag : mustGit(['rev-list', '--max-parents=0', 'HEAD']).split('\n').pop();
  const before = git(['show', `${base}:README.md`]);
  if (before.ok && before.out === fs.readFileSync(readme, 'utf8').trim()) {
    fail(
      `README.md has not changed since ${hasPreviousTag ? previousTag : 'the project was set up'}, but Sprint ${sprint.number} delivered ${sprint.completedPoints} points.\n` +
        'Update the README to describe what the app does now, then run release again.'
    );
  }
}

// After a sprint is closed: commit the sprint record, tag it, and prepare the pull request.
function release() {
  if (!isRepository()) return console.log('Git is not set up for this project, so there is nothing to release.');
  requireDevelop();
  const sprints = board.loadSprints();
  if (board.activeSprint(sprints)) fail('A sprint is still running. Close it with the sprint review before releasing.');
  const sprint = sprints.filter((candidate) => candidate.status === 'closed').pop();
  if (!sprint) fail('No sprint has been closed yet, so there is nothing to release.');

  requireCurrentReadme(sprint);
  const summary = `Sprint ${sprint.number} closed: ${sprint.completedPoints} of ${sprint.committedPoints} points completed`;
  commitAll(summary, `Goal: ${sprint.goal}`);

  const tag = `sprint-${String(sprint.number).padStart(2, '0')}`;
  if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) {
    console.log(`The tag ${tag} already exists, so it was left as it is.`);
  } else {
    mustGit(['tag', '-a', tag, '-m', summary]);
    console.log(`Tagged this point in the history as ${tag}.`);
  }
  push(['develop', tag]);

  const repository = githubRepository(remoteUrl());
  console.log('');
  if (repository) {
    console.log('To release the sprint, the student opens this link and merges the pull request from develop into main:');
    console.log(`  https://github.com/${repository}/compare/main...develop?expand=1`);
    console.log('On that page: choose "Create pull request", then "Merge pull request" (keep the default, "Create a merge commit").');
  } else {
    console.log('To release the sprint, merge the develop branch into main on your Git host.');
  }
}

// ---- Run the command that was asked for ----

function main() {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'status' || command === undefined) showStatus();
    else if (command === 'identity') setIdentity(args[0], args[1]);
    else if (command === 'setup') setup(args[0]);
    else if (command === 'story') commitStory(args[0]);
    else if (command === 'save') save(args.join(' ').trim());
    else if (command === 'undo') undoStory(args[0], args.slice(1).join(' ').trim());
    else if (command === 'release') release();
    else fail(`Unknown command "${command}". Open scrum/scripts/git.js to see the list of commands.`);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    console.error(`Not done: ${error.message}`);
    process.exit(1);
  }
}

main();
