import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

// Browser/game code must not use Node modules (only vite.config.ts does, for the build step)
const nodeImportPatterns = {
  group: ['node:*', 'fs', 'path', 'crypto'],
  message: 'Node modules are only for build tooling (vite.config.ts), not for code in src/.',
};

export default tseslint.config(
  // .claude/worktrees holds other checkouts of this repo (agent sessions): never lint them.
  { ignores: ['dist', 'node_modules', '.claude'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['*.config.js', '*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [nodeImportPatterns] }] },
  },
  // Service worker (runs in the worker scope, not in the page)
  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  // Architecture guard: core/ and ai/ are pure logic
  {
    files: ['src/core/**/*.ts', 'src/ai/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            nodeImportPatterns,
            {
              group: ['**/render', '**/render/**', '**/ui', '**/ui/**', '**/save', '**/save/**'],
              message: 'core/ and ai/ must not import from render/, ui/ or save/.',
            },
          ],
          paths: [
            {
              name: 'pixi.js',
              message: 'core/ and ai/ must not use PixiJS (pure logic, no rendering).',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message:
            'Only use the seeded RNG from the GameState - otherwise the game is not deterministic.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core/ and ai/ must not access the DOM.' },
        { name: 'document', message: 'core/ and ai/ must not access the DOM.' },
      ],
    },
  },
  // Director mode: the picture must be a pure function of scenario + frame number
  {
    files: ['src/regie/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['Math.random', 'Date.now', 'performance.now'].map((full) => {
          const [object, property] = full.split('.');
          return {
            object,
            property,
            message: 'Director mode must be deterministic: no random numbers and no real clocks.',
          };
        }),
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'requestAnimationFrame',
          message: 'Director mode must be deterministic: frames advance only through step().',
        },
      ],
    },
  },
  prettier,
);
