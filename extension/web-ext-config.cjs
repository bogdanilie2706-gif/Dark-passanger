module.exports = {
  sourceDir: '.',
  ignoreFiles: [
    'package.json',
    'package-lock.json',
    'web-ext-config.cjs',
    'test',
    'test/**',
    'node_modules/**',
    'icons/README.md',
    'README.md',
    // Phase 7 (dark PDF viewer) ships in 0.2.0, never in the 0.1.0 package.
    'pdf',
    'pdf/**',
    'scripts',
    'scripts/**',
  ],
};
