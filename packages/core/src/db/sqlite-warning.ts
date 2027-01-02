/**
 * Run `load` without Node's "SQLite is an experimental feature" warning. A new
 * site prints it from every process that reads the index, and to someone on
 * their first run it reads as an error. Every other warning still prints.
 */
/** process.emitWarning as one signature: every overload takes a warning, then options. */
type EmitWarning = (warning: string | Error, ...rest: unknown[]) => void;

export function withoutSqliteWarning<T>(load: () => T): T {
  const emit = process.emitWarning;
  // SAFETY: each overload of process.emitWarning takes the warning first and
  // optional arguments after it, which is all EmitWarning promises.
  const forward = emit.bind(process) as EmitWarning;
  const filtered: EmitWarning = (warning, ...rest) => {
    const text = typeof warning === "string" ? warning : warning.message;
    if (text.startsWith("SQLite is an experimental feature")) return;
    forward(warning, ...rest);
  };
  // SAFETY: `filtered` takes every overload's arguments and forwards them unchanged.
  process.emitWarning = filtered as typeof process.emitWarning;
  try {
    return load();
  } finally {
    process.emitWarning = emit;
  }
}
