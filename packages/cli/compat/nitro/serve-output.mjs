/**
 * Serves one Nitro build over HTTP, the way its host would call it, so
 * smoke.mjs can send every host the same requests.
 *
 *   node serve-output.mjs <preset> <port>
 *
 * A function host's handler takes that platform's own event, built here from
 * the HTTP request. What runs is the output Nitro wrote for the preset.
 */
import { createServer } from "node:http";
import Module, { createRequire } from "node:module";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

const [preset, port] = process.argv.slice(2);
const load = (path) => import(pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href);

/** Any request body, whole. */
async function bodyOf(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function listen(answer) {
  createServer(answer).listen(Number(port), "127.0.0.1");
}

/** A host that calls a web `fetch` handler. `forwarded` names the caller's address, as the host does. */
function listenWeb(fetchHandler, forwarded) {
  listen(async (request, response) => {
    const body = await bodyOf(request);
    const headers = new Headers(request.headers);
    headers.set(forwarded, "203.0.113.7");
    const answer = await fetchHandler(
      new Request(`http://127.0.0.1:${port}${request.url}`, {
        method: request.method,
        headers,
        body: body.length > 0 ? body : undefined,
      }),
      { waitUntil() {} },
    );
    response.writeHead(answer.status, [...answer.headers].flat());
    if (answer.body) Readable.fromWeb(answer.body).pipe(response);
    else response.end();
  });
}

/** A host that calls a function with an event and gets one object back. */
function listenEvent(invoke) {
  listen(async (request, response) => {
    const { status, headers, cookies = [], body } = await invoke(request, await bodyOf(request));
    for (const [name, value] of Object.entries(headers ?? {})) response.setHeader(name, value);
    if (cookies.length > 0) response.setHeader("set-cookie", cookies);
    response.writeHead(status);
    response.end(body);
  });
}

const HOSTS = {
  /** API Gateway and function URLs, payload format 2.0. */
  async "aws-lambda"() {
    const { handler } = await load(".output/server/index.mjs");
    listenEvent(async (request, body) => {
      const url = new URL(request.url, "http://localhost");
      const result = await handler(
        {
          version: "2.0",
          routeKey: "$default",
          rawPath: url.pathname,
          rawQueryString: url.search.slice(1),
          cookies: request.headers.cookie?.split("; "),
          headers: request.headers,
          requestContext: {
            domainName: request.headers.host,
            http: { method: request.method, path: url.pathname, sourceIp: "203.0.113.7" },
          },
          body: body.length > 0 ? body.toString("base64") : undefined,
          isBase64Encoded: body.length > 0,
        },
        {},
      );
      return {
        status: result.statusCode,
        headers: result.headers,
        cookies: result.cookies,
        body: Buffer.from(result.body ?? "", result.isBase64Encoded ? "base64" : "utf8"),
      };
    });
  },
  async vercel() {
    const { default: entry } = await load(".vercel/output/functions/__server.func/index.mjs");
    if (typeof entry === "function") listen(entry);
    else listenWeb(entry.fetch, "x-forwarded-for");
  },
  async netlify() {
    const { default: handler } = await load(".netlify/v1/functions/server/main.mjs");
    listenWeb(handler, "x-nf-client-connection-ip");
  },
  async standard() {
    const { default: entry } = await load(".output/server/index.mjs");
    listenWeb(entry.fetch, "x-forwarded-for");
  },
  /**
   * Azure Functions, programming model v4. Its worker hands the library a
   * module to register handlers with; this one keeps the handler to call.
   */
  async "azure-swa"() {
    let handler;
    const loadModule = Module._load;
    Module._load = function (request, ...rest) {
      if (request !== "@azure/functions-core") return loadModule.call(this, request, ...rest);
      return {
        version: "4.0.0",
        hostVersion: "4.0.0",
        setProgrammingModel() {},
        registerHook() {},
        registerFunction(_metadata, callback) {
          handler = callback;
        },
      };
    };
    await load(".output/server/functions/index.mjs");
    const functions = createRequire(new URL(".output/server/functions/", import.meta.url));
    const { HttpRequest } = functions("@azure/functions");
    listenEvent(async (request, body) => {
      const url = `http://${request.headers.host}${request.url}`;
      const {
        status,
        headers,
        cookies,
        body: answer,
      } = await handler(
        new HttpRequest({
          method: request.method,
          url: "http://localhost/api/server",
          headers: { ...request.headers, "x-ms-original-url": url },
          body: body.length > 0 ? { bytes: body } : undefined,
        }),
      );
      return {
        status,
        headers,
        cookies: cookies?.map(({ name, value }) => `${name}=${value}; Path=/`),
        body: answer ? Buffer.from(await new Response(answer).arrayBuffer()) : undefined,
      };
    });
  },
};

const serve = HOSTS[preset];
if (!serve) throw new Error(`serve-output.mjs has no host for the preset "${preset}"`);
await serve();
