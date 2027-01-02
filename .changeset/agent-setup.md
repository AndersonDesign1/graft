---
"@usegraft/cli": minor
"@usegraft/compiler": patch
"create-graft": minor
---

Setting Graft up now sets up your coding agent too.

- `npm create graft` and `graft init` write the MCP server into the config Claude Code, Cursor, VS Code and Codex read, and an `AGENTS.md` block that points agents at the docs installed with the packages. What you wrote in those files stays.
- `graft init` also installs the Graft packages your app is missing, with the package manager it uses: core, db, the package for your framework, and the CLI as a dev dependency. `--no-install` prints the commands instead, and `--no-agents` leaves the agent files out.
- `graft agents` is new. It gives a project that already has Graft the same setup. Run it twice and the second run changes nothing.
- `graft doctor` and the MCP tool `setup_status` say whether the MCP server and the docs block are both in place.

The MCP config runs `npx --no graft mcp`, so a project that has not been installed yet stops with an error. `npx graft mcp` would fetch an unrelated npm package named `graft`.
