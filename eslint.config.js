import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/playwright-report/**',
      '**/test-results/**',
      'apps/web/e2e/.dist/**',
      'apps/web/e2e/.auth/**',
      '**/node_modules/**',
      '**/dist/**',
      'apps/api/server.mjs',
      'apps/api/src/generated/**',
      'apps/api/prisma/migrations/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  // Module boundaries (ARCHITECTURE.md §4): a repository is private to its own module.
  {
    files: ['apps/api/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*/repository', '../*/repository.js', '**/modules/*/repository*'],
              message: "Repositories are private to their module. Call the other module's service.",
            },
          ],
        },
      ],
    },
  },
  // ADR-0010: the assistant never touches the data layer.
  {
    files: ['apps/api/src/modules/assistant/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/generated/prisma*',
                '@prisma/*',
                '**/platform/db*',
                '**/repository*',
                'pg',
              ],
              message: 'The assistant module may only call business services (ADR-0010).',
            },
          ],
        },
      ],
      // Dynamic loading would get round the list above, and the assistant never needs it (T5.9).
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression',
          message: 'No dynamic import() in the assistant module (ADR-0010).',
        },
        {
          selector: "CallExpression[callee.name='require']",
          message: 'No require() in the assistant module (ADR-0010).',
        },
      ],
    },
  },
);
