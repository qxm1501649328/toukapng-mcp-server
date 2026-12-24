import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { uploadImage } from './images.js';
import {
  type Args,
  type Connection,
  isLocalPath,
  mediaUrl,
  source,
} from './media.js';

const fields = ['image_url', 'image_path'];
const tools = new Set([
  'remove_background',
  'replace_background',
  'remove_object',
]);
const maskFields = ['mask_image_url', 'mask_image_path'];
const url = {
  type: 'string',
  minLength: 1,
  description: 'Direct HTTPS image URL or local file path.',
};
const path = {
  type: 'string',
  minLength: 1,
  description: 'Local JPEG, PNG or WebP file up to 20 MB.',
};

export function localTool(tool: Tool): Tool {
  if (!tools.has(tool.name)) return tool;
  const input = tool.inputSchema;
  return {
    ...tool,
    description:
      (tool.description ?? '') +
      ' Only upload files chosen by the user. Supply exactly one of ' +
      fields.join(', ') +
      '.',
    inputSchema: {
      ...input,
      required: input.required?.filter((field) => !fields.includes(field)),
      properties: {
        ...input.properties,
        image_url: url,
        image_path: path,
        ...(tool.name === 'remove_object' && {
          mask_image_url: {
            ...url,
            description:
              'HTTPS URL or local path to the image with a translucent magenta (#FF00FF) selection.',
          },
          mask_image_path: {
            ...path,
            description:
              'Local image with a translucent magenta (#FF00FF) selection.',
          },
        }),
      },
      anyOf: fields.map((field) => ({ required: [field] })),
    },
  };
}

function resolveImage(
  value: string,
  explicitPath: unknown,
  connection: Connection
) {
  return explicitPath === undefined && !isLocalPath(value)
    ? mediaUrl(value)
    : uploadImage(value, connection);
}

export async function prepareArguments(
  name: string,
  args: Args,
  connection: Connection
): Promise<Args> {
  if (!tools.has(name)) return args;
  const value = source(args, fields);
  const { image_path, image_url, ...rest } = args;
  let mask: string | undefined;
  if (name === 'remove_object') {
    mask = source(args, maskFields, true);
    if (
      !mask &&
      (typeof args.target_description !== 'string' ||
        !args.target_description.trim())
    )
      throw new Error('Provide a mask or target_description.');
    delete rest.mask_image_path;
  }
  rest.image_url = await resolveImage(value, image_path, connection);
  if (mask)
    rest.mask_image_url = await resolveImage(
      mask,
      args.mask_image_path,
      connection
    );
  return rest;
}
