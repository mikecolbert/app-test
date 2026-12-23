// Builds stories.html: a list of every user story in the backlog.
//
// Opened directly as a file, the page is read-only.
// Opened through the local server (node scrum/scripts/server.js), it can also
// add a story, delete a story, and change a story's priority.
//
// Those changes apply to the product backlog only. A story that is in a
// sprint is locked: the sprint backlog belongs to the team.

// This function runs in the browser, inside stories.html.
function storiesPageScript() {
  let stories = window.STORIES;
  let canEdit = false;
  const openStories = new Set(); // ids of the stories whose criteria are showing

  const list = document.getElementById('story-list');
  const message = document.getElementById('message');
  const addSection = document.getElementById('add-section');
  const readOnlyNote = document.getElementById('read-only-note');
  const form = document.getElementById('add-form');

  // Create an element. Text is always set with textContent, never as HTML,
  // so story text can never run as code in the page.
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function say(text, isError) {
    message.textContent = text;
    message.className = isError ? 'message error' : 'message';
  }

  // Lowest priority number first, then by id. The same order as the board.
  function sorted(items) {
    return items.slice().sort(function (a, b) {
      return (Number(a.priority) || 999) - (Number(b.priority) || 999) || String(a.id).localeCompare(String(b.id));
    });
  }

  async function callServer(method, url, body) {
    const response = await fetch(url, {
      method: method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The request failed.');
    return data;
  }

  async function changePriority(story, input) {
    try {
      const data = await callServer('POST', '/api/stories/' + story.id + '/priority', { priority: Number(input.value) });
      stories = data.stories;
      say(story.id + ' is now priority ' + input.value + '.');
      render();
    } catch (error) {
      say(error.message, true);
      input.value = story.priority;
    }
  }

  async function deleteStory(story) {
    const question =
      'Delete ' + story.id + ' "' + story.title + '"?\n\n' +
      'Its file is moved to the scrum/backlog/_deleted folder, so it can be restored later.';
    if (!window.confirm(question)) return;
    try {
      const data = await callServer('POST', '/api/stories/' + story.id + '/delete', {});
      stories = data.stories;
      say(story.id + ' was deleted.');
      render();
    } catch (error) {
      say(error.message, true);
    }
  }

  function buildStory(story) {
    const item = element('li', 'story');
    const isOpen = openStories.has(story.id);
    const criteriaId = 'criteria-' + story.id;

    // The heading row: a button that shows or hides the criteria, plus the status.
    const head = element('div', 'head');
    const toggle = element('button', 'toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.setAttribute('aria-controls', criteriaId);
    toggle.append(element('span', 'id', story.id), element('span', 'title', story.title));
    head.append(toggle);
    if (story.status === 'backlog' && story.refined !== 'yes') head.append(element('span', 'badge warn', 'Needs refinement'));
    if (story.sprint) head.append(element('span', 'badge', 'Sprint ' + story.sprint));
    head.append(element('span', 'badge ' + story.status, 'Status: ' + (window.LANE_NAMES[story.status] || story.status)));

    const text = element('p', 'text', story.userStory || 'No user story text yet.');

    const criteria = element('div', 'criteria');
    criteria.id = criteriaId;
    criteria.hidden = !isOpen;
    criteria.append(element('h3', '', 'Acceptance criteria'));
    if (story.criteria.length === 0) {
      criteria.append(element('p', '', 'None written yet.'));
    } else {
      const criteriaList = element('ul');
      story.criteria.forEach(function (criterion) {
        const line = element('li', criterion.done ? 'met' : '');
        line.append(element('strong', '', criterion.done ? 'Met: ' : 'To do: '), criterion.text);
        criteriaList.append(line);
      });
      criteria.append(criteriaList);
    }

    function toggleCriteria() {
      if (openStories.has(story.id)) openStories.delete(story.id);
      else openStories.add(story.id);
      render();
      document.querySelector('[aria-controls="' + criteriaId + '"]').focus();
    }
    toggle.addEventListener('click', function (event) {
      event.stopPropagation();
      toggleCriteria();
    });
    // Clicking anywhere on the card works too, except on its controls or while selecting text.
    item.addEventListener('click', function (event) {
      if (event.target.closest('button, input, label, a')) return;
      if (String(window.getSelection())) return;
      toggleCriteria();
    });

    // Priority and delete controls.
    const controls = element('div', 'controls');
    if (story.sprint) {
      // In a sprint: the student cannot change or delete it from here.
      controls.append(element('span', 'meta', 'Priority ' + (story.priority || '-')));
      controls.append(element('span', 'meta locked', 'Locked: this story belongs to a sprint.'));
    } else if (canEdit) {
      const label = element('label', '', 'Priority ');
      const input = element('input');
      input.type = 'number';
      input.min = 1;
      input.max = 999;
      input.value = story.priority || '';
      input.setAttribute('aria-label', 'Priority of ' + story.id + ' (1 is most important)');
      input.addEventListener('change', function () {
        changePriority(story, input);
      });
      label.append(input);
      const remove = element('button', 'delete', 'Delete');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Delete ' + story.id);
      remove.addEventListener('click', function () {
        deleteStory(story);
      });
      controls.append(label, remove);
    } else {
      controls.append(element('span', 'meta', 'Priority ' + (story.priority || '-')));
    }
    controls.append(element('span', 'meta', (story.points || '-') + ' pts'));

    item.append(head, text, criteria, controls);
    return item;
  }

  function render() {
    list.replaceChildren.apply(list, sorted(stories).map(buildStory));
    document.getElementById('count').textContent = '(' + stories.length + ')';
    if (stories.length === 0) list.append(element('li', 'empty', 'The backlog is empty.'));
    // Suggest the next free priority in the "add" form.
    const highest = stories.reduce(function (max, story) {
      return Math.max(max, Number(story.priority) || 0);
    }, 0);
    if (document.activeElement !== form.elements.priority) form.elements.priority.value = highest + 1;
  }

  // Pick up changes made by the agents, without disturbing someone who is typing.
  async function refresh() {
    const typing = document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
    if (typing) return;
    try {
      const data = await callServer('GET', '/api/stories');
      if (JSON.stringify(data.stories) !== JSON.stringify(stories)) {
        stories = data.stories;
        render();
      }
    } catch (error) {
      // The server was stopped. Keep showing the last known list.
    }
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const fields = form.elements;
    const newStory = {
      title: fields.title.value,
      userStory: fields.userStory.value,
      criteria: fields.criteria.value.split('\n'),
      priority: Number(fields.priority.value),
      points: Number(fields.points.value),
    };
    try {
      const data = await callServer('POST', '/api/stories', newStory);
      stories = data.stories;
      form.reset();
      say(data.created + ' was added to the backlog.');
      render();
    } catch (error) {
      say(error.message, true);
    }
  });

  async function start() {
    render();
    // Editing needs the local server. Check whether this page came from it.
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const data = await callServer('GET', '/api/stories');
        stories = data.stories;
        canEdit = true;
      } catch (error) {
        canEdit = false;
      }
    }
    addSection.hidden = !canEdit;
    readOnlyNote.hidden = canEdit;
    render();
    if (canEdit) setInterval(refresh, 5000);
  }

  start();
}

