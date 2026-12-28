// Which role may open which business page (was in the old office app's menu). Used by the Cockpit's links
// and the Settings role table.
const ALL = ['Owner']
export const NAV = [
  { id: 'cockpit', label: 'Cockpit', roles: [...ALL, 'Supervisor', 'Accountant'] },
  { id: 'transactions', label: 'Transactions', roles: [...ALL, 'Salesman', 'Billing', 'Accountant'] },
  { id: 'imports', label: 'Purchase', roles: [...ALL, 'Store', 'Accountant'] },
  { id: 'sales', label: 'Sales', roles: [...ALL, 'Supervisor', 'Salesman', 'Store', 'Billing', 'Accountant'] },
  { id: 'inventory', label: 'Inventory', roles: [...ALL, 'Supervisor', 'Salesman', 'Store', 'Billing'] },
  { id: 'partners', label: 'Customers', roles: [...ALL, 'Supervisor', 'Salesman', 'Billing', 'Accountant'] },
  { id: 'salesmen', label: 'Salesmen', roles: [...ALL, 'Supervisor'] },
  { id: 'salesman-new', label: 'New salesman', roles: [...ALL, 'Supervisor'] },
  { id: 'field', label: 'Field sales', roles: [...ALL, 'Supervisor', 'Billing', 'Accountant'] },
  { id: 'accounts', label: 'Accounts', roles: [...ALL, 'Billing', 'Accountant'] },
  { id: 'reports', label: 'Reports', roles: [...ALL, 'Supervisor', 'Accountant'] },
  { id: 'settings', label: 'Settings', roles: ALL },
]
