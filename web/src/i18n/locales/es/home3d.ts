import type { Home3DNS } from '../en/home3d';

export const home3d: Home3DNS = {
  loading: 'Cargando la vista 3D…',
  loadFailed: 'No se pudo cargar la vista 3D.',
  retry: 'Reintentar',
  noWebgl: {
    title: 'El 3D no está disponible en este dispositivo',
    description:
      'Este navegador no puede dibujar gráficos 3D. El plano muestra dónde está cada cosa.',
    toPlan: 'Abrir el plano',
  },
  empty: {
    title: 'Configura la vista 3D de {{name}}',
    description:
      'Empieza con una casa ya hecha y ajústala después. Los dispositivos que ya están en el plano vienen incluidos.',
    askManager: 'Un gestor de este hogar puede configurar su vista 3D.',
    soon: 'Próximamente',
    template: {
      title: 'Empezar con una plantilla',
      description: 'Elige una casa ya hecha parecida a la tuya.',
      action: 'Elegir plantilla',
    },
    draw: {
      title: 'Dibújala',
      description: 'Dibuja tú las habitaciones, paredes, puertas y ventanas.',
    },
    assistant: {
      title: 'Descríbesela al asistente',
      description:
        'Cuéntale tu casa al asistente de diseño y la construirá por ti.',
    },
  },
  templates: {
    title: 'Elige una plantilla',
    description: 'Podrás cambiarlo todo después.',
    label: 'Plantillas',
    studio: {
      name: 'Estudio',
      summary: 'Unos 40 m² · espacio abierto, baño y recibidor',
    },
    'flat-2br': {
      name: 'Piso de dos dormitorios',
      summary: 'Unos 75 m² · salón, cocina, 2 dormitorios y baño',
    },
    'house-3br': {
      name: 'Casa de tres dormitorios',
      summary: 'Unos 110 m² · dos plantas, 3 dormitorios',
    },
    devicesCarried_one: 'Se colocará en ella {{count}} dispositivo del plano.',
    devicesCarried_other:
      'Se colocarán en ella {{count}} dispositivos del plano.',
    noDevicesCarried:
      'Aún no hay dispositivos en el plano: podrás colocarlos después.',
    save: 'Usar esta casa',
    saving: 'Guardando…',
    cancel: 'Cancelar',
  },
  rooms: {
    living: 'Salón',
    kitchen: 'Cocina',
    dining: 'Comedor',
    bedroom: 'Dormitorio',
    bathroom: 'Baño',
    toilet: 'Aseo',
    hall: 'Recibidor',
    office: 'Despacho',
    laundry: 'Lavadero',
    storage: 'Trastero',
    garage: 'Garaje',
    terrace: 'Terraza',
    other: 'Habitación',
  },
  levels: {
    ground: 'Planta baja',
    upper: 'Planta {{n}}',
  },
  toolbar: {
    label: 'Herramientas de la vista 3D',
    rotateLeft: 'Girar a la izquierda',
    rotateRight: 'Girar a la derecha',
    zoomIn: 'Acercar',
    zoomOut: 'Alejar',
    fit: 'Ajustar a la vista',
    walls: 'Paredes',
    wallsUp: 'Levantadas',
    wallsCutaway: 'Recortadas',
    wallsDown: 'Bajadas',
    level: 'Planta',
  },
  hint: 'Arrastra para mover · Q / E para girar · rueda o pellizco para acercar',
  canvasLabel: 'Vista 3D de {{name}}',
  room: {
    area: '{{area}} m²',
    temperature: 'Temperatura',
    humidity: 'Humedad',
    devices: 'Dispositivos',
    noDevices: 'No hay dispositivos en esta habitación.',
    allOff: 'Apagar las luces',
    allOffDone_one: 'Apagada {{count}} luz',
    allOffDone_other: 'Apagadas {{count}} luces',
    nothingOn: 'No hay ninguna luz encendida aquí',
    close: 'Cerrar',
  },
  list: {
    title: 'Dispositivos',
    unplaced: 'Sin colocar en 3D',
    none: 'No hay dispositivos en este hogar.',
    locate: 'Mostrar {{name}} en 3D',
  },
  errors: {
    saveFailed: 'No se pudo guardar la vista 3D. Inténtalo de nuevo.',
    invalid: 'Se rechazó la vista 3D porque no es válida.',
    forbidden: 'Solo los gestores pueden cambiar la vista 3D.',
    conflict:
      'Otra persona guardó la vista 3D antes. Recárgala e inténtalo de nuevo.',
  },
  updatedElsewhere: 'Otra persona ha actualizado la vista 3D.',
};
