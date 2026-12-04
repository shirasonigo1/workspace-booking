import { z } from 'zod';

/**
 * JSON Schema for OpenAI strict mode (structured outputs and `strict: true` function tools), from
 * a Zod schema. Rules checked on 2026-12-04 against
 * developers.openai.com/api/docs/guides/structured-outputs: the root is an object; every object
 * lists all its properties as required and sets additionalProperties: false (optional = nullable);
 * anyOf is supported but oneOf, allOf, not and if/then/else are not.
 * Zod writes discriminated unions as oneOf and adds long regexes next to `format`, so both are
 * rewritten here; `assertStrict` then refuses anything the rules don't allow.
 */
export type JsonSchema = { [k: string]: unknown };

export function toStrictJsonSchema(schema: z.ZodType): JsonSchema {
  const raw = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }) as JsonSchema;
  delete raw.$schema;
  const out = rewrite(raw) as JsonSchema;
  assertStrict(out);
  return out;
}

function rewrite(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewrite);
  if (!node || typeof node !== 'object') return node;
  const n: JsonSchema = {};
  for (const [k, v] of Object.entries(node as JsonSchema))
    n[k === 'oneOf' ? 'anyOf' : k] = rewrite(v);
  // `format` already says it; Zod's regex for the same thing is only noise (and size).
  if (typeof n.format === 'string' && typeof n.pattern === 'string') delete n.pattern;
  return n;
}

const FORBIDDEN = [
  'oneOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  'dependentRequired',
  'dependentSchemas',
];

/** Throws with the JSON path of the first rule broken. */
export function assertStrict(schema: JsonSchema): void {
  if (schema.type !== 'object' || 'anyOf' in schema) {
    throw new Error('strict schema: the root must be an object, not anyOf');
  }
  walk(schema, '$');
}

function walk(node: unknown, path: string): void {
  if (Array.isArray(node)) return node.forEach((x, i) => walk(x, `${path}[${i}]`));
  if (!node || typeof node !== 'object') return;
  const n = node as JsonSchema;
  for (const k of FORBIDDEN) {
    if (k in n) throw new Error(`strict schema: ${path} uses unsupported "${k}"`);
  }
  if (n.type === 'object') {
    const props = Object.keys((n.properties as JsonSchema | undefined) ?? {});
    if (n.additionalProperties !== false) {
      throw new Error(`strict schema: ${path} needs additionalProperties: false`);
    }
    const req = new Set((n.required as string[] | undefined) ?? []);
    const missing = props.filter((p) => !req.has(p));
    if (missing.length > 0 || req.size !== props.length) {
      throw new Error(
        `strict schema: ${path} must list every property as required (missing: ${missing.join(', ')}); use nullable for optional`,
      );
    }
  }
  for (const [k, v] of Object.entries(n)) walk(v, `${path}.${k}`);
}
