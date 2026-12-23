// Builds sprints.html: the current sprint, a velocity chart, and the sprint history.
// The page has no buttons. Sprints are changed only through the Product Owner
// (/plan-sprint, /sprint-review, /retro), which is the point of a sprint backlog.

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Chart colours: blue for points committed, orange for points completed.
const COMMITTED_COLOR = '#257de0';
const COMPLETED_COLOR = '#f47230';

// Draw the velocity chart: two bars per closed sprint, committed beside completed.
function buildChart(closedSprints) {
  if (closedSprints.length === 0) {
    return '<p class="empty">The chart appears after the first sprint is closed.</p>';
  }

  const width = 640;
  const height = 260;
  const left = 40; // room for the axis numbers
  const top = 24; // room for the number above the tallest bar
  const bottom = 34; // room for the sprint names
  const plotHeight = height - top - bottom;
  const plotWidth = width - left - 10;

  // Round the top of the axis up to a tidy number.
  const highest = Math.max(1, ...closedSprints.map((sprint) => Math.max(sprint.committedPoints, sprint.completedPoints)));
  const step = highest <= 10 ? 2 : highest <= 25 ? 5 : highest <= 50 ? 10 : 20;
  const axisTop = Math.ceil(highest / step) * step;
  const y = (value) => top + plotHeight - (value / axisTop) * plotHeight;

  let gridLines = '';
  for (let value = 0; value <= axisTop; value += step) {
    gridLines += `
      <line x1="${left}" x2="${width - 10}" y1="${y(value)}" y2="${y(value)}" stroke="${value === 0 ? '#c2c2c2' : '#e7e7e7'}" />
      <text x="${left - 8}" y="${y(value) + 4}" text-anchor="end" class="axis">${value}</text>`;
  }

  const groupWidth = plotWidth / closedSprints.length;
  const barWidth = Math.min(36, (groupWidth - 20) / 2);
  const gap = 2;

  // One bar with rounded top corners, sitting on the baseline.
  function bar(x, value, color, label) {
    const barHeight = Math.max(0, y(0) - y(value));
    const radius = Math.min(4, barHeight);
    const path =
      `M${x},${y(0)} V${y(value) + radius} Q${x},${y(value)} ${x + radius},${y(value)} ` +
      `H${x + barWidth - radius} Q${x + barWidth},${y(value)} ${x + barWidth},${y(value) + radius} V${y(0)} Z`;
    return `
      <path d="${path}" fill="${color}"><title>${escapeHtml(label)}</title></path>
      <text x="${x + barWidth / 2}" y="${y(value) - 6}" text-anchor="middle" class="value">${value}</text>`;
  }

  const groups = closedSprints
    .map((sprint, index) => {
      const center = left + groupWidth * index + groupWidth / 2;
      return `
      ${bar(center - barWidth - gap / 2, sprint.committedPoints, COMMITTED_COLOR, `Sprint ${sprint.number}: ${sprint.committedPoints} points committed`)}
      ${bar(center + gap / 2, sprint.completedPoints, COMPLETED_COLOR, `Sprint ${sprint.number}: ${sprint.completedPoints} points completed`)}
      <text x="${center}" y="${height - 12}" text-anchor="middle" class="axis">Sprint ${sprint.number}</text>`;
    })
    .join('');

  return `
    <p class="legend">
      <span><i style="background:${COMMITTED_COLOR}"></i>Points committed</span>
      <span><i style="background:${COMPLETED_COLOR}"></i>Points completed</span>
    </p>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Bar chart of points committed and points completed in each closed sprint. The same numbers are in the sprint history table below.">
      ${gridLines}
      ${groups}
    </svg>`;
}