// Put data inside a <script> tag safely: "<" is written as \u003c so that
// story text can never close the script tag early.
function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildStoriesHtml(stories, lanes) {
  const laneNames = Object.fromEntries(lanes);
  // Send the page only the fields it shows.
  const pageStories = stories.map((story) => ({
    id: story.id || story.fileName,
    title: story.title || '(no title)',
    status: story.status || '',
    priority: story.priority || '',
    points: story.points || '',
    sprint: story.sprint || '',
    refined: story.refined || 'no',
    userStory: story.userStory || '',
    criteria: story.criteria || [],
  }));

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>User stories</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1rem auto; padding: 0 1rem; max-width: 60rem; background: #f3f4f6; color: #111827; }
    h1 { font-size: 1.4rem; }
    h2 { font-size: 1.15rem; margin-top: 1.5rem; }
    h3 { font-size: 1rem; margin: 0.75rem 0 0.25rem; }
    a { color: #1d4ed8; }
    .note, .message { padding: 0.6rem 0.8rem; border-radius: 8px; background: #e5e7eb; }
    .message:empty { display: none; }
    .message { background: #bbf7d0; }
    .message.error { background: #fecaca; }
    code { background: #ffffff; padding: 0.1rem 0.3rem; border-radius: 4px; }
    #story-list { list-style: none; margin: 0; padding: 0; }
    .story { background: #ffffff; border-radius: 8px; padding: 0.8rem; margin-bottom: 0.6rem; box-shadow: 0 1px 2px rgba(0,0,0,0.15); cursor: pointer; }
    .head { display: flex; gap: 0.75rem; align-items: flex-start; justify-content: space-between; }
    .toggle { flex: 1; text-align: left; background: none; border: 0; padding: 0.2rem; font: inherit; font-size: 1.05rem; cursor: pointer; color: inherit; }
    .toggle::before { content: "\\25B8"; display: inline-block; width: 1.1rem; }
    .toggle[aria-expanded="true"]::before { content: "\\25BE"; }
    .toggle .id { font-weight: bold; color: #1d4ed8; margin-right: 0.6rem; }
    .toggle .title { font-weight: 600; }
    .badge { flex: none; font-size: 0.8rem; padding: 0.15rem 0.5rem; border-radius: 999px; background: #e5e7eb; white-space: nowrap; }
    .badge.in-development, .badge.qa-accessibility, .badge.security-review { background: #dbeafe; }
    .badge.done { background: #bbf7d0; }
    .badge.warn { background: #fef3c7; }
    .head { flex-wrap: wrap; }
    .locked { font-style: italic; }
    .text { margin: 0.4rem 0 0 1.3rem; }
    .criteria { margin-left: 1.3rem; }
    .criteria ul { margin: 0; padding-left: 1.2rem; }
    .criteria li { margin-bottom: 0.3rem; }
    .controls { display: flex; gap: 1rem; align-items: center; margin: 0.6rem 0 0 1.3rem; font-size: 0.9rem; }
    .controls input { width: 4.5rem; font: inherit; padding: 0.15rem 0.3rem; }
    .meta { color: #374151; }
    button.delete { font: inherit; padding: 0.2rem 0.7rem; border: 1px solid #991b1b; color: #991b1b; background: #ffffff; border-radius: 6px; cursor: pointer; }
    button.delete:hover { background: #fee2e2; }
    form { background: #ffffff; border-radius: 8px; padding: 0.8rem; box-shadow: 0 1px 2px rgba(0,0,0,0.15); }
    form label { display: block; font-weight: 600; margin-top: 0.6rem; }
    form input, form textarea { display: block; width: 100%; box-sizing: border-box; font: inherit; padding: 0.35rem; margin-top: 0.2rem; }
    form .small { display: inline-block; width: 8rem; margin-right: 1rem; }
    form .hint { font-weight: normal; color: #374151; font-size: 0.85rem; }
    form button { margin-top: 0.8rem; font: inherit; padding: 0.4rem 1rem; border: 0; border-radius: 6px; background: #1d4ed8; color: #ffffff; cursor: pointer; }
    :focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }
    .empty { color: #4b5563; padding: 0.5rem; }
  </style>
</head>
<body>
  <h1>User stories</h1>
  <p><a href="board.html">Kanban board</a> &middot; <a href="sprints.html">Sprints and velocity</a> &middot; <a href="guide.html">Guide</a></p>

  <p id="message" class="message" role="status"></p>

  <p id="read-only-note" class="note">
    This page is read-only when opened as a file. To add, delete, or re-prioritise stories,
    run <code>node scrum/scripts/server.js</code> in the project folder and open the address it prints.
  </p>

  <main>
    <h2>All stories <span id="count"></span></h2>
    <p>Select a story to show or hide its acceptance criteria. Priority 1 is the most important.
      You can change stories in the product backlog. A story that has been committed to a sprint is locked.</p>
    <ul id="story-list"></ul>

    <section id="add-section" hidden>
      <h2>Add a story</h2>
      <form id="add-form">
        <label>Title
          <input name="title" required maxlength="120">
        </label>
        <label>User story <span class="hint">As a ..., I want ..., so that ...</span>
          <textarea name="userStory" rows="2" required maxlength="1000"></textarea>
        </label>
        <label>Acceptance criteria <span class="hint">One per line. Given ..., when ..., then ...</span>
          <textarea name="criteria" rows="4"></textarea>
        </label>
        <label class="small">Priority
          <input name="priority" type="number" min="1" max="999" required>
        </label>
        <label class="small">Points
          <input name="points" type="number" min="1" max="100" value="1" required>
        </label>
        <div><button type="submit">Add story</button></div>
      </form>
    </section>
  </main>

  <script>
    window.STORIES = ${safeJson(pageStories)};
    window.LANE_NAMES = ${safeJson(laneNames)};
    (${storiesPageScript.toString()})();
  </script>
</body>
</html>
`;
}

module.exports = { buildStoriesHtml };
