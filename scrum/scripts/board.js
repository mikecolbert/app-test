#!/usr/bin/env node
// Kanban board helper for the AI product team kit.
// It needs only Node.js - there is nothing to install.
//
//   node scrum/scripts/board.js         Check the stories and rebuild BOARD.md and board.html
//   node scrum/scripts/board.js check   Check the stories only
//   node scrum/scripts/board.js hook    Used by Claude Code before and after each agent action
//                                 (see .claude/settings.json)
//
// To add, delete, or re-prioritise stories from a web page, run: node scrum/scripts/server.js
// To start, review, and close sprints, see: node scrum/scripts/sprint.js

const fs = require('fs');
const path = require('path');

// Everything the kit owns lives in the "scrum" folder. The app being built
// lives beside it, in the project folder, so the two never mix.
const KIT_DIR = path.resolve(__dirname, '..');
const PROJECT_DIR = path.resolve(KIT_DIR, '..');
const BACKLOG_DIR = path.join(KIT_DIR, 'backlog');
const SPRINTS_DIR = path.join(KIT_DIR, 'sprints');
// Holds "who is working right now". board.html loads it to show the live strip.
const STATUS_FILE = path.join(KIT_DIR, 'board-status.js');

// The lanes of the board, in order. The first value is what goes in a story's "status" field.
const LANES = [
  ['backlog', 'Product Backlog'],
  ['ready', 'Sprint Backlog'],
  ['in-development', 'In Development'],
  ['qa-accessibility', 'QA & Accessibility'],
  ['security-review', 'Security Review'],
  ['done', 'Done'],
];
const SIGNOFF_VALUES = ['pending', 'pass', 'fail'];
// A story in one of these lanes is being worked on, so it must belong to the current sprint.
const SPRINT_LANES = ['ready', 'in-development', 'qa-accessibility', 'security-review'];

// The names shown on the board for each agent.
const ROLE_NAMES = {
  'product-owner': 'Product Owner',
  developer: 'Developer',
  'qa-accessibility-tester': 'QA & Accessibility Tester',
  'security-tester': 'Security Tester',
};

// ---- Reading and checking the stories ----

// Read the "name: value" lines between the two --- lines at the top of a story file.
function readFields(text) {
  const lines = text.split(/\r?\n/);
  const fields = {};
  if (lines[0].trim() !== '---') return fields;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') break;
    const colon = lines[i].indexOf(':');
    if (colon === -1) continue;
    const name = lines[i].slice(0, colon).trim();
    const value = lines[i].slice(colon + 1).trim().replace(/^["']|["']$/g, '');
    fields[name] = value;
  }
  return fields;
}

// Return the lines under a "## Heading" in a story file, up to the next heading.
function readSection(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start === -1) return [];
  const section = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) break;
    section.push(lines[i]);
  }
  return section;
}

// Turn "- [x] some text" lines into { text, done } objects.
function readCriteria(text) {
  const criteria = [];
  for (const line of readSection(text, 'Acceptance criteria')) {
    const match = line.match(/^\s*[-*]\s+(?:\[([ xX])\]\s*)?(.+)$/);
    if (match) criteria.push({ text: match[2].trim(), done: (match[1] || '').toLowerCase() === 'x' });
  }
  return criteria;
}

// Load every story file (US-001-something.md) from the backlog folder.
function loadStories() {
  if (!fs.existsSync(BACKLOG_DIR)) return [];
  return fs
    .readdirSync(BACKLOG_DIR)
    .filter((name) => /^US-\d+.*\.md$/i.test(name))
    .sort()
    .map((fileName) => {
      const text = fs.readFileSync(path.join(BACKLOG_DIR, fileName), 'utf8');
      return {
        fileName,
        ...readFields(text),
        userStory: readSection(text, 'User story').join(' ').replace(/\s+/g, ' ').trim(),
        criteria: readCriteria(text),
      };
    });
}

