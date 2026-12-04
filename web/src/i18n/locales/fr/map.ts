import type { MapNS } from '../en/map';

export const map: MapNS = {
  notFound: 'Maison introuvable',
  backToHomes: 'Retour aux Maisons',
  tabs: {
    label: 'Vues de la maison',
    plan: 'Plan',
    threeD: '3D',
  },
  threeD: {
    title: 'La vue 3D arrive bientôt',
    description:
      'Un modèle 3D de la maison et de ses appareils sera affiché ici. En attendant, le plan montre où se trouve chaque chose.',
    toPlan: 'Ouvrir le plan',
  },
  plan: {
    label: 'Plan',
    imageAlt: 'Plan de {{name}}',
    noImage: "Cette maison n'a pas encore de plan.",
    chooseImage: 'Choisir un plan',
  },
  toolbar: {
    label: 'Outils du plan',
    edit: 'Modifier le plan',
    done: 'Terminé',
    undo: 'Annuler',
    changeImage: 'Changer de plan',
    zoomIn: 'Zoom avant',
    zoomOut: 'Zoom arrière',
    fit: 'Ajuster à la vue',
    names: 'Afficher les noms',
  },
  hint: {
    view: 'Touchez un appareil pour ses actions rapides.',
    edit: "Faites glisser un appareil pour le déplacer. Appui long ou clic droit sur un espace libre pour en ajouter un. Les flèches déplacent l'appareil sélectionné ; Suppr le retire.",
    placing: "Touchez le plan à l'endroit de {{name}}.",
  },
  cancel: 'Annuler',
  placeCenter: 'Placer au centre',
  list: {
    title: 'Appareils',
    search: 'Rechercher des appareils',
    placed: 'Sur le plan',
    unplaced: 'Non placés',
    none: "Cette maison n'a aucun appareil.",
    nonePlaced: 'Aucun appareil sur le plan pour l’instant.',
    noMatches: 'Aucun appareil ne correspond.',
    allPlaced: 'Tous les appareils sont sur le plan.',
    place: 'Placer',
    placeLabel: 'Placer {{name}} sur le plan',
    removeLabel: 'Retirer {{name}} du plan',
    locate: 'Afficher {{name}} sur le plan',
  },
  marker: {
    lowBattery: 'batterie faible',
    alert: 'alerte',
    details: 'Détails',
  },
  details: {
    title: "Détails de l'appareil",
    close: 'Fermer les détails',
    removeFromPlan: 'Retirer du plan',
  },
  add: {
    title: 'Ajouter un appareil ici',
    none: 'Tous les appareils sont déjà sur le plan.',
  },
  errors: {
    saveFailed:
      "Impossible d'enregistrer la position de l'appareil. La modification a été annulée.",
  },
  image: {
    title: 'Choisir un plan',
    description:
      "Choisissez l'un des plans ou utilisez l'URL de votre propre image.",
    gallery: 'Plans',
    option: 'Plan {{n}}',
    customUrl: "Ou l'URL de votre propre image",
    customPlaceholder: 'https://exemple.com/plan.jpg',
    previewAlt: 'Aperçu du plan choisi',
    noImage: 'Aucune image choisie',
    loadFailed: "Impossible de charger cette image. Vérifiez l'URL.",
    invalidUrl:
      "Utilisez une URL d'image qui commence par https:// ou http://.",
    required: "Choisissez un plan ou saisissez l'URL d'une image.",
    saveFailed: "Impossible d'enregistrer le plan. Réessayez.",
  },
};
