# Devlog entry convention

For each meaningful feature PR, add **one** `YYYY-MM-DD-short-title.md` file here. `npm run build` creates `post/devlog.json` from these files, and `/post` renders it. Do not edit a second hardcoded timeline in HTML. Keep entries tied to code that actually shipped on main.

The file starts with simple `key: value` metadata between `---` lines. Required keys: `date` (`YYYY-MM-DD`), `title`, `summary`, `commit` (repository commit URL). Optional: `category`, `status`, `pr` (pull-request URL) and `media` (an archive reference or https URL). Follow with short Markdown sections, such as `Why`, `Frontend`, `Backend`, `Research`, `Economy`, `Tests`, and `Known issues`; include only applicable sections. The site displays the body as plain text inside an expandable technical note, so do not put secrets or private customer data there.

`category` is one of `foundation`, `arena`, `world`, `agents`, `social`, `markets`, `infrastructure`, `documentation`. `status` is one of `merged`, `production-beta`, `experimental`, `open-pr`, `local-verified`, `planned`, `closed`. The vocabulary and its honesty rules are documented in [`docs/development/README.md`](../development/README.md). The same entries are grouped into eras and published as [`timeline.json`](../development/timeline.json) for renderer-independent reuse.

Example:

```md
---
date: 2026-10-08
title: Explain one shipped change
summary: A short statement of what users can verify.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/abcdef0
pr: https://github.com/lewodro/autonomous-agent-economy/pull/123
---
## Why
The concrete reason for this change.

## Tests
The checks that passed, and any known limits.
```

Run `npm run build` and `npm run docs:check` before committing. `post/devlog.json` is generated and committed so development and production serve the same history; the Docker image regenerates it from the source files during its own build.