// Load every sprint file (sprints/sprint-01.md, ...) in order.
function loadSprints() {
  if (!fs.existsSync(SPRINTS_DIR)) return [];
  return fs
    .readdirSync(SPRINTS_DIR)
    .filter((name) => /^sprint-\d+\.md$/i.test(name))
    .sort()
    .map((fileName) => {
      const fields = readFields(fs.readFileSync(path.join(SPRINTS_DIR, fileName), 'utf8'));
      return {
        fileName,
        number: Number(fields.sprint),
        goal: fields.goal || '',
        status: fields.status || '',
        capacity: Number(fields.capacity) || 0,
        committedPoints: Number(fields.committed_points) || 0,
        completedPoints: Number(fields.completed_points) || 0,
        qaFails: Number(fields.qa_fails) || 0,
        securityFails: Number(fields.security_fails) || 0,
        started: fields.started || '',
        ended: fields.ended || '',
      };
    });
}

// The sprint that is running now, or undefined between sprints.
function activeSprint(sprints) {
  return sprints.find((sprint) => sprint.status === 'active');
}

// Velocity is the average number of points completed in the last three closed sprints.
function averageVelocity(sprints) {
  const closed = sprints.filter((sprint) => sprint.status === 'closed').slice(-3);
  if (closed.length === 0) return null;
  const total = closed.reduce((sum, sprint) => sum + sprint.completedPoints, 0);
  return Math.round(total / closed.length);
}

// Change one "name: value" field at the top of a story or sprint file.
// The field is added if the file does not have it yet.
function setField(text, name, value) {
  const lines = text.split(/\r?\n/);
  const end = lines.indexOf('---', 1);
  for (let i = 1; i < end; i++) {
    if (lines[i].startsWith(`${name}:`)) {
      lines[i] = `${name}: ${value}`.trimEnd();
      return lines.join('\n');
    }
  }
  lines.splice(end, 0, `${name}: ${value}`.trimEnd());
  return lines.join('\n');
}

// Add a line at the end of a "## Heading" section of a story or sprint file.
function addToSection(text, heading, newLine) {
  const lines = text.trimEnd().split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start === -1) return `${lines.join('\n')}\n\n## ${heading}\n\n${newLine}\n`;
  let end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  if (end === -1) end = lines.length;
  // Step back over blank lines so the new line joins the section's existing lines.
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === '') insertAt--;
  const before = lines.slice(0, insertAt);
  if (insertAt === start + 1) before.push('');
  const after = lines.slice(end);
  return [...before, newLine, ...(after.length ? ['', ...after] : [])].join('\n') + '\n';
}

function today() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

