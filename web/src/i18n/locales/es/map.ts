import type { MapNS } from '../en/map';

export const map: MapNS = {
  notFound: 'Hogar no encontrado',
  backToHomes: 'Volver a Hogares',
  tabs: {
    label: 'Vistas del hogar',
    plan: 'Plano',
    threeD: '3D',
  },
  threeD: {
    title: 'La vista 3D llegará pronto',
    description:
      'Aquí verás un modelo 3D del hogar con sus dispositivos. Mientras tanto, el plano muestra dónde está cada cosa.',
    toPlan: 'Abrir el plano',
  },
  plan: {
    label: 'Plano',
    imageAlt: 'Plano de {{name}}',
    noImage: 'Este hogar aún no tiene plano.',
    chooseImage: 'Elegir un plano',
  },
  toolbar: {
    label: 'Herramientas del plano',
    edit: 'Editar plano',
    done: 'Listo',
    undo: 'Deshacer',
    changeImage: 'Cambiar plano',
    zoomIn: 'Acercar',
    zoomOut: 'Alejar',
    fit: 'Ajustar a la vista',
    names: 'Mostrar nombres',
  },
  hint: {
    view: 'Toca un dispositivo para ver sus acciones rápidas.',
    edit: 'Arrastra un dispositivo para moverlo. Mantén pulsado o haz clic derecho en un hueco para añadir uno. Las flechas mueven el seleccionado; Supr lo quita.',
    placing: 'Toca el plano donde va {{name}}.',
  },
  cancel: 'Cancelar',
  placeCenter: 'Colocar en el centro',
  list: {
    title: 'Dispositivos',
    search: 'Buscar dispositivos',
    placed: 'En el plano',
    unplaced: 'Sin colocar',
    none: 'Este hogar no tiene dispositivos.',
    nonePlaced: 'Aún no hay dispositivos en el plano.',
    noMatches: 'Ningún dispositivo coincide.',
    allPlaced: 'Todos los dispositivos están en el plano.',
    place: 'Colocar',
    placeLabel: 'Colocar {{name}} en el plano',
    removeLabel: 'Quitar {{name}} del plano',
    locate: 'Mostrar {{name}} en el plano',
  },
  marker: {
    lowBattery: 'batería baja',
    alert: 'alerta',
    details: 'Detalles',
  },
  details: {
    title: 'Detalles del dispositivo',
    close: 'Cerrar detalles',
    removeFromPlan: 'Quitar del plano',
  },
  add: {
    title: 'Añadir un dispositivo aquí',
    none: 'Todos los dispositivos ya están en el plano.',
  },
  errors: {
    saveFailed:
      'No se pudo guardar la posición del dispositivo. Se ha deshecho el cambio.',
  },
  image: {
    title: 'Elegir un plano',
    description: 'Elige uno de los planos o usa la URL de tu propia imagen.',
    gallery: 'Planos',
    option: 'Plano {{n}}',
    customUrl: 'O la URL de tu propia imagen',
    customPlaceholder: 'https://ejemplo.com/plano.jpg',
    previewAlt: 'Vista previa del plano elegido',
    noImage: 'Ninguna imagen elegida',
    loadFailed: 'No se pudo cargar esta imagen. Revisa la URL.',
    invalidUrl: 'Usa una URL de imagen que empiece por https:// o http://.',
    required: 'Elige un plano o escribe la URL de una imagen.',
    saveFailed: 'No se pudo guardar el plano. Inténtalo de nuevo.',
  },
};
