#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createProxy } from './proxy.js';

try {
  const server = createProxy(
    process.env.TOUKAPNG_API_KEY,
    process.env.TOUKAPNG_MCP_URL
  );
  await server.connect(new StdioServerTransport());
} catch {
  console.error(
    'Unable to start toukapng-mcp-server. Check TOUKAPNG_MCP_URL and stdio.'
  );
  process.exitCode = 1;
}
