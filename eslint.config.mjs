// ESLint flat config. TypeScript rules apply to .ts; scripts and hooks are plain Node ES modules.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      'allure-results/',
      'allure-report/',
      'test-results/',
      'playwright-report/',
      'blob-report/',
      'scripts/__fixtures__/',
      '.claude/worktrees/',
      'reports/',
      '.stryker-tmp/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
      // A Playwright fixture without dependencies is written `async ({}, use) => ...`.
      'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
    },
  },
  {
    // ZAP runs these in its own engine and calls their functions by name.
    files: ['docker/zap-active/*.js'],
    languageOptions: { sourceType: 'script', globals: { Java: 'readonly' } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { varsIgnorePattern: '^(sendingRequest|responseReceived|scan|scanNode)$' },
      ],
    },
  },
  prettier,
);