// Return a list of rule violations. An empty list means the board is valid.
function checkStories(stories, sprints = loadSprints()) {
  const problems = [];
  const current = activeSprint(sprints);
  if (sprints.filter((sprint) => sprint.status === 'active').length > 1) {
    problems.push('scrum/sprints/: more than one sprint is active. Only one sprint runs at a time.');
  }
  const seenIds = {};
  const laneValues = LANES.map((lane) => lane[0]);

  for (const story of stories) {
    const where = `scrum/backlog/${story.fileName}`;

    if (!story.id || !story.title || !story.status) {
      problems.push(`${where}: the id, title, and status fields are all required.`);
      continue;
    }
    if (!story.fileName.toUpperCase().startsWith(story.id.toUpperCase())) {
      problems.push(`${where}: the file name should start with the story id "${story.id}".`);
    }
    if (seenIds[story.id]) {
      problems.push(`${where}: the id "${story.id}" is already used by ${seenIds[story.id]}.`);
    }
    seenIds[story.id] = where;

    if (!laneValues.includes(story.status)) {
      problems.push(`${where}: status "${story.status}" is not a lane. Use one of: ${laneValues.join(', ')}.`);
    }
    for (const field of ['qa_signoff', 'security_signoff']) {
      if (!SIGNOFF_VALUES.includes(story[field])) {
        problems.push(`${where}: ${field} must be pending, pass, or fail.`);
      }
    }

    // The Definition of Done: both testers must have passed the story.
    if (story.status === 'done') {
      if (story.qa_signoff !== 'pass') {
        problems.push(`${where}: cannot be "done" until the QA & Accessibility Tester passes it (qa_signoff: pass).`);
      }
      if (story.security_signoff !== 'pass') {
        problems.push(`${where}: cannot be "done" until the Security Tester passes it (security_signoff: pass).`);
      }
    }
    // Sprint rules: work happens only inside the current sprint.
    if (story.refined && !['yes', 'no'].includes(story.refined)) {
      problems.push(`${where}: refined must be yes or no.`);
    }
    if (story.accepted && !['pending', 'yes', 'no'].includes(story.accepted)) {
      problems.push(`${where}: accepted must be pending, yes, or no.`);
    }
    if (SPRINT_LANES.includes(story.status) && (!current || Number(story.sprint) !== current.number)) {
      problems.push(
        `${where}: status "${story.status}" is only for stories in the current sprint. ` +
          'A story enters a sprint through sprint planning (node scrum/scripts/sprint.js start), not by editing its status.'
      );
    }
    if (story.status === 'backlog' && story.sprint) {
      problems.push(`${where}: a story in the product backlog cannot have a sprint number. Clear the sprint field.`);
    }

    // Security review comes after QA.
    if (story.status === 'security-review' && story.qa_signoff !== 'pass') {
      problems.push(`${where}: cannot enter "security-review" until QA passes it (qa_signoff: pass).`);
    }
  }
  return problems;
}

// ---- Building BOARD.md and board.html ----

// Sort stories inside a lane by priority (1 first), then by id.
function byPriority(a, b) {
  const first = Number(a.priority) || 999;
  const second = Number(b.priority) || 999;
  return first - second || String(a.id).localeCompare(String(b.id));
}

function storiesInLane(stories, laneValue) {
  return stories.filter((story) => story.status === laneValue).sort(byPriority);
}

function buildMarkdown(stories) {
  const out = ['# Kanban board', '', '_Generated by `scrum/scripts/board.js`. Do not edit by hand._', ''];
  for (const [laneValue, laneName] of LANES) {
    const cards = storiesInLane(stories, laneValue);
    out.push(`## ${laneName} (${cards.length})`, '');
    if (cards.length === 0) out.push('_Empty_');
    for (const story of cards) {
      out.push(
        `- **[${story.id}](backlog/${story.fileName})** ${story.title} ` +
          `(priority ${story.priority || '-'}, ${story.points || '-'} pts, ` +
          `QA: ${story.qa_signoff}, Security: ${story.security_signoff})`
      );
    }
    out.push('');
  }
  return out.join('\n');
}

// Make text safe to place inside HTML.
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// This code runs in the browser, inside board.html. It reads the status that
// board-status.js provides and keeps the "working now" strip up to date.
function liveStripScript() {
  const strip = document.getElementById('now');
  const label = document.getElementById('now-text');
  const status = window.BOARD_STATUS;

  function timeAgo(timestamp) {
    const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
    if (seconds < 60) return seconds + ' sec ago';
    return Math.floor(seconds / 60) + ' min ago';
  }

  function render() {
    if (!status || status.state !== 'working') {
      strip.className = 'now idle';
      label.textContent = 'The team is idle. Type /work-story in Claude Code to start a story.';
      return;
    }
    const active = status.active;
    const who = active ? window.ROLE_NAMES[active.agent] || active.agent : 'Product Owner';
    let text = who + ' is working';
    if (active && active.story) text += ' on ' + active.story;
    if (active) text += ' (started ' + timeAgo(active.since) + ')';
    if (status.lastAction) {
      const actor = status.lastAction.agent;
      const byOther = active && actor && actor !== active.agent;
      text += '. Last action' + (byOther ? ' (' + (window.ROLE_NAMES[actor] || actor) + ')' : '') + ': ';
      text += status.lastAction.text + ', ' + timeAgo(status.lastActionAt) + '.';
    }

    // A long silence usually means Claude Code is waiting for the student.
    const quiet = Date.now() - status.lastActionAt > 2 * 60 * 1000;
    if (quiet) text += ' No activity for a while: check the chat in case it is waiting for your approval.';
    strip.className = quiet ? 'now quiet' : 'now working';
    label.textContent = text;
  }

  render();
  setInterval(render, 1000);
}

