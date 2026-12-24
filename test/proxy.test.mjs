import assert from 'node:assert/strict';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createProxy } from '../dist/proxy.js';
import { isLocalPath, trustedUrl } from '../dist/media.js';
import { prepareArguments } from '../dist/tools.js';

const secret = 'test-private-key';
const task = 'remove_background';
const local = (path) => ({ image_path: path });
const direct = 'https://example.org/media.png';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
);

const offline = {
  key: secret,
  endpoint: new URL('http://127.0.0.1:1/api/mcp'),
  signal: new AbortController().signal,
};
async function directory(t) {
  const dir = await mkdtemp(join(process.cwd(), '.test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function tool(name) {
  return {
    name,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        image_url: { type: 'string', format: 'uri' },
        ...(name === 'replace_background' && { prompt: { type: 'string' } }),
        wait: { type: 'boolean' },
      },
      required:
        name === 'replace_background' ? ['image_url', 'prompt'] : ['image_url'],
    },
  };
}

// Run the actual stdio binary against a loopback MCP and upload service.
async function setup(t, key = secret) {
  const events = [];
  const options = {};
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return res.writeHead(405).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const { headers, url, method } = req;
    const event = { headers, url, method, body };
    events.push(event);
    const reply = (value) =>
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(value));
    if (options.redirect === url)
      return res.writeHead(307, { Location: '/forbidden' }).end();
    if (url === '/forbidden') return res.writeHead(400).end();
    if (url === '/api/mcp/upload') {
      const count = events.filter((e) => e.url === url).length;
      return reply(
        options.receipt ?? {
          url: 'https://cdn.example/' + count + '.png',
          key: 'image-key',
          contentType: 'image/png',
          size: png.length,
        }
      );
    }

    if (url !== '/api/mcp') return res.writeHead(404).end();
    const rpc = JSON.parse(body);
    event.rpc = rpc;
    if (rpc.id === undefined) return res.writeHead(202).end();
    const envelope = { jsonrpc: '2.0', id: rpc.id };
    if (rpc.method === 'initialize')
      return reply({
        ...envelope,
        result: {
          protocolVersion: rpc.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'fixture', version: '1' },
        },
      });
    if (options.rpcError)
      return reply({
        ...envelope,
        error: { code: -32603, message: 'invalid ' + secret + ' ' + secret },
      });
    if (rpc.method === 'tools/list')
      return reply({
        ...envelope,
        result: {
          tools: [
            ...['remove_background', 'replace_background', 'remove_object'].map(
              tool
            ),
            { name: 'get_account_credits', inputSchema: { type: 'object' } },
          ],
        },
      });
    return reply({
      ...envelope,
      result: options.result ?? {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { ok: true },
      },
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const client = new Client({ name: 'fixture', version: '1' });
  t.after(async () => {
    await client.close();
    server.closeAllConnections();
    server.close();
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
      env: { TOUKAPNG_MCP_URL: origin + '/api/mcp', TOUKAPNG_API_KEY: key },
    })
  );
  const call = (args, name = task) =>
    client.callTool({ name, arguments: args });
  const calls = () =>
    events
      .filter((e) => e.rpc?.method === 'tools/call')
      .map((e) => e.rpc.params);
  return { client, events, options, call, calls };
}

test('accept HTTPS and exact loopback hosts, reject credentials and insecure endpoints', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]'])
    assert.equal(trustedUrl('http://' + host + ':8080').hostname, host);
  assert.equal(trustedUrl('https://example.org/api/mcp').protocol, 'https:');
  for (const url of [
    'invalid',
    'ftp://localhost',
    'http://example.org',
    'http://localhost.example',
    'https://user:pass@example.org',
    'http://user@127.0.0.1',
  ])
    assert.throws(() => createProxy(secret, url), /HTTPS/);
  for (const path of ['~/a', './a', 'file:///tmp/a', 'C:\\folder\\a'])
    assert.equal(isLocalPath(path), true);
  for (const url of [direct, 'data:text/plain,a', 'http://localhost'])
    assert.equal(isLocalPath(url), false);
});

