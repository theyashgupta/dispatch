export interface ProviderAccount {
  loggedIn: boolean;
  email: string;
  orgId?: string;
  orgName?: string;
  subscriptionType: string;
}
