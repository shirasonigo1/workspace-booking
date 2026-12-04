import { ESLint } from 'eslint';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** T5.9: the assistant can't reach the data layer (ADR-0010, CLAUDE.md rule 2). */
const root = path.resolve(__dirname, '../../..');
const eslint = new ESLint({ cwd: root });
const inAssistant = path.join(root, 'apps/api/src/modules/assistant/probe.ts');

async function errors(code: string, filePath = inAssistant) {
  const [r] = await eslint.lintText(code, { filePath });
  return r!.messages
    .filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

describe('assistant import boundary (T5.9)', () => {
  const refused = [
    "import { PrismaClient } from '../../generated/prisma/client';",
    "import type { Prisma } from '../../generated/prisma/client';",
    "import { x } from '../../generated/prisma';",
    "import { PrismaPg } from '@prisma/adapter-pg';",
    "import type { Db } from '../../platform/db';",
    "import { bookingRepository } from '../booking/repository';",
    "import { x } from './repository';",
    "import pg from 'pg';",
    "export { bookingRepository } from '../booking/repository';",
    "export * from '../../generated/prisma/client';",
    "const m = await import('../booking/repository');",
    "const m = await import('../../generated/prisma/client');",
    "const r = require('../booking/repository');",
  ];
  for (const code of refused) {
    it(`refuses: ${code}`, async () => {
      expect(await errors(code)).not.toEqual([]);
    });
  }

  const allowed = [
    "import type { BookingService } from '../booking';",
    "import { ToolArgs } from '@wb/shared';",
    "import type { RequestContext } from '../../platform/context';",
  ];
  for (const code of allowed) {
    it(`allows: ${code}`, async () => {
      expect(await errors(code)).toEqual([]);
    });
  }
});
