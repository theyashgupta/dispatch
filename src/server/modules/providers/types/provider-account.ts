export interface ProviderAccount {
  loggedIn: boolean | null;
  email: string;
  orgId?: string;
  orgName?: string;
  subscriptionType: string;
}
