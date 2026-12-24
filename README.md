# ToukaPNG MCP server

Remove or replace backgrounds and remove objects using local images, masks or HTTPS URLs. This stdio server connects your MCP client to [ToukaPNG](https://toukapng.com). Processing uses your account credits.

## Connect

Install Node.js 22 or later and [create an API key](https://toukapng.com/settings/api-keys). Add this entry to your client's MCP configuration, replace the placeholder and restart the client. Keep the key private. Tool discovery works without a key. Tool calls require `TOUKAPNG_API_KEY`.

```json
{
  "mcpServers": {
    "toukapng": {
      "command": "npx",
      "args": [
        "-y",
        "@toukapng/mcp-server"
      ],
      "env": {
        "TOUKAPNG_API_KEY": "<YOUR_API_KEY>"
      }
    }
  }
}
```

For Streamable HTTP, connect directly to `https://toukapng.com/api/mcp` with `Authorization: Bearer <YOUR_API_KEY>`. Use stdio for local files. Review each path before approving a call. The proxy uploads selected files to the service.

## Example

Call `remove_object` over stdio with these arguments.

```json
{
  "image_path": "~/Pictures/scene.png",
  "mask_image_path": "~/Pictures/selection.png",
  "target_description": "The sign behind the bench"
}
```

Use either `image_path` or `image_url` for the source. The stdio proxy also accepts a local path in `image_url`. Local files must be JPEG, PNG or WebP up to 20 MB each. The proxy sends each file in the multipart `file` field at `/api/mcp/upload` and forwards the returned HTTPS URL.

- `remove_background` produces a transparent cutout.
- `replace_background` requires a `prompt` and accepts `resolution` values of `1K`, `2K` or `4K`.
- `remove_object` needs a mask, a `target_description` or both. Supply the same image with a translucent magenta (#FF00FF) overlay using `mask_image_path` or `mask_image_url`. The URL field can also hold a local path. Use `get_capabilities` to check limits and credit costs.

Use `get_account_credits` to check your balance. If a task is processing, call `get_task_status` with its `task_id` to check progress and retrieve the result.

## Development

Run `npm ci`, then `npm test` in this directory. Tests build the CLI and use a local HTTP fixture. Run `node dist/cli.js` to start the compiled server.

Only set `TOUKAPNG_MCP_URL` to a trusted full MCP endpoint. It receives the bearer key and handles upload requests on the same origin. Endpoints require HTTPS except for HTTP on `localhost`, `127.0.0.1` or `[::1]`. Redirects, URL credentials and network paths are rejected. Use direct public HTTPS links for remote media.

[MIT license](LICENSE)
