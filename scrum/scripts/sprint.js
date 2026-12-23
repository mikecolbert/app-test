#!/usr/bin/env node
// Sprint commands for the AI product team kit. It needs only Node.js.
//
// The Product Owner runs these so that the sprint rules and the arithmetic
// (points committed, points completed, velocity) are always applied the same way.
//
//   node scrum/scripts/sprint.js status
//   node scrum/scripts/sprint.js start --capacity 8 --goal "What this sprint achieves" US-003 US-004
//   node scrum/scripts/sprint.js remove US-004 "Why it is leaving the sprint"
//   node scrum/scripts/sprint.js accept US-003
//   node scrum/scripts/sprint.js reject US-003 "Why the student rejected it"
//   node scrum/scripts/sprint.js close
//   node scrum/scripts/sprint.js cancel "Why the sprint is being cancelled"

const fs = require('fs');
const path = require('path');
const board = require('./board.js');

// An error whose message explains a broken sprint rule.
class RuleError extends Error {}

function fail(message) {
  throw new RuleError(message);
}

// ---- Reading and changing files ----

function storyPath(story) {
  return path.join(board.BACKLOG_DIR, story.fileName);
}

function sprintPath(sprint) {
  return path.join(board.SPRINTS_DIR, sprint.fileName);
}

// Change fields in a story file and add one line to its Activity log.
function updateStory(story, fields, logLine) {
  let text = fs.readFileSync(storyPath(story), 'utf8');
  for (const [name, value] of Object.entries(fields)) text = board.setField(text, name, value);
  text = board.addToSection(text, 'Activity log', `- ${board.today()}: ${logLine}`);
  fs.writeFileSync(storyPath(story), text);
}

// Change fields in a sprint file and, optionally, add a line to one of its sections.
function updateSprint(sprint, fields, heading, line) {
  let text = fs.readFileSync(sprintPath(sprint), 'utf8');
  for (const [name, value] of Object.entries(fields)) text = board.setField(text, name, value);
  if (heading) text = board.addToSection(text, heading, line);
  fs.writeFileSync(sprintPath(sprint), text);
}

function points(story) {
  return Number(story.points) || 0;
}

function describe(story) {
  return `${story.id} (${points(story)} pts): ${story.title}`;
}

function findStory(stories, id) {
  const story = stories.find((candidate) => candidate.id === String(id).toUpperCase());
  if (!story) fail(`There is no story with the id ${id}.`);
  return story;
}

function requireActiveSprint(sprints) {
  const sprint = board.activeSprint(sprints);
  if (!sprint) fail('No sprint is running. Start one with sprint planning first.');
  return sprint;
}

function storiesInSprint(stories, sprint) {
  return stories.filter((story) => Number(story.sprint) === sprint.number);
}

// Send a story back to the product backlog and add its rework counts to the sprint's totals.
function returnToBacklog(story, sprint, extraFields, logLine) {
  const fresh = board.loadSprints().find((candidate) => candidate.number === sprint.number);
  updateSprint(sprint, {
    qa_fails: fresh.qaFails + (Number(story.qa_fails) || 0),
    security_fails: fresh.securityFails + (Number(story.security_fails) || 0),
  });
  updateStory(
    story,
    {
      status: 'backlog',
      sprint: '',
      qa_signoff: 'pending',
      security_signoff: 'pending',
      accepted: 'pending',
      qa_fails: 0,
      security_fails: 0,
      ...extraFields,
    },
    logLine
  );
}

// ---- The commands ----

function showStatus() {
  const stories = board.loadStories();
  const sprints = board.loadSprints();
  const sprint = board.activeSprint(sprints);

  if (sprint) {
    const inSprint = storiesInSprint(stories, sprint);
    const done = inSprint.filter((story) => story.status === 'done');
    console.log(`Sprint ${sprint.number} is running. Goal: ${sprint.goal}`);
    console.log(`Capacity ${sprint.capacity} points. Committed ${sprint.committedPoints} points.`);
    console.log(`Done so far: ${done.reduce((sum, story) => sum + points(story), 0)} points.`);
    for (const story of inSprint.sort(board.byPriority)) {
      const acceptance = story.status === 'done' ? `, accepted: ${story.accepted || 'pending'}` : '';
      console.log(`  ${describe(story)} [${story.status}${acceptance}]`);
    }
  } else {
    console.log('No sprint is running.');
  }

  const finished = sprints.filter((candidate) => candidate.status === 'closed');
  console.log('');
  if (finished.length === 0) {
    console.log('No sprints have been closed yet, so there is no velocity to plan from.');
  } else {
    console.log('Closed sprints (committed -> completed):');
    for (const past of finished) {
      console.log(`  Sprint ${past.number}: ${past.committedPoints} -> ${past.completedPoints} points`);
    }
    console.log(`Average velocity (last ${Math.min(3, finished.length)}): ${board.averageVelocity(sprints)} points.`);
    console.log('Suggest this as the capacity for the next sprint.');
  }

  const ready = stories.filter((story) => story.status === 'backlog' && story.refined === 'yes');
  const notReady = stories.filter((story) => story.status === 'backlog' && story.refined !== 'yes');
  console.log('');
  console.log(`Product backlog: ${ready.length} refined and ready for a sprint, ${notReady.length} still to refine.`);
  for (const story of ready.sort(board.byPriority)) console.log(`  ready:  ${describe(story)} [priority ${story.priority || '-'}]`);
  for (const story of notReady.sort(board.byPriority)) console.log(`  refine: ${describe(story)} [priority ${story.priority || '-'}]`);
}

