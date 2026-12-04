import type { AuthNS } from '../en/auth';

export const auth: AuthNS = {
  welcomeBack: 'Bienvenido de nuevo',
  subtitle: 'Inicia sesión en tu panel de Domotic AI',
  continueWith: 'Continuar con {{provider}}',
  noAccount: '¿No tienes una cuenta?',
  signUp: 'Regístrate',
  createAccount: 'Crea una cuenta',
  registerSubtitle: 'Empieza hoy con Domotic AI',
  signUpWith: 'Regístrate con {{provider}}',
  haveAccount: '¿Ya tienes una cuenta?',
  signIn: 'Inicia sesión',
  // refused sign-in (/login?error=)
  errors: {
    inactive:
      'Tu cuenta o tu organización está desactivada. Pide a un administrador que la active.',
    emailUnverified:
      'Tu proveedor no ha verificado este email, así que no puede crear ni abrir una cuenta. Verifícalo con el proveedor o entra con otro.',
    accountExists:
      'Ya existe una cuenta con este email. Entra con el proveedor que usaste antes; si te invitaron, usa Google o GitHub con este email.',
    tooManyAttempts:
      'Demasiados intentos de inicio de sesión desde tu red. Espera un minuto y vuelve a intentarlo.',
    failed: 'No se pudo iniciar sesión. Inténtalo de nuevo.',
  },
};
