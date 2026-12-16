---
"@usegraft/mcp": patch
"@usegraft/cli": patch
---

**BREAKING:** The MCP read tools and document resources now need a read scope (`studio:read`, `content:read`, `content:write` or `content:publish`). `write_content` on a project with no GitHub or database store, where a write goes live at once, needs `content:publish`. `discard_drafts` on database-backed drafts, which are shared, needs `content:publish`. `list_approvals` hides each request's input unless the token holds `approvals:decide`. `graft mcp` now grants its local agent `content:publish`.
