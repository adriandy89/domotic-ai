// Shared words reused across many screens. Canonical (English); es/fr mirror the shape.
export const common = {
  appName: 'Domotic AI',
  user: 'User',
  logout: 'Logout',
  menu: 'Menu',

  // actions
  save: 'Save',
  saving: 'Saving...',
  saved: 'Saved',
  cancel: 'Cancel',
  create: 'Create',
  creating: 'Creating...',
  add: 'Add',
  edit: 'Edit',
  update: 'Update',
  updating: 'Updating...',
  delete: 'Delete',
  deleting: 'Deleting...',
  remove: 'Remove',
  rename: 'Rename',
  close: 'Close',
  send: 'Send',
  sending: 'Sending...',
  search: 'Search...',
  loading: 'Loading...',
  tryAgain: 'Try again',
  enable: 'Enable',
  disable: 'Disable',
  clearFilters: 'Clear filters',
  copy: 'Copy',
  copied: 'Copied',
  goBack: 'Go back',

  // labels / states
  name: 'Name',
  description: 'Description',
  noDescription: 'No description',
  status: 'Status',
  type: 'Type',
  category: 'Category',
  home: 'Home',
  device: 'Device',
  actions: 'Actions',
  active: 'Active',
  inactive: 'Inactive',
  enabled: 'Enabled',
  disabled: 'Disabled',
  online: 'Online',
  offline: 'Offline',
  connected: 'Connected',
  disconnected: 'Disconnected',
  optional: 'optional',
  all: 'All',
  allHomes: 'All homes',
  none: 'None',
  noData: 'No data',
  na: 'N/A',
  createdAt: 'Created at',
  updatedAt: 'Updated at',
  lastUpdate: 'Last update',
  lastSeen: 'Last seen',
  selectHome: 'Select home',
  filterByHome: 'Filter by home:',
  selected: '{{count}} selected',
  confirmDelete:
    'Are you sure you want to delete "{{name}}"? This action cannot be undone.',

  errors: {
    tooManyRequests: 'Too many requests. Wait a moment and try again.',
    tooManyRequestsWait: 'Too many requests. Try again in {{seconds}} s.',
    tooManyRequestsWaitMinutes:
      'Too many requests. Try again in {{minutes}} min.',
    tooManyRequestsWaitHours: 'Too many requests. Try again in {{hours}} h.',
  },

  themeMenu: 'Theme',
  errorBoundary: {
    title: 'Something went wrong',
    description:
      'This part of the page failed to load. You can try again or go back to the dashboard.',
    retry: 'Try again',
    home: 'Go to dashboard',
  },
  themeMode: {
    light: 'Light',
    dark: 'Dark',
    system: 'System',
    moreStyles: 'More styles…',
  },

  channel: {
    EMAIL: 'Email',
    SMS: 'SMS',
    PUSH: 'App',
    TELEGRAM: 'Telegram',
    WEBHOOK: 'Webhook',
  },

  weekdayShort: {
    mon: 'Mon',
    tue: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun',
  },
  weekdayLong: {
    mon: 'Monday',
    tue: 'Tuesday',
    wed: 'Wednesday',
    thu: 'Thursday',
    fri: 'Friday',
    sat: 'Saturday',
    sun: 'Sunday',
  },

  // App version / auto-update notice
  version: {
    updateAvailable: 'New version available',
    updatingSoon: 'It will update automatically shortly…',
  },
};

export type CommonNS = typeof common;
