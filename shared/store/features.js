// Parts of the salesman app the owner can turn off (Settings on the owner's phone). Kept in the cloud as
// company_settings.app_features: { key: false } for each one turned off; anything not there is on.
export const FEATURES = [
  ['orders', 'Take orders', 'The Orders tab and New order'],
  ['edit_rate', 'Change rates and discounts', 'Off: orders go at the list price, no discount'],
  ['collect', 'Collect money', 'The Money tab: cash, cheques, QR'],
  ['expenses', 'Field expenses', 'Fuel, food and other costs on the road'],
  ['balances', 'See shop balances and bills', 'What each shop owes, its bills and overdue days'],
  ['stock', 'See stock', 'The Stock tab'],
  ['reports', 'Reports', 'Earnings, product sales and the other reports'],
  ['new_shop', 'Add new shops', 'New shop on the Shops screen'],
  ['goods_back', 'Goods back', 'Taking returned goods from a shop'],
]
/** is this part of the salesman app on? (the owner always has everything) */
export const feat = (state, key) => !(state?.appFeatures && state.appFeatures[key] === false)
