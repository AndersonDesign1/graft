/** What `graft serve` and `graft studio` print once they are up. */
import { lookFor, pad } from "../look";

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
  addresses: readonly Address[];
  notes?: readonly string[];
}

export function announceService(service: Service): void {
  const look = lookFor(process.stdout);
  const { command, branch, aside, addresses, notes = [] } = service;
  if (!look.on) {
    const heading = `${command} — branch "${branch}"${aside ? ` ${aside}` : ""}`;
    const lines = addresses.map(
      ({ name, method, url, note }) =>
        `  ${name.padEnd(10)} ${method.padEnd(4)} ${url}${note ? ` ${note}` : ""}`,
    );
    console.log([heading, ...lines, ...notes.map((note) => `  ${note}`)].join("\n"));
    return;
  }
  const lines = addresses.map(({ name, method, url, note }) => {
    const title = name.charAt(0).toUpperCase() + name.slice(1);
    return `  ${pad(title, 12, look.quiet)}${pad(method, 5)}${look.link(url)}${note ? ` ${note}` : ""}`;
  });
  console.log(
    [
      "",
      `  ${look.mark} ${look.strong(command)} ${look.quiet(`on ${branch}`)}`,
      "",
      ...lines,
      ...(notes.length > 0 ? ["", ...notes.map((note) => `  ${note}`)] : []),
      "",
    ].join("\n"),
  );
}
