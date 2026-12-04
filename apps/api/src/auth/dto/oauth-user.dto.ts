export interface OAuthUserDto {
  provider: 'google' | 'microsoft' | 'github';
  providerId: string;
  email: string;
  /** Whether the provider vouches for the email (Microsoft never does). */
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  picture?: string;
}
