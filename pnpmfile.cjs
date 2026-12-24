function readPackage(pkg) {
  if (pkg.name === 'loro-crdt') {
    pkg.types = './bundler/index.d.ts';
    pkg.exports = {
      '.': { types: './bundler/index.d.ts', node: './nodejs/index.js', import: './bundler/index.js', default: './bundler/index.js' },
      './nodejs': './nodejs/index.js',
      './nodejs/*': './nodejs/*',
      './bundler': './bundler/index.js',
      './bundler/*': './bundler/*',
      './browser': './browser/index.js',
      './browser/*': './browser/*',
      './package.json': './package.json'
    };
  }
  return pkg;
}
module.exports = { hooks: { readPackage } };
