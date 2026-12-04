import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AssistantReply } from './blocks';
import { assertStrict, toStrictJsonSchema } from './strict';
import { ToolArgs, toolDefinitions } from './tools';

describe('strict JSON Schema (T5.1)', () => {
  it('the reply and every tool schema meet the strict-mode rules', () => {
    expect(() => toStrictJsonSchema(AssistantReply)).not.toThrow();
    const tools = toolDefinitions();
    expect(tools.map((t) => t.name)).toEqual(Object.keys(ToolArgs));
    for (const t of tools) expect(t.strict).toBe(true);
  });

  it('discriminated unions become anyOf; format keeps no regex; no $schema', () => {
    const s = JSON.stringify(toStrictJsonSchema(AssistantReply));
    expect(s).not.toContain('oneOf');
    expect(s).toContain('"anyOf"');
    expect(s).toContain('"format":"uuid"');
    expect(s).not.toContain('"pattern"');
    expect(s).not.toContain('$schema');
  });

  it('refuses what strict mode does not allow', () => {
    const bad: [string, z.ZodType][] = [
      ['optional field', z.object({ a: z.string().optional() })],
      ['open object', z.looseObject({ a: z.string() })],
      ['root union', z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])],
      ['root not object', z.array(z.string())],
      [
        'intersection',
        z.object({ a: z.intersection(z.object({ x: z.string() }), z.object({ y: z.string() })) }),
      ],
    ];
    for (const [what, schema] of bad) {
      expect(() => toStrictJsonSchema(schema), what).toThrow(/strict schema/);
    }
    expect(() =>
      assertStrict({
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
        oneOf: [],
      }),
    ).toThrow();
  });

  it('nullable is how a field is left out', () => {
    const s = toStrictJsonSchema(ToolArgs.prepare_change_proposal) as {
      required: string[];
      properties: Record<string, { anyOf?: unknown[] }>;
    };
    expect(s.required).toEqual(['kind', 'itemId', 'startsAt', 'endsAt', 'quantity']);
    expect(s.properties.startsAt!.anyOf).toContainEqual({ type: 'null' });
  });

  it('parses a typical reply and refuses facts the model may not send', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(
      AssistantReply.parse({
        blocks: [
          { type: 'text', markdown: "I've prepared this." },
          { type: 'booking_proposal', proposalId: id },
        ],
      }).blocks,
    ).toHaveLength(2);
    expect(AssistantReply.safeParse({ blocks: [] }).success).toBe(false);
    // A proposal block with a price in it is not a proposal block.
    expect(
      AssistantReply.safeParse({
        blocks: [{ type: 'booking_proposal', proposalId: id, price: 1 }],
      }).success,
    ).toBe(false);
  });
});
