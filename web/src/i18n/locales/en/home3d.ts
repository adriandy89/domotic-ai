export const home3d = {
  loading: 'Loading the 3D view…',
  loadFailed: "Couldn't load the 3D view.",
  retry: 'Try again',
  noWebgl: {
    title: '3D is not available on this device',
    description:
      'This browser cannot draw 3D graphics. The floor plan shows where everything is.',
    toPlan: 'Open the floor plan',
  },
  empty: {
    title: 'Set up the 3D view of {{name}}',
    description:
      'Start from a ready-made home and adjust it later. Devices already on the floor plan come along.',
    askManager: 'A manager of this home can set up its 3D view.',
    soon: 'Coming soon',
    template: {
      title: 'Start from a template',
      description: 'Pick a ready-made home similar to yours.',
      action: 'Choose a template',
    },
    draw: {
      title: 'Draw it',
      description: 'Draw rooms, walls, doors and windows yourself.',
    },
    assistant: {
      title: 'Describe it to the assistant',
      description:
        'Tell the design assistant about your home and it builds it for you.',
    },
  },
  templates: {
    title: 'Choose a template',
    description: 'You can change everything later.',
    label: 'Templates',
    studio: {
      name: 'Studio',
      summary: 'About 40 m² · open plan, bathroom and hall',
    },
    'flat-2br': {
      name: 'Two-bedroom flat',
      summary: 'About 75 m² · living room, kitchen, 2 bedrooms, bathroom',
    },
    'house-3br': {
      name: 'Three-bedroom house',
      summary: 'About 110 m² · two floors, 3 bedrooms',
    },
    devicesCarried_one:
      '{{count}} device from the floor plan will be placed in it.',
    devicesCarried_other:
      '{{count}} devices from the floor plan will be placed in it.',
    noDevicesCarried:
      'No device is on the floor plan yet: you can place them later.',
    save: 'Use this home',
    saving: 'Saving…',
    cancel: 'Cancel',
  },
  rooms: {
    living: 'Living room',
    kitchen: 'Kitchen',
    dining: 'Dining room',
    bedroom: 'Bedroom',
    bathroom: 'Bathroom',
    toilet: 'Toilet',
    hall: 'Hall',
    office: 'Office',
    laundry: 'Laundry',
    storage: 'Storage',
    garage: 'Garage',
    terrace: 'Terrace',
    other: 'Room',
  },
  levels: {
    ground: 'Ground floor',
    upper: 'Floor {{n}}',
  },
  toolbar: {
    label: '3D view tools',
    rotateLeft: 'Rotate left',
    rotateRight: 'Rotate right',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit to view',
    walls: 'Walls',
    wallsUp: 'Up',
    wallsCutaway: 'Cutaway',
    wallsDown: 'Down',
    level: 'Floor',
  },
  hint: 'Drag to move · Q / E to rotate · scroll or pinch to zoom',
  canvasLabel: '3D view of {{name}}',
  room: {
    area: '{{area}} m²',
    temperature: 'Temperature',
    humidity: 'Humidity',
    devices: 'Devices',
    noDevices: 'No devices in this room.',
    allOff: 'Turn off the lights',
    allOffDone_one: 'Turned off {{count}} light',
    allOffDone_other: 'Turned off {{count}} lights',
    nothingOn: 'No light is on here',
    close: 'Close',
  },
  list: {
    title: 'Devices',
    unplaced: 'Not placed in 3D',
    none: 'No devices in this home.',
    locate: 'Show {{name}} in 3D',
  },
  errors: {
    saveFailed: "Couldn't save the 3D view. Try again.",
    invalid: 'The 3D view was refused because it is not valid.',
    forbidden: 'Only managers can change the 3D view.',
    conflict: 'Someone else saved the 3D view first. Reload it and try again.',
  },
  updatedElsewhere: 'The 3D view was updated by someone else.',
};

export type Home3DNS = typeof home3d;
