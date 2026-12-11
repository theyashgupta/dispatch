export interface PublicKeyResponse {
  publicKey: string;
}

export interface SubscribeResponse {
  ok: true;
}

export interface UnsubscribeResponse {
  ok: true;
  removed: boolean;
}
