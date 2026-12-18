---
"@usegraft/contracts": minor
---

An editor declaration (`graft/editor/<Component>.json`) can now say what its block is for. Three optional fields: `about` is one sentence on what the block is, `useFor` is one line on when to use it, and `howTo` is up to four short steps for filling it in. Studio shows them when someone adds the block. A declaration without them still works, and its block is offered with only its example.

```json
{
  "component": "Callout",
  "snippet": "<Callout type=\"info\">\nSomething worth pulling out of the paragraph.\n</Callout>",
  "about": "A box that sets one point apart from the text around it.",
  "useFor": "A tip, a warning or a fact readers must not miss.",
  "howTo": ["Type your point inside the box.", "Keep it to a sentence or two."]
}
```