function startSprint(args) {
  // Pick out --capacity and --goal; everything else is a story id.
  let capacity;
  let goal = '';
  const ids = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--capacity') capacity = Number(args[++i]);
    else if (args[i] === '--goal') goal = String(args[++i] || '').replace(/\s+/g, ' ').trim();
    else ids.push(args[i]);
  }

  const stories = board.loadStories();
  const sprints = board.loadSprints();
  if (board.activeSprint(sprints)) fail('A sprint is already running. Close it with a sprint review before starting another.');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) fail('Give the sprint a capacity in points, for example: --capacity 8');
  if (!goal) fail('Give the sprint a goal, for example: --goal "Visitors can compare bottle colours"');
  if (ids.length === 0) fail('Name at least one story to commit to.');

  const chosen = [...new Set(ids.map((id) => id.toUpperCase()))].map((id) => findStory(stories, id));
  for (const story of chosen) {
    if (story.status !== 'backlog') fail(`${story.id} is not in the product backlog (its status is "${story.status}").`);
    if (story.refined !== 'yes') fail(`${story.id} has not been refined yet. Refine it before committing to it.`);
    if (points(story) < 1) fail(`${story.id} has no point estimate. Refine it before committing to it.`);
  }
  const committed = chosen.reduce((sum, story) => sum + points(story), 0);
  if (committed > capacity) {
    fail(`These stories add up to ${committed} points, which is more than the capacity of ${capacity}. Take a story out.`);
  }

  const number = sprints.reduce((highest, sprint) => Math.max(highest, sprint.number), 0) + 1;
  const fileName = `sprint-${String(number).padStart(2, '0')}.md`;
  const text = [
    '---',
    `sprint: ${number}`,
    `goal: ${goal}`,
    'status: active',
    `capacity: ${capacity}`,
    `committed_points: ${committed}`,
    'completed_points: 0',
    'qa_fails: 0',
    'security_fails: 0',
    `started: ${board.today()}`,
    'ended:',
    '---',
    '',
    '## Committed stories',
    '',
    ...chosen.map((story) => `- ${describe(story)}`),
    '',
    '## Changes during the sprint',
    '',
    '## Review',
    '',
    '## Retrospective',
    '',
  ].join('\n');

  fs.mkdirSync(board.SPRINTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(board.SPRINTS_DIR, fileName), text, { flag: 'wx' });
  for (const story of chosen) {
    updateStory(
      story,
      { status: 'ready', sprint: number, accepted: 'pending', qa_fails: 0, security_fails: 0 },
      `Committed to Sprint ${number}. Moved to the Sprint Backlog.`
    );
  }
  console.log(`Sprint ${number} started with ${chosen.length} stories and ${committed} of ${capacity} points committed.`);
  console.log(`Goal: ${goal}`);
}

function removeStory(id, reason) {
  const stories = board.loadStories();
  const sprint = requireActiveSprint(board.loadSprints());
  const story = findStory(stories, id);
  if (Number(story.sprint) !== sprint.number) fail(`${story.id} is not in Sprint ${sprint.number}.`);
  if (story.status === 'done') fail(`${story.id} is already done. Accept or reject it at the sprint review instead.`);
  if (!reason) fail('Give the reason the story is leaving the sprint. It is recorded in the sprint file.');

  returnToBacklog(story, sprint, {}, `Removed from Sprint ${sprint.number}: ${reason}`);
  updateSprint(sprint, {}, 'Changes during the sprint', `- ${board.today()}: ${describe(story)} was removed. Reason: ${reason}`);
  console.log(`${story.id} was removed from Sprint ${sprint.number} and returned to the product backlog.`);
}

