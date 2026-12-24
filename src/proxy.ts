import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { trustedUrl } from './media.js';
import { localTool, prepareArguments } from './tools.js';

const identity = { name: 'toukapng-mcp-server', version: '0.1.0' };

export function createProxy(
  apiKey?: string,
  url = 'https://toukapng.com/api/mcp'
) {
  const endpoint = trustedUrl(url);
  const key = apiKey?.trim();
  const server = new Server(identity, { capabilities: { tools: {} } });
  const redact = (message: string) =>
    key ? message.replaceAll(key, '[redacted]') : message;
  const message = (error: unknown) =>
    redact(error instanceof Error ? error.message : 'MCP request failed.');

  let connection: Promise<Client> | undefined;
  async function connect() {
    const client = new Client(identity);
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: {
          redirect: 'error',
          headers: key ? { Authorization: 'Bearer ' + key } : {},
        },
        // The SDK also issues GET requests and may override requestInit for redirects.
        fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
      })
    );
    return client;
  }
  function remote() {
    connection ??= connect().catch((error) => {
      connection = undefined;
      throw error;
    });
    return connection;
  }
  server.onclose = () => {
    void connection?.then((client) => client.close()).catch(() => {});
  };
  server.setRequestHandler(
    ListToolsRequestSchema,
    async ({ params }, { signal }) => {
      try {
        const page = await (await remote()).listTools(params, { signal });
        return { ...page, tools: page.tools.map(localTool) };
      } catch (error) {
        throw new Error(message(error));
      }
    }
  );
  server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }, { signal }) => {
      try {
        if (!key)
          throw new Error(
            'Set TOUKAPNG_API_KEY from https://toukapng.com/settings/api-keys and restart your MCP client.'
          );
        const args = await prepareArguments(
          params.name,
          params.arguments ?? {},
          { endpoint, key, signal }
        );
        const result = await (await remote()).callTool(
          { ...params, arguments: args },
          undefined,
          { signal, timeout: 125000 }
        );
        // Tool errors can arrive as successful JSON-RPC responses, including nested data.
        const details = result.structuredContent;
        if (
          result.isError ||
          (details && typeof details === 'object' && 'error' in details)
        ) {
          return JSON.parse(
            JSON.stringify(result, (_, value) =>
              typeof value === 'string' ? redact(value) : value
            )
          );
        }
        return result;
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: message(error) }],
        };
      }
    }
  );
  return server;
}
