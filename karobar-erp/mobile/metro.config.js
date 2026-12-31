// The app shares the business logic in ../shared (store, calc, route, format, bs) with the web and
// desktop apps, so orders and approvals follow exactly the same rules on the phone as in the office. Metro watches the repo root
// for those files but resolves packages (react, nepali-date-converter…) only from this app's node_modules,
// so the web app's React never gets bundled twice.
// The cloud code is shared too: web/src/sync/{sales,purchase,money}.js run here, with "./cloud.js" pointed at this app's
// src/cloud.js (the phone's Supabase client and sign-in) and "@shared/…" at ../shared.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const app = __dirname
const root = path.resolve(app, '..')
const config = getDefaultConfig(app)
config.watchFolders = [root]
config.resolver.nodeModulesPaths = [path.resolve(app, 'node_modules')]
config.resolver.disableHierarchicalLookup = true
const SYNC = path.join(root, 'web', 'src', 'sync') + path.sep
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === './cloud.js' && context.originModulePath.startsWith(SYNC)) {
    return { type: 'sourceFile', filePath: path.join(app, 'src', 'cloud.js') }
  }
  if (moduleName.startsWith('@shared/')) {
    return context.resolveRequest(context, path.join(root, 'shared', moduleName.slice('@shared/'.length)), platform)
  }
  return context.resolveRequest(context, moduleName, platform)
}
module.exports = config
