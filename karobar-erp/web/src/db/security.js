// Who may do what. Checked inside Book (so no screen can skip it) and used by the UI to hide
// what a role can't use.

export const ROLES = {
  owner: {
    label: 'Owner',
    about: 'Everything, including users, security and company settings',
  },
  accountant: {
    label: 'Accountant',
    about: 'By default: enter, alter and cancel vouchers, manage ledgers, see all reports',
  },
  entry: {
    label: 'Data entry',
    about: 'By default: enter new vouchers and ledgers, see Day Book. Cannot alter, cancel or see financial reports',
  },
  viewer: {
    label: 'Viewer',
    about: 'By default: see reports only. Cannot change anything',
  },
};

export const DEFAULT_ALLOW = {
  owner: '*',
  accountant: ['voucher.create', 'voucher.alter', 'voucher.cancel', 'ledger.create', 'ledger.alter', 'group.edit',
    'vtype.edit', 'stock.edit', 'reports.view', 'daybook.view', 'backup'],
  entry: ['voucher.create', 'ledger.create', 'daybook.view'],
  viewer: ['reports.view', 'daybook.view'],
};

/**
 * What the owner may switch on or off for the other roles, in the order shown.
 * Company settings and users/security stay with the owner, so a company can never lock its owner out.
 */
export const GRANTABLE = [
  'voucher.create', 'voucher.alter', 'voucher.cancel',
  'ledger.create', 'ledger.alter', 'group.edit', 'vtype.edit', 'stock.edit',
  'daybook.view', 'reports.view', 'backup',
];

/** The actions a role has: the company's own choice if the owner changed it, else the default */
export function allowedFor(role, rules = null) {
  if (role === 'owner') return '*';
  return rules?.[role] || DEFAULT_ALLOW[role] || [];
}

/** user = null means security is off: everything allowed */
export function can(user, action, rules = null) {
  if (!user) return true;
  const a = allowedFor(user.role, rules);
  return a === '*' || a.includes(action);
}

/** Which screen needs which permission */
export const SCREEN_NEEDS = {
  home: null, // the Cockpit
  'og-sales': null, 'og-purchase': null, 'og-salesman-new': 'reports.view', 'og-salesmen': 'reports.view', 'og-field': 'reports.view', 'og-reports': 'reports.view', 'og-stockcreate': null, 'og-money': null, 'og-hit': null,
  voucher: null, // checked per action inside the screen
  bankreco: 'reports.view', vatreturn: 'reports.view', tds: 'reports.view', interest: 'reports.view', costcentres: 'reports.view', 'og-foc': null,
  daybook: 'daybook.view',
  ledger: 'reports.view',
  tb: 'reports.view',
  pl: 'reports.view',
  bs: 'reports.view',
  ledgers: null,
  'ledger-edit': null,
  groups: 'group.edit',
  stock: 'stock.edit',
  company: null, // everyone can see it; editing needs company.edit
  import: 'ledger.create',
  cashbank: 'reports.view',
  monthly: 'reports.view',
  ratios: 'reports.view',
  registers: 'reports.view',
  outstandings: 'reports.view',
  multiprint: 'reports.view',
  vtypes: 'daybook.view', // editing needs vtype.edit
  multiledgers: 'ledger.create',
  multigroups: 'group.edit',
  inventory: 'stock.edit',
  multiitems: 'stock.edit',
  copyalloc: 'stock.edit',
  stocksummary: 'reports.view',
  godownsummary: 'reports.view',
  orders: 'reports.view',
  itemvouchers: 'reports.view',
};

export const ACTION_TEXT = {
  'voucher.create': 'enter vouchers',
  'voucher.alter': 'alter vouchers',
  'voucher.cancel': 'cancel vouchers',
  'ledger.create': 'create ledgers',
  'ledger.alter': 'alter ledgers',
  'group.edit': 'change groups',
  'vtype.edit': 'change voucher types',
  'stock.edit': 'manage stock items and closing stock',
  'company.edit': 'change company details',
  'users.manage': 'manage users and security',
  'reports.view': 'see financial reports',
  backup: 'download backups',
  'daybook.view': 'see the Day Book',
};
