import type { AuthNS } from '../en/auth';

export const auth: AuthNS = {
  welcomeBack: 'Bon retour',
  subtitle: 'Connectez-vous à votre tableau de bord Domotic AI',
  continueWith: 'Continuer avec {{provider}}',
  noAccount: "Vous n'avez pas de compte ?",
  signUp: "S'inscrire",
  createAccount: 'Créer un compte',
  registerSubtitle: 'Commencez dès aujourd’hui avec Domotic AI',
  signUpWith: 'S’inscrire avec {{provider}}',
  haveAccount: 'Vous avez déjà un compte ?',
  signIn: 'Se connecter',
  // refused sign-in (/login?error=)
  errors: {
    inactive:
      'Votre compte ou votre organisation est désactivé. Demandez à un administrateur de l’activer.',
    emailUnverified:
      'Votre fournisseur n’a pas vérifié cette adresse e-mail : elle ne peut pas ouvrir un compte existant. Vérifiez-la auprès du fournisseur, ou connectez-vous avec celui utilisé auparavant.',
    accountExists:
      'Un compte avec cette adresse e-mail existe déjà. Connectez-vous avec le fournisseur utilisé auparavant ; si vous avez été invité, utilisez Google ou GitHub avec cette adresse.',
    failed: 'La connexion a échoué. Veuillez réessayer.',
  },
};