function decide(id, accepted, reason) {
  const stories = board.loadStories();
  const sprint = requireActiveSprint(board.loadSprints());
  const story = findStory(stories, id);
  if (Number(story.sprint) !== sprint.number) fail(`${story.id} is not in Sprint ${sprint.number}.`);
  if (story.status !== 'done') fail(`${story.id} is not done yet, so there is nothing to accept or reject.`);

  if (accepted) {
    updateStory(story, { accepted: 'yes' }, 'Accepted by the student at the sprint review.');
    updateSprint(sprint, {}, 'Review', `- ${describe(story)} was accepted.`);
    console.log(`${story.id} was accepted. Its ${points(story)} points will count toward velocity.`);
  } else {
    if (!reason) fail('Give the reason the student rejected the story. It is recorded for the next refinement.');
    // A rejected story needs refining again so that the reason is built into its criteria.
    returnToBacklog(story, sprint, { refined: 'no' }, `Rejected by the student at the sprint review: ${reason}`);
    updateSprint(sprint, {}, 'Review', `- ${describe(story)} was rejected. 0 points. Reason: ${reason}`);
    console.log(`${story.id} was rejected and returned to the product backlog. It earns 0 points.`);
  }
}

// End the sprint. With a reason, the sprint is cancelled and does not count toward velocity.
function endSprint(cancelReason) {
  const stories = board.loadStories();
  const sprint = requireActiveSprint(board.loadSprints());
  const inSprint = storiesInSprint(stories, sprint);
  const cancelling = cancelReason !== undefined;
  if (cancelling && !cancelReason) fail('Give the reason the sprint is being cancelled.');

  const undecided = inSprint.filter((story) => story.status === 'done' && story.accepted !== 'yes');
  if (!cancelling && undecided.length > 0) {
    fail(
      `The student has not accepted or rejected: ${undecided.map((story) => story.id).join(', ')}. ` +
        'Ask them about each one before closing the sprint.'
    );
  }

  let completed = 0;
  for (const story of inSprint) {
    if (story.status === 'done' && story.accepted === 'yes') {
      completed += points(story);
    } else if (story.status === 'done') {
      // Only reachable when cancelling: the work stays done, but was never reviewed.
      updateSprint(sprint, {}, 'Review', `- ${describe(story)} was done but not reviewed before the sprint was cancelled.`);
    } else {
      returnToBacklog(story, sprint, {}, `Not finished in Sprint ${sprint.number}. Returned to the product backlog.`);
      updateSprint(sprint, {}, 'Review', `- ${describe(story)} was not finished. 0 points. Returned to the product backlog.`);
    }
  }

  // Add the rework counts of the stories that stayed in the sprint.
  const fresh = board.loadSprints().find((candidate) => candidate.number === sprint.number);
  const kept = inSprint.filter((story) => story.status === 'done');
  updateSprint(sprint, {
    status: cancelling ? 'cancelled' : 'closed',
    completed_points: completed,
    qa_fails: fresh.qaFails + kept.reduce((sum, story) => sum + (Number(story.qa_fails) || 0), 0),
    security_fails: fresh.securityFails + kept.reduce((sum, story) => sum + (Number(story.security_fails) || 0), 0),
    ended: board.today(),
  });
  if (cancelling) updateSprint(sprint, {}, 'Changes during the sprint', `- ${board.today()}: The sprint was cancelled. Reason: ${cancelReason}`);

  const sprints = board.loadSprints();
  if (cancelling) {
    console.log(`Sprint ${sprint.number} was cancelled. It does not count toward velocity.`);
  } else {
    console.log(`Sprint ${sprint.number} is closed: ${completed} of ${sprint.committedPoints} committed points completed.`);
    console.log(`Average velocity (last 3 closed sprints): ${board.averageVelocity(sprints)} points.`);
  }
}

// ---- Run the command that was asked for ----

function main() {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'status' || command === undefined) showStatus();
    else if (command === 'start') startSprint(args);
    else if (command === 'remove') removeStory(args[0], args.slice(1).join(' ').trim());
    else if (command === 'accept') decide(args[0], true);
    else if (command === 'reject') decide(args[0], false, args.slice(1).join(' ').trim());
    else if (command === 'close') endSprint();
    else if (command === 'cancel') endSprint(args.join(' ').trim());
    else fail(`Unknown command "${command}". Open scrum/scripts/sprint.js to see the list of commands.`);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    console.error(`Not done: ${error.message}`);
    process.exit(1);
  }
  // Keep the board and the pages in step with the change.
  board.buildBoard(board.loadStories());
}

main();
