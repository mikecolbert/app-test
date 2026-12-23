#!/usr/bin/env node
// A small local web server for the project. It needs only Node.js.
//
//   node scrum/scripts/server.js
//
// Then open the address it prints. It serves the project's pages (stories.html,
// board.html, and the app itself) and lets stories.html add a story, delete a
// story, and change a story's priority by editing the files in backlog/.
// Stories that are in a sprint cannot be changed from the page.
//
// It listens only on this computer (127.0.0.1), so nobody else on the
// network can reach it. Press Ctrl+C to stop it.

const http = require('http');
const fs = require('fs');
const path = require('path');
const board = require('./board.js');

const FIRST_PORT = Number(process.env.PORT) || 4173;
const DELETED_DIR = path.join(board.BACKLOG_DIR, '_deleted');
const MAX_BODY_BYTES = 100 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// ---- Small helpers ----

// An error whose message is safe to show to the person using the page.
class UserError extends Error {}

function today() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

// Collapse text onto one line and limit its length.
function oneLine(value, maxLength) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function wholeNumber(value, min, max, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new UserError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

// The stories as the page needs them, in board order.
function storiesForPage() {
  return board
    .loadStories()
    .sort(board.byPriority)
    .map((story) => ({
      id: story.id || story.fileName,
      title: story.title || '(no title)',
      status: story.status || '',
      priority: story.priority || '',
      points: story.points || '',
      sprint: story.sprint || '',
      refined: story.refined || 'no',
      userStory: story.userStory,
      criteria: story.criteria,
    }));
}

function findStory(id) {
  const story = board.loadStories().find((candidate) => candidate.id === id);
  if (!story) throw new UserError(`There is no story with the id ${id}.`);
  return story;
}

// The student may change the product backlog, but not a story that is in a sprint.
function refuseIfInSprint(story) {
  if (story.sprint) {
    throw new UserError(`${story.id} belongs to Sprint ${story.sprint}, so it cannot be changed from this page.`);
  }
}

// The next unused id. Deleted stories count, so an id is never reused.
function nextStoryId() {
  const names = fs.readdirSync(board.BACKLOG_DIR);
  if (fs.existsSync(DELETED_DIR)) names.push(...fs.readdirSync(DELETED_DIR));
  let highest = 0;
  for (const name of names) {
    const match = name.match(/^US-(\d+)/i);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `US-${String(highest + 1).padStart(3, '0')}`;
}

// ---- The three changes the stories page can make ----

function addStory(input) {
  const title = oneLine(input.title, 120);
  const userStory = oneLine(input.userStory, 1000);
  if (!title) throw new UserError('A story needs a title.');
  if (!userStory) throw new UserError('A story needs its user story text.');
  const priority = wholeNumber(input.priority, 1, 999, 'Priority');
  const points = wholeNumber(input.points, 1, 100, 'Points');
  const criteria = (Array.isArray(input.criteria) ? input.criteria : [])
    .map((line) => oneLine(line, 500))
    .filter((line) => line !== '')
    .slice(0, 20);

  const id = nextStoryId();
  // "Add a search box" becomes "add-a-search-box" for the file name.
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'story';
  const criteriaLines = criteria.length > 0 ? criteria.map((line) => `- [ ] ${line}`) : ['- [ ] To be written.'];

  const text = [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    'status: backlog',
    `priority: ${priority}`,
    `points: ${points}`,
    'refined: no',
    'sprint:',
    'qa_signoff: pending',
    'security_signoff: pending',
    'accepted: pending',
    '---',
    '',
    '## User story',
    '',
    userStory,
    '',
    '## Acceptance criteria',
    '',
    ...criteriaLines,
    '',
    '## Activity log',
    '',
    `- ${today()}: Added by the student from the stories page.`,
    '',
  ].join('\n');

  // The "wx" flag refuses to overwrite a file that already exists.
  fs.writeFileSync(path.join(board.BACKLOG_DIR, `${id}-${slug}.md`), text, { flag: 'wx' });
  return id;
}

function changePriority(id, input) {
  const story = findStory(id);
  refuseIfInSprint(story);
  const priority = wholeNumber(input.priority, 1, 999, 'Priority');
  const filePath = path.join(board.BACKLOG_DIR, story.fileName);
  let text = fs.readFileSync(filePath, 'utf8');

  if (/^priority:.*$/m.test(text)) {
    text = text.replace(/^priority:.*$/m, `priority: ${priority}`);
  } else {
    text = text.replace(/^status:.*$/m, (statusLine) => `${statusLine}\npriority: ${priority}`);
  }
  // The Activity log is the last section, so a new entry goes at the end of the file.
  text = `${text.trimEnd()}\n- ${today()}: The student changed the priority from ${story.priority || 'none'} to ${priority}.\n`;
  fs.writeFileSync(filePath, text);
}

// Deleting moves the file to backlog/_deleted so that it can be restored.
function deleteStory(id) {
  const story = findStory(id);
  refuseIfInSprint(story);
  fs.mkdirSync(DELETED_DIR, { recursive: true });
  fs.renameSync(path.join(board.BACKLOG_DIR, story.fileName), path.join(DELETED_DIR, story.fileName));
}

// ---- Answering requests ----

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, { 'Content-Type': CONTENT_TYPES['.json'], 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        reject(new UserError('That is too much text.'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (error) {
        reject(new UserError('The request was not valid JSON.'));
      }
    });
    request.on('error', reject);
  });
}

