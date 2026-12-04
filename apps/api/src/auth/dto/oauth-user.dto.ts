export interface OAuthUserDto {
  provider: 'google' | 'microsoft' | 'github';
  providerId: string;
  email: string;
  /**
   * Whether the provider vouches for the email (Microsoft: see
   * microsoftEmail). Unverified emails never create or open an account.
   */
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  picture?: string;
}
