const createConfig = require('@comunica/actor-init-query/webpack.config.js');

const config = createConfig(__dirname);
// Allow for the about 180 kB of hdt-js
config.performance.maxAssetSize = 2_600_000;
config.performance.maxEntrypointSize = 2_600_000;

module.exports = config;
