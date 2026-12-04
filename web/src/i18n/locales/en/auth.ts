export const auth = {
  welcomeBack: 'Welcome back',
  subtitle: 'Sign in to your Domotic AI dashboard',
  continueWith: 'Continue with {{provider}}',
  noAccount: "Don't have an account?",
  signUp: 'Sign up',
  // register
  createAccount: 'Create an account',
  registerSubtitle: 'Get started with Domotic AI today',
  signUpWith: 'Sign up with {{provider}}',
  haveAccount: 'Already have an account?',
  signIn: 'Sign in',
  // refused sign-in (/login?error=)
  errors: {
    inactive:
      'Your account or your organization is disabled. Ask an administrator to enable it.',
    emailUnverified:
      'Your provider has not verified this email address, so it cannot create or open an account. Verify it with the provider, or sign in with another one.',
    accountExists:
      'An account with this email already exists. Sign in with the provider you used before; if you were invited, use Google or GitHub with this email.',
    tooManyAttempts:
      'Too many sign-in attempts from your network. Wait a minute and try again.',
    failed: 'Sign-in failed. Please try again.',
  },
};

export type AuthNS = typeof auth;
