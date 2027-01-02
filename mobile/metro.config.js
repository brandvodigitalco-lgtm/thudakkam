// Metro also watches the shared web dictionaries so web and app use the same text.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../web/shared/i18n")];

module.exports = config;
