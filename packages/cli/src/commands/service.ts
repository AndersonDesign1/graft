/** What `graft serve` and `graft studio` print once they are up. */
import { lookFor, pad } from "../look";
import { terminalSafe } from "../output";

/** One address: what answers there, the method it takes, and where it is. */
export interface Address {
  name: string;
  method: "GET" | "POST";
  url: string;
  /** What to know about it, after the address. */
  note?: string;
}

export interface Service {
  /** The command that runs, such as `graft serve`. */
  command: string;
  branch: string;
  /** After the branch in the plain heading, such as `(opt-in)`. */
  aside?: string;
  /** What to print under the heading, in order: an address, or a sentence about the service. */
  lines: readonly (Address | string)[];
}

export function announceService(service: Service): void {
  const look = lookFor(process.stdout);
  const { command, aside, lines } = service;
  const branch = terminalSafe(service.branch);
  if (!look.on) {
    const heading = `${command} — branch "${branch}"${aside ? ` ${aside}` : ""}`;
    const rows = lines.map((line) => {
      if (typeof line === "string") return `  ${line}`;
      const { name, method, url, note } = line;
      return `  ${name.padEnd(10)} ${method.padEnd(4)} ${terminalSafe(url)}${note ? ` ${note}` : ""}`;
    });
    console.log([heading, ...rows].join("\n"));
    return;
  }
  const notes = lines.filter((line) => typeof line === "string");
  const rows = lines
    .filter((line) => typeof line !== "string")
    .map(({ name, method, url, note }) => {
      const title = name.charAt(0).toUpperCase() + name.slice(1);
      return `  ${pad(title, 12, look.quiet)}${pad(method, 5)}${look.link(terminalSafe(url))}${note ? ` ${note}` : ""}`;
    });
  console.log(
    [
      "",
      `  ${look.mark} ${look.strong(command)} ${look.quiet(`on ${branch}`)}`,
      "",
      ...rows,
      ...(notes.length > 0 ? ["", ...notes.map((note) => `  ${note}`)] : []),
      "",
    ].join("\n"),
  );
}
