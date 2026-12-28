// The app shares the business logic in ../shared (store, calc, route, format, bs) with the web and
// desktop apps, so orders and approvals follow exactly the same rules on the phone as in the office. Metro watches the repo root
// for those files but resolves packages (react, nepali-date-converter…) only from this app's node_modules,
// so the web app's React never gets bundled twice.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const app = __dirname
const root = path.resolve(app, '..')
const config = getDefaultConfig(app)
config.watchFolders = [root]
config.resolver.nodeModulesPaths = [path.resolve(app, 'node_modules')]
config.resolver.disableHierarchicalLookup = true
module.exports = config
