---
"@usegraft/mcp": patch
---

Approving a `delete_content` call now approves deleting the document as it was. When the content is in a database or saved to GitHub and someone edits the document after the approval, the delete is refused, and the agent has to ask for a new approval. Writes made by an agent are also marked as an agent's in the document's history.
