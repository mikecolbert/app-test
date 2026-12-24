# Team rules

This project is built by a small AI product team that works in sprints. These rules apply to every agent on it.

## The team

| Role | Agent | What it does |
|---|---|---|
| Product Owner | `product-owner` (the main session) | Writes and refines user stories, runs sprint planning, review and retrospectives, moves stories between the others |
| Developer | `developer` | Estimates stories and builds one story at a time |
| QA & Accessibility Tester | `qa-accessibility-tester` | Checks acceptance criteria and accessibility. Reports, does not fix |
| Security Tester | `security-tester` | Reviews the change for security weaknesses. Reports, does not fix |

The session the student talks to is the Product Owner. Its full instructions are in `.claude/agents/product-owner.md`. A sub-agent follows its own role file and takes its tasks from the Product Owner. The student is the stakeholder.

## Where things live

The project folder holds two separate things:

- **The app.** Everything the Developer builds goes in the project folder itself, beside the `scrum` folder, never inside it.
- **The kit.** Everything used to manage the work is in the `scrum` folder: the stories, the sprint records, the board pages, and the scripts. Only `.claude/`, `CLAUDE.md`, `README.md`, and `.gitignore` sit outside it, because Claude Code, GitHub, and Git look for them at the top of the project.

Keeping them apart means the app can be deployed without the kit. `node scrum/scripts/package.js` copies only the app's files into a `deploy` folder. The app must never depend on anything inside `scrum`: no links, imports, or references to it.

## The board

Every user story is one file in `scrum/backlog/`, named `US-001-short-title.md`. The story's `status` field says which lane it is in. Stories move through the lanes in this order:

| `status` value | Lane | Who is working |
|---|---|---|
| `backlog` | Product Backlog | Nobody yet |
| `ready` | Sprint Backlog | Committed to the current sprint, not started |
| `in-development` | In Development | Developer |
| `qa-accessibility` | QA & Accessibility | QA & Accessibility Tester |
| `security-review` | Security Review | Security Tester |
| `done` | Done | Finished by the team |

A story that fails a test goes back to `in-development`.

## The two backlogs

- **Product backlog:** every story with `status: backlog`. It is meant to change. The student may add a story, delete a story, or change a priority at any time, including from the stories page (`scrum/stories.html`), so read a story file again before working on it. A deleted story is moved to `scrum/backlog/_deleted/` and is no longer part of the backlog.
- **Sprint backlog:** the stories committed to the current sprint. It belongs to the team. The student cannot change these stories, and nobody adds work to a sprint after it has started.

Among the agents, only the Product Owner edits files in `scrum/backlog/`.

## The README

`README.md` is the front page of the student's public repository. It describes the app: what it does, how to run it, and what it is built with. The Product Owner keeps it up to date, at the latest before each sprint is released, and lists only features the student has accepted. The kit's own instructions for students are in `scrum/guide.html`.

## Sprints

A sprint is a commitment to a fixed set of stories, sized in story points. Each sprint is one file in `scrum/sprints/`, named `sprint-01.md`. The sprint cycle is:

1. **Refine** (`/refine`): the Product Owner sharpens a story's acceptance criteria and the Developer estimates its points. A story must have `refined: yes` before it can enter a sprint. This is the Definition of Ready.
2. **Plan** (`/plan-sprint`): the student and the Product Owner agree a capacity in points, choose stories that fit, and set a sprint goal.
3. **Work** (`/work-story`): only stories in the current sprint can be worked on.
4. **Review** (`/sprint-review`): the student accepts or rejects each finished story, then the sprint is closed.
5. **Retrospective** (`/retro`): the team looks at what happened and agrees what to change.

Sprints are changed only by running `node scrum/scripts/sprint.js`. Nobody creates or edits a sprint file by hand, except that the Product Owner writes the Retrospective section. Nobody puts a story into a sprint by editing its `sprint` or `status` field.

**Velocity** is the number of points completed in a sprint. A story's points count only when the story is `done` and the student accepted it. An unfinished or rejected story earns no points and returns to the product backlog. There is no partial credit.

## Story file format

Copy `scrum/backlog/_story-template.md`. The block between the `---` lines at the top holds the fields the board reads. Keep each field on one line, in the form `name: value`.

- `status` is one of the six lane values above.
- `points` is the estimate, from the scale 1, 2, 3, 5, 8.
- `refined` is `yes` or `no`.
- `sprint` is the number of the sprint the story belongs to, or empty.
- `qa_signoff` and `security_signoff` are each `pending`, `pass`, or `fail`.
- `accepted` is `pending`, `yes`, or `no`. It records the student's decision at the sprint review.
- `qa_fails` and `security_fails` count how many times the story failed each test in this sprint.

## Definition of Done

A story is `done` only when all of these are true:

1. Every acceptance criterion is met.
2. The QA & Accessibility Tester returned PASS for the current code (`qa_signoff: pass`).
3. The Security Tester returned PASS for the current code (`security_signoff: pass`).

A done story still needs the student's acceptance at the sprint review before its points count.

## The scripts

After every file edit, `scrum/scripts/board.js` checks the story files and rebuilds `scrum/BOARD.md`, `scrum/board.html`, `scrum/stories.html`, and `scrum/sprints.html`. Those four files are generated, so nobody edits them by hand. The script also keeps `scrum/board-status.js` up to date, which lets `scrum/board.html` show who is working and the most recent action.

The check rejects a story marked `done` without both sign-offs, a story in `security-review` without the QA sign-off, and a story in a working lane that is not part of the current sprint.

## Git and GitHub

When the project is connected to GitHub (`/setup-repo`), the history has a fixed shape:

- `main` holds the work the student has reviewed and released. Nobody commits to it directly.
- `develop` holds the team's work in progress. Each finished story is one commit on it, named `US-003: story title (2 pts)`.
- When a sprint is closed it gets a tag (`sprint-01`), and the student releases it by merging a pull request from `develop` into `main` on GitHub.

Git is used only by running `node scrum/scripts/git.js`, and only by the Product Owner. No agent runs git commands of its own, force-pushes, or rewrites history. The script checks for secrets before every commit and refuses to commit a file that seems to contain one.

One `.gitignore` file at the top of the project covers every folder below it. Add to it when the project gains new files that should not be committed. Real secrets go in a `.env` file, which Git ignores.

## Tech stack

<!-- Instructor or student: describe the stack here so every agent builds the same way.
     Example: "Next.js with TypeScript, Supabase for the database and login, deployed on Vercel." -->

A static landing page: plain HTML, Bootstrap 5.3 for styling (chosen by the student), and plain JavaScript only where a story needs it. No build step and no server. Bootstrap is loaded from a CDN with a pinned version and an integrity hash.

## Coding standards

- Write clear, readable code with descriptive names. Prefer the simple solution.
- Add a short comment where the purpose of something is not obvious.
- Never put passwords, API keys, or other secrets in code or in committed files.
- Use semantic HTML and label every form field, so the app works with a keyboard and a screen reader.

## Team agreements

Changes the team agreed in its retrospectives. Every agent follows them. The Product Owner adds a line here after each retrospective.

- Before each sprint review, the Product Owner gives the student a short checklist for trying the accepted-candidate stories on their own phone, in Safari, and with a screen reader (VoiceOver).