function buildSprintsHtml(stories, sprints, lanes, averageVelocity) {
  const laneNames = Object.fromEntries(lanes);
  const current = sprints.find((sprint) => sprint.status === 'active');
  const closed = sprints.filter((sprint) => sprint.status === 'closed');

  // ---- The current sprint ----
  let currentHtml = '<p class="empty">No sprint is running. Type /plan-sprint in Claude Code to start one.</p>';
  if (current) {
    const inSprint = stories.filter((story) => Number(story.sprint) === current.number);
    const donePoints = inSprint
      .filter((story) => story.status === 'done')
      .reduce((sum, story) => sum + (Number(story.points) || 0), 0);
    const rows = inSprint
      .map(
        (story) => `
          <tr>
            <td>${escapeHtml(story.id)}</td>
            <td>${escapeHtml(story.title)}</td>
            <td class="number">${escapeHtml(story.points || '-')}</td>
            <td>${escapeHtml(laneNames[story.status] || story.status)}</td>
          </tr>`
      )
      .join('');
    currentHtml = `
      <p class="goal"><strong>Sprint ${current.number} goal:</strong> ${escapeHtml(current.goal)}</p>
      <ul class="tiles">
        <li><span class="big">${current.capacity}</span> points capacity</li>
        <li><span class="big">${current.committedPoints}</span> points committed</li>
        <li><span class="big">${donePoints}</span> points done so far</li>
      </ul>
      <table>
        <caption>Sprint backlog. Only the team changes it while the sprint is running.</caption>
        <thead><tr><th>ID</th><th>Title</th><th class="number">Points</th><th>Status</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4">No stories are left in this sprint.</td></tr>'}</tbody>
      </table>`;
  }

  // ---- The history table ----
  const historyRows = sprints
    .filter((sprint) => sprint.status !== 'active')
    .map(
      (sprint) => `
          <tr>
            <td><a href="sprints/${encodeURIComponent(sprint.fileName)}">Sprint ${sprint.number}</a></td>
            <td>${escapeHtml(sprint.goal)}</td>
            <td>${escapeHtml(sprint.status)}</td>
            <td class="number">${sprint.committedPoints}</td>
            <td class="number">${sprint.completedPoints}</td>
            <td class="number">${sprint.qaFails}</td>
            <td class="number">${sprint.securityFails}</td>
            <td>${escapeHtml(sprint.started)} to ${escapeHtml(sprint.ended)}</td>
          </tr>`
    )
    .join('');

  const velocityText =
    averageVelocity === null
      ? 'No sprint has been closed yet.'
      : `Average velocity over the last ${Math.min(3, closed.length)} closed sprint${closed.length === 1 ? '' : 's'}: <strong>${averageVelocity} points</strong>.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!-- Reload every 5 seconds so the page follows the team as stories move. -->
  <meta http-equiv="refresh" content="5">
  <title>Sprints and velocity</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1rem auto; padding: 0 1rem; max-width: 60rem; background: #f3f4f6; color: #191919; }
    h1 { font-size: 1.4rem; }
    h2 { font-size: 1.15rem; margin-top: 1.75rem; }
    a { color: #1d4ed8; }
    section { background: #ffffff; border-radius: 8px; padding: 0.8rem 1rem; box-shadow: 0 1px 2px rgba(0,0,0,0.15); }
    .goal { margin-top: 0; }
    .tiles { list-style: none; display: flex; gap: 1.5rem; padding: 0; margin: 0.5rem 0 1rem; flex-wrap: wrap; }
    .tiles li { color: #666666; }
    .big { display: block; font-size: 1.8rem; font-weight: 600; color: #191919; }
    table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
    caption { text-align: left; color: #666666; padding-bottom: 0.4rem; }
    th, td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid #e7e7e7; vertical-align: top; }
    .number { text-align: right; font-variant-numeric: tabular-nums; }
    svg { width: 100%; max-width: 640px; height: auto; display: block; }
    svg .axis { font-size: 12px; fill: #666666; }
    svg .value { font-size: 12px; fill: #191919; font-weight: 600; }
    .legend { display: flex; gap: 1.25rem; color: #666666; font-size: 0.9rem; margin: 0 0 0.25rem; }
    .legend i { display: inline-block; width: 0.75rem; height: 0.75rem; border-radius: 3px; margin-right: 0.4rem; }
    .empty { color: #666666; }
    .scroll { overflow-x: auto; }
  </style>
</head>
<body>
  <h1>Sprints and velocity</h1>
  <p><a href="board.html">Kanban board</a> &middot; <a href="stories.html">Stories</a> &middot; <a href="guide.html">Guide</a></p>

  <main>
    <h2>Current sprint</h2>
    <section>${currentHtml}
    </section>

    <h2>Velocity</h2>
    <section>
      <p>Velocity is the number of points the team completes in a sprint. A story counts only when it is done and the student accepted it. ${velocityText}</p>
      ${buildChart(closed)}
    </section>

    <h2>Sprint history</h2>
    <section class="scroll">
      ${
        historyRows
          ? `<table>
        <thead><tr><th>Sprint</th><th>Goal</th><th>Result</th><th class="number">Committed</th><th class="number">Completed</th><th class="number">QA fails</th><th class="number">Security fails</th><th>Dates</th></tr></thead>
        <tbody>${historyRows}</tbody>
      </table>`
          : '<p class="empty">No sprint has ended yet.</p>'
      }
    </section>
  </main>
</body>
</html>
`;
}

module.exports = { buildSprintsHtml };