test('stdio discovery preserves other fields and tools, missing key blocks local access', async (t) => {
  const { client, events, call } = await setup(t, '');
  const { tools } = await client.listTools();
  const input = tools[0].inputSchema;
  assert.equal(input.additionalProperties, false);
  assert.deepEqual(input.properties.wait, { type: 'boolean' });
  assert.deepEqual(input.required, []);
  assert.ok(input.properties.image_path);
  assert.equal(input.properties.image_url.format, undefined);
  assert.deepEqual(
    input.anyOf,
    ['image_url', 'image_path'].map((name) => ({ required: [name] }))
  );
  assert.deepEqual(tools.at(-1).inputSchema, { type: 'object' });
  assert.deepEqual(tools[1].inputSchema.required, ['prompt']);
  assert.equal(tools[1].inputSchema.properties.mask_image_path, undefined);
  assert.equal(tools[2].inputSchema.properties.mask_image_path.type, 'string');
  const result = await call(local('missing'));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /TOUKAPNG_API_KEY/);
  assert.ok(
    events.every(
      (e) =>
        !e.headers.authorization &&
        e.url === '/api/mcp' &&
        e.rpc.method !== 'tools/call'
    )
  );
});

test('direct HTTPS and unrelated calls pass through unchanged', async (t) => {
  const { call, calls, events } = await setup(t);
  const args = { image_url: direct, wait: false };
  assert.deepEqual((await call(args)).structuredContent, { ok: true });
  assert.deepEqual(calls()[0].arguments, args);
  await call({ task_id: 'abc' }, 'get_task_status');
  assert.equal(calls()[1].arguments.task_id, 'abc');
  assert.ok(
    events.every(
      (e) =>
        e.url === '/api/mcp' && e.headers.authorization === 'Bearer ' + secret
    )
  );
});

test('redact every key occurrence in RPC, tool, structured and local errors', async (t) => {
  const { client, call, options } = await setup(t);
  const result = await call(local('missing-' + secret));
  assert.equal(result.isError, true);
  assert.ok(!JSON.stringify(result).includes(secret));
  options.rpcError = true;
  await assert.rejects(
    client.listTools(),
    (error) =>
      !error.message.includes(secret) && error.message.includes('[redacted]')
  );
  const failure = await call({}, 'get_account_credits');
  assert.equal(failure.isError, true);
  assert.ok(failure.content[0].text.includes('[redacted] [redacted]'));
  options.rpcError = false;
  options.result = {
    isError: true,
    content: [{ type: 'text', text: secret }],
    structuredContent: { error: { reason: secret } },
  };
  const remote = await call({}, 'get_account_credits');
  assert.equal(remote.content[0].text, '[redacted]');
  assert.equal(remote.structuredContent.error.reason, '[redacted]');
});

test('MCP redirects are never followed, even on the same origin', async (t) => {
  const { client, options, events } = await setup(t);
  options.redirect = '/api/mcp';
  await assert.rejects(client.listTools());
  assert.ok(!events.some((event) => event.url === '/forbidden'));
});

test('reject missing, empty, network, non-file, disguised and oversized inputs', async (t) => {
  const dir = await directory(t);
  const path = join(dir, 'input.png');
  const submit = (value) => prepareArguments(task, local(value), offline);
  for (const value of [
    '//host/share',
    '\\\\host\\file',
    'file://host/share',
    'file:////host/share',
  ])
    await assert.rejects(submit(value), /Network/);
  await assert.rejects(submit(dir), /regular file/);
  await assert.rejects(submit(path), /ENOENT/);
  await writeFile(path, '');
  await assert.rejects(submit(path), /nonempty/);
  await writeFile(path, 'disguised media');
  await assert.rejects(submit(path), /Unsupported image/);
  await truncate(path, 20 * 1024 * 1024 + 1);
  await assert.rejects(submit(path), /20 MiB/);
  await assert.rejects(submit(direct), /local/i);
  for (const value of [
    'data:text/plain,a',
    'http://example.org/file',
    'https://user:password@example.org/file',
  ]) {
    await assert.rejects(
      prepareArguments(task, { image_url: value }, offline),
      /HTTPS/
    );
  }
});

