import type { CommonNS } from '../en/common';

export const common: CommonNS = {
  appName: 'Domotic AI',
  user: 'Usuario',
  logout: 'Cerrar sesión',
  menu: 'Menú',

  save: 'Guardar',
  saving: 'Guardando...',
  saved: 'Guardado',
  cancel: 'Cancelar',
  create: 'Crear',
  creating: 'Creando...',
  add: 'Añadir',
  edit: 'Editar',
  update: 'Actualizar',
  updating: 'Actualizando...',
  delete: 'Eliminar',
  deleting: 'Eliminando...',
  remove: 'Quitar',
  rename: 'Renombrar',
  close: 'Cerrar',
  send: 'Enviar',
  sending: 'Enviando...',
  search: 'Buscar...',
  loading: 'Cargando...',
  tryAgain: 'Reintentar',
  enable: 'Activar',
  disable: 'Desactivar',
  clearFilters: 'Limpiar filtros',
  copy: 'Copiar',
  copied: 'Copiado',
  goBack: 'Volver',

  name: 'Nombre',
  description: 'Descripción',
  noDescription: 'Sin descripción',
  status: 'Estado',
  type: 'Tipo',
  category: 'Categoría',
  home: 'Hogar',
  device: 'Dispositivo',
  actions: 'Acciones',
  active: 'Activo',
  inactive: 'Inactivo',
  enabled: 'Activado',
  disabled: 'Desactivado',
  online: 'En línea',
  offline: 'Sin conexión',
  connected: 'Conectado',
  disconnected: 'Desconectado',
  optional: 'opcional',
  all: 'Todos',
  allHomes: 'Todos los hogares',
  none: 'Ninguno',
  noData: 'Sin datos',
  na: 'N/D',
  createdAt: 'Creado el',
  updatedAt: 'Actualizado el',
  lastUpdate: 'Última actualización',
  lastSeen: 'Visto por última vez',
  selectHome: 'Selecciona un hogar',
  filterByHome: 'Filtrar por hogar:',
  selected: '{{count}} seleccionados',
  confirmDelete:
    '¿Seguro que quieres eliminar "{{name}}"? Esta acción no se puede deshacer.',

  errors: {
    tooManyRequests:
      'Demasiadas peticiones. Espera un momento y vuelve a intentarlo.',
    tooManyRequestsWait:
      'Demasiadas peticiones. Vuelve a intentarlo en {{seconds}} s.',
    tooManyRequestsWaitMinutes:
      'Demasiadas peticiones. Vuelve a intentarlo en {{minutes}} min.',
    tooManyRequestsWaitHours:
      'Demasiadas peticiones. Vuelve a intentarlo en {{hours}} h.',
  },

  themeMenu: 'Tema',
  errorBoundary: {
    title: 'Algo ha fallado',
    description:
      'Esta parte de la página no se ha podido cargar. Puedes reintentarlo o volver al panel.',
    retry: 'Reintentar',
    home: 'Ir al panel',
  },
  themeMode: {
    light: 'Claro',
    dark: 'Oscuro',
    system: 'Sistema',
    moreStyles: 'Más estilos…',
  },

  channel: {
    EMAIL: 'Correo',
    SMS: 'SMS',
    PUSH: 'App',
    TELEGRAM: 'Telegram',
    WEBHOOK: 'Webhook',
  },

  weekdayShort: {
    mon: 'Lun',
    tue: 'Mar',
    wed: 'Mié',
    thu: 'Jue',
    fri: 'Vie',
    sat: 'Sáb',
    sun: 'Dom',
  },
  weekdayLong: {
    mon: 'Lunes',
    tue: 'Martes',
    wed: 'Miércoles',
    thu: 'Jueves',
    fri: 'Viernes',
    sat: 'Sábado',
    sun: 'Domingo',
  },

  // Aviso de versión / auto-actualización
  version: {
    updateAvailable: 'Nueva versión disponible',
    updatingSoon: 'Se actualizará automáticamente en breve…',
  },
};