// Only this server's own pages may change stories. This stops some other
// website open in the browser from sending requests to this server.
function isTrustedRequest(request, port) {
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowedHosts.includes(request.headers.host)) return false;
  if (request.method === 'GET') return true;
  const origin = request.headers.origin;
  if (origin && !allowedHosts.map((host) => `http://${host}`).includes(origin)) return false;
  return String(request.headers['content-type'] || '').startsWith('application/json');
}

async function handleApi(request, response, urlPath) {
  if (request.method === 'GET' && urlPath === '/api/stories') {
    return sendJson(response, 200, { stories: storiesForPage() });
  }
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Not allowed.' });

  const input = await readJsonBody(request);
  let created;
  const storyAction = urlPath.match(/^\/api\/stories\/(US-\d+)\/(priority|delete)$/);

  if (urlPath === '/api/stories') {
    created = addStory(input);
  } else if (storyAction && storyAction[2] === 'priority') {
    changePriority(storyAction[1], input);
  } else if (storyAction && storyAction[2] === 'delete') {
    deleteStory(storyAction[1]);
  } else {
    return sendJson(response, 404, { error: 'Not found.' });
  }

  // Keep BOARD.md, board.html, and stories.html in step with the change.
  board.buildBoard(board.loadStories());
  return sendJson(response, 200, { created, stories: storiesForPage() });
}

// Send a file from the project folder, such as stories.html or css/styles.css.
function serveFile(response, urlPath) {
  const relativePath = decodeURIComponent(urlPath).replace(/^\/+/, '');
  const parts = relativePath.split(/[\\/]/);
  // Refuse hidden files and folders (such as .claude) and any attempt to leave the project folder.
  if (parts.some((part) => part.startsWith('.') || part === '')) return sendJson(response, 404, { error: 'Not found.' });
  const filePath = path.join(board.PROJECT_DIR, ...parts);
  if (!filePath.startsWith(board.PROJECT_DIR + path.sep)) return sendJson(response, 404, { error: 'Not found.' });
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return sendJson(response, 404, { error: 'Not found.' });

  const contentType = CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(response);
}

function startServer(port, attemptsLeft) {
  const server = http.createServer(async (request, response) => {
    try {
      const urlPath = request.url.split('?')[0];
      if (!isTrustedRequest(request, port)) return sendJson(response, 403, { error: 'Not allowed.' });
      if (urlPath.startsWith('/api/')) return await handleApi(request, response, urlPath);
      if (request.method !== 'GET') return sendJson(response, 405, { error: 'Not allowed.' });
      if (urlPath === '/') {
        response.writeHead(302, { Location: '/scrum/stories.html' });
        return response.end();
      }
      return serveFile(response, urlPath);
    } catch (error) {
      if (error instanceof UserError) return sendJson(response, 400, { error: error.message });
      console.error(error);
      return sendJson(response, 500, { error: 'Something went wrong on the server. See the terminal for details.' });
    }
  });

  // If the port is already taken, try the next one a few times.
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE' && attemptsLeft > 0) return startServer(port + 1, attemptsLeft - 1);
    console.error(`Could not start the server: ${error.message}`);
    process.exit(1);
  });

  server.listen(port, '127.0.0.1', () => {
    board.buildBoard(board.loadStories());
    console.log('The project server is running. Open one of these in your browser:');
    console.log(`  Stories: http://localhost:${port}/scrum/stories.html`);
    console.log(`  Board:   http://localhost:${port}/scrum/board.html`);
    console.log(`  Sprints: http://localhost:${port}/scrum/sprints.html`);
    console.log('Press Ctrl+C to stop it.');
  });
}

startServer(FIRST_PORT, 10);
