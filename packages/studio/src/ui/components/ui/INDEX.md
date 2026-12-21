# Studio primitives

The parts every Studio screen is built from. Each one wraps Base UI and takes
its look from the stylesheets in `../../styles`. Use these before writing a raw
`<button>`, `<input>` or popup, and add a line here when you add a file.

- Button: runs an action. `Button` and `ReasonedButton`, a disabled button that says why. `./button.tsx`
- Confirm: asks before a destructive action, in place of `window.confirm`. `useConfirm`. `./confirm.tsx`
- Dialog: a modal for creating, publishing and the command palette. `./dialog.tsx`
- Field: typed form controls (input, switch, number stepper) with a label and help text. `./field.tsx`
- Menu: a list of actions or one choice among several, such as the branch switcher. `./menu.tsx`
- Popover: a picker that holds its own search box. `./popover.tsx`
- Tabs: the segmented controls and the inspector's tabs. `./tabs.tsx`
- Tooltip: names an icon-only button and shows its shortcut. `./tooltip.tsx`