function buildHtml(stories, sprints) {
  const current = activeSprint(sprints);
  const sprintLine = current
    ? `Sprint ${current.number}: ${escapeHtml(current.goal)} (${current.committedPoints} points committed)`
    : 'No sprint is running. Type /plan-sprint in Claude Code to start one.';
  const columns = LANES.map(([laneValue, laneName]) => {
    const laneStories = storiesInLane(stories, laneValue);
    const cards = laneStories
      .map(
        (story) => `
        <li class="card">
          <a href="backlog/${encodeURIComponent(story.fileName)}">${escapeHtml(story.id)}</a>
          <p>${escapeHtml(story.title)}</p>
          <p class="meta">Priority ${escapeHtml(story.priority || '-')} &middot; ${escapeHtml(story.points || '-')} pts${story.sprint ? ` &middot; Sprint ${escapeHtml(story.sprint)}` : ''}</p>
          <p class="meta">
            <span class="signoff ${escapeHtml(story.qa_signoff)}">QA: ${escapeHtml(story.qa_signoff)}</span>
            <span class="signoff ${escapeHtml(story.security_signoff)}">Security: ${escapeHtml(story.security_signoff)}</span>
          </p>
        </li>`
      )
      .join('');
    return `
      <section class="lane" aria-labelledby="lane-${laneValue}">
        <h2 id="lane-${laneValue}">${escapeHtml(laneName)} <span class="count">(${laneStories.length})</span></h2>
        <ul>${cards || '<li class="empty">Empty</li>'}</ul>
      </section>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!-- Reload every 5 seconds so the board follows the team as stories move. -->
  <meta http-equiv="refresh" content="5">
  <title>Kanban board</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1rem; background: #f3f4f6; color: #111827; }
    h1 { font-size: 1.4rem; }
    .now { display: flex; align-items: center; gap: 0.6rem; padding: 0.6rem 0.8rem; border-radius: 8px; background: #e5e7eb; margin: 0 0 1rem; }
    .now.working { background: #dbeafe; }
    .now.quiet { background: #fef3c7; }
    .dot { flex: none; width: 0.7rem; height: 0.7rem; border-radius: 50%; background: #6b7280; }
    .working .dot { background: #1d4ed8; animation: pulse 1.2s ease-in-out infinite; }
    .quiet .dot { background: #b45309; }
    @keyframes pulse { 50% { opacity: 0.25; } }
    @media (prefers-reduced-motion: reduce) { .working .dot { animation: none; } }
    .board { display: flex; gap: 0.75rem; align-items: flex-start; overflow-x: auto; }
    .lane { flex: 1 0 12rem; background: #e5e7eb; border-radius: 8px; padding: 0.5rem; }
    .lane h2 { font-size: 1rem; margin: 0.25rem 0.25rem 0.5rem; }
    .count { font-weight: normal; color: #374151; }
    ul { list-style: none; margin: 0; padding: 0; }
    .card { background: #ffffff; border-radius: 6px; padding: 0.6rem; margin-bottom: 0.5rem; box-shadow: 0 1px 2px rgba(0,0,0,0.15); }
    .card a { font-weight: bold; color: #1d4ed8; }
    .card p { margin: 0.3rem 0 0; }
    .meta { font-size: 0.8rem; color: #374151; }
    .signoff { display: inline-block; padding: 0 0.4rem; border-radius: 4px; background: #e5e7eb; }
    .signoff.pass { background: #bbf7d0; }
    .signoff.fail { background: #fecaca; }
    .empty { color: #4b5563; font-size: 0.85rem; padding: 0.4rem; }
  </style>
</head>
<body>
  <h1>Kanban board</h1>
  <p><a href="stories.html">Stories</a> &middot; <a href="sprints.html">Sprints and velocity</a> &middot; <a href="guide.html">Guide</a></p>
  <p><strong>${sprintLine}</strong></p>
  <p id="now" class="now idle"><span class="dot" aria-hidden="true"></span><span id="now-text">The team is idle.</span></p>
  <main class="board">${columns}
  </main>
  <!-- board-status.js is rewritten by scrum/scripts/board.js as the agents work. -->
  <script src="board-status.js"></script>
  <script>
    window.ROLE_NAMES = ${JSON.stringify(ROLE_NAMES)};
    (${liveStripScript.toString()})();
  </script>
</body>
</html>
`;
}

// Write a file only when its content changed, so files are not touched needlessly.
function writeIfChanged(filePath, content) {
  const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
  if (current !== content) fs.writeFileSync(filePath, content);
}

function buildBoard(stories) {
  const sprints = loadSprints();
  writeIfChanged(path.join(KIT_DIR, 'BOARD.md'), buildMarkdown(stories));
  writeIfChanged(path.join(KIT_DIR, 'board.html'), buildHtml(stories, sprints));
  writeIfChanged(
    path.join(KIT_DIR, 'sprints.html'),
    require('./sprints-page.js').buildSprintsHtml(stories, sprints, LANES, averageVelocity(sprints))
  );
  // The stories page is built by its own file to keep this one shorter.
  writeIfChanged(path.join(KIT_DIR, 'stories.html'), require('./stories-page.js').buildStoriesHtml(stories, LANES));
}

function printProblems(problems) {
  console.error('The board has problems that must be fixed:');
  for (const problem of problems) console.error(`  - ${problem}`);
}

// ---- Live status: who is working right now ----

function readStatus() {
  try {
    const text = fs.readFileSync(STATUS_FILE, 'utf8');
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch (error) {
    return {}; // No status yet, or the file was mid-write. Start fresh.
  }
}

function writeStatus(status) {
  const text =
    '// Generated by scrum/scripts/board.js while the agents work. Do not edit by hand.\n' +
    `window.BOARD_STATUS = ${JSON.stringify(status, null, 2)};\n`;
  fs.writeFileSync(STATUS_FILE, text);
}

function shorten(text, maxLength) {
  const oneLine = String(text || '').replace(/\s+/g, ' ').trim();
  return oneLine.length > maxLength ? oneLine.slice(0, maxLength - 3) + '...' : oneLine;
}

// Turn a tool call into a few plain words, such as "editing js/app.js".
function describeAction(toolName, toolInput) {
  const input = toolInput || {};
  const file = input.file_path ? path.relative(PROJECT_DIR, input.file_path).replace(/\\/g, '/') : 'a file';
  if (toolName === 'Read') return `reading ${file}`;
  if (toolName === 'Edit' || toolName === 'MultiEdit') return `editing ${file}`;
  if (toolName === 'Write') return `writing ${file}`;
  if (toolName === 'Bash') return `running "${shorten(input.description || input.command, 60)}"`;
  if (toolName === 'Grep' || toolName === 'Glob') return 'searching the project';
  if (isHandOff(toolName)) return `handing off to the ${ROLE_NAMES[input.subagent_type] || 'sub-agent'}`;
  return `using ${toolName}`;
}

// The Product Owner starts a sub-agent with the "Agent" tool (called "Task" in older versions).
function isHandOff(toolName) {
  return toolName === 'Agent' || toolName === 'Task';
}

// Record what just happened so that board.html can show it.
//
// Claude Code starts each sub-agent in the background, so the hand-off itself
// returns straight away. We learn who is working from three things instead:
//   - "SubagentStart" and "SubagentStop" events
//   - the agent_id and agent_type fields, which Claude Code adds to every
//     action a sub-agent takes (they are missing on Product Owner actions)
function updateStatus(event) {
  const now = Date.now();
  const eventName = event.hook_event_name;
  const toolName = event.tool_name;
  const status = readStatus();
  const fromSubAgent = Boolean(event.agent_id);

  // "Stop" means the Product Owner finished its turn. If a sub-agent is still
  // running in the background, the team is not idle yet.
  if (eventName === 'Stop') {
    if (status.active) {
      status.lastActionAt = now;
      writeStatus(status);
    } else {
      writeStatus({ state: 'idle', lastActionAt: now });
    }
    return;
  }

  status.state = 'working';

  if (eventName === 'SubagentStop') {
    delete status.active; // The sub-agent has handed the story back.
    status.lastAction = { agent: 'product-owner', text: 'reviewing what came back' };
    status.lastActionAt = now;
    writeStatus(status);
    return;
  }

  // The Product Owner is handing off: remember which story it is about.
  if (!fromSubAgent && isHandOff(toolName) && eventName === 'PreToolUse') {
    const input = event.tool_input || {};
    const story = `${input.description || ''} ${input.prompt || ''}`.match(/US-\d+/i);
    status.active = {
      agent: input.subagent_type || 'sub-agent',
      story: story ? story[0].toUpperCase() : '',
      since: now,
    };
  }

  // A sub-agent started or acted: make sure the board names the right one.
  if ((fromSubAgent || eventName === 'SubagentStart') && event.agent_type) {
    if (!status.active || status.active.agent !== event.agent_type) {
      status.active = { agent: event.agent_type, story: '', since: now };
    }
  }

  if (eventName === 'PreToolUse') {
    status.lastAction = {
      agent: fromSubAgent ? event.agent_type : 'product-owner',
      text: describeAction(toolName, event.tool_input),
    };
  }
  status.lastActionAt = now;
  writeStatus(status);
}

// Claude Code sends details of the action as JSON on standard input.
function readHookEvent() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch (error) {
    return {};
  }
}

// ---- Run the command that was asked for ----

function main() {

  const command = process.argv[2] || 'build';

  if (command === 'hook') {
    const event = readHookEvent();
    try {
      updateStatus(event);
    } catch (error) {
      // The live strip is a convenience. Never let it interrupt the team's work.
    }

    const stories = loadStories();
    buildBoard(stories);

    // After a file edit, check the board rules. Exit code 2 sends the problems
    // back to the agent so that it corrects the story file.
    const wasFileEdit =
      event.hook_event_name === 'PostToolUse' && ['Edit', 'Write', 'MultiEdit'].includes(event.tool_name);
    const problems = wasFileEdit ? checkStories(stories) : [];
    if (problems.length > 0) {
      printProblems(problems);
      process.exit(2);
    }
  } else {
    const stories = loadStories();
    const problems = checkStories(stories);
    if (command !== 'check') buildBoard(stories);
    if (problems.length > 0) {
      printProblems(problems);
      process.exit(1);
    }
    console.log(
      command === 'check'
        ? `Board is valid: ${stories.length} stories.`
        : `Board rebuilt: ${stories.length} stories. Open scrum/board.html in a browser, or read scrum/BOARD.md.`
    );
  }
}

// Run main() only when this file is started directly, not when server.js loads it.
if (require.main === module) main();

module.exports = {
  KIT_DIR,
  PROJECT_DIR,
  BACKLOG_DIR,
  SPRINTS_DIR,
  LANES,
  loadStories,
  loadSprints,
  activeSprint,
  averageVelocity,
  checkStories,
  buildBoard,
  byPriority,
  setField,
  addToSection,
  today,
  escapeHtml,
};
