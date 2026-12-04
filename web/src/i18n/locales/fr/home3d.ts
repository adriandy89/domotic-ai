import type { Home3DNS } from '../en/home3d';

export const home3d: Home3DNS = {
  loading: 'Chargement de la vue 3D…',
  loadFailed: 'Impossible de charger la vue 3D.',
  retry: 'Réessayer',
  noWebgl: {
    title: "La 3D n'est pas disponible sur cet appareil",
    description:
      'Ce navigateur ne peut pas afficher de graphismes 3D. Le plan montre où se trouve chaque chose.',
    toPlan: 'Ouvrir le plan',
  },
  empty: {
    title: 'Configurez la vue 3D de {{name}}',
    description:
      'Partez d’une maison toute prête et ajustez-la ensuite. Les appareils déjà placés sur le plan suivent.',
    askManager: 'Un gestionnaire de ce logement peut configurer sa vue 3D.',
    soon: 'Bientôt',
    template: {
      title: 'Partir d’un modèle',
      description: 'Choisissez une maison toute prête proche de la vôtre.',
      action: 'Choisir un modèle',
    },
    draw: {
      title: 'La dessiner',
      description: 'Dessinez vous-même les pièces, murs, portes et fenêtres.',
    },
    assistant: {
      title: 'La décrire à l’assistant',
      description:
        'Décrivez votre logement à l’assistant de conception et il le construit pour vous.',
    },
  },
  templates: {
    title: 'Choisissez un modèle',
    description: 'Vous pourrez tout changer ensuite.',
    label: 'Modèles',
    studio: {
      name: 'Studio',
      summary: 'Environ 40 m² · pièce ouverte, salle de bains et entrée',
    },
    'flat-2br': {
      name: 'Appartement deux chambres',
      summary: 'Environ 75 m² · séjour, cuisine, 2 chambres, salle de bains',
    },
    'house-3br': {
      name: 'Maison trois chambres',
      summary: 'Environ 110 m² · deux niveaux, 3 chambres',
    },
    devicesCarried_one: '{{count}} appareil du plan y sera placé.',
    devicesCarried_other: '{{count}} appareils du plan y seront placés.',
    noDevicesCarried:
      "Aucun appareil n'est encore sur le plan : vous pourrez les placer plus tard.",
    save: 'Utiliser ce logement',
    saving: 'Enregistrement…',
    cancel: 'Annuler',
  },
  rooms: {
    living: 'Séjour',
    kitchen: 'Cuisine',
    dining: 'Salle à manger',
    bedroom: 'Chambre',
    bathroom: 'Salle de bains',
    toilet: 'WC',
    hall: 'Entrée',
    office: 'Bureau',
    laundry: 'Buanderie',
    storage: 'Rangement',
    garage: 'Garage',
    terrace: 'Terrasse',
    other: 'Pièce',
  },
  levels: {
    ground: 'Rez-de-chaussée',
    upper: 'Étage {{n}}',
  },
  toolbar: {
    label: 'Outils de la vue 3D',
    rotateLeft: 'Tourner à gauche',
    rotateRight: 'Tourner à droite',
    zoomIn: 'Zoom avant',
    zoomOut: 'Zoom arrière',
    fit: 'Ajuster à la vue',
    walls: 'Murs',
    wallsUp: 'Levés',
    wallsCutaway: 'Coupés',
    wallsDown: 'Baissés',
    level: 'Niveau',
  },
  hint: 'Glissez pour déplacer · Q / E pour tourner · molette ou pincement pour zoomer',
  canvasLabel: 'Vue 3D de {{name}}',
  room: {
    area: '{{area}} m²',
    temperature: 'Température',
    humidity: 'Humidité',
    devices: 'Appareils',
    noDevices: 'Aucun appareil dans cette pièce.',
    allOff: 'Éteindre les lumières',
    allOffDone_one: '{{count}} lumière éteinte',
    allOffDone_other: '{{count}} lumières éteintes',
    nothingOn: 'Aucune lumière n’est allumée ici',
    close: 'Fermer',
  },
  list: {
    title: 'Appareils',
    unplaced: 'Non placés en 3D',
    none: 'Aucun appareil dans ce logement.',
    locate: 'Afficher {{name}} en 3D',
  },
  errors: {
    saveFailed: "Impossible d'enregistrer la vue 3D. Réessayez.",
    invalid: "La vue 3D a été refusée car elle n'est pas valide.",
    forbidden: 'Seuls les gestionnaires peuvent modifier la vue 3D.',
    conflict:
      "Quelqu'un d'autre a enregistré la vue 3D avant vous. Rechargez-la et réessayez.",
  },
  updatedElsewhere: "La vue 3D a été mise à jour par quelqu'un d'autre.",
};
