# AI Product Team Kit

A small AI product team that lives beside your app and runs in Claude Code. You act as the stakeholder. The team writes user stories, plans sprints, builds and tests the stories, and tracks its velocity from sprint to sprint.

## Read the guide

The full step-by-step guide, with diagrams and every command, is a web page:

**Open `scrum/guide.html` in a web browser.**

It covers setting up your computer (once), starting a project (once per project), running a sprint (every sprint), all the commands, how your work is saved to GitHub, and what to do when something goes wrong.

## The commands at a glance

| Command | When |
|---|---|
| `/setup-repo <address>` | Once per project |
| `/create-backlog <your product idea>` | Once per project |
| `/plan-sprint` | Every sprint |
| `/work-story US-001` | Every sprint, once per story |
| `/sprint-review` | Every sprint |
| `/retro` | Every sprint |
| `/refine`, `/board`, `/update-readme`, `/package` | Any time |

## For the instructor

- The team's roles and models are in `.claude/agents/`. The commands are in `.claude/commands/`.
- The rules every agent follows are in `CLAUDE.md`, including the tech stack for the project.
- The scripts that enforce the sprint rules, do the Git work, and build the pages are in `scrum/scripts/`.
- `scrum/guide.html` is a single self-contained file, so it can be edited, printed, or saved as a PDF from a browser.
