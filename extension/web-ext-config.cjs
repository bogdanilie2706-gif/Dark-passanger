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
    // 0.2.0 ships the dark PDF viewer (pdf/, with the vendored PDF.js build).
    'scripts',
    'scripts/**',
  ],
};
