const { createHash } = require('node:crypto');
const { transformSync } = require('@swc/core');

const ESM = /^\s*(import|export)\b|\bimport\.meta\b|\bimport\s*\(/m;
/**
 * Jest on Node 22 cannot `require` ES modules, although Node itself can. TypeScript and any ESM
 * dependency are compiled to CommonJS; plain CommonJS files pass through untouched.
 */
module.exports = {
  getCacheKey: (source, file) => createHash('sha256').update(`v1:${file}:${source}`).digest('hex'),
  process(source, file) {
    const ts = /\.[mc]?ts$/.test(file);
    if (!ts && !ESM.test(source)) return { code: source };
    return transformSync(source, {
      filename: file,
      sourceMaps: ts ? 'inline' : false,
      jsc: { target: 'es2023', parser: ts ? { syntax: 'typescript' } : { syntax: 'ecmascript' } },
      module: { type: 'commonjs' },
    });
  },
};
