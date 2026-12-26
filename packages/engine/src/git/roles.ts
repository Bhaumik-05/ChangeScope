// The module names that mark a side (F02 spec, "Module sets"). Data: extending a set changes no rule.

export const clientModules: ReadonlySet<string> = new Set([
  'react',
  'react-dom',
  'react-router',
  'react-router-dom',
  'react-redux',
  '@reduxjs/toolkit',
]);

export const serverModules: ReadonlySet<string> = new Set(['express', 'mongoose', 'mongodb']);
