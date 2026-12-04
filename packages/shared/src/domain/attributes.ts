import { z } from 'zod';

/** One admin-defined field on a resource type (ADR-0006). */
export const AttributeField = z
  .object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and _; start with a letter'),
    label: z.string().trim().min(1).max(80),
    type: z.enum(['text', 'number', 'boolean', 'select']),
    required: z.boolean(),
    options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .superRefine((f, ctx) => {
    if (f.type === 'select') {
      if (!f.options || f.options.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: 'A select field needs options',
        });
      } else if (new Set(f.options).size !== f.options.length) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Options must be unique' });
      }
    } else if (f.options !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Only select fields have options',
      });
    }
  });
export type AttributeField = z.infer<typeof AttributeField>;

export const AttributeSchema = z
  .array(AttributeField)
  .max(30)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    fields.forEach((f, i) => {
      if (seen.has(f.key)) {
        ctx.addIssue({ code: 'custom', path: [i, 'key'], message: `Duplicate key "${f.key}"` });
      }
      seen.add(f.key);
    });
  });
export type AttributeSchema = z.infer<typeof AttributeSchema>;

export const AttributeValue = z.union([z.string().max(500), z.number().finite(), z.boolean()]);
export const AttributeValues = z.record(z.string(), AttributeValue);
export type AttributeValues = z.infer<typeof AttributeValues>;

export interface AttributeIssue {
  key: string;
  message: string;
}

/**
 * Checks resource attribute values against the type's schema. Unknown keys, wrong types,
 * select values outside the options and missing required fields are all reported.
 */
export function validateAttributes(
  schema: AttributeSchema,
  values: AttributeValues,
): AttributeIssue[] {
  const issues: AttributeIssue[] = [];
  const byKey = new Map(schema.map((f) => [f.key, f]));

  for (const key of Object.keys(values)) {
    if (!byKey.has(key)) issues.push({ key, message: 'Not a field of this resource type' });
  }
  for (const field of schema) {
    const value = values[field.key];
    if (value === undefined || value === '') {
      if (field.required) issues.push({ key: field.key, message: `${field.label} is required` });
      continue;
    }
    const ok =
      (field.type === 'text' && typeof value === 'string') ||
      (field.type === 'number' && typeof value === 'number') ||
      (field.type === 'boolean' && typeof value === 'boolean') ||
      (field.type === 'select' &&
        typeof value === 'string' &&
        (field.options ?? []).includes(value));
    if (!ok) {
      issues.push({
        key: field.key,
        message:
          field.type === 'select'
            ? `${field.label} must be one of: ${(field.options ?? []).join(', ')}`
            : `${field.label} must be a ${field.type}`,
      });
    }
  }
  return issues;
}
