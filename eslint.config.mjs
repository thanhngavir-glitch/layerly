import tseslint from '@typescript-eslint/eslint-plugin';
import parser from '@typescript-eslint/parser';
import importPlugin from 'eslint-plugin-import';

export default [
  { ignores: ['**/dist/**', '**/node_modules/**', '**/layout-wasm/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser, parserOptions: { project: './tsconfig.base.json', tsconfigRootDir: import.meta.dirname } },
    plugins: { '@typescript-eslint': tseslint, import: importPlugin },
    rules: {
      ...tseslint.configs.recommended.rules,
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      'import/no-restricted-paths': ['error', { zones: [
        { target: './packages/engine', from: './packages/renderer/canvaskit', message: 'Engine cannot import renderer/canvaskit' },
        { target: './packages/engine', from: 'react', message: 'Engine cannot import React' }
      ] }]
    }
  }
];