test('multipart uploads use file, bearer auth and the expected task fields', async (t) => {
  const path = join(await directory(t), 'photo.png');
  await writeFile(path, png);
  const { call, events, calls } = await setup(t);
  const fileUrl = pathToFileURL(path).href;
  await call({ image_path: path });
  await call({ image_url: fileUrl, prompt: 'Beach' }, 'replace_background');
  await call({ image_path: path, mask_image_path: path }, 'remove_object');
  await call({ image_url: direct, mask_image_url: fileUrl }, 'remove_object');
  await call(
    { image_url: direct, target_description: 'sign' },
    'remove_object'
  );
  assert.deepEqual(
    calls().map((c) => c.arguments),
    [
      { image_url: 'https://cdn.example/1.png' },
      { image_url: 'https://cdn.example/2.png', prompt: 'Beach' },
      {
        image_url: 'https://cdn.example/3.png',
        mask_image_url: 'https://cdn.example/4.png',
      },
      { image_url: direct, mask_image_url: 'https://cdn.example/5.png' },
      { image_url: direct, target_description: 'sign' },
    ]
  );
  const uploads = events.filter((e) => e.url === '/api/mcp/upload');
  assert.equal(uploads.length, 5);
  for (const { headers, method, body } of uploads) {
    assert.equal(method, 'POST');
    assert.equal(headers.authorization, 'Bearer ' + secret);
    const form = await new Response(body, { headers }).formData();
    const file = form.get('file');
    assert.equal(file.name, 'photo.png');
    assert.equal(file.type, 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
  }
});

test('reject invalid source combinations before uploading', async () => {
  const submit = (args, name = task) => prepareArguments(name, args, offline);
  await assert.rejects(submit({}));
  await assert.rejects(
    submit({ image_url: direct, image_path: 'missing' }),
    /exactly one/
  );
  await assert.rejects(
    submit({ image_path: 'missing' }, 'remove_object'),
    /target_description/
  );
  await assert.rejects(
    submit(
      {
        image_path: 'missing',
        mask_image_url: direct,
        mask_image_path: 'missing',
      },
      'remove_object'
    ),
    /exactly one/
  );
});

test('malformed image receipts and upload redirects never start a task', async (t) => {
  const path = join(await directory(t), 'photo.png');
  await writeFile(path, png);
  const { options, events, calls, call } = await setup(t);
  options.receipt = { url: 'http://public.example/file' };
  assert.equal((await call(local(path))).isError, true);
  options.redirect = '/api/mcp/upload';
  assert.equal((await call(local(path))).isError, true);
  assert.ok(!events.some((event) => event.url === '/forbidden'));
  assert.equal(calls().length, 0);
});

test('detect image formats from bytes regardless of extension', async (t) => {
  const path = join(await directory(t), 'image.jpg');
  const { call, events } = await setup(t);
  const types = [
    ['image/jpeg', 'ffd8ffe000104a4649460001'],
    ['image/webp', '52494646100000005745425056503820'],
    ['image/gif', '47494638396101000100'],
    ['image/heic', '000000186674797068656963000000006d69663168656963'],
    ['image/heif', '00000018667479706d696631000000006d69663100000000'],
  ];
  for (const [mime, hex] of types) {
    await writeFile(path, Buffer.from(hex, 'hex'));
    const before = events.length;
    const result = await call(local(path));
    if (!['image/jpeg', 'image/webp'].includes(mime)) {
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /Unsupported image/);
      assert.equal(events.length, before);
      continue;
    }
    assert.equal(result.content[0].text, 'ok');
    const request = events
      .slice(before)
      .find((e) => e.url === '/api/mcp/upload');
    const form = await new Response(request.body, {
      headers: request.headers,
    }).formData();
    assert.equal(form.get('file').type, mime);
  }
});
