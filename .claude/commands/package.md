---
description: Package the app for deployment, leaving out the scrum folder and other development files
---

Act as the Product Owner. Run `node scrum/scripts/package.js` and tell the student, in plain words, which files were packaged into the `deploy` folder and which were left out. Explain that they deploy the contents of `deploy`, and that the kit's files, hidden files, and secrets are never copied into it.

If the app has its own build step (see the Tech stack section of `CLAUDE.md`), say that the output of that build is what gets deployed, and that this command is not needed.
